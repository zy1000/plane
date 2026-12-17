import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
import { AlertTriangle } from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { PRODUCT_SETTINGS_EDIT_PERMISSION_KEY } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { CloseIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TCreateProductPayload,
  TLogoProps,
  TProduct,
  TUpdateProductPayload,
} from "@plane/types";
import { EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { isValidIdentifier } from "@/components/common/identifier-input";
import { RichTextEditor } from "@/components/editor/rich-text";
import { useDataDictionaries } from "@/hooks/store/use-data-dictionaries";
import { useProductCategories } from "@/hooks/store/use-product-categories";
import { useProductEditorAssets } from "@/hooks/use-product-editor-assets";
import { useUser } from "@/hooks/store/user";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { usePlatformOS } from "@/hooks/use-platform-os";
import { WorkspaceService } from "@/services/workspace.service";
import { useProductsContext } from "./context";
import type { TProductModalMode, TProductModalState } from "./context";
import {
  PRODUCT_FORM_DICTIONARY_KEYS,
  PRODUCT_REQUIRED_EXTENDED_FIELDS,
  getMissingRequiredFields,
  useProductExtendedFields,
} from "./extended-fields";
import { hasProductPermission } from "./permissions";
import { getProductLogoDefaults } from "./logo-header";
import { ProductModalBasics } from "./modal-basics";
import { ProductModalFooter } from "./modal-footer";
import { ProductModalIdentity } from "./modal-identity";
import { ProductModalProperties } from "./modal-properties";
import {
  ProductTemplateConfirmModal,
  ProductTemplateRailRow,
  useProductTemplateConfirm,
  useProductTemplateField,
} from "./product-template";

const workspaceService = new WorkspaceService();
const EMPTY_DESCRIPTION = "<p></p>";
/** 名称、开发编号、产品负责人不在扩展字段里，单独算进必填数 */
const IDENTITY_REQUIRED_COUNT = 3;

export type TProductModalCoreProps = {
  workspaceSlug: string;
  modal: TProductModalState;
  isDetailLoading?: boolean;
  createProduct: (payload: TCreateProductPayload) => Promise<TProduct>;
  /** 编辑态才用到；只开创建态的调用方可以不传 */
  updateProduct?: (productId: string, payload: TUpdateProductPayload) => Promise<TProduct>;
  closeProductModal: () => void;
  /** 查看态右下角「编辑」要切模式；不传就不出这个按钮 */
  openProductModal?: (mode: TProductModalMode, product: TProduct) => void;
  /**
   * 产品建成之后、绑描述附件之前调用（补附件的重试路径不会再调）。
   * 回调要自己兜错：产品已经落库，这里抛出去会被当成创建失败提示，但不会重复建。
   */
  onCreated?: (product: TProduct) => Promise<void> | void;
  /** 标题旁的上下文标记（如从项目页打开时显示项目名） */
  headerContext?: ReactNode;
  /** 页脚左侧的一行说明 */
  footerNote?: ReactNode;
  /** 从项目页打开时传本项目代号：创建时默认选中，下拉里标「本项目」并可清除 */
  projectCode?: string;
};

/**
 * 弹窗本体，不依赖 ProductsProvider：产品列表页经 ProductModal 接上下文，
 * 项目「产品」页只开创建态，直接传 props。
 */
export const ProductModalCore = observer(function ProductModalCore(props: TProductModalCoreProps) {
  const {
    workspaceSlug,
    modal,
    isDetailLoading = false,
    createProduct,
    updateProduct,
    closeProductModal,
    openProductModal,
    onCreated,
    headerContext,
    footerNote,
    projectCode,
  } = props;
  const { t } = useTranslation();
  const { getWorkspaceBySlug } = useWorkspace();
  const { data: currentUser } = useUser();
  const workspaceId = getWorkspaceBySlug(workspaceSlug)?.id?.toString();

  const [name, setName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [identifierError, setIdentifierError] = useState<string | null>(null);
  const [descriptionHTML, setDescriptionHTML] = useState(EMPTY_DESCRIPTION);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [logoProps, setLogoProps] = useState<TLogoProps | undefined>(undefined);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [attachmentWarning, setAttachmentWarning] = useState(false);
  const [persistedProductId, setPersistedProductId] = useState<string | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);

  const draftEntityId = useRef(uuidv4());
  const persistedProduct = useRef<TProduct | null>(null);
  // 身份区的 logo 按钮在 DOM 里排在名称之前，不显式指定焦点回车会落在它上面
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const { isOpen, mode, product } = modal;
  const editable = mode !== "view";
  const extended = useProductExtendedFields({ product, mode });
  // 产品模板：新建必填；编辑时已设置的只读，存量为空的可补选（保存前确认影响）
  const templateField = useProductTemplateField(mode);
  const { categories: templates, isLoading: isTemplatesLoading } = useProductCategories(
    isOpen ? workspaceSlug : undefined,
    { optionsOnly: true }
  );
  const templateConfirm = useProductTemplateConfirm(workspaceSlug);
  // 一次拉全量字典给 7 个下拉（6 个 FK + 项目代号）共用；查看态不请求
  const { isLoading: isDictionaryLoading, getDictionaryByKey } = useDataDictionaries(workspaceSlug, {
    autoFetch: isOpen && editable,
  });
  const editorEntityId = mode === "create" ? draftEntityId.current : (product?.id ?? "product");
  const {
    bindActiveSessionAssets,
    cleanupSessionAssets,
    commitAssets,
    handleDeferredAssetDelete,
    handleDuplicate,
    handleUpload,
    resetAssets,
  } = useProductEditorAssets({ entityId: editorEntityId, workspaceSlug });
  const { isMobile } = usePlatformOS();
  // 负责人候选一律取工作区成员（产品没有成员表了，owner.memberIds 不传），资格由后端校验
  const canManageProduct = hasProductPermission(product, PRODUCT_SETTINGS_EDIT_PERMISSION_KEY);

  useEffect(() => {
    if (!isOpen) return;
    setName(product?.name ?? "");
    setIdentifier(product?.identifier ?? "");
    setDescriptionHTML(product?.description_html?.trim() ? product.description_html : EMPTY_DESCRIPTION);
    setOwnerId(product?.owner ?? currentUser?.id ?? null);
    extended.reset(product);
    templateField.reset(product);
    if (mode === "create" && projectCode) extended.setValue("code", projectCode);
    // 老产品可能没有 logo：不注入随机默认，展示层用 PackageOpen 兜底
    setLogoProps(
      mode === "create"
        ? getProductLogoDefaults().logoProps
        : product?.logo_props?.in_use
          ? product.logo_props
          : undefined
    );
    setFormError(null);
    setIdentifierError(null);
    setOwnerError(null);
    setAttachmentWarning(false);
    setPersistedProductId(null);
    persistedProduct.current = null;
    setIsSaving(false);
    draftEntityId.current = uuidv4();
    resetAssets();
    setEditorVersion((version) => version + 1);
  }, [
    currentUser?.id,
    extended.reset,
    extended.setValue,
    isOpen,
    mode,
    product?.id,
    product?.updated_at,
    projectCode,
    resetAssets,
    templateField.reset,
  ]);

  const handleClose = async () => {
    if (isSaving) return;
    if (editable && !(mode === "create" && persistedProductId)) {
      await cleanupSessionAssets();
    }
    closeProductModal();
  };

  const handleSave = async () => {
    const trimmedName = name.trim();
    // 所有字段一起校验、一起报错，不能报完一个就 return
    const nextNameError = trimmedName
      ? null
      : t("workspace_products.validation.required", { field: t("workspace_products.fields.name") });
    const nextIdentifierError = !identifier
      ? t("workspace_products.validation.required", { field: t("workspace_products.fields.identifier") })
      : isValidIdentifier(identifier)
        ? null
        : t("common.identifier.invalid");
    const nextOwnerError = ownerId ? null : t("workspace_products.validation.owner_required");
    const isExtendedValid = extended.validate();
    const isTemplateValid = templateField.validate();
    setFormError(nextNameError);
    setIdentifierError(nextIdentifierError);
    setOwnerError(nextOwnerError);
    if (nextNameError || nextIdentifierError || nextOwnerError || !isExtendedValid || !isTemplateValid) return;

    setIsSaving(true);
    extended.clearErrors();
    templateField.clearError();
    setAttachmentWarning(false);
    const payload = {
      name: trimmedName,
      identifier,
      description_html: descriptionHTML,
      owner: ownerId,
      ...(logoProps ? { logo_props: logoProps } : {}),
      ...extended.getPayload(),
      ...templateField.getPayload(),
    };

    try {
      let savedProduct;
      if (mode === "create") {
        if (persistedProductId) {
          // 重试路径：产品已建成，只需补描述附件
          if (!persistedProduct.current) return;
          savedProduct = persistedProduct.current;
        } else {
          savedProduct = await createProduct(payload);
          setPersistedProductId(savedProduct.id);
          persistedProduct.current = savedProduct;
          await onCreated?.(savedProduct);
        }
      } else if (product && updateProduct) {
        // 存量产品补选产品模板：先确认对一级模块的影响，确认后才保存
        if (templateField.isNewlySet && templateField.value) {
          const templateId = templateField.value;
          const templateName = templates.find((template) => template.id === templateId)?.name ?? "";
          const confirmed = await templateConfirm.requestConfirm(product.id, { id: templateId, name: templateName });
          if (!confirmed) return;
        }
        savedProduct = await updateProduct(product.id, payload);
      } else {
        return;
      }

      if (mode === "create") {
        try {
          await bindActiveSessionAssets(savedProduct.id, descriptionHTML);
        } catch {
          setAttachmentWarning(true);
          setToast({
            type: TOAST_TYPE.WARNING,
            title: t("workspace_products.error.attachment_title"),
            message: t("workspace_products.error.attachment_description"),
          });
          return;
        }
      }

      await commitAssets(descriptionHTML);

      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t("success"),
        message: t(mode === "create" ? "workspace_products.toast.created" : "workspace_products.toast.updated"),
      });
      closeProductModal();
    } catch (error) {
      const errorPayload =
        error && typeof error === "object"
          ? (error as { name?: string[]; identifier?: string[]; owner?: string[] })
          : {};
      // DRF 一次返回所有字段的错误，逐个落到对应字段上，不要只挑第一个
      if (errorPayload.owner?.[0]) {
        setOwnerError(
          errorPayload.owner[0] === "PRODUCT_OWNER_NOT_MEMBER"
            ? t("workspace_products.validation.owner_not_member")
            : String(errorPayload.owner[0])
        );
      }
      if (errorPayload.identifier?.[0]) {
        // 后端返回 PRODUCT_IDENTIFIER_ALREADY_EXISTS / _INVALID 两种错误码
        setIdentifierError(
          errorPayload.identifier[0] === "PRODUCT_IDENTIFIER_ALREADY_EXISTS"
            ? t("workspace_products.validation.identifier_already_exists")
            : t("common.identifier.invalid")
        );
      }
      const hasExtendedErrors = extended.applyServerErrors(error);
      const hasTemplateError = templateField.applyServerError(error);
      if (errorPayload.name?.[0]) {
        setFormError(
          errorPayload.name[0] === "PRODUCT_NAME_ALREADY_EXISTS"
            ? t("workspace_products.validation.name_already_exists")
            : String(errorPayload.name[0])
        );
      } else if (!errorPayload.owner?.[0] && !errorPayload.identifier?.[0] && !hasExtendedErrors && !hasTemplateError) {
        setToast({ type: TOAST_TYPE.ERROR, title: t("workspace_products.toast.failed") });
      }
    } finally {
      setIsSaving(false);
    }
  };

  // 产品模板只在新建（必填）或已设置（锁定）时算进必填数；存量产品补选是选填
  const templateRequired = templateField.countsAsRequired ? 1 : 0;
  const requiredTotal = PRODUCT_REQUIRED_EXTENDED_FIELDS.length + IDENTITY_REQUIRED_COUNT + templateRequired;
  const requiredFilled =
    requiredTotal -
    getMissingRequiredFields(extended.values).length -
    [name.trim(), identifier, ownerId].filter((value) => !value).length -
    (templateRequired && !templateField.value ? 1 : 0);
  const hasErrors = Boolean(formError || identifierError || ownerError || extended.hasErrors || templateField.error);

  const descriptionField = !workspaceId ? (
    <Loader className="flex-1">
      <Loader.Item height="160px" />
    </Loader>
  ) : (
    <div className="flex min-h-40 flex-1 flex-col overflow-hidden rounded-[10px] border border-subtle-1 bg-layer-2">
      <div data-modal-wheel-scroll className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto">
        {editable ? (
          <RichTextEditor
            key={`product-editor-${editorEntityId}-${editorVersion}`}
            id={editorEntityId}
            editable
            initialValue={descriptionHTML}
            value={null}
            workspaceSlug={workspaceSlug}
            workspaceId={workspaceId}
            dragDropEnabled
            deferAssetDeletion
            onDeferredAssetDelete={handleDeferredAssetDelete}
            onChange={(_json, html) => setDescriptionHTML(html)}
            // 不要占位文字；不传会落到编辑器默认的 "Press '/' for commands..."
            placeholder={() => ""}
            searchMentionCallback={(payload) => workspaceService.searchEntity(workspaceSlug, payload)}
            uploadFile={handleUpload}
            duplicateFile={handleDuplicate}
            containerClassName="min-h-full pt-3 pr-3.5 pb-3 text-14"
          />
        ) : (
          <RichTextEditor
            key={`product-view-${editorEntityId}-${editorVersion}`}
            id={editorEntityId}
            editable={false}
            initialValue={descriptionHTML}
            value={null}
            workspaceSlug={workspaceSlug}
            workspaceId={workspaceId}
            dragDropEnabled={false}
            containerClassName="min-h-full pt-3 pr-3.5 pb-3 text-14"
          />
        )}
      </div>
    </div>
  );

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={() => void handleClose()}
      position={EModalPosition.TOP}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[72rem]"
      initialFocus={nameInputRef}
    >
      <div className="relative flex h-[min(90vh,52rem)] min-h-0 flex-col">
        {isDetailLoading && product ? (
          <div className="flex-1 px-9 pt-8">
            <Loader className="space-y-4">
              <Loader.Item height="64px" width="60%" />
              <Loader.Item height="42px" />
              <Loader.Item height="240px" />
            </Loader>
          </div>
        ) : (
          // 宽屏左右两栏各自滚动；窄屏上下堆叠，整体一起滚
          <div
            data-modal-wheel-scroll
            className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_28.5rem] md:grid-rows-[minmax(0,1fr)] md:overflow-hidden"
          >
            <div
              data-modal-wheel-scroll
              className="vertical-scrollbar scrollbar-sm flex min-w-0 flex-col px-7 pt-7.5 pb-7 md:min-h-0 md:overflow-y-auto md:px-9"
            >
              <ProductModalIdentity
                title={t(
                  mode === "create"
                    ? "workspace_products.create_product"
                    : mode === "edit"
                      ? "workspace_products.edit_product"
                      : "workspace_products.view_product"
                )}
                headerContext={headerContext}
                editable={editable}
                name={name}
                onNameChange={(value) => {
                  setName(value);
                  setFormError(null);
                }}
                nameError={formError}
                identifier={identifier}
                onIdentifierChange={(value) => {
                  setIdentifier(value);
                  setIdentifierError(null);
                }}
                identifierError={identifierError}
                logoProps={logoProps}
                onLogoChange={setLogoProps}
                isMobile={isMobile}
                nameInputRef={nameInputRef}
                autoFocusName={mode === "create"}
              />
              <div className="my-6 border-t border-subtle" />
              <ProductModalBasics
                workspaceSlug={workspaceSlug}
                editable={editable}
                values={extended.values}
                errors={extended.errors}
                onChange={extended.setValue}
                codeDictionary={getDictionaryByKey(PRODUCT_FORM_DICTIONARY_KEYS.code)}
                isDictionaryLoading={isDictionaryLoading}
                description={descriptionField}
                projectCode={projectCode}
              />
              {attachmentWarning && (
                <div className="mt-4 flex gap-3 rounded-md border border-warning-subtle bg-warning-subtle px-3 py-2.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-primary" />
                  <div>
                    <p className="text-12 font-medium text-primary">{t("workspace_products.error.attachment_title")}</p>
                    <p className="mt-0.5 text-11 text-secondary">
                      {t("workspace_products.error.attachment_description")}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <ProductModalProperties
              workspaceSlug={workspaceSlug}
              editable={editable}
              product={product}
              values={extended.values}
              errors={extended.errors}
              onChange={extended.setValue}
              getDictionaryByKey={getDictionaryByKey}
              isDictionaryLoading={isDictionaryLoading}
              classificationLead={
                <ProductTemplateRailRow
                  workspaceSlug={workspaceSlug}
                  field={templateField}
                  editable={editable}
                  required={mode === "create"}
                  templates={templates}
                  isLoading={isTemplatesLoading}
                  fallbackName={product?.product_template_detail?.name}
                />
              }
              owner={{
                value: ownerId,
                onChange: (value) => {
                  setOwnerId(value);
                  setOwnerError(null);
                },
                error: ownerError,
              }}
            />
          </div>
        )}

        <ProductModalFooter
          mode={mode}
          requiredFilled={requiredFilled}
          requiredTotal={requiredTotal}
          hasErrors={hasErrors}
          isSaving={isSaving}
          primaryLabel={
            persistedProductId && attachmentWarning
              ? t("retry")
              : mode === "create"
                ? t("workspace_products.create_product")
                : t("save_changes")
          }
          note={footerNote}
          onCancel={() => void handleClose()}
          onSave={() => void handleSave()}
          onEdit={
            mode === "view" && product && canManageProduct && openProductModal
              ? () => openProductModal("edit", product)
              : undefined
          }
        />

        <button
          type="button"
          onClick={() => void handleClose()}
          aria-label={t("close")}
          className="absolute top-4 right-4 grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
        >
          <CloseIcon className="size-4" />
        </button>

        {/* 放在本弹窗里面，确认框才能叠在上层 */}
        <ProductTemplateConfirmModal {...templateConfirm.modalProps} />
      </div>
    </ModalCore>
  );
});

/** 产品列表页 / 设置页用的弹窗：状态与增改都来自 ProductsProvider（首次打开前懒挂载，打开后保留关闭退场过渡） */
export const ProductModal = observer(function ProductModal() {
  const { workspaceSlug, modal, isDetailLoading, createProduct, updateProduct, closeProductModal, openProductModal } =
    useProductsContext();
  const [hasOpened, setHasOpened] = useState(modal.isOpen);

  useEffect(() => {
    if (modal.isOpen) setHasOpened(true);
  }, [modal.isOpen]);

  if (!modal.isOpen && !hasOpened) return null;

  return (
    <ProductModalCore
      workspaceSlug={workspaceSlug}
      modal={modal}
      isDetailLoading={isDetailLoading}
      createProduct={createProduct}
      updateProduct={updateProduct}
      closeProductModal={closeProductModal}
      openProductModal={openProductModal}
    />
  );
});
