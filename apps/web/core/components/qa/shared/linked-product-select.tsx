"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Select } from "antd";
import { PackageOpen } from "lucide-react";
import type { TProductProject } from "@plane/types";
import {
  ProductCompactName,
  ProductIdentifierBadge,
  ProductInfoTooltip,
  ProductInlineIcon,
  ProductOptionRow,
} from "@/components/products/product-display";
import { buildProductSetTree, flattenProductSetTree } from "@/components/products/sets/product-set-tree";
import { useProjectProducts } from "@/hooks/store/use-project-products";

/**
 * 项目里选用例的前提：用例归产品（2026-11），项目只能用「已关联产品」的用例。
 * 这个 hook 拉项目已关联的产品，并维护当前选中的那个（默认首选产品，没有就第一个）。
 */
export const useLinkedProductFilter = (
  workspaceSlug: string | undefined,
  projectId: string | undefined,
  /** 首选产品（如测试计划的产品）：在关联列表里就默认选它，否则退回第一个 */
  preferredProductId?: string | null
) => {
  const { links, isLoading, error } = useProjectProducts({ workspaceSlug, projectId });
  const [productId, setProductId] = useState<string | null>(null);

  useEffect(() => {
    setProductId((prev) => {
      if (prev && links.some((link) => link.product === prev)) return prev;
      if (preferredProductId && links.some((link) => link.product === preferredProductId)) return preferredProductId;
      return links[0]?.product ?? null;
    });
  }, [links, preferredProductId]);

  // 加载失败（如没有读取权限）与「确实没关联产品」要分开提示
  const hasNoLinkedProduct = !isLoading && !error && links.length === 0;

  return { links, isLoading, error, hasNoLinkedProduct, productId, setProductId };
};

type TLinkedProductSelectProps = {
  links: TProductProject[];
  value: string | null;
  onChange: (productId: string) => void;
  className?: string;
};

/** 在项目已关联的产品里切换（小框高辨识回显 + 宽幅自然折行下拉 + 悬停完整卡片） */
export function LinkedProductSelect({ links, value, onChange, className }: TLinkedProductSelectProps) {
  const selectedLink = useMemo(() => links.find((link) => link.product === value) ?? null, [links, value]);
  const options = useMemo(
    () =>
      flattenProductSetTree(
        buildProductSetTree(links, {
          getId: (link) => link.product,
          isSet: (link) => link.product_is_set,
          getSetId: (link) => link.product_set_id,
        })
      ).map(({ item: link, kind }) => ({
        value: link.product,
        label: link.product_identifier ? `${link.product_name}（${link.product_identifier}）` : link.product_name,
        searchText: `${link.product_name} ${link.product_short_name ?? ""} ${link.product_identifier ?? ""} ${link.product_code ?? ""}`,
        link,
        kind,
      })),
    [links]
  );

  return (
    <ProductInfoTooltip
      disabled={!selectedLink}
      products={
        selectedLink
          ? {
              id: selectedLink.product,
              name: selectedLink.product_name,
              shortName: selectedLink.product_short_name,
              identifier: selectedLink.product_identifier,
              isSet: selectedLink.product_is_set,
              logoProps: selectedLink.product_logo_props,
            }
          : []
      }
    >
      <span className="inline-flex min-w-0">
        <Select
          size="small"
          className={className}
          value={value ?? undefined}
          onChange={(next: string) => onChange(next)}
          placeholder="选择产品"
          showSearch
          filterOption={(input, option) =>
            String((option as any)?.searchText ?? option?.label ?? "")
              .toLowerCase()
              .includes(input.trim().toLowerCase())
          }
          popupMatchSelectWidth={false}
          dropdownStyle={{ zIndex: 1200, width: 540, maxWidth: "calc(100vw - 32px)" }}
          options={options}
          labelRender={() =>
            selectedLink ? (
              <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                <ProductInlineIcon
                  isSet={selectedLink.product_is_set}
                  logoProps={selectedLink.product_logo_props}
                  size={12}
                />
                <ProductIdentifierBadge identifier={selectedLink.product_identifier} tone="accent" size="xs" />
                <span className="flex min-w-0 flex-1 overflow-hidden">
                  <ProductCompactName
                    name={selectedLink.product_name}
                    shortName={selectedLink.product_short_name}
                    tailChars={8}
                  />
                </span>
              </span>
            ) : null
          }
          optionRender={(option) => {
            const link = option.data.link as TProductProject;
            return (
              <div className="py-0.5 whitespace-normal">
                <ProductOptionRow
                  name={link.product_name}
                  shortName={link.product_short_name}
                  identifier={link.product_identifier}
                  isSet={link.product_is_set}
                  kind={option.data.kind}
                  logoProps={link.product_logo_props}
                  selected={link.product === value}
                />
              </div>
            );
          }}
        />
      </span>
    </ProductInfoTooltip>
  );
}

/** 关联产品没加载出来（接口报错）时的提示 */
export function LinkedProductLoadError({ message }: { message: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="text-sm text-secondary">项目关联的产品加载失败，暂时选不了用例</div>
      <div className="text-13 text-tertiary">{message}</div>
    </div>
  );
}

/** 项目一个产品都没关联时的空态：用例在产品下，先去关联产品 */
export function NoLinkedProductHint({ workspaceSlug, projectId }: { workspaceSlug: string; projectId: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-layer-1 text-tertiary">
        <PackageOpen className="size-6" />
      </span>
      <div className="text-sm text-secondary">用例在产品下维护，项目需要先关联产品才能选用例</div>
      <Link
        href={`/${workspaceSlug}/projects/${projectId}/products`}
        className="text-13 font-medium text-accent-primary hover:underline"
      >
        去关联产品
      </Link>
    </div>
  );
}
