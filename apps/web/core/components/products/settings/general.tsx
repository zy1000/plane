import { useEffect, useMemo, useState } from "react";
import { Archive, Trash2 } from "lucide-react";
import { observer } from "mobx-react";
import { useNavigate, useParams } from "react-router";
import { WORKSPACE_OWNER_ACCESS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TLogoProps } from "@plane/types";
import { Avatar, Loader } from "@plane/ui";
import { getFileURL, renderFormattedDate } from "@plane/utils";
import { FORM_VARIANT_STYLES } from "@/components/common/form-section";
import { IdentifierInput, isValidIdentifier } from "@/components/common/identifier-input";
import { RichTextEditor } from "@/components/editor/rich-text";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { PageHead } from "@/components/core/page-title";
import { SettingsBoxedControlItem } from "@/components/settings/boxed-control-item";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
import { useProductEditorAssets } from "@/hooks/use-product-editor-assets";
import { useProductCategories } from "@/hooks/store/use-product-categories";
import { useUserPermissions } from "@/hooks/store/user";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { WorkspaceService } from "@/services/workspace.service";
import { useProductsContext } from "../context";
import { DeleteProductModal } from "../delete-modal";
import { getProductDeletePermissionKey, getProductEditPermissionKey, hasProductPermission } from "../permissions";
import { useProductMemberCandidates } from "../use-product-member-candidates";
import { ProductExtendedFields, useProductExtendedFields } from "../extended-fields";
import { ProductLogoHeader } from "../logo-header";
import {
  ProductTemplateConfirmModal,
  ProductTemplateFormField,
  useProductTemplateConfirm,
  useProductTemplateField,
} from "../product-template";
import { ProductSettingsHeader } from "./header";

const workspaceService = new WorkspaceService();
const EMPTY_DESCRIPTION = "<p></p>";

export const ProductGeneralSettings = observer(function ProductGeneralSettings() {
  const { workspaceSlug, productId } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { allowWorkspacePermissionKeys } = useUserPermissions();
  const { getWorkspaceBySlug } = useWorkspace();
  const { products, updateProduct, setProductToDelete } = useProductsContext();
  const product = products.find(({ id }) => id === productId);
  const workspaceId = workspaceSlug ? getWorkspaceBySlug(workspaceSlug)?.id?.toString() : undefined;
  const { memberIds: candidateMemberIds, isLinkedMember } = useProductMemberCandidates(workspaceSlug, product);

  const [name, setName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [identifierError, setIdentifierError] = useState<string | null>(null);
  const [descriptionHTML, setDescriptionHTML] = useState(EMPTY_DESCRIPTION);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [logoProps, setLogoProps] = useState<TLogoProps | undefined>(undefined);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const extended = useProductExtendedFields({ product, mode: "edit" });
  // 产品模板：已设置的只读；存量为空的可补选，保存前确认影响
  const templateField = useProductTemplateField("edit");
  const { categories: templates, isLoading: isTemplatesLoading } = useProductCategories(workspaceSlug, {
    optionsOnly: true,
  });
  const templateConfirm = useProductTemplateConfirm(workspaceSlug);

  const { cleanupSessionAssets, commitAssets, handleDeferredAssetDelete, handleDuplicate, handleUpload, resetAssets } =
    useProductEditorAssets({
      entityId: productId ?? "product",
      workspaceSlug: workspaceSlug ?? "",
    });

  const editPermissionKey = getProductEditPermissionKey(product);
  const deletePermissionKey = getProductDeletePermissionKey(product);

  // 持对应编辑权限（或工作区 owner）能看全部产品 / 产品集，换负责人不会失去访问
  const canSeeAllProducts = Boolean(
    workspaceSlug && allowWorkspacePermissionKeys([editPermissionKey, WORKSPACE_OWNER_ACCESS], workspaceSlug)
  );

  // 负责人候选：工作区活跃成员（资格由后端校验）。先兜住当前负责人，避免成员未加载时下拉空掉
  const ownerCandidateIds = useMemo(() => {
    const ids = [...candidateMemberIds];
    if (product?.owner && !ids.includes(product.owner)) ids.unshift(product.owner);
    return ids;
  }, [product?.owner, candidateMemberIds]);

  useEffect(() => {
    if (!product) return;
    setName(product.name);
    setIdentifier(product.identifier);
    setDescriptionHTML(product.description_html?.trim() ? product.description_html : EMPTY_DESCRIPTION);
    setOwnerId(product.owner);
    extended.reset(product);
    templateField.reset(product);
    // 老产品可能没有 logo：不注入随机默认，展示层用 PackageOpen 兜底
    setLogoProps(product.logo_props?.in_use ? product.logo_props : undefined);
    setFormError(null);
    setIdentifierError(null);
    setOwnerError(null);
    resetAssets();
    setEditorVersion((version) => version + 1);
  }, [extended.reset, product?.id, product?.updated_at, resetAssets, templateField.reset]);

  useEffect(
    () => () => {
      void cleanupSessionAssets();
    },
    [cleanupSessionAssets]
  );

  if (!workspaceSlug || !productId || !product) return null;

  // 设置区对能看见产品的人开放，这一页的字段按「编辑产品 / 产品集」决定可写，删除另看自己的 key
  const canEdit = hasProductPermission(product, editPermissionKey);
  const canDelete = hasProductPermission(product, deletePermissionKey);

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError(t("workspace_products.settings.validation.name_required"));
      return;
    }
    if (!isValidIdentifier(identifier)) {
      setIdentifierError(t("common.identifier.invalid"));
      return;
    }
    if (!ownerId) {
      setOwnerError(t("workspace_products.validation.owner_required"));
      return;
    }
    if (!extended.validate()) return;

    setIsSaving(true);
    setFormError(null);
    setIdentifierError(null);
    setOwnerError(null);
    extended.clearErrors();
    templateField.clearError();
    try {
      // 存量产品补选产品模板：先确认对一级模块的影响，确认后才保存
      if (templateField.isNewlySet && templateField.value) {
        const templateId = templateField.value;
        const templateName = templates.find((template) => template.id === templateId)?.name ?? "";
        const confirmed = await templateConfirm.requestConfirm(product.id, { id: templateId, name: templateName });
        if (!confirmed) return;
      }
      const savedProduct = await updateProduct(product.id, {
        name: trimmedName,
        identifier,
        description_html: descriptionHTML,
        owner: ownerId,
        ...(logoProps ? { logo_props: logoProps } : {}),
        ...extended.getPayload(),
        ...templateField.getPayload(),
      });
      await commitAssets(descriptionHTML);

      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t("success"),
        message: t("workspace_products.toast.updated"),
      });

      // 保存响应里带最新的 my_permission_keys：换掉负责人后自己可能就没资格再编辑。
      // 还看得见产品（关联项目成员 / 评审人 / 能维护全部产品）就留在这页（自动转只读），否则踢走；
      // 白名单带来的可见性这里判不了，踢走后列表页会按后端结果重新展示
      const canStillView = isLinkedMember || canSeeAllProducts;
      if (!hasProductPermission(savedProduct, editPermissionKey) && !canStillView) {
        navigate(`/${workspaceSlug}/products?tab=products`, { replace: true });
      }
    } catch (error) {
      const errorPayload =
        error && typeof error === "object"
          ? (error as { name?: string[]; identifier?: string[]; owner?: string[] })
          : {};
      if (errorPayload.owner?.[0])
        setOwnerError(
          errorPayload.owner[0] === "PRODUCT_OWNER_NOT_MEMBER"
            ? t("workspace_products.validation.owner_not_member")
            : String(errorPayload.owner[0])
        );
      // 后端返回 PRODUCT_IDENTIFIER_ALREADY_EXISTS / _INVALID 两种错误码
      else if (errorPayload.identifier?.[0])
        setIdentifierError(
          errorPayload.identifier[0] === "PRODUCT_IDENTIFIER_ALREADY_EXISTS"
            ? t("common.identifier.already_exists")
            : t("common.identifier.invalid")
        );
      else if (extended.applyServerErrors(error) || templateField.applyServerError(error)) {
        // 字段级错误已在扩展字段区 / 产品模板字段行内展示
      } else setFormError(String(errorPayload.name?.[0] ?? t("workspace_products.toast.failed")));
    } finally {
      setIsSaving(false);
    }
  };

  const createdAt = renderFormattedDate(product.created_at);

  return (
    <SettingsContentWrapper header={<ProductSettingsHeader settingsKey="general" />}>
      <PageHead title={`${t("workspace_products.settings.navigation.general")} - ${product.name}`} />

      <div className="w-full">
        <div className="mb-8">
          <ProductLogoHeader logoProps={logoProps} editable={canEdit} onLogoChange={setLogoProps} />
        </div>
        <div className="space-y-8">
          <div className="space-y-4">
            <div>
              <label htmlFor="product-settings-name" className="mb-1.5 block text-body-sm-medium text-primary">
                {t("workspace_products.settings.fields.name")}
                <span className="ml-0.5 text-danger-primary">*</span>
              </label>
              {canEdit ? (
                <input
                  id="product-settings-name"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setFormError(null);
                  }}
                  maxLength={255}
                  className="focus:border-accent-primary h-10 w-full rounded-md border border-subtle bg-surface-1 px-3 text-body-sm-regular text-primary outline-none placeholder:text-placeholder"
                  placeholder={t("workspace_products.fields.name")}
                />
              ) : (
                <p className="text-body-sm-regular text-primary">{name || "—"}</p>
              )}
              {formError && <p className="mt-1.5 text-caption-md-regular text-danger-primary">{formError}</p>}
            </div>

            {/* 改标识符只影响展示：编号是读时拼的，所有已有需求的编号会立刻跟着变 */}
            <IdentifierInput
              id="product-settings-identifier"
              editable={canEdit}
              value={identifier}
              onChange={(value) => {
                setIdentifier(value);
                setIdentifierError(null);
              }}
              error={identifierError}
              label={t("workspace_products.fields.identifier")}
              hint={t("workspace_products.settings.fields.identifier_hint")}
              labelClassName="text-body-sm-medium text-primary"
              inputClassName="h-10"
            />

            <div>
              <p className="mb-1.5 text-body-sm-medium text-primary">
                {t("workspace_products.settings.fields.description")}
              </p>
              {!workspaceId ? (
                <Loader>
                  <Loader.Item height="120px" />
                </Loader>
              ) : (
                <div className="min-h-[120px] overflow-hidden rounded-md border border-subtle bg-surface-1">
                  {canEdit ? (
                    <RichTextEditor
                      key={`product-settings-editor-${product.id}-${editorVersion}`}
                      id={product.id}
                      editable
                      initialValue={descriptionHTML}
                      value={null}
                      workspaceSlug={workspaceSlug}
                      workspaceId={workspaceId}
                      dragDropEnabled
                      deferAssetDeletion
                      onDeferredAssetDelete={handleDeferredAssetDelete}
                      onChange={(_json, html) => setDescriptionHTML(html)}
                      placeholder={t("workspace_products.fields.description")}
                      searchMentionCallback={(payload) => workspaceService.searchEntity(workspaceSlug, payload)}
                      uploadFile={handleUpload}
                      duplicateFile={handleDuplicate}
                      containerClassName="min-h-[120px] pr-3 pt-3 text-13"
                    />
                  ) : (
                    <RichTextEditor
                      key={`product-settings-view-${product.id}-${editorVersion}`}
                      id={product.id}
                      editable={false}
                      initialValue={descriptionHTML}
                      value={null}
                      workspaceSlug={workspaceSlug}
                      workspaceId={workspaceId}
                      dragDropEnabled={false}
                      containerClassName="min-h-[120px] pr-3 pt-3 text-13"
                    />
                  )}
                </div>
              )}
            </div>
          </div>

          <ProductExtendedFields
            workspaceSlug={workspaceSlug}
            editable={canEdit}
            variant="settings"
            product={product}
            values={extended.values}
            errors={extended.errors}
            onChange={extended.setValue}
            missingRequiredFields={extended.missingRequiredFields}
            classificationLeadField={
              <ProductTemplateFormField
                workspaceSlug={workspaceSlug}
                field={templateField}
                editable={canEdit}
                required={false}
                templates={templates}
                isLoading={isTemplatesLoading}
                fallbackName={product.product_template_detail?.name}
                styles={FORM_VARIANT_STYLES.settings}
                className="md:col-span-2"
              />
            }
            ownerField={
              <div className="min-w-0">
                <span className="mb-1.5 block text-body-sm-medium text-primary">
                  {t("workspace_products.fields.product_owner")}
                  <span className="ml-0.5 text-danger-primary">*</span>
                </span>
                {canEdit ? (
                  <div className="h-10 w-full">
                    <MemberDropdown
                      multiple={false}
                      value={ownerId}
                      memberIds={ownerCandidateIds}
                      onChange={(value) => {
                        setOwnerId(value);
                        setOwnerError(null);
                      }}
                      buttonVariant="border-with-text"
                      className="h-full w-full"
                      buttonClassName="h-full w-full border !border-subtle bg-surface-1 text-body-sm-regular"
                      buttonContainerClassName="h-full w-full"
                      placeholder={t("workspace_products.validation.owner_required")}
                      showUserDetails
                    />
                  </div>
                ) : (
                  <div className="flex min-h-10 items-center gap-1.5 text-body-sm-regular text-primary">
                    <Avatar
                      size="sm"
                      name={product.owner_detail?.display_name ?? ""}
                      src={getFileURL(product.owner_detail?.avatar_url ?? "")}
                      showTooltip={false}
                    />
                    <span className="truncate">{product.owner_detail?.display_name ?? "—"}</span>
                  </div>
                )}
                {ownerError ? <p className="mt-1.5 text-caption-md-regular text-danger-primary">{ownerError}</p> : null}
              </div>
            }
          />

          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            {canEdit ? (
              <Button variant="primary" loading={isSaving} onClick={() => void handleSave()}>
                {t("workspace_products.settings.update_product")}
              </Button>
            ) : (
              <span />
            )}
            {createdAt && (
              <p className="text-caption-md-regular text-tertiary">
                {t("workspace_products.settings.created_on", { date: createdAt })}
              </p>
            )}
          </div>
        </div>

        {/* 归档还没上线，只剩删除有实义：没有删除权限就整块不出现 */}
        {canDelete && (
          <div className="mt-10 rounded-lg border border-subtle bg-layer-2">
            <SettingsBoxedControlItem
              className="rounded-b-none border-0 border-b"
              title={
                <span className="flex items-center gap-2">
                  <Archive className="size-4 text-tertiary" />
                  {t("workspace_products.settings.archive.title")}
                </span>
              }
              description={t("workspace_products.settings.archive.description")}
              control={
                <Button variant="secondary" disabled>
                  {t("workspace_products.settings.archive.button")}
                </Button>
              }
            />
            <SettingsBoxedControlItem
              className="rounded-t-none border-0"
              title={
                <span className="flex items-center gap-2">
                  <Trash2 className="size-4 text-danger-primary" />
                  {t("workspace_products.settings.delete.title")}
                </span>
              }
              description={t("workspace_products.settings.delete.description")}
              control={
                <Button variant="error-outline" onClick={() => setProductToDelete(product)}>
                  {t("workspace_products.settings.delete.button")}
                </Button>
              }
            />
          </div>
        )}
      </div>

      <ProductTemplateConfirmModal {...templateConfirm.modalProps} />

      <DeleteProductModal
        onDeleted={() => {
          navigate(`/${workspaceSlug}/products?tab=products`, { replace: true });
        }}
      />
    </SettingsContentWrapper>
  );
});
