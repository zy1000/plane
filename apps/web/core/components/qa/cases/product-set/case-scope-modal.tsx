"use client";

import { useEffect, useState } from "react";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { CaseProductScopeService } from "@/services/qa/case-product-scope.service";
import type { TCaseScopeProduct } from "@/services/qa/case-product-scope.service";

const scopeService = new CaseProductScopeService();

export type TScopeCaseTarget = { id: string; code?: string; name: string };

type TProps = {
  workspaceSlug: string;
  productSetId: string;
  /** 要改使用范围的用例；null = 关着 */
  target: TScopeCaseTarget | null;
  handleClose: () => void;
  /** 保存成功后把新的使用范围回写到列表那一行 */
  onSaved: (caseId: string, productIds: string[]) => void;
};

/**
 * 产品集用例的「使用范围」：勾选集内哪些产品用这条用例。
 * 已把这条用例转为自有的产品不能再勾（要先删掉自有那条）。
 */
export function CaseScopeModal({ workspaceSlug, productSetId, target, handleClose, onSaved }: TProps) {
  const caseId = target?.id;
  const [products, setProducts] = useState<TCaseScopeProduct[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!caseId) return;
    let cancelled = false;
    setProducts(null);
    scopeService
      .getCaseScope(workspaceSlug, productSetId, caseId)
      .then((response) => {
        if (cancelled) return;
        setProducts(response.products);
        setSelectedIds(response.products.filter((product) => product.in_scope).map((product) => product.id));
      })
      .catch(() => {
        if (!cancelled) setProducts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [caseId, productSetId, workspaceSlug]);

  const toggle = (productId: string) =>
    setSelectedIds((current) =>
      current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]
    );

  const handleSubmit = async () => {
    if (!caseId) return;
    setIsSubmitting(true);
    try {
      const response = await scopeService.setCaseScope(workspaceSlug, productSetId, caseId, selectedIds);
      onSaved(caseId, response.scope_product_ids ?? selectedIds);
      handleClose();
    } catch (requestError) {
      const error = requestError as { code?: string; error?: string } | null;
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "保存失败",
        message:
          error?.code === "SCOPE_PRODUCT_CONVERTED"
            ? "有产品已把这条用例转为自有，删除自有的那条后才能重新加入使用范围。"
            : (error?.error ?? "请稍后重试"),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore
      isOpen={Boolean(target)}
      handleClose={() => !isSubmitting && handleClose()}
      position={EModalPosition.TOP}
      width={EModalWidth.LG}
    >
      <div className="flex max-h-[min(80vh,36rem)] min-h-0 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-subtle px-5">
          <h2 className="text-16 font-semibold text-primary">使用范围</h2>
          {products && products.length > 0 && (
            <span className="text-13 text-tertiary">
              已选 {selectedIds.length} / {products.length}
            </span>
          )}
          <button
            type="button"
            onClick={handleClose}
            className="ml-auto grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            aria-label="关闭"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        {target && (
          <p className="shrink-0 truncate px-5 pt-3 text-13 text-secondary">
            {target.code && <span className="mr-2 text-tertiary tabular-nums">{target.code}</span>}
            {target.name}
          </p>
        )}
        <div className="vertical-scrollbar scrollbar-sm min-h-24 flex-1 overflow-y-auto p-2">
          {products === null ? (
            <Loader className="space-y-2 p-2">
              {Array.from({ length: 3 }, (_, index) => (
                <Loader.Item key={index} height="36px" />
              ))}
            </Loader>
          ) : products.length === 0 ? (
            <p className="py-10 text-center text-13 text-tertiary">产品集里还没有产品</p>
          ) : (
            products.map((product) => {
              const isConverted = Boolean(product.converted_code);
              return (
                <label
                  key={product.id}
                  className={cn(
                    "flex h-11 items-center gap-2.5 rounded-lg px-3 text-13",
                    isConverted ? "cursor-not-allowed" : "cursor-pointer hover:bg-layer-transparent-hover"
                  )}
                >
                  <Checkbox
                    checked={selectedIds.includes(product.id)}
                    disabled={isConverted}
                    onChange={() => toggle(product.id)}
                  />
                  <span
                    className={cn("shrink-0 font-medium tabular-nums", isConverted ? "text-tertiary" : "text-primary")}
                  >
                    {product.identifier}
                  </span>
                  <span className={cn("min-w-0 flex-1 truncate", isConverted ? "text-tertiary" : "text-secondary")} title={product.name}>
                    {product.name}
                  </span>
                  {product.short_name && (
                    <span className="max-w-[35%] shrink-0 truncate text-12 text-tertiary" title={product.short_name}>
                      {product.short_name}
                    </span>
                  )}
                  {isConverted && (
                    <span className="inline-flex h-[22px] shrink-0 items-center rounded-md bg-layer-1 px-2 text-12 text-secondary tabular-nums">
                      已转为自有 {product.converted_code}
                    </span>
                  )}
                </label>
              );
            })
          )}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-subtle px-5 py-3.5">
          <Button variant="secondary" size="lg" type="button" onClick={handleClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button
            variant="primary"
            size="lg"
            type="button"
            loading={isSubmitting}
            disabled={products === null || products.length === 0}
            onClick={() => void handleSubmit()}
          >
            确定
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
