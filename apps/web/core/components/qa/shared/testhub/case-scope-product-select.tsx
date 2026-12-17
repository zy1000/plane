"use client";

import { useMemo } from "react";
import { Select } from "antd";
import {
  ProductCompactName,
  ProductIdentifierBadge,
  ProductInfoTooltip,
  ProductInlineIcon,
  ProductOptionRow,
} from "@/components/products/product-display";
import type { TCaseScopeProductOption } from "./use-case-scope-target";

type TProps = {
  value?: string;
  options: TCaseScopeProductOption[];
  onChange: (nextProductId: string) => void;
  placeholder?: string;
  className?: string;
};

/** 新建用例 / 从模板导入弹窗里的目标产品选择框：小框高辨识回显 + 520px 宽幅折行浮层 + 悬停完整卡片 */
export function CaseScopeProductSelect({
  value,
  options,
  onChange,
  placeholder = "请选择所属产品",
  className = "w-full",
}: TProps) {
  const selected = useMemo(() => options.find((opt) => opt.value === value) ?? null, [options, value]);
  const shownSetIds = useMemo(
    () => new Set(options.filter((opt) => opt.isSet).map((opt) => opt.value)),
    [options]
  );

  return (
    <ProductInfoTooltip
      disabled={!selected}
      products={
        selected
          ? {
              id: selected.value,
              name: selected.name,
              shortName: selected.shortName,
              identifier: selected.identifier,
              isSet: selected.isSet,
            }
          : []
      }
    >
      <div className="w-full min-w-0">
        <Select
          placeholder={placeholder}
          value={value}
          options={options}
          onChange={onChange}
          popupMatchSelectWidth={false}
          dropdownStyle={{ zIndex: 1200, width: 520, maxWidth: "calc(100vw - 32px)" }}
          showSearch
          filterOption={(input, option) =>
            String((option as any)?.searchText ?? option?.label ?? "")
              .toLowerCase()
              .includes(input.trim().toLowerCase())
          }
          className={className}
          labelRender={() =>
            selected ? (
              <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                <ProductInlineIcon isSet={selected.isSet} size={13} />
                <ProductIdentifierBadge identifier={selected.identifier} tone="accent" size="xs" />
                <span className="flex min-w-0 flex-1 overflow-hidden">
                  <ProductCompactName name={selected.name} shortName={selected.shortName} tailChars={8} />
                </span>
              </span>
            ) : null
          }
          optionRender={(option) => {
            const data = option.data as TCaseScopeProductOption;
            const isChild = Boolean(data.parentSetId && shownSetIds.has(data.parentSetId));
            return (
              <div className="py-0.5 whitespace-normal">
                <ProductOptionRow
                  name={data.name}
                  shortName={data.shortName}
                  identifier={data.identifier}
                  isSet={data.isSet}
                  kind={data.isSet ? "set" : isChild ? "child" : "standalone"}
                  selected={data.value === value}
                  trailing={
                    data.unavailableReason ? (
                      <span className="rounded bg-layer-1 px-1.5 py-px text-11 text-tertiary">
                        {data.unavailableReason}
                      </span>
                    ) : null
                  }
                />
              </div>
            );
          }}
        />
      </div>
    </ProductInfoTooltip>
  );
}
