/**
 * 项目页「提研发需求」：与产品侧「添加需求」同一个弹窗（RequirementCreateModal），多一个必选的所属产品。
 *
 * 保存走 create-in-product 接口：需求建在所选产品下，产品（还没关联时）和需求一并关联进本项目，
 * 三件事在一个事务里。附件、模块、父需求都挂在所选产品上，换产品时弹窗会清掉模块和父需求。
 *
 * 右栏多一组「关联 · 客户需求」：先选好，需求建成后再挂上（不在上面那个事务里）；
 * 没挂上不回滚需求，提示去详情里重新关联。每建一条都清空已选，「创建后继续添加」不会把同样的关联带到下一条。
 */
import { useState } from "react";
import { Link2, Package, UserRound } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TProduct,
  TProjectRequirementCreatePayload,
  TProjectRequirementCreateResponse,
} from "@plane/types";
import { PropertyRailGroup, PropertyRailRow } from "@/components/common/form-modal";
import { CustomerRequirementPickerModal } from "@/components/customer-requirements/customer-requirement-picker-modal";
import type { TLinkSelectionItem } from "@/components/customer-requirements/link-selection-group";
import { LinkSelectionChip, mergeLinkSelection } from "@/components/customer-requirements/link-selection-group";
import { ProjectContextChip } from "@/components/projects/project-context-chip";
import { RequirementCreateModal } from "@/components/requirements/requirement-create-modal";
import { useRequirementAssetUpload } from "@/components/requirements/use-requirement-asset-upload";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import { ProjectRequirementProductSelect } from "./project-requirement-product-select";

const customerRequirementService = new CustomerRequirementService();

type TProps = {
  workspaceSlug: string;
  projectId: string | undefined;
  projectName?: string;
  /** 当前用户看得见的工作区产品 */
  products: TProduct[];
  isProductsLoading: boolean;
  linkedProductIds: ReadonlySet<string>;
  /** 打开时预选的产品；为空则让用户自己选 */
  defaultProductId: string | null;
  onClose: () => void;
  /** 返回接口结果：要拿新需求的 id 挂客户需求 */
  onSubmit: (payload: TProjectRequirementCreatePayload) => Promise<TProjectRequirementCreateResponse | undefined>;
};

export const ProjectRequirementCreateModal = (props: TProps) => {
  const {
    workspaceSlug,
    projectId,
    projectName,
    products,
    isProductsLoading,
    linkedProductIds,
    defaultProductId,
    onClose,
    onSubmit,
  } = props;
  const { t } = useTranslation();
  const [productId, setProductId] = useState<string | null>(defaultProductId);
  const uploadAsset = useRequirementAssetUpload({ workspaceSlug, entityId: productId ?? "" });
  /** 先选好、需求建成后再挂上的客户需求 */
  const [customerRequirements, setCustomerRequirements] = useState<TLinkSelectionItem[]>([]);
  const [isCustomerPickerOpen, setIsCustomerPickerOpen] = useState(false);

  const linkCustomerRequirements = async (requirementId: string | undefined) => {
    if (!projectId || !requirementId || customerRequirements.length === 0) return;
    try {
      await customerRequirementService.linkToOwner(
        workspaceSlug,
        projectId,
        "requirement",
        requirementId,
        customerRequirements.map((item) => item.id)
      );
    } catch (linkError) {
      setToast({
        type: TOAST_TYPE.WARNING,
        title: "需求已创建，客户需求没关联上",
        message: `${(linkError as { error?: string } | null)?.error ?? "请稍后重试"}。可以在需求详情里重新关联。`,
      });
    }
  };

  const product = products.find((item) => item.id === productId) ?? null;
  const productName = product ? product.name || product.identifier : "";
  const isUnlinked = Boolean(product) && !linkedProductIds.has(product?.id ?? "");

  return (
    <>
    <RequirementCreateModal
      isOpen
      workspaceSlug={workspaceSlug}
      entityId={productId ?? ""}
      entityKind="product"
      allowTypeSelection
      title={t("project_requirements.create")}
      headerContext={projectName ? <ProjectContextChip name={projectName} /> : null}
      scopeField={{
        label: t("project_requirements.create_modal.product_label"),
        icon: Package,
        missing: !productId,
        control: (
          <ProjectRequirementProductSelect
            products={products}
            linkedProductIds={linkedProductIds}
            value={productId}
            onChange={setProductId}
            isLoading={isProductsLoading}
          />
        ),
        notice: isUnlinked ? (
          <div className="flex items-start gap-2 rounded-md border border-warning-subtle bg-warning-subtle px-3 py-2.5 text-13 leading-5 text-primary">
            <Link2 className="mt-0.5 size-4 shrink-0 text-warning-primary" />
            <span>{t("project_requirements.create_modal.unlinked_notice", { product: productName })}</span>
          </div>
        ) : undefined,
      }}
      footerNote={
        product ? (
          <p className="flex items-center gap-1.5 truncate text-12 text-tertiary">
            <Link2 className="size-3.5 shrink-0" />
            <span className="truncate">
              {t(
                isUnlinked
                  ? "project_requirements.create_modal.footer_note_unlinked"
                  : "project_requirements.create_modal.footer_note",
                { product: productName }
              )}
            </span>
          </p>
        ) : undefined
      }
      railExtra={
        projectId ? (
          <PropertyRailGroup title="关联">
            <PropertyRailRow icon={UserRound} label="客户需求" className="min-h-10 items-start">
              <div className="flex min-w-0 flex-col gap-1.5 py-1">
                {customerRequirements.map((item) => (
                  <LinkSelectionChip
                    key={item.id}
                    item={item}
                    onRemove={(id) => setCustomerRequirements((current) => current.filter((row) => row.id !== id))}
                  />
                ))}
                <button
                  type="button"
                  onClick={() => setIsCustomerPickerOpen(true)}
                  className="h-7 self-start rounded px-0.5 text-13 font-medium text-accent-primary hover:underline"
                >
                  选择客户需求
                </button>
              </div>
            </PropertyRailRow>
          </PropertyRailGroup>
        ) : undefined
      }
      onClose={onClose}
      onSave={async (payload) => {
        const [requirement] = payload.creates;
        if (!productId || !requirement) return;
        const response = await onSubmit({ product_id: productId, requirement });
        await linkCustomerRequirements(response?.requirement?.id);
        setCustomerRequirements([]);
      }}
      onUpload={uploadAsset}
    />
    {/* 需求还没建：候选只排除已经选了的 */}
    <CustomerRequirementPickerModal
      workspaceSlug={workspaceSlug}
      projectId={projectId}
      isOpen={isCustomerPickerOpen}
      targetKind="requirement"
      excludeIds={customerRequirements.map((item) => item.id)}
      onClose={() => setIsCustomerPickerOpen(false)}
      onSubmit={async (_ids, rows) => {
        setCustomerRequirements((current) =>
          mergeLinkSelection(
            current,
            rows.map((row) => ({ id: row.id, code: row.code, title: row.title }))
          )
        );
      }}
    />
    </>
  );
};
