/**
 * 关联需求弹窗中间栏：只列当前选中那一个产品的候选需求。
 * 表头勾选框只管这个产品（全选 / 取消本产品），不会碰到别的产品。
 * 行整行可点，与关联产品弹窗的表格同一套写法；勾选框只负责画，不单独接 onChange，避免点一次翻两次。
 */
import { FolderOpen, Link2 } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { TLogoProps, TRequirement } from "@plane/types";
import { Checkbox, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { REQUIREMENT_APPROVAL_PILL } from "@/components/products/requirements/approval/requirement-approval-cell";
import { ProductKindIcon } from "@/components/products/sets/product-set-tree";
import { RequirementStatusCell } from "@/components/requirements/requirement-status-cell";
import { AutoLinkTag } from "./link-requirements-selected-rail";
import type { TLinkableGroupState } from "./use-linkable-requirement-groups";

export const LINK_ROW_GRID =
  "grid grid-cols-[1.125rem_7.75rem_minmax(0,1fr)_5.25rem_5.5rem] items-center gap-x-3.5 pr-5 pl-5";

export type TLinkGroupProduct = {
  id: string;
  name: string;
  shortName?: string | null;
  identifier: string;
  logoProps: TLogoProps | null;
  /** 这一组的来源是产品集 */
  isSet?: boolean;
  /** 所属产品集：同一弹窗里也列出了这个产品集时，本产品挂在它下面 */
  setId?: string | null;
};

const LinkRequirementRow = ({
  row,
  typeName,
  isSelected,
  onToggle,
}: {
  row: TRequirement;
  typeName: string | undefined;
  isSelected: boolean;
  onToggle: (row: TRequirement) => void;
}) => {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={isSelected}
      onClick={() => onToggle(row)}
      className={cn(
        LINK_ROW_GRID,
        "h-14.5 w-full border-b border-subtle text-left transition-colors",
        isSelected ? "bg-accent-primary/5 hover:bg-accent-primary/10" : "hover:bg-layer-transparent-hover"
      )}
    >
      <span className="pointer-events-none flex">
        <Checkbox checked={isSelected} readOnly tabIndex={-1} />
      </span>
      <span className="truncate font-mono text-12 font-semibold tracking-wide text-tertiary" title={row.display_id ?? ""}>
        {row.display_id ?? "—"}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-14 font-medium text-primary" title={row.title}>
          {row.title || "—"}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-12 text-placeholder">
          {row.module_name && (
            <>
              <FolderOpen className="size-3 shrink-0" />
              <span className="truncate">{row.module_name}</span>
            </>
          )}
          {row.module_name && typeName && <span aria-hidden className="size-0.5 shrink-0 rounded-full bg-placeholder" />}
          {typeName && <span className="truncate">{typeName}</span>}
        </span>
      </span>
      <span className="flex min-w-0">
        <RequirementStatusCell status={row.status} />
      </span>
      <span className="flex min-w-0">
        <span
          className={cn(
            "inline-flex h-5 min-w-0 items-center rounded px-1.5 text-11 font-medium whitespace-nowrap",
            REQUIREMENT_APPROVAL_PILL[row.approval_state]
          )}
        >
          <span className="truncate">{t(`requirement_approval.state.${row.approval_state}`)}</span>
        </span>
      </span>
    </button>
  );
};

type TProps = {
  product: TLinkGroupProduct;
  /** 已关联本项目；没关联的产品顶上提示一句，勾了它的需求提交时会把它一并关联进来 */
  isLinked: boolean;
  total: number;
  selectedCount: number;
  /** 表头勾选时正在拉本产品的全部行 */
  isSelecting: boolean;
  state: TLinkableGroupState | undefined;
  selectedIds: ReadonlySet<string>;
  typeNames: ReadonlyMap<string, string>;
  onToggleAll: () => void;
  onToggleRow: (row: TRequirement) => void;
  onLoadMore: () => void;
};

export const LinkRequirementsProductPanel = (props: TProps) => {
  const {
    product,
    isLinked,
    total,
    selectedCount,
    isSelecting,
    state,
    selectedIds,
    typeNames,
    onToggleAll,
    onToggleRow,
    onLoadMore,
  } = props;
  const { t } = useTranslation();
  const isAllSelected = total > 0 && selectedCount >= total;
  const title = product.name || product.identifier;
  const remaining = total - (state?.rows.length ?? 0);
  const isFirstLoad = !state || (state.isLoading && state.rows.length === 0);

  return (
    <section aria-label={title} className="flex min-h-0 min-w-0 flex-col">
      <div className="flex h-13.5 shrink-0 items-center gap-2.5 border-b border-subtle px-5">
        <ProductKindIcon isSet={Boolean(product.isSet)} logoProps={product.logoProps} />
        <span className="truncate text-14 font-semibold text-primary" title={title}>
          {title}
        </span>
        {product.shortName && (
          <span className="max-w-36 shrink-0 truncate text-12 text-secondary" title={product.shortName}>
            {product.shortName}
          </span>
        )}
        {product.identifier && product.identifier !== title && (
          <span className="shrink-0 font-mono text-12 font-medium text-tertiary">{product.identifier}</span>
        )}
        {!isLinked && <AutoLinkTag label={t("project_requirements.linkable.unlinked_tag")} />}
        <span className="ml-auto shrink-0 text-13 text-tertiary tabular-nums">
          {t("project_requirements.linkable.group_count", { count: total })}
        </span>
      </div>
      {!isLinked && (
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-warning-subtle bg-warning-subtle px-5 text-13 text-primary">
          <Link2 className="size-4 shrink-0 text-warning-primary" />
          <span className="truncate">{t("project_requirements.linkable.unlinked_notice", { product: title })}</span>
        </div>
      )}

      <div
        data-modal-wheel-scroll
        className="vertical-scrollbar horizontal-scrollbar scrollbar-sm min-h-0 flex-1 overflow-auto"
      >
        <div className="min-w-[36rem]">
          <div
            className={cn(
              LINK_ROW_GRID,
              "sticky top-0 z-[1] h-9.5 border-b border-subtle bg-layer-1 text-12 font-medium text-tertiary"
            )}
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={isAllSelected ? true : selectedCount > 0 ? "mixed" : false}
              aria-label={t("project_requirements.linkable.select_group", { product: title })}
              title={t("project_requirements.linkable.select_group", { product: title })}
              disabled={isSelecting || total === 0}
              onClick={onToggleAll}
              className="flex disabled:cursor-wait"
            >
              <span className="pointer-events-none flex">
                <Checkbox
                  checked={isAllSelected}
                  indeterminate={!isAllSelected && selectedCount > 0}
                  readOnly
                  tabIndex={-1}
                />
              </span>
            </button>
            <span>{t("requirements.identifier.column")}</span>
            <span>{t("requirement_fields.builtin.title")}</span>
            <span>{t("requirement_fields.builtin.status")}</span>
            <span>{t("requirement_approval.column")}</span>
          </div>

          {state?.rows.map((row) => (
            <LinkRequirementRow
              key={row.id}
              row={row}
              typeName={row.requirement_type_id ? typeNames.get(row.requirement_type_id) : undefined}
              isSelected={selectedIds.has(row.id)}
              onToggle={onToggleRow}
            />
          ))}
          {(isFirstLoad || state?.isLoading) && (
            <Loader className="space-y-1 px-5 py-2">
              {Array.from({ length: isFirstLoad ? 6 : 2 }, (_, index) => (
                <Loader.Item key={index} height="50px" />
              ))}
            </Loader>
          )}
          {state && !state.isLoading && (state.error || state.hasMore) && (
            <div className="flex h-11 items-center border-b border-subtle px-5 text-13">
              {state.error ? (
                <>
                  <span className="text-danger-primary">{t("project_requirements.linkable.load_failed")}</span>
                  <button type="button" onClick={onLoadMore} className="ml-3 font-medium text-accent-primary">
                    {t("retry")}
                  </button>
                </>
              ) : (
                <button type="button" onClick={onLoadMore} className="font-medium text-accent-primary">
                  {t("project_requirements.linkable.load_more", { count: Math.max(remaining, 0) })}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
