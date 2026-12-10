/**
 * 关联需求弹窗右侧的「已选」栏：按产品分组，组可收起、可整组移除，组内逐条移除，一键清空。
 * 还没关联本项目的产品组带「自动关联」—— 提交时服务端会把它们一并关联进来。
 */
import { useState } from "react";
import { ChevronDown, ChevronRight, ListChecks } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { CloseIcon } from "@plane/propel/icons";
import type { TRequirement } from "@plane/types";
import { ProductKindIcon } from "@/components/products/sets/product-set-tree";
import type { TLinkGroupProduct } from "./link-requirements-product-panel";

/** 超过这么多条的组默认收起，免得一个大组把别的组挤到看不见 */
const AUTO_EXPAND_LIMIT = 10;

export const AutoLinkTag = ({ label }: { label?: string }) => {
  const { t } = useTranslation();
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded-[5px] border border-warning-subtle bg-warning-subtle px-1.5 text-11 font-semibold text-warning-primary">
      {label ?? t("project_requirements.linkable.auto_link_tag")}
    </span>
  );
};

export type TSelectedRailGroup = {
  product: TLinkGroupProduct;
  isLinked: boolean;
  rows: TRequirement[];
};

type TProps = {
  groups: TSelectedRailGroup[];
  count: number;
  onRemove: (requirementId: string) => void;
  onRemoveGroup: (productId: string) => void;
  onClear: () => void;
};

export const LinkRequirementsSelectedRail = ({ groups, count, onRemove, onRemoveGroup, onClear }: TProps) => {
  const { t } = useTranslation();
  /** 手动点过展开 / 收起的组：与默认状态相反 */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set());
  const isExpanded = (group: TSelectedRailGroup) =>
    group.rows.length <= AUTO_EXPAND_LIMIT !== toggled.has(group.product.id);
  const toggle = (productId: string) =>
    setToggled((current) => {
      const next = new Set(current);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });

  return (
    <aside className="flex min-h-0 flex-col border-subtle bg-surface-2 max-lg:border-t lg:border-l">
      <div className="flex h-16 shrink-0 items-center gap-2 border-b border-subtle pr-4 pl-5">
        <span className="text-14 font-semibold text-primary">{t("project_requirements.linkable.selected_panel")}</span>
        <span
          className={
            count > 0
              ? "inline-flex h-5.5 min-w-5.5 items-center justify-center rounded-full bg-accent-primary px-1.5 text-12 font-semibold text-on-color tabular-nums"
              : "inline-flex h-5.5 min-w-5.5 items-center justify-center rounded-full bg-layer-3 px-1.5 text-12 font-semibold text-tertiary tabular-nums"
          }
        >
          {count}
        </span>
        {count > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="ml-auto text-13 font-medium text-accent-primary hover:text-accent-secondary"
          >
            {t("project_requirements.linkable.clear")}
          </button>
        )}
      </div>

      <div data-modal-wheel-scroll className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto py-1.5">
        {count === 0 ? (
          <div className="flex h-full min-h-40 flex-col items-center justify-center px-6 pb-10 text-center">
            <span className="grid size-11 place-items-center rounded-xl border border-subtle bg-surface-1 text-placeholder">
              <ListChecks className="size-5" />
            </span>
            <p className="mt-3.5 text-14 font-medium text-secondary">{t("project_requirements.linkable.selected_empty")}</p>
            <p className="mt-1.5 text-13 leading-5 text-tertiary">
              {t("project_requirements.linkable.selected_empty_hint")}
            </p>
          </div>
        ) : (
          groups.map((group) => {
            const { product, isLinked, rows } = group;
            const name = product.name || product.identifier;
            const expanded = isExpanded(group);
            return (
              <section key={product.id}>
                <div className="flex h-10 items-center gap-1 pr-2.5 pl-3">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => toggle(product.id)}
                    title={name}
                    className="flex h-full min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {expanded ? (
                      <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-tertiary" />
                    )}
                    <ProductKindIcon isSet={Boolean(product.isSet)} logoProps={product.logoProps} size="sm" />
                    <span className="min-w-0 truncate text-13 font-semibold text-primary">{name}</span>
                    {product.shortName && (
                      <span className="max-w-24 shrink-0 truncate text-11 text-tertiary" title={product.shortName}>
                        {product.shortName}
                      </span>
                    )}
                    {!isLinked && <AutoLinkTag />}
                    <span className="ml-auto shrink-0 pl-1 text-12 text-tertiary tabular-nums">{rows.length}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={t("project_requirements.linkable.remove_group", { product: name })}
                    title={t("project_requirements.linkable.remove_group", { product: name })}
                    onClick={() => onRemoveGroup(product.id)}
                    className="grid size-6 shrink-0 place-items-center rounded-md text-placeholder hover:bg-layer-transparent-hover hover:text-primary"
                  >
                    <CloseIcon className="size-3.5" />
                  </button>
                </div>
                {expanded &&
                  rows.map((row) => (
                    <div key={row.id} className="flex h-8.5 items-center gap-2 pr-2.5 pl-9">
                      <span
                        className="w-[5.5rem] shrink-0 truncate font-mono text-11 font-medium text-tertiary"
                        title={row.display_id ?? ""}
                      >
                        {row.display_id}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-13 text-primary" title={row.title}>
                        {row.title || "—"}
                      </span>
                      <button
                        type="button"
                        aria-label={t("project_requirements.linkable.remove", { title: row.title })}
                        onClick={() => onRemove(row.id)}
                        className="grid size-6 shrink-0 place-items-center rounded-md text-placeholder hover:bg-layer-transparent-hover hover:text-primary"
                      >
                        <CloseIcon className="size-3" />
                      </button>
                    </div>
                  ))}
              </section>
            );
          })
        )}
      </div>
    </aside>
  );
};
