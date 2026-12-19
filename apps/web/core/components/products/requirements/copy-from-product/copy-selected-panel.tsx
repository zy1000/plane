"use client";

import React from "react";
import { useTranslation } from "@plane/i18n";
import type { TRequirement } from "@plane/types";
import { ProductIdentifierBadge } from "@/components/products/product-display";
import type { TCopySelectedGroup } from "@/hooks/store/use-requirement-copy";

type TCopySelectedPanelProps = {
  totalCount: number;
  groups: TCopySelectedGroup[];
  rowCacheByProduct: Map<string, Map<string, TRequirement>>;
  typeNameById: Map<string, string>;
  isLoadingRows: boolean;
  onRemoveItems: (productId: string, ids: string[]) => void;
  onClear: () => void;
  onBack: () => void;
};

export const CopySelectedPanel: React.FC<TCopySelectedPanelProps> = ({
  totalCount,
  groups,
  rowCacheByProduct,
  typeNameById,
  isLoadingRows,
  onRemoveItems,
  onClear,
  onBack,
}) => {
  const { t } = useTranslation();

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-1">
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-subtle px-5">
        <span className="truncate text-15 font-semibold text-primary">
          {t("requirement_copy.selected_title", { count: totalCount })}
        </span>
        <div className="flex shrink-0 items-center gap-3.5">
          <button
            type="button"
            onClick={onClear}
            className="shrink-0 text-13 whitespace-nowrap text-secondary transition-colors hover:text-danger-primary"
          >
            {t("requirement_copy.clear")}
          </button>
          <button
            type="button"
            onClick={onBack}
            className="shrink-0 text-13 font-medium whitespace-nowrap text-accent-primary hover:underline"
          >
            {t("requirement_copy.continue_picking")}
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-3.5">
        {groups.length === 0 ? (
          <div className="grid h-full min-h-[240px] place-items-center text-13 text-tertiary">
            {t("requirement_copy.selected_empty")}
          </div>
        ) : (
          groups.map((group) => {
            const productRows = rowCacheByProduct.get(group.product.id);
            return (
              <div
                key={group.key}
                className="shrink-0 overflow-hidden rounded-lg border border-subtle bg-surface-1"
              >
                <div className="flex h-9 items-center justify-between gap-3 border-b border-subtle bg-surface-2 px-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <ProductIdentifierBadge identifier={group.product.identifier} size="xs" />
                    <span className="truncate text-13 font-medium text-primary" title={group.modulePathLabel}>
                      {group.modulePathLabel}
                    </span>
                    <span className="shrink-0 text-12 whitespace-nowrap text-tertiary tabular-nums">
                      {group.itemIds.length} {t("requirement_copy.selected_suffix")}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveItems(group.product.id, group.itemIds)}
                    className="shrink-0 rounded px-1.5 py-0.5 text-12 whitespace-nowrap text-tertiary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
                  >
                    {t("requirement_copy.remove_group")}
                  </button>
                </div>

                <div>
                  {group.itemIds.map((itemId) => {
                    const row = productRows?.get(itemId);
                    const typeName =
                      row?.requirement_type_id ? (typeNameById.get(row.requirement_type_id) ?? "—") : "—";
                    return (
                      <div
                        key={itemId}
                        className="grid h-[44px] grid-cols-[92px_minmax(0,1fr)_72px_48px] items-center gap-x-3.5 border-b border-subtle px-3.5 last:border-b-0"
                      >
                        <span className="truncate font-mono text-12 text-tertiary tabular-nums">
                          {row ? row.display_id : isLoadingRows ? "…" : itemId.slice(0, 8)}
                        </span>
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-13 text-primary" title={row?.title}>
                            {row ? row.title || "—" : isLoadingRows ? "…" : "—"}
                          </span>
                          {row?.parent_id && (
                            <span className="inline-flex h-[18px] shrink-0 items-center rounded bg-layer-1 px-1.5 text-11 font-medium text-tertiary">
                              {t("requirement_copy.tag_sub_requirement")}
                            </span>
                          )}
                          {row?.is_reference && (
                            <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-subtle bg-layer-1 px-1.5 text-11 font-medium text-secondary">
                              {t("requirement_copy.tag_reference")}
                            </span>
                          )}
                        </span>
                        <span className="truncate text-12 text-tertiary">{typeName}</span>
                        <button
                          type="button"
                          onClick={() => onRemoveItems(group.product.id, [itemId])}
                          className="justify-self-end rounded px-1.5 py-0.5 text-12 whitespace-nowrap text-tertiary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
                        >
                          {t("requirement_copy.remove")}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
