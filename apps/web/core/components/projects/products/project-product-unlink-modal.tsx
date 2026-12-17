import { useTranslation } from "@plane/i18n";
import type { TProductProject } from "@plane/types";
import { AlertModalCore } from "@plane/ui";

export type TProjectProductUnlinkMode = "unlink-generic" | "unlink-child" | "remove-and-unlink";

export type TPendingProjectProductUnlink = {
  link: TProductProject;
  mode: TProjectProductUnlinkMode;
  /** 当前用户是否能编辑所属产品集（决定「仅解除项目关联」说明框是否提示可改选移出产品集） */
  canEditParentSet: boolean;
};

type TProps = {
  target: TPendingProjectProductUnlink | null;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
};

/**
 * 项目「产品」页行级解除/移出确认弹窗：
 * - 普通产品或产品集本身：沿用标准「解除产品关联」提示；
 * - 产品集下的子产品：明确区分「解除项目关联（仍保留在产品集中）」与「移出产品集并解除关联（退回未入集状态）」。
 */
export function ProjectProductUnlinkModal({ target, isSubmitting, onClose, onConfirm }: TProps) {
  const { t } = useTranslation();
  const link = target?.link;
  const mode = target?.mode ?? "unlink-generic";
  const productName = link?.product_name || link?.product_identifier || "";
  const setName = link?.product_set_name || "";

  const title =
    mode === "remove-and-unlink"
      ? t("project_products.sets.remove_and_unlink_confirm_title")
      : mode === "unlink-child"
        ? t("project_products.sets.unlink_child_confirm_title")
        : t("project_products.unlink_confirm_title");

  const primaryLabel =
    mode === "remove-and-unlink"
      ? t("project_products.sets.remove_and_unlink_confirm_action")
      : mode === "unlink-child"
        ? t("project_products.sets.unlink_project_only")
        : t("project_products.unlink");

  // AlertModalCore 内部将 content 包在 <p> 中，子块统一用 <span> + block 保持合法 DOM 结构
  const content =
    mode === "remove-and-unlink" ? (
      <>
        <span className="block">
          {t("project_products.sets.remove_and_unlink_confirm_description", { name: productName, setName })}
        </span>
        <span className="mt-2.5 block rounded-lg border border-subtle bg-layer-1 px-3 py-2 text-12 leading-relaxed text-secondary">
          {t("project_products.sets.remove_and_unlink_confirm_scope")}
        </span>
      </>
    ) : mode === "unlink-child" ? (
      <>
        <span className="block">{t("project_products.unlink_confirm_description", { name: productName })}</span>
        {setName && (
          <span className="mt-2.5 block rounded-lg border border-subtle bg-layer-1 px-3 py-2 text-12 leading-relaxed text-secondary">
            {t(
              target?.canEditParentSet
                ? "project_products.sets.unlink_child_confirm_scope"
                : "project_products.sets.unlink_child_confirm_scope_readonly",
              { setName }
            )}
          </span>
        )}
      </>
    ) : (
      t("project_products.unlink_confirm_description", { name: productName })
    );

  return (
    <AlertModalCore
      isOpen={target !== null}
      isSubmitting={isSubmitting}
      handleClose={onClose}
      handleSubmit={onConfirm}
      title={title}
      content={content}
      primaryButtonText={{ default: primaryLabel, loading: t("loading") }}
      secondaryButtonText={t("cancel")}
    />
  );
}
