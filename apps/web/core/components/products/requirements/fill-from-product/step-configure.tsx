"use client";

import React, { useMemo } from "react";
import { ChevronDown, CircleAlert } from "lucide-react";
import type { TRequirementTypeSchema } from "@plane/types";
import { Checkbox, CustomSearchSelect, Loader } from "@plane/ui";
import { ProductCompactName, ProductIdentifierBadge } from "@/components/products/product-display";
import type {
  TFillAvailableProduct,
  TFillMatchKeyOption,
  TFillRootAttrRow,
  TFillSubformGroup,
  TSubformConfigState,
} from "@/hooks/store/use-requirement-fill";
import type { TRequirementFillOverwriteMode } from "@/services/requirement-fill.service";
import { FillSegmentedControl } from "./fill-segmented-control";

type TStepConfigureProps = {
  isLoadingCandidates: boolean;
  hasAnyCandidateProducts: boolean;
  error: string | null;
  targetRequirementTypes: TRequirementTypeSchema[];
  availableProducts: TFillAvailableProduct[];
  selectedSourceProduct: TFillAvailableProduct | undefined;

  sourceProductId: string;
  targetTypeId: string;
  matchKey: string;
  overwriteMode: TRequirementFillOverwriteMode;

  matchKeyOptions: TFillMatchKeyOption[];
  targetRootRows: TFillRootAttrRow[];
  targetSubforms: TFillSubformGroup[];

  selectedRoots: Record<string, boolean>;
  rootMapping: Record<string, string>;
  subformConfigs: Record<string, TSubformConfigState>;
  attrSelectionCounts: { total: number; selected: number };

  onSourceProductChange: (productId: string) => void;
  onTargetTypeChange: (typeId: string) => void;
  onMatchKeyChange: (key: string) => void;
  onOverwriteModeChange: (mode: TRequirementFillOverwriteMode) => void;

  onToggleRootAttr: (key: string, checked: boolean) => void;
  onToggleAllRoots: (checked: boolean) => void;
  onUpdateSubformKey: (targetFormId: string, targetKeyId: string) => void;
  onToggleSubformChild: (targetFormId: string, childId: string, checked: boolean) => void;
  onToggleSubformAllChildren: (targetFormId: string, checked: boolean) => void;
  onSetAllFields: (checked: boolean) => void;
};

const SELECT_CLASS =
  "h-9 w-full appearance-none rounded-[7px] border border-subtle-1 bg-surface-1 pr-7 pl-2.5 text-13 text-primary outline-none transition-colors hover:border-strong focus:border-accent-strong disabled:cursor-not-allowed disabled:bg-layer-1 disabled:text-disabled";

const MINI_SELECT_CLASS =
  "h-[26px] appearance-none rounded-[5px] border border-subtle-1 bg-surface-1 pr-5 pl-2 text-12 font-medium text-primary outline-none transition-colors hover:border-strong focus:border-accent-strong";

const OVERWRITE_OPTIONS: { value: TRequirementFillOverwriteMode; label: string }[] = [
  { value: "only_empty", label: "仅填充空白项" },
  { value: "non_empty", label: "覆盖已有值" },
];

export function RequirementFillStepConfigure({
  isLoadingCandidates,
  hasAnyCandidateProducts,
  error,
  targetRequirementTypes,
  availableProducts,
  selectedSourceProduct,
  sourceProductId,
  targetTypeId,
  matchKey,
  overwriteMode,
  matchKeyOptions,
  targetRootRows,
  targetSubforms,
  selectedRoots,
  rootMapping,
  subformConfigs,
  attrSelectionCounts,
  onSourceProductChange,
  onTargetTypeChange,
  onMatchKeyChange,
  onOverwriteModeChange,
  onToggleRootAttr,
  onToggleAllRoots,
  onUpdateSubformKey,
  onToggleSubformChild,
  onToggleSubformAllChildren,
  onSetAllFields,
}: TStepConfigureProps) {
  const productOptions = useMemo(
    () =>
      availableProducts.map((item) => ({
        value: item.id,
        query: `${item.identifier} ${item.short_name ?? ""} ${item.name}`,
        content: (
          <span className="flex w-full min-w-0 items-center gap-2 text-13">
            <ProductIdentifierBadge identifier={item.identifier} size="xs" />
            <span className="min-w-0 flex-1 truncate text-primary">
              {item.short_name?.trim() || item.name}
            </span>
            {item.is_set && (
              <span className="shrink-0 rounded bg-layer-1 px-1.5 py-px text-11 font-medium text-secondary">
                产品集
              </span>
            )}
            <span className="shrink-0 text-12 text-tertiary tabular-nums">{item.matchedTypeCount} 条</span>
          </span>
        ),
      })),
    [availableProducts]
  );

  if (isLoadingCandidates) {
    return (
      <div className="flex flex-col gap-3.5 py-6">
        <Loader className="space-y-3.5">
          <Loader.Item height="36px" />
          <Loader.Item height="210px" />
          <Loader.Item height="36px" />
        </Loader>
      </div>
    );
  }

  if (!hasAnyCandidateProducts) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-subtle bg-surface-2 px-6 py-14">
        <p className="text-14 font-semibold text-primary">暂无可用的来源产品</p>
        <p className="mt-1 text-13 text-secondary">当前工作区内没有其他包含需求且您有查看权限的产品或产品集。</p>
      </div>
    );
  }

  const connectableRoots = targetRootRows.filter((r) => Boolean(rootMapping[r.key]));
  const selectedRootCount = connectableRoots.filter((r) => Boolean(selectedRoots[r.key])).length;
  const allRootsChecked = connectableRoots.length > 0 && selectedRootCount === connectableRoots.length;
  const someRootsChecked = selectedRootCount > 0 && selectedRootCount < connectableRoots.length;

  const productTrigger = selectedSourceProduct ? (
    <span className="flex h-9 w-full min-w-0 items-center gap-2 px-2.5 text-13">
      <ProductIdentifierBadge identifier={selectedSourceProduct.identifier} size="xs" />
      <span className="min-w-0 flex-1 overflow-hidden text-left font-medium text-primary">
        <ProductCompactName
          name={selectedSourceProduct.name}
          shortName={selectedSourceProduct.short_name}
          tailChars={8}
        />
      </span>
      <span className="shrink-0 text-12 text-tertiary tabular-nums">
        {selectedSourceProduct.matchedTypeCount} 条
      </span>
      <ChevronDown className="size-3.5 shrink-0 text-placeholder" />
    </span>
  ) : (
    <span className="flex h-9 w-full min-w-0 items-center justify-between px-2.5 text-13 text-placeholder">
      <span className="truncate">
        {availableProducts.length === 0 ? "其他产品暂无此类型需求" : "请选择来源产品"}
      </span>
      <ChevronDown className="size-3.5 shrink-0 text-placeholder" />
    </span>
  );

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <div className="flex items-start gap-2 rounded-md border border-danger-subtle bg-danger-subtle px-3 py-2 text-13 text-danger-primary">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* 第一排：来源产品 + 需求类型 */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[1.5fr_1fr]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-13 font-medium text-primary">
            来源产品
            <span className="ml-0.5 text-danger-primary">*</span>
          </span>
          <CustomSearchSelect
            value={sourceProductId}
            onChange={(next: string) => onSourceProductChange(next)}
            options={productOptions}
            customButton={productTrigger}
            customButtonClassName={`w-full rounded-[7px] border border-subtle-1 bg-surface-1 transition-colors ${
              availableProducts.length === 0 ? "opacity-60" : "hover:border-strong"
            }`}
            className="w-full"
            optionsClassName="z-50"
            placement="bottom-start"
            maxHeight="lg"
            disabled={availableProducts.length === 0}
            noResultsMessage="未找到匹配的产品"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label className="text-13 font-medium text-primary" htmlFor="fill-target-type">
            需求类型
            <span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <div className="relative">
            <select
              id="fill-target-type"
              className={SELECT_CLASS}
              value={targetTypeId}
              onChange={(e) => onTargetTypeChange(e.target.value)}
            >
              {targetRequirementTypes.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-placeholder" />
          </div>
        </div>
      </div>

      {/* 第二排：要填充的字段（清爽分组勾选卡片） */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-13 font-medium text-primary">
              要填充的字段
              <span className="ml-0.5 text-danger-primary">*</span>
            </span>
            <span className="rounded-full bg-layer-1 px-2 py-0.5 text-12 text-secondary tabular-nums">
              已选 {attrSelectionCounts.selected} / {attrSelectionCounts.total}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={attrSelectionCounts.total === 0}
              onClick={() => onSetAllFields(true)}
              className="text-12 font-medium text-accent-primary hover:underline disabled:cursor-not-allowed disabled:text-disabled disabled:no-underline"
            >
              全选
            </button>
            <button
              type="button"
              disabled={attrSelectionCounts.selected === 0}
              onClick={() => onSetAllFields(false)}
              className="text-12 font-medium text-secondary hover:text-primary hover:underline disabled:cursor-not-allowed disabled:text-disabled disabled:no-underline"
            >
              清空
            </button>
          </div>
        </div>

        <div className="max-h-[340px] divide-y divide-subtle overflow-y-auto rounded-lg border border-subtle-1 bg-surface-1">
          {/* 基础字段组 */}
          <div>
            <div className="flex min-h-9 items-center justify-between border-b border-subtle bg-surface-2 px-3.5 py-1.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-12 font-semibold text-secondary select-none">
                <Checkbox
                  checked={allRootsChecked}
                  indeterminate={someRootsChecked}
                  disabled={connectableRoots.length === 0}
                  onChange={() => onToggleAllRoots(!allRootsChecked)}
                  aria-label="基础字段"
                />
                <span>基础字段</span>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-x-1.5 gap-y-0.5 p-2 sm:grid-cols-3">
              {targetRootRows.map((row) => {
                const canCheck = Boolean(rootMapping[row.key]);
                const isChecked = Boolean(selectedRoots[row.key]) && canCheck;
                return (
                  <label
                    key={row.key}
                    className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-13 select-none ${
                      !canCheck
                        ? "cursor-not-allowed text-placeholder"
                        : isChecked
                          ? "cursor-pointer text-primary hover:bg-surface-2"
                          : "cursor-pointer text-secondary hover:bg-surface-2"
                    }`}
                  >
                    <Checkbox
                      checked={isChecked}
                      disabled={!canCheck}
                      onChange={() => onToggleRootAttr(row.key, !isChecked)}
                      aria-label={row.name}
                    />
                    <span className="truncate" title={row.name}>
                      {row.name}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* 各个表格子表单分组 */}
          {targetSubforms.map((tf) => {
            const cfg = subformConfigs[tf.formId];
            const hasSourceForm = Boolean(cfg?.sourceFormId) && tf.keyCandidates.length > 0;
            const fillableChildren = tf.children.filter(
              (c) => c.id !== cfg?.targetKeyId && Boolean(cfg?.childMapping[c.id])
            );
            const checkedChildCount = fillableChildren.filter((c) => Boolean(cfg?.selectedChildren[c.id])).length;
            const allChildChecked =
              hasSourceForm && fillableChildren.length > 0 && checkedChildCount === fillableChildren.length;
            const someChildChecked =
              hasSourceForm && checkedChildCount > 0 && checkedChildCount < fillableChildren.length;

            return (
              <div key={tf.formId}>
                <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 border-b border-subtle bg-surface-2 px-3.5 py-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-12 font-semibold text-secondary select-none">
                    <Checkbox
                      checked={allChildChecked}
                      indeterminate={someChildChecked}
                      disabled={!hasSourceForm || fillableChildren.length === 0}
                      onChange={() => onToggleSubformAllChildren(tf.formId, !allChildChecked)}
                      aria-label={tf.formName}
                    />
                    <span>{tf.formName}</span>
                  </label>

                  {hasSourceForm ? (
                    <div className="inline-flex items-center gap-1.5 text-12 text-secondary">
                      <span>按相同</span>
                      <div className="relative">
                        <select
                          aria-label={`${tf.formName}行匹配列`}
                          className={MINI_SELECT_CLASS}
                          value={cfg?.targetKeyId ?? ""}
                          onChange={(e) => onUpdateSubformKey(tf.formId, e.target.value)}
                        >
                          {tf.keyCandidates.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.name}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="pointer-events-none absolute top-1/2 right-1.5 size-3 -translate-y-1/2 text-placeholder" />
                      </div>
                      <span>匹配行</span>
                    </div>
                  ) : (
                    <span className="text-12 text-tertiary">来源无对应表格</span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-x-1.5 gap-y-0.5 p-2 sm:grid-cols-3">
                  {tf.children.map((child) => {
                    const isMatchKey = hasSourceForm && child.id === cfg?.targetKeyId;
                    if (isMatchKey) {
                      return (
                        <div
                          key={child.id}
                          className="flex min-w-0 cursor-not-allowed items-center gap-2 rounded-md px-2 py-1.5 text-13 text-placeholder select-none"
                        >
                          <Checkbox checked={false} disabled onChange={() => undefined} aria-label={child.name} />
                          <span className="truncate" title={child.name}>
                            {child.name}
                          </span>
                          <span className="shrink-0 rounded bg-layer-1 px-1.5 py-px text-11 text-tertiary">
                            匹配列
                          </span>
                        </div>
                      );
                    }

                    const canCheckChild = hasSourceForm && Boolean(cfg?.childMapping[child.id]);
                    const isChildChecked = Boolean(cfg?.selectedChildren[child.id]) && canCheckChild;

                    return (
                      <label
                        key={child.id}
                        className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-13 select-none ${
                          !canCheckChild
                            ? "cursor-not-allowed text-placeholder"
                            : isChildChecked
                              ? "cursor-pointer text-primary hover:bg-surface-2"
                              : "cursor-pointer text-secondary hover:bg-surface-2"
                        }`}
                      >
                        <Checkbox
                          checked={isChildChecked}
                          disabled={!canCheckChild}
                          onChange={() => onToggleSubformChild(tf.formId, child.id, !isChildChecked)}
                          aria-label={child.name}
                        />
                        <span className="truncate" title={child.name}>
                          {child.name}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 第三排：需求匹配依据 + 已有值处理 */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[1fr_1.15fr]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label className="text-13 font-medium text-primary" htmlFor="fill-match-key">
            需求匹配依据
            <span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <div className="relative">
            <select
              id="fill-match-key"
              className={SELECT_CLASS}
              value={matchKey}
              onChange={(e) => onMatchKeyChange(e.target.value)}
            >
              {matchKeyOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  按相同「{opt.name}」匹配
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-placeholder" />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-13 font-medium text-primary">已有值处理</span>
          <FillSegmentedControl
            fullWidth
            size="md"
            value={overwriteMode}
            options={OVERWRITE_OPTIONS}
            onChange={onOverwriteModeChange}
          />
        </div>
      </div>
    </div>
  );
}
