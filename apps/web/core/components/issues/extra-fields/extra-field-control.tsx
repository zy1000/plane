/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { AlignLeft, CalendarDays, FileText, Hash, ListChecks, ToggleLeft, Users } from "lucide-react";
// types
import type { TIssueExtraFieldType, TIssueExtraFieldValue } from "@plane/types";
// ui
import { CustomSearchSelect, Input, TextArea, ToggleSwitch } from "@plane/ui";
// components
import { DateDropdown } from "@/components/dropdowns/date";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
// services
import type { TTypeExtraField } from "@/services/project/project-issue-type.service";
// utils
import { cn, getDate, renderFormattedPayloadDate } from "@plane/utils";
import { getNumberFieldConfig } from "@/utils/number-field";
import { ExtraFieldRichTextEditor } from "./rich-text-field";

// ─── Helpers ────────────────────────────────────────────────────────────────

type TSelectOption = { key: string; label: string };

export const getSelectOptions = (field: TTypeExtraField): TSelectOption[] => {
  const opts = field.options as unknown;
  const raw: unknown = Array.isArray(opts)
    ? opts
    : opts && typeof opts === "object"
      ? ((opts as { choices?: unknown; options?: unknown; values?: unknown }).choices ??
        (opts as { options?: unknown }).options ??
        (opts as { values?: unknown }).values ??
        [])
      : [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): TSelectOption | null => {
      if (typeof item === "string") return { key: item, label: item };
      if (item && typeof item === "object") {
        const obj = item as { key?: string; value?: string; label?: string; name?: string };
        const key = obj.key ?? obj.value;
        if (!key) return null;
        return { key, label: obj.label ?? obj.name ?? key };
      }
      return null;
    })
    .filter((o): o is TSelectOption => o !== null);
};

export const getTextMode = (options: TTypeExtraField["options"]): "single_line" | "paragraph" => {
  if (!options || typeof options !== "object" || Array.isArray(options)) return "single_line";
  return (options as { text_mode?: unknown }).text_mode === "paragraph" ? "paragraph" : "single_line";
};

export const getSelectionMode = (options: TTypeExtraField["options"]): "single" | "multiple" => {
  if (!options || typeof options !== "object" || Array.isArray(options)) return "single";
  const raw = options as { selection_mode?: unknown; selectionMode?: unknown; multiple?: unknown };
  const mode = raw.selection_mode ?? raw.selectionMode;
  if (mode === "multiple" || mode === "multi") return "multiple";
  if (raw.multiple === true) return "multiple";
  return "single";
};

export const findValueForField = (values: TIssueExtraFieldValue[] | undefined, fieldId: string): unknown => {
  if (!values) return undefined;
  return values.find((v) => v.extra_field_id === fieldId)?.value;
};

export const upsertValue = (
  values: TIssueExtraFieldValue[] | undefined,
  fieldId: string,
  fieldType: TIssueExtraFieldType,
  newValue: TIssueExtraFieldValue["value"]
): TIssueExtraFieldValue[] => {
  const next = [...(values ?? [])];
  const idx = next.findIndex((v) => v.extra_field_id === fieldId);
  if (idx >= 0) {
    next[idx] = { ...next[idx], value: newValue, field_type: fieldType };
  } else {
    next.push({ extra_field_id: fieldId, value: newValue, field_type: fieldType });
  }
  return next;
};

/** 富文本编辑器的空内容：只有空段落。富文本控件自己会把空内容抛成 null，这里兜住没经过控件的值（如字段默认值） */
const EMPTY_PARAGRAPHS_RE = /^\s*(?:<p(?:\s[^>]*)?>\s*<\/p>\s*)+$/;

export const isValueEmpty = (value: unknown): boolean => {
  if (value === null || value === undefined) return true;
  if (typeof value === "string" && (value.trim() === "" || EMPTY_PARAGRAPHS_RE.test(value))) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
};

export const FIELD_TYPE_ICON: Record<TIssueExtraFieldType, React.FC<{ className?: string }>> = {
  text: AlignLeft,
  rich_text: FileText,
  number: Hash,
  select: ListChecks,
  boolean: ToggleLeft,
  date: CalendarDays,
  user: Users,
};

// ─── ExtraFieldControl ────────────────────────────────────────────────────────

type TExtraFieldControlProps = {
  field: TTypeExtraField;
  value: unknown;
  error?: string;
  onChange: (next: TIssueExtraFieldValue["value"]) => void;
  disabled?: boolean;
  /**
   * 当前工作项所在项目：成员字段只列这个项目的成员（后端保存时同口径校验）。
   * 必须由调用方传，不能从 field 上取 —— 跟随研发模式的项目共用模式方案的字段，field.project_id 为 null。
   */
  projectId: string | null | undefined;
  /** 富文本字段插图用：已存在的工作项 id，图片直接挂到它名下 */
  issueId?: string;
  /** 富文本字段插图用：新建弹窗里登记上传的资源，建成后统一关联；没有 issueId 也没有它时富文本不让插图 */
  onAssetUpload?: (assetId: string) => void;
  /** 富文本字段插图用：草稿工作项 */
  isDraft?: boolean;
  /**
   * compact=true — sidebar style: transparent button, h-7.5, no border on normal state.
   * compact=false (default) — modal style: border-with-text, h-[38px].
   */
  compact?: boolean;
  /**
   * md = 详情页编辑态：带边框 32px、14px，下拉箭头常显，此时忽略 compact。
   * sm（默认）按 compact 走侧栏 / 弹窗样式。
   */
  size?: "sm" | "md";
  /**
   * 详情查看态下的下拉触发器（仅作用于 select / user / date）：
   * 外观沿用查看态纯文本 / 标签，点击可直接展开下拉，选值产生变化时才由上层进入编辑态。
   */
  readOnlyTrigger?: React.ReactNode;
};

export const ExtraFieldControl = (props: TExtraFieldControlProps) => {
  const {
    field,
    value,
    onChange,
    disabled,
    error,
    projectId,
    issueId,
    onAssetUpload,
    isDraft,
    compact = false,
    readOnlyTrigger,
  } = props;
  const { size = "sm" } = props;
  const fieldType = field.field_type;
  const inputId = `extra-field-${field.id}`;
  const isMd = size === "md";
  const sidebar = compact && !isMd;
  // 侧栏与 md 都包一层 flex 撑满所在格子
  const inline = sidebar || isMd;
  const compactText = "text-body-xs-medium";
  const compactInputText = "text-body-xs-regular";
  // md 文本：用数字字号，cn() 会把 text-body-* 与 text-placeholder 等当同组互斥
  const mdText = "text-14";
  const mdInputClass = "h-8 border border-subtle-1 px-2.5 py-0 text-14 hover:border-strong focus:border-accent-strong";
  const mdButtonClass =
    "justify-between gap-1.5 !h-8 !w-full !rounded-md !border !border-subtle-1 !bg-layer-2 !px-2.5 !py-0 !text-14 !font-normal hover:!border-strong";
  const mdArrowClass = "!h-3.5 !w-3.5 shrink-0 text-tertiary";

  if (fieldType === "text") {
    const textMode = getTextMode(field.options);
    const textValue = typeof value === "string" ? value : value == null ? "" : String(value);

    if (textMode === "paragraph") {
      return (
        <TextArea
          id={inputId}
          value={textValue}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.description || field.name}
          disabled={disabled}
          hasError={!!error}
          className={cn(
            "w-full resize-y",
            sidebar
              ? cn(
                  "min-h-7.5 !border-transparent !bg-transparent px-1.5 py-1 hover:!border-subtle focus:!border-subtle",
                  compactInputText
                )
              : isMd
                ? "min-h-20 border border-subtle-1 px-2.5 py-1.5 text-14 leading-relaxed hover:border-strong focus:border-accent-strong"
                : "min-h-[88px]"
          )}
        />
      );
    }

    return (
      <Input
        id={inputId}
        type="text"
        value={textValue}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.description || field.name}
        disabled={disabled}
        hasError={!!error}
        className={cn(
          "w-full",
          sidebar &&
            cn(
              "h-7.5 !border-transparent !bg-transparent px-1.5 py-1 hover:!border-subtle focus:!border-subtle",
              compactInputText
            ),
          isMd && mdInputClass
        )}
      />
    );
  }

  if (fieldType === "rich_text") {
    return (
      <div className={cn("w-full min-w-0", disabled && "pointer-events-none opacity-60")}>
        <ExtraFieldRichTextEditor
          fieldId={field.id}
          value={value}
          onChange={onChange}
          projectId={projectId}
          issueId={issueId}
          onAssetUpload={onAssetUpload}
          isDraft={isDraft}
          placeholder={field.description || field.name}
          hasError={!!error}
          size={size}
        />
      </div>
    );
  }

  if (fieldType === "number") {
    const numberConfig = getNumberFieldConfig(field);
    const numberInput = (
      <Input
        id={inputId}
        type="number"
        // 小数位数和取值范围由后端把关（多余小数四舍五入、超范围报在字段下），这里只放开浏览器默认的整数步长
        step="any"
        value={value === null || value === undefined || value === "" ? "" : String(value)}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === "") {
            onChange(null);
            return;
          }
          const parsed = Number(raw);
          onChange(Number.isNaN(parsed) ? raw : parsed);
        }}
        placeholder={field.description || field.name}
        disabled={disabled}
        hasError={!!error}
        className={cn(
          "w-full min-w-0",
          sidebar &&
            cn(
              "h-7.5 !border-transparent !bg-transparent px-1.5 py-1 hover:!border-subtle focus:!border-subtle",
              compactInputText
            ),
          isMd && mdInputClass
        )}
      />
    );
    if (!numberConfig.unit) return numberInput;
    return (
      <div className="flex w-full min-w-0 items-center gap-2">
        {numberInput}
        <span className={cn("shrink-0 whitespace-nowrap text-tertiary", isMd ? "text-14" : "text-13")}>
          {numberConfig.unit}
        </span>
      </div>
    );
  }

  if (fieldType === "boolean") {
    return (
      <ToggleSwitch
        value={value === true || value === "true" || value === 1}
        onChange={(checked) => onChange(checked)}
        disabled={disabled}
        className={cn(sidebar && "ml-1.5")}
      />
    );
  }

  if (fieldType === "date") {
    const dateValue =
      typeof value === "string" || value instanceof Date ? getDate(value as string | Date) : undefined;
    const hasDate = Boolean(dateValue);
    const isReadOnlyDate = Boolean(readOnlyTrigger);
    const drop = (
      <DateDropdown
        className={cn((inline || isReadOnlyDate) && "group w-full min-w-0")}
        value={dateValue ?? null}
        onChange={(d) => onChange(d ? (renderFormattedPayloadDate(d) ?? null) : null)}
        placeholder={isReadOnlyDate ? "—" : field.description || field.name}
        hideIcon={isReadOnlyDate}
        isClearable={!isReadOnlyDate}
        buttonVariant={isReadOnlyDate || sidebar ? "transparent-with-text" : "border-with-text"}
        buttonContainerClassName={
          isReadOnlyDate
            ? "-mx-1.5 -my-0.5 w-[calc(100%+0.75rem)] max-w-none text-left"
            : cn("w-full", sidebar && "max-w-full text-left h-7.5 rounded-sm")
        }
        buttonClassName={
          isReadOnlyDate
            ? "!h-auto min-h-[22px] w-full justify-between gap-1 rounded-sm !px-1.5 !py-0.5 !text-14 !font-normal hover:bg-layer-transparent-hover"
            : sidebar
              ? `justify-between gap-1.5 !h-7.5 !w-full !px-1.5 !py-0 ${compactText}`
              : isMd
                ? mdButtonClass
                : "!h-[38px] !w-full !px-3 !py-2 !rounded !text-13"
        }
        labelClassName={
          isReadOnlyDate
            ? cn("!text-14 !font-normal", hasDate ? "text-primary tabular-nums" : "text-tertiary")
            : cn(inline && !hasDate && "text-placeholder")
        }
        dropdownArrow={inline || isReadOnlyDate}
        dropdownArrowClassName={
          isReadOnlyDate
            ? "!h-3.5 !w-3.5 text-tertiary opacity-0 transition-opacity group-hover:opacity-100"
            : sidebar
              ? "hidden !h-3.5 !w-3.5 group-hover:inline"
              : isMd
                ? mdArrowClass
                : undefined
        }
        disabled={disabled}
      />
    );
    return inline ? <div className="flex min-w-0 flex-1 items-center">{drop}</div> : drop;
  }

  if (fieldType === "select") {
    const selectOpts = getSelectOptions(field);
    const isMultiple = getSelectionMode(field.options) === "multiple";
    const multiValue: string[] = Array.isArray(value) ? (value as string[]) : [];
    const singleValue = typeof value === "string" ? value : null;
    // 单选沿用原口径：值不在选项里时按未选显示；多选找不到的选项直接显示原值
    const displayText = isMultiple
      ? multiValue.map((k) => selectOpts.find((o) => o.key === k)?.label ?? k).join(", ")
      : (selectOpts.find((o) => o.key === singleValue)?.label ?? "");
    const empty = displayText === "";
    // 单选、多选共用带搜索的下拉：搜索框 + 可见滚动条 + 虚拟列表
    const selectProps = {
      className: inline ? "group relative min-w-0 w-full text-left" : undefined,
      options: selectOpts.map((opt) => ({
        value: opt.key,
        query: opt.label,
        content: (
          <span className="truncate" title={opt.label}>
            {opt.label}
          </span>
        ),
      })),
      onChange: (next: string | string[] | null) => onChange(next),
      customButton: readOnlyTrigger,
      customButtonClassName: readOnlyTrigger
        ? "group -mx-1.5 -my-0.5 flex min-h-[22px] w-[calc(100%+0.75rem)] items-center justify-between gap-1 rounded-sm px-1.5 py-0.5 text-left text-14 font-normal transition-colors hover:bg-layer-transparent-hover"
        : undefined,
      label: (
        <span
          className={cn("min-w-0 truncate", sidebar ? compactText : isMd ? mdText : "text-13", {
            "text-placeholder": inline && empty,
            "text-tertiary": !inline && empty,
          })}
        >
          {empty ? field.description || "请选择" : displayText}
        </span>
      ),
      buttonClassName: cn(
        sidebar
          ? cn(
              `w-full min-w-0 justify-between gap-1.5 !h-7.5 rounded-sm border border-transparent bg-layer-transparent !px-1.5 !py-0 ${compactText} hover:border-transparent hover:bg-layer-transparent-hover focus-visible:bg-layer-transparent-active`,
              error && "border-danger-strong hover:border-danger-strong"
            )
          : isMd
            ? cn(
                "w-full min-w-0 justify-between gap-1.5 !h-8 rounded-md border border-subtle-1 bg-layer-2 !px-2.5 !py-0 hover:border-strong hover:bg-layer-2",
                error && "border-danger-strong hover:border-danger-strong"
              )
            : cn("w-full rounded border", { "border-danger-strong": !!error })
      ),
      chevronClassName: sidebar ? "h-3.5 w-3.5 hidden group-hover:inline" : isMd ? "h-3.5 w-3.5 text-tertiary" : undefined,
      // 列表行是绝对定位的虚拟行，撑不开浮层宽度，这里给一个固定宽度，过长的选项截断并悬停看全文
      optionsClassName: "w-64",
      input: !sidebar,
      disabled,
      searchPlaceholder: "搜索选项",
      noResultsMessage: selectOpts.length === 0 ? "暂无可选项" : "无匹配选项",
    };
    const selectControl = isMultiple ? (
      <CustomSearchSelect {...selectProps} multiple value={multiValue} />
    ) : (
      <CustomSearchSelect {...selectProps} value={singleValue} />
    );
    return inline ? <div className="flex min-w-0 flex-1 items-center">{selectControl}</div> : selectControl;
  }

  if (fieldType === "user") {
    const selectionMode = getSelectionMode(field.options);
    const readOnlyUserButtonContainer =
      "group -mx-1.5 -my-0.5 flex min-h-[22px] w-[calc(100%+0.75rem)] cursor-pointer items-center justify-between gap-1 rounded-sm px-1.5 py-0.5 text-left text-14 font-normal transition-colors hover:bg-layer-transparent-hover";
    if (selectionMode === "multiple") {
      const currentArr: string[] = Array.isArray(value) ? (value as string[]) : value ? [value as string] : [];
      const userEmpty = currentArr.length === 0;
      const multiUser = (
        <MemberDropdown
          className={cn(inline && "group w-full min-w-0")}
          value={currentArr}
          onChange={(next) => onChange(next)}
          multiple={true}
          projectId={projectId ?? undefined}
          button={readOnlyTrigger}
          buttonVariant={sidebar ? "transparent-with-text" : "border-with-text"}
          buttonContainerClassName={
            readOnlyTrigger ? readOnlyUserButtonContainer : cn("w-full", sidebar && "max-w-full text-left h-7.5 rounded-sm")
          }
          buttonClassName={cn(
            sidebar
              ? `justify-between gap-1.5 !h-7.5 !w-full !px-1.5 !py-0 ${compactText}`
              : isMd
                ? mdButtonClass
                : "!h-[38px] !w-full !px-3 !py-2 !rounded !text-13"
          )}
          labelClassName={cn(inline && userEmpty && "text-placeholder")}
          dropdownArrow={inline}
          dropdownArrowClassName={sidebar ? "hidden h-3.5 w-3.5 group-hover:inline" : isMd ? mdArrowClass : undefined}
          placeholder={field.description || "请选择负责人"}
          disabled={disabled}
        />
      );
      return inline ? <div className="flex min-w-0 flex-1 items-center">{multiUser}</div> : multiUser;
    }
    const singleValue = typeof value === "string" ? value : null;
    const userEmpty = !singleValue;
    const singleUser = (
      <MemberDropdown
        className={cn(inline && "group w-full min-w-0")}
        value={singleValue}
        onChange={(next) => onChange(next ?? null)}
        multiple={false}
        projectId={projectId ?? undefined}
        button={readOnlyTrigger}
        buttonVariant={sidebar ? "transparent-with-text" : "border-with-text"}
        buttonContainerClassName={
          readOnlyTrigger ? readOnlyUserButtonContainer : cn("w-full", sidebar && "max-w-full text-left h-7.5 rounded-sm")
        }
        buttonClassName={cn(
          sidebar
            ? `justify-between gap-1.5 !h-7.5 !w-full !px-1.5 !py-0 ${compactText}`
            : isMd
              ? mdButtonClass
              : "!h-[38px] !w-full !px-3 !py-2 !rounded !text-13"
        )}
        labelClassName={cn(inline && userEmpty && "text-placeholder")}
        dropdownArrow={inline}
        dropdownArrowClassName={sidebar ? "hidden h-3.5 w-3.5 group-hover:inline" : isMd ? mdArrowClass : undefined}
        placeholder={field.description || "请选择负责人"}
        disabled={disabled}
      />
    );
    return inline ? <div className="flex min-w-0 flex-1 items-center">{singleUser}</div> : singleUser;
  }

  return null;
};
