import { useId, useRef, useState } from "react";
import type { RefObject } from "react";
import { useParams } from "react-router";
import { GripVertical, X } from "lucide-react";
import { ToggleSwitch } from "@plane/ui";
import { cn } from "@plane/utils";
import { TemplateRichTextEditor } from "@/components/editor/rich-text";
import {
  changeFieldType,
  getNormalizedSelectOptions,
  NUMBER_PRECISION_CHOICES,
  removeSelectOption,
} from "@/components/project-issue-types/field-form";
import type { TFieldFormState } from "@/components/project-issue-types/field-form";
import { FieldChoiceSelect } from "@/components/project-issue-types/field-choice-select";
import {
  FieldDictionaryMissingNotice,
  FieldDictionarySelect,
  FieldDictionaryValues,
} from "@/components/project-issue-types/field-dictionary-source";
import { FieldOptionsBulkEdit } from "@/components/project-issue-types/field-options-bulk-edit";
import { useFieldOptionSource } from "@/components/project-issue-types/use-field-option-source";
import { NUMBER_FORMAT_OPTIONS, NUMBER_UNIT_MAX_LENGTH } from "@/utils/number-field";
import type { TNumberFormat } from "@/utils/number-field";

const INPUT =
  "h-10 w-full rounded-lg border border-subtle bg-surface-1 px-3 text-14 text-primary outline-none placeholder:text-secondary focus:border-accent-strong";
const LABEL = "text-14 font-medium text-primary";
const TYPES = [
  { key: "select", label: "下拉选择" },
  { key: "text", label: "文本" },
  { key: "rich_text", label: "富文本" },
  { key: "number", label: "数字" },
  { key: "date", label: "日期" },
  { key: "user", label: "人员" },
  { key: "boolean", label: "是 / 否" },
];

function Segments({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex h-10 gap-0.5 rounded-lg bg-layer-1 p-[3px]">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={value === option.key}
          className={cn(
            "flex-1 rounded-md px-3 text-14 outline-none focus-visible:ring-2 focus-visible:ring-accent-strong",
            value === option.key
              ? "bg-surface-1 font-medium text-primary shadow-raised-100"
              : "text-secondary hover:text-primary"
          )}
          onClick={() => onChange(option.key)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function IssueFieldSettings({
  form,
  onChange,
  nameInputRef,
  isEditing,
  disabled,
  formResetKey,
}: {
  form: TFieldFormState;
  onChange: (form: TFieldFormState) => void;
  nameInputRef: RefObject<HTMLInputElement>;
  isEditing: boolean;
  disabled: boolean;
  /**
   * 弹窗每次重置表单时变一次。富文本默认值的编辑器只在挂载时读初值，而表单是打开后的下一帧才换成
   * 当前字段的，不跟着这个 key 重挂就会留着上一个字段的内容。
   */
  formResetKey?: number;
}) {
  const { workspaceSlug } = useParams();
  const richEditorId = useId();
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const options = getNormalizedSelectOptions(form.select_options).map((key) => ({ key, label: key }));
  const isSelect = form.field_type === "select";
  const isMultiple = isSelect ? form.select_is_multiple : form.user_is_multiple;
  const optionSource = useFieldOptionSource(form, onChange);
  const isDictionarySource = optionSource.isDictionarySource;
  const renameOption = (index: number, text: string) => {
    const previous = form.select_options[index]?.trim();
    const next = text.trim();
    const select_options = [...form.select_options];
    select_options[index] = text;
    onChange({
      ...form,
      select_options,
      select_default_value: previous && form.select_default_value === previous ? next : form.select_default_value,
      select_default_values: form.select_default_values.map((v) => (previous && v === previous ? next : v)),
      linkage: form.linkage.options
        ? {
            ...form.linkage,
            options: {
              rules: form.linkage.options.rules.map((rule) => ({
                ...rule,
                options: rule.options.map((v) => (previous && v === previous ? next : v)),
              })),
            },
          }
        : form.linkage,
    });
  };
  const moveOption = (from: number, to: number, focus = false) => {
    if (to < 0 || to >= form.select_options.length || from === to) return;
    const select_options = [...form.select_options];
    const [item] = select_options.splice(from, 1);
    select_options.splice(to, 0, item);
    onChange({ ...form, select_options });
    if (focus)
      requestAnimationFrame(() =>
        listRef.current?.querySelector<HTMLButtonElement>(`[data-option-handle="${to}"]`)?.focus()
      );
  };
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-[22px] disabled:opacity-60">
      <label className="flex flex-col gap-2">
        <span className={LABEL}>
          字段名称<span className="ml-1 text-danger-primary">*</span>
        </span>
        <input
          ref={nameInputRef}
          value={form.name}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
          maxLength={255}
          placeholder="例如：处理方式"
          className={INPUT}
          aria-required
        />
      </label>
      <div
        className={cn(
          "grid gap-5",
          isSelect || form.field_type === "user" || form.field_type === "text" || form.field_type === "number"
            ? "sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_72px]"
            : "sm:grid-cols-[minmax(0,1fr)_72px]"
        )}
      >
        <div className="min-w-0 space-y-2">
          <p className={LABEL}>字段类型</p>
          <FieldChoiceSelect
            label="字段类型"
            value={form.field_type}
            choices={TYPES}
            disabled={isEditing || disabled}
            onChange={(type) => onChange(changeFieldType(form, type as TFieldFormState["field_type"]))}
          />
        </div>
        {(isSelect || form.field_type === "user") && (
          <div className="min-w-0 space-y-2">
            <p className={LABEL}>选择方式</p>
            <Segments
              label="选择方式"
              value={isMultiple ? "multiple" : "single"}
              options={[
                { key: "single", label: "单选" },
                { key: "multiple", label: "多选" },
              ]}
              onChange={(mode) => {
                const multiple = mode === "multiple";
                if (multiple === isMultiple) return;
                if (!isSelect) onChange({ ...form, user_is_multiple: multiple });
                else
                  onChange({
                    ...form,
                    select_is_multiple: multiple,
                    select_default_values: multiple && form.select_default_value ? [form.select_default_value] : [],
                    select_default_value: multiple ? "" : (form.select_default_values[0] ?? ""),
                  });
              }}
            />
          </div>
        )}
        {form.field_type === "text" && (
          <div className="min-w-0 space-y-2">
            <p className={LABEL}>文本格式</p>
            <Segments
              label="文本格式"
              value={form.text_is_paragraph ? "paragraph" : "single"}
              options={[
                { key: "single", label: "单行" },
                { key: "paragraph", label: "多行" },
              ]}
              onChange={(value) => onChange({ ...form, text_is_paragraph: value === "paragraph" })}
            />
          </div>
        )}
        {form.field_type === "number" && (
          <div className="min-w-0 space-y-2">
            <p className={LABEL}>数字格式</p>
            <Segments
              label="数字格式"
              value={form.number_format}
              options={NUMBER_FORMAT_OPTIONS}
              onChange={(value) => onChange({ ...form, number_format: value as TNumberFormat })}
            />
          </div>
        )}
        <div className="space-y-2">
          <p className={LABEL}>必填</p>
          <div className="flex h-10 items-center">
            <ToggleSwitch
              label="必填"
              size="md"
              value={form.is_required}
              disabled={disabled}
              onChange={(is_required) => onChange({ ...form, is_required })}
            />
          </div>
        </div>
      </div>
      {isSelect && (
        <div className="space-y-3">
          <div className="grid gap-5 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_72px]">
            <div className="min-w-0 space-y-2">
              <p className={LABEL}>选项来源</p>
              <Segments
                label="选项来源"
                value={form.option_source}
                options={[
                  { key: "manual", label: "手动维护" },
                  { key: "dictionary", label: "数据字典" },
                ]}
                onChange={(source) => optionSource.setSource(source as TFieldFormState["option_source"])}
              />
            </div>
            {isDictionarySource && (
              <div className="min-w-0 space-y-2 sm:col-span-2">
                <p className={LABEL}>
                  数据字典<span className="ml-1 text-danger-primary">*</span>
                </p>
                <FieldDictionarySelect
                  dictionaries={optionSource.dictionaries}
                  value={form.dictionary_id}
                  fallbackLabel={optionSource.isLoading ? "加载中…" : "数据字典已不存在"}
                  isLoading={optionSource.isLoading}
                  disabled={disabled}
                  onChange={optionSource.selectDictionary}
                />
              </div>
            )}
          </div>
          <FieldDictionaryMissingNotice options={optionSource.missingOptions} />
        </div>
      )}
      {isSelect && isDictionarySource && (
        <FieldDictionaryValues
          values={optionSource.values}
          isEmptySelection={!form.dictionary_id}
          href={optionSource.dictionaryPageHref}
        />
      )}
      {isSelect && !isDictionarySource && (
        <section className="space-y-2" aria-label="字段选项">
          <div className="flex items-center justify-between gap-2">
            <h3 className={LABEL}>选项</h3>
            <FieldOptionsBulkEdit
              form={form}
              onChange={onChange}
              className="rounded text-14 font-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
            />
          </div>
          <div ref={listRef} className="space-y-2">
            {form.select_options.map((option, index) => (
              <div
                key={index}
                className={cn("flex items-center gap-2 rounded-md", draggedIndex === index && "opacity-40")}
                onDragOver={(event) => {
                  if (draggedIndex !== null) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (draggedIndex !== null) moveOption(draggedIndex, index);
                  setDraggedIndex(null);
                }}
              >
                <button
                  type="button"
                  draggable={!disabled}
                  data-option-handle={index}
                  aria-label={`调整选项 ${index + 1} 顺序`}
                  title="拖动排序，或按 Alt + 上下方向键"
                  className="cursor-grab rounded text-tertiary outline-none focus-visible:ring-2 focus-visible:ring-accent-strong active:cursor-grabbing"
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", String(index));
                    event.dataTransfer.effectAllowed = "move";
                    setDraggedIndex(index);
                  }}
                  onDragEnd={() => setDraggedIndex(null)}
                  onKeyDown={(event) => {
                    if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
                      event.preventDefault();
                      moveOption(index, index + (event.key === "ArrowUp" ? -1 : 1), true);
                    }
                  }}
                >
                  <GripVertical className="size-4" />
                </button>
                <input
                  data-option-input={index}
                  aria-label={`选项 ${index + 1}`}
                  value={option}
                  onChange={(event) => renameOption(index, event.target.value)}
                  className={cn(INPUT, "min-w-0 flex-1")}
                  placeholder="选项名称"
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.preventDefault();
                  }}
                />
                <button
                  type="button"
                  aria-label={`删除选项 ${index + 1}`}
                  disabled={form.select_options.length <= 1}
                  className="grid size-8 shrink-0 place-items-center rounded-lg text-tertiary hover:bg-layer-1-hover hover:text-danger-primary disabled:opacity-30"
                  onClick={() => {
                    const next = removeSelectOption(form, index);
                    if (next.linkage.options)
                      next.linkage = {
                        ...next.linkage,
                        options: {
                          rules: next.linkage.options.rules.map((rule) => ({
                            ...rule,
                            options: rule.options.filter((v) => v !== option.trim()),
                          })),
                        },
                      };
                    onChange(next);
                  }}
                >
                  <X className="size-4" />
                </button>
              </div>
            ))}
          </div>
          <div className="pt-1 pl-6">
            <button
              type="button"
              className="rounded text-14 font-medium text-accent-primary hover:underline"
              onClick={() => {
                onChange({ ...form, select_options: [...form.select_options, ""] });
                requestAnimationFrame(() =>
                  listRef.current
                    ?.querySelector<HTMLInputElement>(`[data-option-input="${form.select_options.length}"]`)
                    ?.focus()
                );
              }}
            >
              添加选项
            </button>
          </div>
        </section>
      )}
      {isSelect && (
        <div className="space-y-2">
          <p className={LABEL}>默认值</p>
          {form.select_is_multiple ? (
            <FieldChoiceSelect
              multiple
              label="默认值"
              value={form.select_default_values}
              choices={options}
              placeholder="不设置默认值"
              disabled={disabled || (isDictionarySource && !form.dictionary_id)}
              onChange={(select_default_values) => onChange({ ...form, select_default_values })}
            />
          ) : (
            <FieldChoiceSelect
              label="默认值"
              value={form.select_default_value}
              choices={[{ key: "", label: "不设置默认值" }, ...options]}
              placeholder="不设置默认值"
              disabled={disabled || (isDictionarySource && !form.dictionary_id)}
              onChange={(select_default_value) => onChange({ ...form, select_default_value })}
            />
          )}
        </div>
      )}
      {form.field_type === "number" && (
        <>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <p className={LABEL}>小数位数</p>
              <FieldChoiceSelect
                label="小数位数"
                value={form.number_precision}
                choices={NUMBER_PRECISION_CHOICES}
                disabled={disabled}
                onChange={(number_precision) => onChange({ ...form, number_precision })}
              />
            </div>
            <label className={`flex min-w-0 flex-col gap-2 ${LABEL}`}>
              单位
              <input
                value={form.number_format === "percent" ? "%" : form.number_unit}
                onChange={(event) => onChange({ ...form, number_unit: event.target.value })}
                maxLength={NUMBER_UNIT_MAX_LENGTH}
                disabled={form.number_format === "percent"}
                className={cn(INPUT, "font-normal disabled:cursor-not-allowed disabled:bg-layer-1")}
                placeholder={form.number_format === "currency" ? "如 元、万元" : "如 人天、个"}
              />
            </label>
          </div>
          <div className="grid gap-5 sm:grid-cols-3">
            <label className={`flex min-w-0 flex-col gap-2 ${LABEL}`}>
              最小值
              <input
                type="number"
                value={form.number_min}
                onChange={(event) => onChange({ ...form, number_min: event.target.value })}
                className={cn(INPUT, "font-normal")}
                placeholder="不限"
              />
            </label>
            <label className={`flex min-w-0 flex-col gap-2 ${LABEL}`}>
              最大值
              <input
                type="number"
                value={form.number_max}
                onChange={(event) => onChange({ ...form, number_max: event.target.value })}
                className={cn(INPUT, "font-normal")}
                placeholder="不限"
              />
            </label>
            <label className={`flex min-w-0 flex-col gap-2 ${LABEL}`}>
              默认值
              <input
                type="number"
                value={form.number_default_value}
                onChange={(event) => onChange({ ...form, number_default_value: event.target.value })}
                className={cn(INPUT, "font-normal")}
                placeholder="不设置默认值"
              />
            </label>
          </div>
        </>
      )}
      {form.field_type === "rich_text" && workspaceSlug && (
        <div className="space-y-2">
          <p className={LABEL}>默认值</p>
          <TemplateRichTextEditor
            key={formResetKey}
            workspaceSlug={workspaceSlug.toString()}
            editorId={`issue-field-default-${richEditorId}`}
            value={form.rich_default_value}
            onChange={(rich_default_value) => onChange({ ...form, rich_default_value })}
            className="rounded-lg border border-subtle bg-surface-1 focus-within:border-accent-strong"
            containerClassName="min-h-[160px]"
          />
        </div>
      )}
      <label className="flex flex-col gap-2">
        <span className={LABEL}>字段说明</span>
        <textarea
          value={form.description}
          onChange={(event) => onChange({ ...form, description: event.target.value })}
          placeholder="填写字段的用途或填写提示"
          className={cn(INPUT, "h-auto min-h-[72px] resize-y py-2.5")}
        />
      </label>
    </fieldset>
  );
}
