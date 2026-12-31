import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, Link2 } from "lucide-react";
import type {
  IUserLite,
  TCustomerRequirementOriginRef,
  TDataDictionaryItemLite,
  TRequirement,
  TRequirementAssetRef,
  TRequirementBuiltinValues,
  TRequirementItemStatus,
  TRequirementPriority,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import { getFileURL, renderFormattedPayloadDate } from "@plane/utils";
import { DateDropdown } from "@/components/dropdowns/date";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { RequirementModuleDropdown } from "@/components/requirements/module-tree/requirement-module-dropdown";
import { RequirementAttachmentsSection } from "@/components/requirements/requirement-detail/requirement-attachments-section";
import { useRequirementAttachmentUploads } from "@/components/requirements/requirement-detail/use-requirement-attachment-uploads";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import {
  CUSTOMER_REQUIREMENT_PRIORITY_LABEL,
  CUSTOMER_REQUIREMENT_STATUS_LABEL,
  CustomerAssigneeStack,
  CustomerPriorityBadge,
  cx,
  formatOriginRef,
  getCloseReasonVisual,
  getDisplayVersionNumber,
  getRequirementAssignees,
} from "../constants";
import { OriginRefModal } from "../modals/origin-ref-modal";
import { DetailMultiSelect, DetailSelect, type TDetailSelectOption } from "./detail-select";

const PROP_LABEL_CLASS = "text-12 font-medium text-tertiary";

const STATUS_DOT_HEX: Record<string, string> = {
  not_started: "#94a3b8",
  projected: "#0062a8",
  initiated: "#0062a8",
  in_progress: "#10b981",
  released: "#10b981",
  closed: "#64748b",
};

const PRIORITY_DOT_HEX: Record<TRequirementPriority, string> = {
  urgent: "#ef4444",
  high: "#f59e0b",
  medium: "#2563eb",
  low: "#94a3b8",
  none: "#cbd5e1",
};

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const htmlToPlainText = (html: string | null | undefined): string => {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n")
    .replace(/<\/li>\s*<li[^>]*>/gi, "\n• ")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
};

const plainTextToHtml = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed
    .split(/\n+/)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
};

type TProps = {
  workspaceSlug: string;
  projectId: string;
  requirement: TRequirement;
  categories: TDataDictionaryItemLite[];
  sources: TDataDictionaryItemLite[];
  stakeholders: TDataDictionaryItemLite[];
  members: IUserLite[];
  canEdit: boolean;
  isSaving: boolean;
  onPatch: (patch: {
    builtin?: Partial<TRequirementBuiltinValues>;
    customer_category_id?: string | null;
    customer_source_id?: string | null;
    customer_stakeholder_ids?: string[];
    origin_ref?: TCustomerRequirementOriginRef;
    assignee_ids?: string[];
    attachments?: TRequirementAssetRef[];
  }) => Promise<unknown>;
  onUpdateModule: (moduleId: string | null) => Promise<unknown>;
  onStatusChange: (status: TRequirementItemStatus) => void;
};

/**
 * 需求定义、无框 4 列属性网格与全站统一附件区。
 */
export function SectionDefinition({
  workspaceSlug,
  projectId,
  requirement,
  categories,
  sources,
  stakeholders,
  members,
  canEdit,
  isSaving,
  onPatch,
  onUpdateModule,
  onStatusChange,
}: TProps) {
  const isClosed = requirement.status === "closed";
  const contentEditable = canEdit && !requirement.is_locked && !isClosed;
  const operationalEditable = canEdit && !isClosed;

  const [titleDraft, setTitleDraft] = useState(requirement.title ?? "");
  const [descDraft, setDescDraft] = useState(() => htmlToPlainText(requirement.description_html));
  const [isOriginModalOpen, setIsOriginModalOpen] = useState(false);
  const descRef = useRef<HTMLTextAreaElement | null>(null);

  const attachments = requirement.attachments ?? [];
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  const handleAttachmentsChange = useCallback(
    (updater: (current: TRequirementAssetRef[]) => TRequirementAssetRef[]) => {
      const next = updater(attachmentsRef.current);
      void onPatch({ attachments: next });
    },
    [onPatch]
  );

  const attachmentUploads = useRequirementAttachmentUploads({
    workspaceSlug,
    entityId: projectId,
    onChange: handleAttachmentsChange,
  });

  useEffect(() => {
    setTitleDraft(requirement.title ?? "");
  }, [requirement.id, requirement.title]);

  useEffect(() => {
    setDescDraft(htmlToPlainText(requirement.description_html));
  }, [requirement.id, requirement.description_html]);

  useEffect(() => {
    const el = descRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(60, el.scrollHeight)}px`;
  }, [descDraft, requirement.id]);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(requirement.title ?? "");
      return;
    }
    if (trimmed !== requirement.title) {
      void onPatch({ builtin: { title: trimmed } });
    }
  };

  const commitDescription = () => {
    const currentPlain = htmlToPlainText(requirement.description_html);
    if (descDraft.trim() !== currentPlain) {
      void onPatch({ builtin: { description_html: plainTextToHtml(descDraft) } });
    }
  };

  const categoryOptions = useMemo<TDetailSelectOption[]>(
    () => [
      { value: "", label: "未分类" },
      ...categories.map((c) => ({ value: c.id, label: c.label })),
    ],
    [categories]
  );

  const sourceOptions = useMemo<TDetailSelectOption[]>(
    () => [
      { value: "", label: "未指定" },
      ...sources.map((s) => ({ value: s.id, label: s.label })),
    ],
    [sources]
  );

  const stakeholderOptions = useMemo<TDetailSelectOption[]>(() => {
    const map = new Map<string, TDetailSelectOption>();
    for (const s of stakeholders) {
      map.set(s.id, { value: s.id, label: s.label });
    }
    for (const s of requirement.customer_stakeholders_detail ?? []) {
      if (!map.has(s.id)) {
        map.set(s.id, { value: s.id, label: s.label });
      }
    }
    return Array.from(map.values());
  }, [requirement.customer_stakeholders_detail, stakeholders]);

  const priorityOptions = useMemo<TDetailSelectOption[]>(
    () =>
      (["urgent", "high", "medium", "low", "none"] as TRequirementPriority[]).map((p) => ({
        value: p,
        label: CUSTOMER_REQUIREMENT_PRIORITY_LABEL[p],
        dotColor: PRIORITY_DOT_HEX[p],
      })),
    []
  );

  const statusOptions = useMemo<TDetailSelectOption[]>(
    () =>
      (["not_started", "projected", "in_progress", "closed"] as TRequirementItemStatus[]).map(
        (st) => ({
          value: st,
          label: CUSTOMER_REQUIREMENT_STATUS_LABEL[st] ?? st,
          dotColor: STATUS_DOT_HEX[st] ?? "#94a3b8",
        })
      ),
    []
  );

  const verNum = getDisplayVersionNumber(requirement);
  const versionLabel = requirement.approved_version
    ? `v${verNum} · 基线 v${requirement.approved_version}`
    : `v${verNum} · 尚无基线`;

  const origin = requirement.origin_ref;
  const originText = formatOriginRef(origin);
  const hasOriginLink = Boolean(origin?.link_url?.trim());

  const handleClickOrigin = () => {
    const url = origin?.link_url?.trim();
    if (url && /^https?:\/\//i.test(url)) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    if (contentEditable) {
      setIsOriginModalOpen(true);
    }
  };

  const showAttachmentSection =
    attachments.length > 0 || attachmentUploads.uploadingItems.length > 0 || contentEditable;

  const dateButtonClass = cx(
    "!h-8 !w-[calc(100%+16px)] !-ml-2 !justify-between !rounded-md !border !border-transparent !bg-transparent !px-2 !text-13 !font-medium !shadow-none transition-colors",
    contentEditable
      ? "hover:!border-subtle hover:!bg-layer-1-hover"
      : "!cursor-default !opacity-90"
  );

  return (
    <section
      id="sec-cr-definition"
      className="scroll-mt-4 overflow-hidden rounded-[10px] border border-subtle bg-surface-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle-1 px-5 py-3.5">
        <h3 className="text-14 font-semibold text-primary">需求定义</h3>
        <span className="shrink-0 rounded-md border border-subtle-1 bg-layer-1 px-2.5 py-1 font-code text-12 whitespace-nowrap text-tertiary">
          {versionLabel}
        </span>
      </div>

      <div className="px-5 py-[18px]">
        {/* 标题 */}
        <div className="mb-2.5">
          {contentEditable ? (
            <input
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder="输入客户需求标题"
              className="-ml-2 block w-[calc(100%+16px)] rounded-md border border-transparent bg-transparent px-2 py-1 text-20 leading-[1.35] font-semibold text-primary outline-none transition-colors hover:border-subtle hover:bg-layer-1 focus:border-accent-strong focus:bg-surface-1 focus:ring-2 focus:ring-accent-subtle"
            />
          ) : (
            <h2 className="py-1 text-20 leading-[1.35] font-semibold text-primary">
              {requirement.title || "未命名需求"}
            </h2>
          )}
        </div>

        {/* 描述（无灰底粗框，自适应高度） */}
        <textarea
          ref={descRef}
          rows={2}
          disabled={!contentEditable}
          value={descDraft}
          onChange={(e) => setDescDraft(e.target.value)}
          onBlur={commitDescription}
          placeholder="输入客户原始诉求与业务背景..."
          className="-ml-3 block min-h-[60px] w-[calc(100%+24px)] resize-none overflow-hidden rounded-lg border border-transparent bg-transparent px-3 py-2 text-14 leading-[1.68] text-secondary outline-none transition-colors placeholder:text-placeholder hover:border-subtle-1 hover:bg-layer-1 focus:border-accent-strong focus:bg-surface-1 focus:text-primary focus:ring-2 focus:ring-accent-subtle disabled:cursor-default disabled:hover:border-transparent disabled:hover:bg-transparent"
        />

        {/* 无框 4 列属性网格 */}
        <div className="mt-4 grid grid-cols-1 gap-x-5 gap-y-3.5 border-t border-subtle-1 pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>需求分类</span>
            <DetailSelect
              variant="property"
              disabled={!contentEditable}
              value={requirement.customer_category_id ?? ""}
              options={categoryOptions}
              placeholder="未分类"
              ariaLabel="需求分类"
              onChange={(val) => void onPatch({ customer_category_id: val || null })}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>需求来源</span>
            <DetailSelect
              variant="property"
              disabled={!contentEditable}
              value={requirement.customer_source_id ?? ""}
              options={sourceOptions}
              placeholder="未指定"
              ariaLabel="需求来源"
              onChange={(val) => void onPatch({ customer_source_id: val || null })}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>需求相关方</span>
            <DetailMultiSelect
              variant="property"
              commitOnClose
              disabled={!contentEditable}
              values={requirement.customer_stakeholder_ids ?? []}
              options={stakeholderOptions}
              placeholder="未指定"
              emptyMessage="暂无选项，请在「模板 › 数据字典」中维护「客户需求相关方」"
              ariaLabel="需求相关方"
              onChange={(vals) => void onPatch({ customer_stakeholder_ids: vals })}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>优先级</span>
            <DetailSelect
              variant="property"
              disabled={!contentEditable}
              value={requirement.priority ?? "none"}
              options={priorityOptions}
              ariaLabel="优先级"
              onChange={(val) =>
                void onPatch({ builtin: { priority: val as TRequirementPriority } })
              }
              renderValue={() => <CustomerPriorityBadge priority={requirement.priority} />}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>状态</span>
            <DetailSelect
              variant="property"
              disabled={!canEdit}
              value={requirement.status}
              options={statusOptions}
              ariaLabel="状态"
              onChange={(val) => onStatusChange(val as TRequirementItemStatus)}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>需求负责人</span>
            <MemberDropdown
              multiple
              disabled={!operationalEditable}
              value={
                requirement.assignee_ids && requirement.assignee_ids.length > 0
                  ? requirement.assignee_ids
                  : requirement.assignee_id
                    ? [requirement.assignee_id]
                    : []
              }
              onChange={(vals) => void onPatch({ assignee_ids: vals })}
              memberIds={members.map((m) => m.id)}
              placeholder="未分配"
              buttonVariant="border-with-text"
              className="h-8 w-full"
              buttonContainerClassName="w-full text-left"
              button={
                <span
                  className={cx(
                    "-ml-2 flex h-8 w-[calc(100%+16px)] items-center justify-between gap-1.5 rounded-md border border-transparent px-2 text-13 font-medium text-primary transition-colors",
                    operationalEditable && "hover:border-subtle hover:bg-layer-1-hover"
                  )}
                >
                  <CustomerAssigneeStack
                    assignees={getRequirementAssignees(requirement)}
                    size={18}
                    className="text-13 font-medium text-primary"
                  />
                  {operationalEditable && (
                    <ChevronDown className="size-3.5 shrink-0 text-placeholder" />
                  )}
                </span>
              }
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>提出人</span>
            <div className="flex h-8 items-center gap-2 text-13 font-medium text-secondary">
              {requirement.created_by_detail ? (
                <>
                  <Avatar
                    name={requirement.created_by_detail.display_name}
                    src={getFileURL(requirement.created_by_detail.avatar_url ?? "")}
                    fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(
                      requirement.created_by_detail
                    )}
                    size={18}
                    showTooltip={false}
                  />
                  <span className="truncate">{requirement.created_by_detail.display_name}</span>
                </>
              ) : (
                <span className="text-placeholder">—</span>
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>计划开始日期</span>
            <DateDropdown
              value={requirement.start_date}
              disabled={!contentEditable}
              placeholder="选择日期"
              formatToken="yyyy-MM-dd"
              buttonVariant="transparent-with-text"
              className="h-8 w-full"
              buttonContainerClassName="w-full"
              buttonClassName={dateButtonClass}
              labelClassName={cx(
                "!text-13 tabular-nums",
                requirement.start_date ? "!font-medium !text-primary" : "!font-normal !text-placeholder"
              )}
              icon={<CalendarDays className="size-3.5 shrink-0 text-placeholder" />}
              hideIcon={false}
              isClearable={contentEditable}
              onChange={(date) =>
                void onPatch({
                  builtin: { start_date: date ? renderFormattedPayloadDate(date) : null },
                })
              }
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>期望完成日期</span>
            <DateDropdown
              value={requirement.target_date}
              disabled={!contentEditable}
              placeholder="选择日期"
              formatToken="yyyy-MM-dd"
              buttonVariant="transparent-with-text"
              className="h-8 w-full"
              buttonContainerClassName="w-full"
              buttonClassName={dateButtonClass}
              labelClassName={cx(
                "!text-13 tabular-nums",
                requirement.target_date ? "!font-medium !text-primary" : "!font-normal !text-placeholder"
              )}
              icon={<CalendarDays className="size-3.5 shrink-0 text-placeholder" />}
              hideIcon={false}
              isClearable={contentEditable}
              onChange={(date) =>
                void onPatch({
                  builtin: { target_date: date ? renderFormattedPayloadDate(date) : null },
                })
              }
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={PROP_LABEL_CLASS}>所属模块</span>
            <div className="relative">
              <RequirementModuleDropdown
                workspaceSlug={workspaceSlug}
                projectCustomerId={projectId}
                value={requirement.module_id}
                valueName={requirement.module_name}
                disabled={!operationalEditable}
                placeholder="未归类"
                onChange={(nextModuleId) => void onUpdateModule(nextModuleId)}
                buttonClassName={cx(
                  "-ml-2 h-8 w-[calc(100%+16px)] rounded-md border border-transparent px-2 text-13 font-medium transition-colors",
                  operationalEditable && "pr-7 hover:border-subtle hover:bg-layer-1-hover"
                )}
                buttonTextClassName={
                  requirement.module_name ? "!text-primary" : "!font-normal !text-placeholder"
                }
              />
              {operationalEditable && (
                <ChevronDown className="pointer-events-none absolute top-1/2 right-0 size-3.5 -translate-y-1/2 text-placeholder" />
              )}
            </div>
          </div>

          {/* 原始需求出处（跨剩余 2 列，单行简洁展示） */}
          <div className="flex min-w-0 flex-col gap-1 sm:col-span-2 lg:col-span-2">
            <span className={PROP_LABEL_CLASS}>原始需求出处</span>
            <div className="flex h-8 items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleClickOrigin}
                disabled={!hasOriginLink && !contentEditable}
                title={hasOriginLink ? origin?.link_url : originText || "点击编辑原始需求出处"}
                className={cx(
                  "inline-flex min-w-0 items-center gap-1.5 text-left text-13 transition-colors",
                  originText
                    ? "font-medium text-accent-primary hover:underline"
                    : "font-normal text-placeholder hover:text-secondary"
                )}
              >
                <Link2 className="size-3.5 shrink-0" />
                <span className="truncate">{originText || "未填写来源文档与章节"}</span>
              </button>

              {contentEditable && (
                <button
                  type="button"
                  onClick={() => setIsOriginModalOpen(true)}
                  className="shrink-0 rounded px-1.5 py-0.5 text-12 font-medium text-accent-primary transition-colors hover:bg-accent-subtle"
                >
                  编辑
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 关闭原因提示条 */}
        {isClosed && (() => {
          const closeVisual = getCloseReasonVisual(requirement.close_reason_detail?.label);
          return (
            <div
              className={cx(
                "mt-4 rounded-lg border px-4 py-2.5 text-13",
                closeVisual.bannerClass
              )}
            >
              <strong className="font-semibold">
                已归档 · {requirement.close_reason_detail?.label ?? "已关闭"}
              </strong>
              {requirement.close_reason_note && <span> — {requirement.close_reason_note}</span>}
            </div>
          );
        })()}

        {/* 全站统一附件区 */}
        {showAttachmentSection && (
          <div className="mt-5 border-t border-subtle-1 pt-4">
            <RequirementAttachmentsSection
              workspaceSlug={workspaceSlug}
              entityId={projectId}
              entityKind="project_customer"
              requirementId={requirement.id}
              attachments={attachments}
              readOnly={!contentEditable}
              onChange={handleAttachmentsChange}
              uploads={attachmentUploads}
              isExpanded
            />
          </div>
        )}
      </div>

      <OriginRefModal
        isOpen={isOriginModalOpen}
        initialValue={requirement.origin_ref}
        isSaving={isSaving}
        onClose={() => setIsOriginModalOpen(false)}
        onSave={(nextOrigin) => onPatch({ origin_ref: nextOrigin })}
      />
    </section>
  );
}
