"use client";

import { useId, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type {
  TRequirementBulkUpdatePayload,
  TRequirementBulkUpdateResponse,
  TRequirementPriority,
} from "@plane/types";
import { cn, getDate, renderFormattedPayloadDate } from "@plane/utils";
import { HoverEditableCell, HoverInlineTextCell } from "@/components/common/hover-editable-cell";
import { DateDropdown } from "@/components/dropdowns/date";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { PriorityDropdown } from "@/components/dropdowns/priority";
import { ExpandableCellModal } from "./expandable-cell";
import { RequirementModuleDropdown } from "./module-tree/requirement-module-dropdown";
import { BuiltinCellValue } from "./requirement-builtin-fields";
import { RequirementListAssignee, RequirementListModule, RequirementListPriority } from "./requirement-list-cells";
import {
  fromInlineText,
  hasRichTextChanged,
  RequirementRichTextField,
  toInlineText,
} from "./requirement-rich-text";

export type TRequirementPlanningPatch = Partial<
  Pick<TRequirementBulkUpdatePayload, "priority" | "assignee_id" | "start_date" | "target_date">
>;

export type TRequirementContentPatch = {
  title?: string;
  description_html?: string | null;
};

/** 单条需求行内更新排期列后的公共结果校验：有被后端跳过的场景时给出清晰提示 */
export function notifyRequirementPlanningSkipped(response: TRequirementBulkUpdateResponse) {
  if (response.updated_count > 0) return;
  const { skipped } = response;
  let message = "当前需求状态不允许修改该属性。";
  if (skipped.date_conflict > 0) message = "开始日期不能晚于截止日期。";
  else if (skipped.in_review > 0) message = "评审中的需求暂不支持修改。";
  else if (skipped.closed > 0) message = "已关闭的需求暂不支持修改。";
  else if (skipped.reference > 0) message = "产品集引用的需求请在来源产品集中修改。";
  setToast({
    type: TOAST_TYPE.WARNING,
    title: "未保存修改",
    message,
  });
}

export function notifyRequirementPlanningError(error: unknown, fallbackMessage: string) {
  const payload = error as { error?: string; detail?: string } | null;
  setToast({
    type: TOAST_TYPE.ERROR,
    title: "保存失败",
    message: payload?.error ?? payload?.detail ?? fallbackMessage,
  });
}

export function RequirementInlinePriorityCell({
  priority,
  canEdit,
  onChange,
}: {
  priority: TRequirementPriority | null | undefined;
  canEdit: boolean;
  onChange?: (next: TRequirementPriority) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const editable = Boolean(canEdit && onChange);
  const currentPriority: TRequirementPriority = priority ?? "none";

  return (
    <HoverEditableCell canEdit={editable} className="px-page-x" editLabel={t("requirement_fields.builtin.priority")}>
      {({ isEditing, closeEditing }) =>
        editable && isEditing ? (
          <PriorityDropdown
            value={currentPriority}
            onChange={(next) => {
              if (next !== currentPriority) void onChange?.(next as TRequirementPriority);
            }}
            onClose={closeEditing}
            buttonVariant="transparent-with-text"
            button={<RequirementListPriority priority={currentPriority} />}
            buttonContainerClassName="flex h-full w-full min-w-0 items-center text-left"
            className="w-full min-w-0"
          />
        ) : (
          <RequirementListPriority priority={currentPriority} />
        )
      }
    </HoverEditableCell>
  );
}

export function RequirementInlineAssigneeCell({
  assigneeId,
  canEdit,
  onChange,
}: {
  assigneeId: string | null | undefined;
  canEdit: boolean;
  onChange?: (next: string | null) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const editable = Boolean(canEdit && onChange);
  const currentAssignee = assigneeId ?? null;

  return (
    <HoverEditableCell canEdit={editable} className="px-page-x" editLabel={t("requirement_fields.builtin.assignee")}>
      {({ isEditing, closeEditing }) =>
        editable && isEditing ? (
          <MemberDropdown
            multiple={false}
            value={currentAssignee}
            onChange={(memberId) => {
              const next = memberId ?? null;
              if (next !== currentAssignee) void onChange?.(next);
            }}
            onClose={closeEditing}
            buttonVariant="transparent-with-text"
            button={<RequirementListAssignee memberId={currentAssignee} />}
            buttonContainerClassName="flex h-full w-full min-w-0 items-center text-left"
            className="w-full min-w-0"
            showUserDetails
          />
        ) : (
          <RequirementListAssignee memberId={currentAssignee} />
        )
      }
    </HoverEditableCell>
  );
}

export function RequirementInlineDateCell({
  columnKey,
  value,
  startDate,
  targetDate,
  canEdit,
  onChange,
}: {
  columnKey: "start_date" | "target_date";
  value: string | null | undefined;
  startDate?: string | null;
  targetDate?: string | null;
  canEdit: boolean;
  onChange?: (next: string | null) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const editable = Boolean(canEdit && onChange);
  const currentValue = value ?? null;
  const isStart = columnKey === "start_date";
  const minDate = !isStart ? getDate(startDate) : undefined;
  const maxDate = isStart ? getDate(targetDate) : undefined;

  return (
    <HoverEditableCell
      canEdit={editable}
      className="px-page-x"
      editLabel={t(`requirement_fields.builtin.${columnKey}`)}
    >
      {({ isEditing, closeEditing }) =>
        editable && isEditing ? (
          <DateDropdown
            value={currentValue}
            onChange={(date) => {
              const next = renderFormattedPayloadDate(date) ?? null;
              if (next !== currentValue) void onChange?.(next);
              if (next === null) closeEditing();
            }}
            onClose={closeEditing}
            minDate={minDate}
            maxDate={maxDate}
            hideIcon
            placeholder="—"
            buttonVariant="transparent-with-text"
            buttonClassName="h-full w-full justify-start !border-0 !bg-transparent !px-0"
            buttonContainerClassName="flex h-full w-full min-w-0 items-center text-left"
            labelClassName={currentValue ? "text-13 text-primary" : "text-13 text-placeholder"}
            className="w-full min-w-0"
          />
        ) : (
          <BuiltinCellValue columnKey={columnKey} values={{ [columnKey]: currentValue }} />
        )
      }
    </HoverEditableCell>
  );
}

export function RequirementInlineTitleCell({
  title,
  canEdit,
  onSave,
  className,
}: {
  title: string;
  canEdit: boolean;
  onSave?: (nextTitle: string) => void | Promise<void>;
  className?: string;
}) {
  const { t } = useTranslation();
  const editable = Boolean(canEdit && onSave);

  return (
    <HoverInlineTextCell
      value={title}
      canEdit={editable}
      onSave={(nextTitle) => onSave?.(nextTitle)}
      editLabel={t("requirement_fields.builtin.title")}
      className={cn("px-page-x", className)}
      inputClassName="text-14 font-medium"
      renderDisplay={() => (
        <Tooltip tooltipContent={title}>
          <span className="min-w-0 flex-1 truncate text-left font-medium text-primary">
            <BuiltinCellValue columnKey="title" values={{ title }} />
          </span>
        </Tooltip>
      )}
    />
  );
}

export function RequirementInlineModuleCell({
  workspaceSlug,
  productId,
  projectCustomerId,
  moduleId,
  moduleName,
  canEdit,
  onChange,
  className,
}: {
  workspaceSlug: string;
  productId?: string;
  projectCustomerId?: string;
  moduleId: string | null | undefined;
  moduleName: string | null | undefined;
  canEdit: boolean;
  onChange?: (moduleId: string | null, moduleName: string | null) => void | Promise<void>;
  className?: string;
}) {
  const { t } = useTranslation();
  const editable = Boolean(canEdit && onChange && (productId || projectCustomerId));
  const currentModuleId = moduleId ?? null;

  return (
    <HoverEditableCell
      canEdit={editable}
      className={cn("px-page-x", className)}
      editLabel={t("requirement_modules.column")}
    >
      {({ isEditing, closeEditing }) =>
        editable && isEditing ? (
          <RequirementModuleDropdown
            workspaceSlug={workspaceSlug}
            productId={productId}
            projectCustomerId={projectCustomerId}
            value={currentModuleId}
            valueName={moduleName}
            onChange={(nextId, nextName) => {
              if (nextId !== currentModuleId) void onChange?.(nextId, nextName);
            }}
            onClose={closeEditing}
            placeholder="—"
            buttonClassName="h-full w-full justify-start"
            buttonTextClassName="text-12"
          />
        ) : (
          <RequirementListModule name={moduleName} />
        )
      }
    </HoverEditableCell>
  );
}

/**
 * 描述列行内编辑：
 * - 空或单段纯文本：点击铅笔原地单行输入（保存为 <p>…</p> 或空串）；
 * - 含富文本格式 / 多段 / 图片：点击铅笔弹出完整富文本编辑弹窗，避免破坏排版与图片。
 */
export function RequirementInlineDescriptionCell({
  workspaceSlug,
  entityId,
  requirementId,
  value,
  canEdit,
  onSave,
  className,
}: {
  workspaceSlug: string;
  entityId: string;
  requirementId: string;
  value: string | null | undefined;
  canEdit: boolean;
  onSave?: (nextHtml: string) => void | Promise<void>;
  className?: string;
}) {
  const { t } = useTranslation();
  const [richDraft, setRichDraft] = useState<string | null>(null);
  const instanceId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const editable = Boolean(canEdit && onSave);
  const inlineText = toInlineText(value);
  const label = t("requirement_fields.builtin.description");

  const displayNode = (
    <span className="block min-w-0 flex-1 truncate text-13 text-secondary">
      <BuiltinCellValue columnKey="description_html" values={{ description_html: value ?? null }} />
    </span>
  );

  if (inlineText !== null) {
    return (
      <HoverInlineTextCell
        value={inlineText}
        canEdit={editable}
        allowEmpty
        maxLength={2000}
        onSave={(nextText) => {
          const nextHtml = fromInlineText(nextText);
          if (hasRichTextChanged(nextHtml, value)) return onSave?.(nextHtml);
        }}
        editLabel={label}
        className={cn("px-page-x", className)}
        inputClassName="text-13 text-secondary"
        renderDisplay={() => displayNode}
      />
    );
  }

  return (
    <>
      <HoverEditableCell
        canEdit={editable}
        onTriggerClick={() => setRichDraft(value ?? "")}
        editLabel={label}
        className={cn("px-page-x", className)}
      >
        {displayNode}
      </HoverEditableCell>
      <ExpandableCellModal
        open={richDraft !== null}
        label={label}
        onCancel={() => setRichDraft(null)}
        onOk={() => {
          if (richDraft !== null && hasRichTextChanged(richDraft, value)) {
            void onSave?.(richDraft);
          }
          setRichDraft(null);
        }}
      >
        <div className="vertical-scrollbar scrollbar-sm max-h-[52vh] min-h-[240px] overflow-y-auto rounded-md border border-subtle bg-surface-1">
          <RequirementRichTextField
            workspaceSlug={workspaceSlug}
            entityId={entityId}
            editorId={`requirement-list-desc-${requirementId}-${instanceId}`}
            value={richDraft}
            onChange={setRichDraft}
            deferAssetDeletion
            containerClassName="min-h-[240px] pt-3 pr-3 text-13"
          />
        </div>
      </ExpandableCellModal>
    </>
  );
}
