import type {
  IUserLite,
  TCustomerRequirementChangePrimarySummary,
  TDataDictionaryItemLite,
  TRequirementChangeItem,
  TRequirementChangeSnapshot,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import { CUSTOMER_REQUIREMENT_VERIFY_METHODS } from "@/types/customer-requirement";
import {
  CR_PILL_BASE_CLASS,
  CR_PILL_TONE,
  CUSTOMER_REQUIREMENT_PRIORITY_LABEL,
  cx,
  formatOriginRef,
} from "../constants";

const VERIFY_METHOD_LABEL_MAP: Record<string, string> = Object.fromEntries(
  CUSTOMER_REQUIREMENT_VERIFY_METHODS.map((m) => [m.key, m.label])
);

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

const getVersionTransitionLabel = (item: {
  change_type?: string;
  base_version?: number | null;
}): string => {
  const base = item.base_version;
  if (item.change_type === "delete") {
    return `${base ? `v${base}` : "草稿"} → 删除`;
  }
  const fromLabel = base ? `v${base}` : "草稿";
  const toLabel = `v${(base ?? 0) + 1}`;
  return `${fromLabel} → ${toLabel}`;
};

type TSnapshotCardProps = {
  snapshot: TRequirementChangeSnapshot;
  membersById: Map<string, IUserLite>;
  categoriesById: Map<string, string>;
  sourcesById: Map<string, string>;
  stakeholdersById: Map<string, string>;
  primarySummary?: TCustomerRequirementChangePrimarySummary | null;
  isPrimaryItem: boolean;
  isDelete?: boolean;
};

function ChangeOrderSnapshotCard({
  snapshot,
  membersById,
  categoriesById,
  sourcesById,
  stakeholdersById,
  primarySummary,
  isPrimaryItem,
  isDelete = false,
}: TSnapshotCardProps) {
  const categoryLabel =
    snapshot.customer_category_label ||
    (snapshot.customer_category_id ? categoriesById.get(snapshot.customer_category_id) : "") ||
    (isPrimaryItem ? primarySummary?.customer_category_label : "") ||
    "未分类";

  const sourceLabel =
    snapshot.customer_source_label ||
    (snapshot.customer_source_id ? sourcesById.get(snapshot.customer_source_id) : "") ||
    (isPrimaryItem ? primarySummary?.customer_source_label : "") ||
    "未设置";

  const stakeholderLabels =
    snapshot.customer_stakeholder_labels && snapshot.customer_stakeholder_labels.length > 0
      ? snapshot.customer_stakeholder_labels
      : snapshot.customer_stakeholder_ids && snapshot.customer_stakeholder_ids.length > 0
        ? snapshot.customer_stakeholder_ids
            .map((id) => stakeholdersById.get(id))
            .filter((lbl): lbl is string => Boolean(lbl))
        : isPrimaryItem && primarySummary?.customer_stakeholder_labels?.length
          ? primarySummary.customer_stakeholder_labels
          : [];
  const stakeholderLabel = stakeholderLabels.length > 0 ? stakeholderLabels.join("、") : "未设置";

  const priorityKey = snapshot.priority ?? (isPrimaryItem ? primarySummary?.priority : null) ?? "none";
  const priorityLabel = CUSTOMER_REQUIREMENT_PRIORITY_LABEL[priorityKey] ?? priorityKey;

  const assignee: IUserLite | null =
    (snapshot.assignee_id ? membersById.get(snapshot.assignee_id) ?? null : null) ??
    (isPrimaryItem ? primarySummary?.assignee_detail ?? null : null);

  const targetDate = snapshot.target_date || "未设置";
  const originText = formatOriginRef(snapshot.origin_ref) || "未填写";
  const plainDesc = htmlToPlainText(snapshot.description_html);
  const acs = snapshot.acceptance_criteria ?? [];

  return (
    <div className="space-y-3.5">
      {isDelete && (
        <div className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-12 font-semibold text-[#b91c1c] dark:border-danger-subtle dark:bg-danger-subtle/30 dark:text-danger-primary">
          申请删除以下已通过基线的客户需求，审批通过后将归档删除
        </div>
      )}

      {/* 6 项核心属性格 */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-[3px] rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[11px] py-2 dark:border-subtle-1 dark:bg-layer-1">
          <span className="text-11 font-medium text-[#94a3b8]">需求分类</span>
          <span className="truncate text-[12.5px] font-semibold text-[#0f172a] dark:text-primary">
            {categoryLabel}
          </span>
        </div>

        <div className="flex min-w-0 flex-col gap-[3px] rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[11px] py-2 dark:border-subtle-1 dark:bg-layer-1">
          <span className="text-11 font-medium text-[#94a3b8]">需求来源</span>
          <span className="truncate text-[12.5px] font-semibold text-[#0f172a] dark:text-primary">
            {sourceLabel}
          </span>
        </div>

        <div className="flex min-w-0 flex-col gap-[3px] rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[11px] py-2 dark:border-subtle-1 dark:bg-layer-1">
          <span className="text-11 font-medium text-[#94a3b8]">需求相关方</span>
          <span
            className="truncate text-[12.5px] font-semibold text-[#0f172a] dark:text-primary"
            title={stakeholderLabel}
          >
            {stakeholderLabel}
          </span>
        </div>

        <div className="flex min-w-0 flex-col gap-[3px] rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[11px] py-2 dark:border-subtle-1 dark:bg-layer-1">
          <span className="text-11 font-medium text-[#94a3b8]">优先级</span>
          <span className="truncate text-[12.5px] font-semibold text-[#0f172a] dark:text-primary">
            {priorityLabel}
          </span>
        </div>

        <div className="flex min-w-0 flex-col gap-[3px] rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[11px] py-2 dark:border-subtle-1 dark:bg-layer-1">
          <span className="text-11 font-medium text-[#94a3b8]">负责人</span>
          <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold text-[#0f172a] dark:text-primary">
            {assignee ? (
              <>
                <Avatar
                  name={assignee.display_name}
                  src={getFileURL(assignee.avatar_url ?? "")}
                  fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(assignee)}
                  size={19}
                  showTooltip={false}
                />
                <span className="truncate">{assignee.display_name}</span>
              </>
            ) : (
              <span className="font-normal text-[#94a3b8]">未分配</span>
            )}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-[3px] rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[11px] py-2 dark:border-subtle-1 dark:bg-layer-1">
          <span className="text-11 font-medium text-[#94a3b8]">期望完成</span>
          <span className="truncate text-[12.5px] font-semibold text-[#0f172a] tabular-nums dark:text-primary">
            {targetDate}
          </span>
        </div>

        <div className="flex min-w-0 flex-col gap-[3px] rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[11px] py-2 dark:border-subtle-1 dark:bg-layer-1">
          <span className="text-11 font-medium text-[#94a3b8]">原始出处</span>
          <span
            className="truncate text-[12.5px] font-semibold text-[#0f172a] dark:text-primary"
            title={originText}
          >
            {originText}
          </span>
        </div>
      </div>

      {/* 需求描述 */}
      <div>
        <div className="mb-1.5 text-[11.5px] font-bold text-[#64748b] dark:text-tertiary">
          需求描述
        </div>
        <div className="rounded-[9px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[14px] py-3 text-[12.5px] leading-[1.7] whitespace-pre-wrap text-[#0f172a] dark:border-subtle-1 dark:bg-layer-1 dark:text-primary">
          {plainDesc || <span className="text-[#94a3b8]">未填写需求描述</span>}
        </div>
      </div>

      {/* 验收标准 */}
      {acs.length > 0 && (
        <div>
          <div className="mb-1.5 text-[11.5px] font-bold text-[#64748b] dark:text-tertiary">
            验收标准（{acs.length} 项）
          </div>
          <div className="space-y-1.5">
            {acs.map((ac) => (
              <div
                key={ac.id || ac.code}
                className="flex items-start justify-between gap-2.5 rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-surface-1 px-3 py-2 text-[12.5px] dark:border-subtle-1 dark:bg-layer-2"
              >
                <span className="mt-0.5 shrink-0 rounded-[4px] bg-[#eef6fd] px-1.5 py-[1px] font-code text-11 font-bold text-[#0062a8] dark:bg-accent-subtle dark:text-accent-primary">
                  {ac.code || "AC"}
                </span>
                <span className="min-w-0 flex-1 leading-[1.5] text-[#0f172a] dark:text-primary">
                  {ac.text}
                </span>
                {ac.method && (
                  <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.slate)}>
                    {VERIFY_METHOD_LABEL_MAP[ac.method] ?? ac.method}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

type TProps = {
  items: TRequirementChangeItem[];
  members: IUserLite[];
  categories: TDataDictionaryItemLite[];
  sources: TDataDictionaryItemLite[];
  stakeholders: TDataDictionaryItemLite[];
  primarySummary?: TCustomerRequirementChangePrimarySummary | null;
  onOpenRequirementDetail: (requirementId: string) => void;
};

/**
 * 变更单右侧主审阅内容卡：
 * - 需求变更评审：圆角容器 + 柔和红/绿 +/- 标记对比；
 * - 首次基线评审：结构化需求快照（属性、描述、验收标准）；
 * - 删除评审：删除提示 + 拟删需求快照。
 */
export function ChangeOrderReviewContent({
  items,
  members,
  categories,
  sources,
  stakeholders,
  primarySummary,
  onOpenRequirementDetail,
}: TProps) {
  const membersById = new Map(members.map((m) => [m.id, m]));
  const categoriesById = new Map(categories.map((c) => [c.id, c.label]));
  const sourcesById = new Map(sources.map((s) => [s.id, s.label]));
  const stakeholdersById = new Map(stakeholders.map((s) => [s.id, s.label]));

  const isCreateOnly = items.length > 0 && items.every((it) => it.change_type === "create");
  const isDeleteOnly = items.length > 0 && items.every((it) => it.change_type === "delete");
  const totalDiffs = items.reduce((sum, it) => {
    if (it.change_type === "create" || it.change_type === "delete") return sum;
    return sum + (it.customer_diffs?.length ?? 0);
  }, 0);

  const cardTitle = isCreateOnly
    ? "首次基线审阅内容"
    : isDeleteOnly
      ? "删除评审内容"
      : "变更字段对比";

  const countBadgeText =
    isCreateOnly || isDeleteOnly
      ? `${items.length} 条需求`
      : totalDiffs > 0
        ? `${totalDiffs} 项改动`
        : `${items.length} 条需求`;

  return (
    <div className="shrink-0 overflow-hidden rounded-[12px] border border-[rgba(15,23,42,0.09)] bg-surface-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-subtle">
      <div className="flex items-center justify-between gap-2.5 border-b border-[rgba(15,23,42,0.06)] px-4 py-3 dark:border-subtle-1">
        <div className="flex items-center gap-2 text-13 font-bold text-[#0f172a] dark:text-primary">
          <span>{cardTitle}</span>
          <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.brand)}>{countBadgeText}</span>
        </div>
      </div>

      <div className="p-4">
        {items.length === 0 ? (
          <div className="rounded-[9px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] p-4 text-center text-12 text-[#64748b] dark:border-subtle-1 dark:bg-layer-1">
            暂无审阅明细
          </div>
        ) : (
          <div className="divide-y divide-[rgba(15,23,42,0.06)] dark:divide-subtle-1">
            {items.map((item, idx) => {
              const diffs = item.customer_diffs ?? [];
              const snapshot = item.proposed_snapshot ?? item.before_snapshot;
              const isPrimaryItem =
                idx === 0 || (primarySummary?.id != null && primarySummary.id === item.target_id);

              return (
                <div key={item.id} className={idx > 0 ? "pt-4 mt-4" : ""}>
                  {items.length > 1 && (
                    <div className="mb-2.5 flex items-center justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-2 text-13 font-bold text-[#0f172a] dark:text-primary">
                        {item.display_id && (
                          <span className="shrink-0 font-code text-[11.5px] font-bold text-[#0062a8] dark:text-accent-primary">
                            {item.display_id}
                          </span>
                        )}
                        <span className="truncate">{item.title || "未命名需求"}</span>
                        <span className="shrink-0 rounded-[4px] bg-[rgba(15,23,42,0.05)] px-1.5 py-[1px] font-code text-[10.5px] font-semibold text-[#64748b] dark:bg-layer-3 dark:text-tertiary">
                          {getVersionTransitionLabel(item)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenRequirementDetail(item.target_id)}
                        className="shrink-0 text-12 font-semibold text-[#0062a8] hover:underline dark:text-accent-primary"
                      >
                        查看需求
                      </button>
                    </div>
                  )}

                  {item.change_type === "create" && snapshot ? (
                    <ChangeOrderSnapshotCard
                      snapshot={snapshot}
                      membersById={membersById}
                      categoriesById={categoriesById}
                      sourcesById={sourcesById}
                      stakeholdersById={stakeholdersById}
                      primarySummary={primarySummary}
                      isPrimaryItem={isPrimaryItem}
                    />
                  ) : item.change_type === "delete" && snapshot ? (
                    <ChangeOrderSnapshotCard
                      snapshot={snapshot}
                      membersById={membersById}
                      categoriesById={categoriesById}
                      sourcesById={sourcesById}
                      stakeholdersById={stakeholdersById}
                      primarySummary={primarySummary}
                      isPrimaryItem={isPrimaryItem}
                      isDelete
                    />
                  ) : diffs.length === 0 ? (
                    <div className="rounded-[9px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-3.5 py-3 text-12 text-[#64748b] dark:border-subtle-1 dark:bg-layer-1">
                      无核心字段变化。
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-[10px] border border-[rgba(15,23,42,0.09)] dark:border-subtle">
                      <div className="grid grid-cols-[128px_minmax(0,1fr)_minmax(0,1fr)] border-b border-[rgba(15,23,42,0.09)] bg-[#f8fafc] text-[11.5px] font-semibold text-[#64748b] dark:border-subtle dark:bg-layer-1 dark:text-tertiary">
                        <div className="px-3 py-2">变更字段</div>
                        <div className="border-l border-[rgba(15,23,42,0.06)] px-3 py-2 dark:border-subtle-1">
                          变更前
                        </div>
                        <div className="border-l border-[rgba(15,23,42,0.06)] px-3 py-2 dark:border-subtle-1">
                          变更后
                        </div>
                      </div>

                      <div className="divide-y divide-[rgba(15,23,42,0.06)] dark:divide-subtle-1">
                        {diffs.map((d) => {
                          const oldVal = d.old_value || "—";
                          const newVal = d.new_value || "—";
                          const isShortOld = oldVal.length <= 28 && !oldVal.includes("\n");

                          return (
                            <div
                              key={d.field_key}
                              className="grid grid-cols-[128px_minmax(0,1fr)_minmax(0,1fr)] text-[12.5px]"
                            >
                              <div className="bg-surface-1 px-3 py-[11px] font-semibold text-[#334155] dark:text-secondary">
                                {d.field_label}
                              </div>
                              <div className="flex items-start gap-[7px] border-l border-[rgba(15,23,42,0.06)] bg-[#fff7f7] px-[13px] py-[11px] leading-[1.6] whitespace-pre-wrap text-[#9f1239] dark:border-subtle-1 dark:bg-danger-subtle/25 dark:text-danger-primary">
                                <span
                                  aria-hidden
                                  className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-[#ffe4e6] font-code text-11 font-bold text-[#be123c] dark:bg-danger-subtle dark:text-danger-primary"
                                >
                                  −
                                </span>
                                <span
                                  className={cx(
                                    "min-w-0 break-words",
                                    isShortOld &&
                                      oldVal !== "—" &&
                                      "line-through decoration-[rgba(159,18,57,0.45)]"
                                  )}
                                >
                                  {oldVal}
                                </span>
                              </div>
                              <div className="flex items-start gap-[7px] border-l border-[rgba(15,23,42,0.06)] bg-[#f2fdf7] px-[13px] py-[11px] leading-[1.6] font-medium whitespace-pre-wrap text-[#065f46] dark:border-subtle-1 dark:bg-success-subtle/25 dark:text-success-primary">
                                <span
                                  aria-hidden
                                  className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-[#d1fae5] font-code text-11 font-bold text-[#047857] dark:bg-success-subtle dark:text-success-primary"
                                >
                                  +
                                </span>
                                <span className="min-w-0 break-words">{newVal}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
