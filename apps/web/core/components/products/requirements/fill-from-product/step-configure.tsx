"use client";

import React from "react";
import { CircleAlert } from "lucide-react";
import type { TRequirementTypeSchema } from "@plane/types";
import { Checkbox, Loader } from "@plane/ui";
import type {
  TFillMatchKeyOption,
  TFillRootAttrRow,
  TFillSubformGroup,
  TSubformConfigState,
} from "@/hooks/store/use-requirement-fill";
import type {
  TFillCandidateProduct,
  TRequirementFillExtraSubformMode,
  TRequirementFillOverwriteMode,
} from "@/services/requirement-fill.service";
import { FillSegmentedControl } from "./fill-segmented-control";

type TStepConfigureProps = {
  isLoadingCandidates: boolean;
  error: string | null;
  targetProductLabel: string;
  targetRequirementTypes: TRequirementTypeSchema[];
  candidateProducts: TFillCandidateProduct[];
  selectedSourceProduct: TFillCandidateProduct | undefined;

  sourceProductId: string;
  targetTypeId: string;
  sourceTypeId: string;
  targetMatchKey: string;
  sourceMatchKey: string;
  overwriteMode: TRequirementFillOverwriteMode;
  extraSubformRows: TRequirementFillExtraSubformMode;

  targetMatchKeyOptions: TFillMatchKeyOption[];
  sourceMatchKeyOptions: TFillMatchKeyOption[];
  targetRootRows: TFillRootAttrRow[];
  sourceRootRows: TFillRootAttrRow[];
  targetSubforms: TFillSubformGroup[];
  sourceSubforms: TFillSubformGroup[];

  selectedRoots: Record<string, boolean>;
  rootMapping: Record<string, string>;
  subformConfigs: Record<string, TSubformConfigState>;
  attrSelectionCounts: { total: number; selected: number };

  onSourceProductChange: (productId: string) => void;
  onTargetTypeChange: (typeId: string) => void;
  onSourceTypeChange: (typeId: string) => void;
  onTargetMatchKeyChange: (key: string) => void;
  onSourceMatchKeyChange: (key: string) => void;
  onOverwriteModeChange: (mode: TRequirementFillOverwriteMode) => void;
  onExtraSubformRowsChange: (mode: TRequirementFillExtraSubformMode) => void;

  onToggleRootAttr: (key: string, checked: boolean) => void;
  onChangeRootMapping: (targetKey: string, sourceKey: string) => void;
  onUpdateSubformSourceForm: (targetFormId: string, sourceFormId: string) => void;
  onUpdateSubformTargetKey: (targetFormId: string, targetKeyId: string) => void;
  onUpdateSubformSourceKey: (targetFormId: string, sourceKeyId: string) => void;
  onToggleSubformChild: (targetFormId: string, childId: string, checked: boolean) => void;
  onToggleSubformAllChildren: (targetFormId: string, checked: boolean) => void;
  onChangeSubformChildMapping: (targetFormId: string, targetChildId: string, sourceChildId: string) => void;
  onApplyAttrPreset: (preset: "non_library" | "all" | "none") => void;
};

const SELECT_CLASS =
  "h-[34px] w-full rounded-md border border-subtle-1 bg-surface-1 px-2.5 text-13 text-primary outline-none transition-colors focus:border-accent-strong disabled:cursor-not-allowed disabled:bg-layer-1 disabled:text-disabled";

const COMPACT_SELECT_CLASS =
  "h-7 w-full rounded-md border border-subtle-1 bg-surface-1 px-2 text-12 text-primary outline-none transition-colors focus:border-accent-strong disabled:cursor-not-allowed disabled:bg-layer-1 disabled:text-disabled";

const OVERWRITE_OPTIONS: { value: TRequirementFillOverwriteMode; label: string }[] = [
  { value: "non_empty", label: "来源非空时覆盖" },
  { value: "only_empty", label: "仅填充目标空值" },
  { value: "full", label: "完全按来源覆盖" },
];

const EXTRA_SUBFORM_OPTIONS: { value: TRequirementFillExtraSubformMode; label: string }[] = [
  { value: "ignore", label: "忽略未匹配行" },
  { value: "append", label: "追加至目标子表单" },
];

export function RequirementFillStepConfigure({
  isLoadingCandidates,
  error,
  targetProductLabel,
  targetRequirementTypes,
  candidateProducts,
  selectedSourceProduct,
  sourceProductId,
  targetTypeId,
  sourceTypeId,
  targetMatchKey,
  sourceMatchKey,
  overwriteMode,
  extraSubformRows,
  targetMatchKeyOptions,
  sourceMatchKeyOptions,
  targetRootRows,
  sourceRootRows,
  targetSubforms,
  sourceSubforms,
  selectedRoots,
  rootMapping,
  subformConfigs,
  attrSelectionCounts,
  onSourceProductChange,
  onTargetTypeChange,
  onSourceTypeChange,
  onTargetMatchKeyChange,
  onSourceMatchKeyChange,
  onOverwriteModeChange,
  onExtraSubformRowsChange,
  onToggleRootAttr,
  onChangeRootMapping,
  onUpdateSubformSourceForm,
  onUpdateSubformTargetKey,
  onUpdateSubformSourceKey,
  onToggleSubformChild,
  onToggleSubformAllChildren,
  onChangeSubformChildMapping,
  onApplyAttrPreset,
}: TStepConfigureProps) {
  if (isLoadingCandidates) {
    return (
      <div className="flex flex-col gap-3 py-8">
        <Loader className="space-y-3">
          <Loader.Item height="36px" />
          <Loader.Item height="56px" />
          <Loader.Item height="220px" />
        </Loader>
      </div>
    );
  }

  if (!candidateProducts.length) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-subtle bg-surface-2 px-6 py-14">
        <p className="text-14 font-semibold text-primary">暂无可用的来源产品</p>
        <p className="mt-1 text-13 text-secondary">当前工作区内没有其他包含需求且您有查看权限的产品或产品集。</p>
      </div>
    );
  }

  const allSelected = attrSelectionCounts.total > 0 && attrSelectionCounts.selected === attrSelectionCounts.total;
  const someSelected = attrSelectionCounts.selected > 0 && attrSelectionCounts.selected < attrSelectionCounts.total;

  const sourceProductLabel = selectedSourceProduct
    ? `${selectedSourceProduct.identifier} ${selectedSourceProduct.name}`
    : "来源产品";

  return (
    <div className="flex flex-col gap-3.5">
      {error && (
        <div className="flex items-start gap-2 rounded-md border border-danger-subtle bg-danger-subtle px-3 py-2 text-13 text-danger-primary">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* 第一排：来源产品 + 需求类型对应 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label className="text-13 font-medium text-primary" htmlFor="fill-source-product">
            来源产品
            <span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <select
            id="fill-source-product"
            className={SELECT_CLASS}
            value={sourceProductId}
            onChange={(e) => onSourceProductChange(e.target.value)}
          >
            {candidateProducts.map((item) => (
              <option key={item.id} value={item.id}>
                {item.identifier} · {item.name}
                {item.is_set ? "（产品集）" : ""}（{item.requirement_count} 条需求）
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label className="text-13 font-medium text-primary" htmlFor="fill-target-type">
            需求类型对应
            <span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <div className="grid grid-cols-[1fr_20px_1fr] items-center gap-1.5">
            <select
              id="fill-target-type"
              className={SELECT_CLASS}
              value={targetTypeId}
              onChange={(e) => onTargetTypeChange(e.target.value)}
            >
              {targetRequirementTypes.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  当前：{rt.name}
                </option>
              ))}
            </select>
            <span className="text-center text-13 text-tertiary">←</span>
            <select
              aria-label="来源需求类型"
              className={SELECT_CLASS}
              value={sourceTypeId}
              onChange={(e) => onSourceTypeChange(e.target.value)}
              disabled={!selectedSourceProduct?.requirement_types.length}
            >
              {(selectedSourceProduct?.requirement_types ?? []).map((rt) => (
                <option key={rt.id} value={rt.id}>
                  来源：{rt.name}（{rt.count}）
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 第二排：需求匹配依据 */}
      <div className="flex flex-col gap-1.5">
        <span className="text-13 font-medium text-primary">
          需求匹配依据
          <span className="ml-0.5 text-danger-primary">*</span>
        </span>
        <div className="grid grid-cols-[1fr_28px_1fr] items-end gap-2.5 rounded-lg border border-subtle bg-surface-2 px-3.5 py-3">
          <div className="min-w-0">
            <div className="mb-1 truncate text-12 text-tertiary">目标需求字段（{targetProductLabel}）</div>
            <select
              aria-label="目标需求匹配字段"
              className={SELECT_CLASS}
              value={targetMatchKey}
              onChange={(e) => onTargetMatchKeyChange(e.target.value)}
            >
              {targetMatchKeyOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid h-[34px] place-items-center text-14 font-medium text-tertiary">←</div>
          <div className="min-w-0">
            <div className="mb-1 truncate text-12 text-tertiary">来源需求字段（{sourceProductLabel}）</div>
            <select
              aria-label="来源需求匹配字段"
              className={SELECT_CLASS}
              value={sourceMatchKey}
              onChange={(e) => onSourceMatchKeyChange(e.target.value)}
            >
              {sourceMatchKeyOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 第三排：填充属性与子表单行匹配依据 */}
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-13 font-semibold text-primary">
              填充属性
              <span className="ml-0.5 text-danger-primary">*</span>
            </span>
            <span className="rounded-full bg-layer-1 px-2 py-0.5 text-12 text-secondary tabular-nums">
              已选 {attrSelectionCounts.selected} / {attrSelectionCounts.total} 项
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onApplyAttrPreset("non_library")}
              className="h-[26px] shrink-0 whitespace-nowrap rounded-[5px] border border-subtle-1 bg-surface-1 px-2.5 text-12 font-medium text-secondary hover:bg-layer-1 hover:text-primary"
            >
              仅选未纳入标准库
            </button>
            <button
              type="button"
              onClick={() => onApplyAttrPreset("all")}
              className="h-[26px] shrink-0 whitespace-nowrap rounded-[5px] border border-subtle-1 bg-surface-1 px-2.5 text-12 font-medium text-secondary hover:bg-layer-1 hover:text-primary"
            >
              全选
            </button>
            <button
              type="button"
              onClick={() => onApplyAttrPreset("none")}
              className="h-[26px] shrink-0 whitespace-nowrap rounded-[5px] border border-subtle-1 bg-surface-1 px-2.5 text-12 font-medium text-secondary hover:bg-layer-1 hover:text-primary"
            >
              清空
            </button>
          </div>
        </div>

        <div className="max-h-[360px] overflow-y-auto rounded-lg border border-subtle-1">
          <table className="w-full border-collapse text-13">
            <thead>
              <tr className="sticky top-0 z-10 border-b border-subtle bg-surface-2 text-12 text-tertiary">
                <th className="w-10 px-3 py-2 text-center font-medium">
                  <Checkbox
                    checked={allSelected}
                    indeterminate={someSelected}
                    disabled={attrSelectionCounts.total === 0}
                    onChange={() => onApplyAttrPreset(allSelected ? "none" : "all")}
                    aria-label="全选填充属性"
                  />
                </th>
                <th className="w-[240px] px-3 py-2 text-left font-medium whitespace-nowrap">目标属性（当前产品）</th>
                <th className="w-[104px] px-3 py-2 text-left font-medium whitespace-nowrap">属性类型</th>
                <th className="w-[124px] px-3 py-2 text-left font-medium whitespace-nowrap">标准库归属</th>
                <th className="px-3 py-2 text-left font-medium whitespace-nowrap">来源属性（来源产品）</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {/* 根属性行 */}
              {targetRootRows.map((row) => {
                const mappedVal = rootMapping[row.key] ?? "";
                const canCheck = Boolean(mappedVal) && sourceRootRows.length > 0;
                const isChecked = Boolean(selectedRoots[row.key]) && canCheck;

                return (
                  <tr key={row.key} className={isChecked ? "bg-surface-1" : "bg-surface-1 text-tertiary"}>
                    <td className="px-3 py-1.5 text-center">
                      <Checkbox
                        checked={isChecked}
                        disabled={!canCheck}
                        onChange={() => onToggleRootAttr(row.key, !isChecked)}
                        aria-label={row.name}
                      />
                    </td>
                    <td className={`px-3 py-1.5 font-medium ${isChecked ? "text-primary" : "text-tertiary"}`}>
                      {row.name}
                    </td>
                    <td className="px-3 py-1.5">
                      <span className="inline-flex h-5 items-center whitespace-nowrap rounded bg-layer-1 px-1.5 text-12 text-secondary">
                        {row.typeLabel}
                      </span>
                    </td>
                    <td className="px-3 py-1.5">
                      {row.showInLibrary ? (
                        <span className="inline-flex h-5 items-center whitespace-nowrap rounded bg-layer-1 px-1.5 text-12 text-secondary">
                          已纳入标准库
                        </span>
                      ) : (
                        <span className="inline-flex h-5 items-center whitespace-nowrap rounded border border-accent-subtle bg-accent-subtle px-1.5 text-12 font-medium text-accent-primary">
                          未纳入标准库
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      <select
                        aria-label={`${row.name}的来源属性`}
                        className={COMPACT_SELECT_CLASS}
                        disabled={!isChecked}
                        value={isChecked ? mappedVal : ""}
                        onChange={(e) => onChangeRootMapping(row.key, e.target.value)}
                      >
                        {isChecked ? (
                          sourceRootRows.map((srcRow) => (
                            <option key={srcRow.key} value={srcRow.key}>
                              {srcRow.name}
                            </option>
                          ))
                        ) : (
                          <option value="">不填充</option>
                        )}
                      </select>
                    </td>
                  </tr>
                );
              })}

              {/* 表单（子表单）分组 */}
              {targetSubforms.map((tf) => {
                const cfg = subformConfigs[tf.formId];
                const mappedSourceForm = sourceSubforms.find((sf) => sf.formId === cfg?.sourceFormId);
                const fillableChildren = tf.children.filter((c) => c.id !== cfg?.targetKeyId);
                const checkedChildCount = fillableChildren.filter(
                  (c) => Boolean(cfg?.selectedChildren[c.id]) && Boolean(cfg?.childMapping[c.id])
                ).length;
                const allChildChecked =
                  fillableChildren.length > 0 && checkedChildCount === fillableChildren.length && Boolean(mappedSourceForm);
                const someChildChecked = checkedChildCount > 0 && checkedChildCount < fillableChildren.length;
                const matchedSourceKeyName =
                  mappedSourceForm?.keyCandidates.find((k) => k.id === cfg?.sourceKeyId)?.name ?? "—";

                return (
                  <React.Fragment key={tf.formId}>
                    <tr className="bg-surface-2 font-semibold text-primary">
                      <td className="px-3 py-2 text-center">
                        <Checkbox
                          checked={allChildChecked}
                          indeterminate={someChildChecked}
                          disabled={!mappedSourceForm || fillableChildren.length === 0}
                          onChange={() => onToggleSubformAllChildren(tf.formId, !allChildChecked)}
                          aria-label={tf.formName}
                        />
                      </td>
                      <td className="px-3 py-2">{tf.formName}</td>
                      <td className="px-3 py-2 font-normal">
                        <span className="inline-flex h-5 items-center whitespace-nowrap rounded bg-layer-1 px-1.5 text-12 text-secondary">
                          表单
                        </span>
                      </td>
                      <td className="px-3 py-2 text-12 font-normal text-tertiary tabular-nums">
                        已选 {checkedChildCount}/{fillableChildren.length} 列
                      </td>
                      <td className="px-3 py-2 font-normal">
                        {sourceSubforms.length > 0 ? (
                          <select
                            aria-label={`${tf.formName}的来源表单`}
                            className={COMPACT_SELECT_CLASS}
                            value={cfg?.sourceFormId ?? ""}
                            onChange={(e) => onUpdateSubformSourceForm(tf.formId, e.target.value)}
                          >
                            {sourceSubforms.map((sf) => (
                              <option key={sf.formId} value={sf.formId}>
                                {sf.formName}（表单）
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-12 text-tertiary">来源需求类型无表单字段</span>
                        )}
                      </td>
                    </tr>

                    {/* 子表单行匹配依据配置条 */}
                    {mappedSourceForm && (
                      <tr className="bg-accent-subtle/60">
                        <td colSpan={5} className="px-3 py-2 pl-9">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="whitespace-nowrap text-12 font-semibold text-primary">
                              子表单行匹配依据
                              <span className="ml-0.5 text-danger-primary">*</span>
                            </span>
                            <span className="whitespace-nowrap text-12 text-secondary">目标子字段</span>
                            <select
                              aria-label={`${tf.formName}的目标行匹配子字段`}
                              className={`${COMPACT_SELECT_CLASS} !w-[155px]`}
                              value={cfg?.targetKeyId ?? ""}
                              onChange={(e) => onUpdateSubformTargetKey(tf.formId, e.target.value)}
                            >
                              {tf.keyCandidates.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.name}
                                </option>
                              ))}
                            </select>
                            <span className="text-13 font-medium text-tertiary">←</span>
                            <span className="whitespace-nowrap text-12 text-secondary">来源子字段</span>
                            <select
                              aria-label={`${tf.formName}的来源行匹配子字段`}
                              className={`${COMPACT_SELECT_CLASS} !w-[165px]`}
                              value={cfg?.sourceKeyId ?? ""}
                              onChange={(e) => onUpdateSubformSourceKey(tf.formId, e.target.value)}
                            >
                              {mappedSourceForm.keyCandidates.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                      </tr>
                    )}

                    {/* 子表单下的子字段缩进行 */}
                    {tf.children.map((child, index) => {
                      const isLast = index === tf.children.length - 1;
                      const branch = isLast ? "└─" : "├─";
                      const isMatchKey = child.id === cfg?.targetKeyId;
                      const mappedChildId = cfg?.childMapping[child.id] ?? "";
                      const canCheckChild =
                        Boolean(mappedSourceForm) && !isMatchKey && Boolean(mappedChildId) && mappedSourceForm!.children.length > 0;
                      const isChildChecked = Boolean(cfg?.selectedChildren[child.id]) && canCheckChild;

                      if (isMatchKey) {
                        return (
                          <tr key={child.id} className="bg-surface-2/70 text-tertiary">
                            <td className="px-3 py-1.5 text-center">
                              <Checkbox checked={false} disabled onChange={() => undefined} aria-label={child.name} />
                            </td>
                            <td className="py-1.5 pr-3 pl-7">
                              <span className="mr-1.5 font-mono text-placeholder">{branch}</span>
                              <span>{child.name}</span>
                            </td>
                            <td className="px-3 py-1.5">
                              <span className="inline-flex h-5 items-center whitespace-nowrap rounded bg-layer-1 px-1.5 text-12 text-secondary">
                                {child.typeLabel}
                              </span>
                            </td>
                            <td className="px-3 py-1.5">
                              <span className="inline-flex h-5 items-center whitespace-nowrap rounded border border-accent-subtle bg-surface-1 px-1.5 text-12 font-medium text-accent-primary">
                                行匹配依据
                              </span>
                            </td>
                            <td className="px-3 py-1.5 text-12 text-secondary">
                              对应来源「{matchedSourceKeyName}」，不参与值覆盖
                            </td>
                          </tr>
                        );
                      }

                      return (
                        <tr key={child.id} className="bg-surface-1">
                          <td className="px-3 py-1.5 text-center">
                            <Checkbox
                              checked={isChildChecked}
                              disabled={!canCheckChild}
                              onChange={() => onToggleSubformChild(tf.formId, child.id, !isChildChecked)}
                              aria-label={child.name}
                            />
                          </td>
                          <td className={`py-1.5 pr-3 pl-7 ${isChildChecked ? "text-primary" : "text-tertiary"}`}>
                            <span className="mr-1.5 font-mono text-placeholder">{branch}</span>
                            <span>{child.name}</span>
                          </td>
                          <td className="px-3 py-1.5">
                            <span className="inline-flex h-5 items-center whitespace-nowrap rounded bg-layer-1 px-1.5 text-12 text-secondary">
                              {child.typeLabel}
                            </span>
                          </td>
                          <td className="px-3 py-1.5">
                            {child.showInLibrary ? (
                              <span className="inline-flex h-5 items-center whitespace-nowrap rounded bg-layer-1 px-1.5 text-12 text-secondary">
                                已纳入标准库
                              </span>
                            ) : (
                              <span className="inline-flex h-5 items-center whitespace-nowrap rounded border border-accent-subtle bg-accent-subtle px-1.5 text-12 font-medium text-accent-primary">
                                未纳入标准库
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5">
                            <select
                              aria-label={`${child.name}的来源子字段`}
                              className={COMPACT_SELECT_CLASS}
                              disabled={!isChildChecked}
                              value={isChildChecked ? mappedChildId : ""}
                              onChange={(e) => onChangeSubformChildMapping(tf.formId, child.id, e.target.value)}
                            >
                              {isChildChecked && mappedSourceForm ? (
                                mappedSourceForm.children.map((sc) => (
                                  <option key={sc.id} value={sc.id}>
                                    {sc.name}
                                  </option>
                                ))
                              ) : (
                                <option value="">不填充</option>
                              )}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 第四排：填充策略开关 */}
      <div className="grid grid-cols-1 gap-4 pt-0.5 md:grid-cols-[1.25fr_1fr]">
        <div className="flex flex-col gap-1.5">
          <span className="text-13 font-medium text-primary">写入方式</span>
          <div>
            <FillSegmentedControl value={overwriteMode} options={OVERWRITE_OPTIONS} onChange={onOverwriteModeChange} />
          </div>
        </div>
        {targetSubforms.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-13 font-medium text-primary">来源多出子表单行</span>
            <div>
              <FillSegmentedControl
                value={extraSubformRows}
                options={EXTRA_SUBFORM_OPTIONS}
                onChange={onExtraSubformRowsChange}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
