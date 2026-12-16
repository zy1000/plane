/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { Search } from "lucide-react";
import { cn } from "@plane/utils";
import { useProject } from "@/hooks/store/use-project";
import { type TTimesheetPickerCase, useTimesheetPickerCases } from "@/hooks/store/use-timesheet-picker-cases";
import type { TTimesheetRow } from "@/hooks/store/use-timesheet-page";
import type { TTimesheetCategory } from "@/services/issue/timesheet-category.service";
import { isNearListBottom, PickerCheck, PickerFilterPill, PickerListState, PickerLoadingMore } from "./picker-parts";

export type TPickerProductOption = { id: string; name: string };

type Props = {
  workspaceSlug: string;
  projectId: string;
  category: TTimesheetCategory;
  /** 项目已关联的产品；其中有用例的多于一个时出产品胶囊 */
  products: TPickerProductOption[];
  selectedIds: Set<string>;
  onToggle: (row: TTimesheetRow) => void;
};

/** 「测试」类别的右侧面板：项目用例池，关联了多个产品时可按产品筛选。父组件按项目 key 重挂载。 */
export const TimesheetPickerTestCasePanel = observer(function TimesheetPickerTestCasePanel({
  workspaceSlug,
  projectId,
  category,
  products,
  selectedIds,
  onToggle,
}: Props) {
  const { getProjectById } = useProject();
  const project = getProjectById(projectId);
  const [productId, setProductId] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const { items, productCounts, isLoading, isLoadingMore, error, hasMore, loadMore } = useTimesheetPickerCases({
    workspaceSlug,
    projectId,
    productId,
    query,
    enabled: true,
  });

  // 只列有用例的产品（项目可能关联几十个产品，大多没有用例），多于一个才出胶囊
  const productsWithCases = products.filter(
    (product) => (productCounts[product.id] ?? 0) > 0 || product.id === productId
  );
  const showProductPills = productsWithCases.length > 1;
  const productNameById = new Map(products.map((product) => [product.id, product.name]));
  const allCount = Object.values(productCounts).reduce((sum, n) => sum + n, 0);

  const buildRow = (testCase: TTimesheetPickerCase): TTimesheetRow => ({
    id: `test_case-${testCase.id}`,
    type: "test_case",
    projectId,
    projectName: project?.name,
    categoryId: category.id,
    categoryKey: category.key,
    categoryName: category.name,
    categorySortOrder: category.sort_order,
    testCaseId: testCase.id,
    testCaseName: testCase.name,
    displayName: testCase.name,
  });

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-subtle px-3.5 py-2.5">
        <div className="flex h-7 items-center gap-2 rounded-md border border-subtle bg-layer-1/70 px-2.5 focus-within:border-accent-strong">
          <Search className="size-3.5 shrink-0 text-tertiary" />
          <input
            type="text"
            placeholder="搜索测试用例名称…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
            autoFocus
          />
        </div>
        {showProductPills && (
          <div className="horizontal-scrollbar scrollbar-xs flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <PickerFilterPill
              active={productId === null}
              label="全部关联产品"
              count={allCount}
              onClick={() => setProductId(null)}
            />
            {productsWithCases.map((product) => (
              <PickerFilterPill
                key={product.id}
                active={productId === product.id}
                label={product.name}
                count={productCounts[product.id] ?? 0}
                onClick={() => setProductId(product.id)}
              />
            ))}
          </div>
        )}
      </div>

      <div
        className="vertical-scrollbar scrollbar-sm relative flex-1 overflow-y-auto px-2 py-1.5"
        onScroll={(e) => {
          if (hasMore && isNearListBottom(e.currentTarget)) void loadMore();
        }}
      >
        <PickerListState isLoading={isLoading} error={error} isEmpty={items.length === 0} emptyText="暂无匹配的测试用例" />
        {!error && items.length > 0 && (
          <div className={cn("space-y-0.5", isLoading && "opacity-60")}>
            {items.map((testCase) => {
              const row = buildRow(testCase);
              const checked = selectedIds.has(row.id);
              const productName = testCase.product_id
                ? (productNameById.get(testCase.product_id) ?? testCase.product_name)
                : testCase.product_name;
              return (
                <button
                  key={testCase.id}
                  type="button"
                  onClick={() => onToggle(row)}
                  className={cn(
                    "flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left transition-colors",
                    checked ? "bg-accent-subtle ring-1 ring-accent-subtle ring-inset" : "hover:bg-layer-1"
                  )}
                >
                  <PickerCheck checked={checked} />
                  {testCase.code && (
                    <span className="shrink-0 font-mono text-12 text-tertiary">{testCase.code}</span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-13 text-primary" title={testCase.name}>
                    {testCase.name}
                  </span>
                  {productName && (
                    <span className="max-w-40 shrink-0 truncate rounded-sm bg-layer-1 px-1.5 py-0.5 text-11 text-secondary">
                      {productName}
                    </span>
                  )}
                </button>
              );
            })}
            {isLoadingMore && <PickerLoadingMore />}
          </div>
        )}
      </div>
    </>
  );
});
