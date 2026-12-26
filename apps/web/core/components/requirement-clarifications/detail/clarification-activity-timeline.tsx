/**
 * 需求澄清活动时间线：100% 沿用工作项详情「收敛版」时间线视觉原语（timeline-primitives.tsx）。
 *
 * - 页签：全部 / 流转 N / 修改 N，右侧「最早在前 / 最新在前」排序切换；
 * - 按天分组（今天 / 昨天 / M月d日）；
 * - 同 batch_key（或 10 分钟内同人相邻修改）合并为一条「修改了 N 项」，收起列字段名，展开逐行 旧 → 新，
 *   富文本字段可展开 InlineTextDiff 查看行内变化。
 */
import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { Check, ChevronDown, CircleDot, Clock, Plus } from "lucide-react";
import { E_SORT_ORDER } from "@plane/constants";
import type { TRequirementClarificationActivity, TRequirementClarificationStatus } from "@plane/types";
import { cn } from "@plane/utils";
import { InlineTextDiff } from "@/components/common/inline-text-diff";
import { ActivitySortRoot } from "@/components/issues/issue-detail/issue-activity/sort-root";
import {
  ActivityTime,
  Arrow,
  AvatarNode,
  DotNode,
  StatusNode,
  TimelineDaySeparator,
  TimelineRow,
  Value,
  useTimelineDayLabel,
} from "@/components/issues/issue-detail/issue-activity/timeline/timeline-primitives";
import { CLARIFICATION_FIELD_LABELS, CLARIFICATION_STATUS_LABEL } from "../constants";

type TTabKey = "all" | "transition" | "edit";

const MERGE_WINDOW_MS = 10 * 60 * 1000;

const FIELD_LABELS: Record<string, string> = {
  status: CLARIFICATION_FIELD_LABELS.status,
  assignee: CLARIFICATION_FIELD_LABELS.assignee,
  proposer: CLARIFICATION_FIELD_LABELS.proposer,
  open_date: CLARIFICATION_FIELD_LABELS.open_date,
  close_date: CLARIFICATION_FIELD_LABELS.close_date,
  product_categories: CLARIFICATION_FIELD_LABELS.product_categories,
  ref_doc: CLARIFICATION_FIELD_LABELS.ref_doc,
  page_section: CLARIFICATION_FIELD_LABELS.page_section,
  original_requirement: CLARIFICATION_FIELD_LABELS.original_requirement,
  question: CLARIFICATION_FIELD_LABELS.question,
  answer: CLARIFICATION_FIELD_LABELS.answer,
  remark: CLARIFICATION_FIELD_LABELS.remark,
  dev_requirement: "研发需求",
  customer_requirement: "客户需求",
  attachment: CLARIFICATION_FIELD_LABELS.attachments,
};

const RICH_FIELDS = new Set(["original_requirement", "question", "answer"]);

type TTimelineEntry =
  | { id: string; kind: "created"; at: string; activity: TRequirementClarificationActivity }
  | { id: string; kind: "transition"; at: string; activity: TRequirementClarificationActivity }
  | { id: string; kind: "edits"; at: string; activities: TRequirementClarificationActivity[] };

const actorDisplayName = (act: TRequirementClarificationActivity) =>
  act.actor_detail?.display_name || act.actor_detail?.first_name || "系统";

const statusLabel = (code: string | null | undefined) =>
  code ? (CLARIFICATION_STATUS_LABEL[code as TRequirementClarificationStatus] ?? code) : "—";

const canMergeEdits = (prev: TRequirementClarificationActivity, curr: TRequirementClarificationActivity): boolean => {
  if ((prev.actor ?? "") !== (curr.actor ?? "")) return false;
  if (prev.batch_key && curr.batch_key && prev.batch_key === curr.batch_key) return true;
  const t1 = Date.parse(prev.created_at);
  const t2 = Date.parse(curr.created_at);
  return !Number.isNaN(t1) && !Number.isNaN(t2) && Math.abs(t2 - t1) <= MERGE_WINDOW_MS;
};

const buildEntries = (activities: TRequirementClarificationActivity[]): TTimelineEntry[] => {
  const sorted = [...activities].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const entries: TTimelineEntry[] = [];

  for (const act of sorted) {
    if (act.verb === "created") {
      entries.push({ id: act.id, kind: "created", at: act.created_at, activity: act });
      continue;
    }
    if (act.verb === "status_changed") {
      entries.push({ id: act.id, kind: "transition", at: act.created_at, activity: act });
      continue;
    }
    const last = entries[entries.length - 1];
    if (last && last.kind === "edits" && canMergeEdits(last.activities[last.activities.length - 1], act)) {
      last.activities.push(act);
      last.at = act.created_at;
    } else {
      entries.push({ id: act.id, kind: "edits", at: act.created_at, activities: [act] });
    }
  }
  return entries;
};

const RichDiffToggle = ({ beforeText, afterText }: { beforeText: string; afterText: string }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-secondary">
        更新了内容
        {(beforeText || afterText) && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="ml-1.5 text-12 text-accent-primary hover:underline"
          >
            {open ? "收起变化" : "查看变化"}
          </button>
        )}
      </span>
      {open && (
        <div className="rounded-md border border-subtle bg-surface-1 px-2.5 py-2 text-12 leading-relaxed">
          <InlineTextDiff before={beforeText} after={afterText} />
        </div>
      )}
    </div>
  );
};

const SingleActivityDetail = ({ act }: { act: TRequirementClarificationActivity }) => {
  const field = act.field ?? "";
  const extra = (act.extra ?? {}) as Record<string, string | undefined>;
  if (act.verb === "linked" || act.verb === "unlinked") {
    const verbText = act.verb === "linked" ? "关联了" : "取消关联";
    const kindText = FIELD_LABELS[field] ?? field;
    const code = extra.target_code || act.new_value || act.old_value || "";
    const title = extra.target_title || "";
    return (
      <span className="text-secondary">
        {verbText}
        {kindText} <span className="font-mono text-12 text-primary">{code}</span>
        {title ? <span className="ml-1 text-tertiary">{title}</span> : null}
      </span>
    );
  }
  if (act.verb === "attachment_uploaded") {
    return (
      <span className="text-secondary">
        上传了附件 <Value>{act.new_value || extra.filename || ""}</Value>
      </span>
    );
  }
  if (act.verb === "attachment_deleted") {
    return (
      <span className="text-secondary">
        删除了附件 <Value old>{act.old_value || extra.filename || ""}</Value>
      </span>
    );
  }
  if (RICH_FIELDS.has(field)) {
    return <RichDiffToggle beforeText={extra.before_text ?? ""} afterText={extra.after_text ?? ""} />;
  }
  const before = act.old_value ?? "";
  const after = act.new_value ?? "";
  if (!before && after) {
    return (
      <span className="text-secondary">
        设为 <Value>{after}</Value>
      </span>
    );
  }
  if (before && !after) {
    return (
      <span className="text-secondary">
        清空了 <Value old>{before}</Value>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Value old>{before || "空"}</Value>
      <Arrow />
      <Value>{after || "空"}</Value>
    </span>
  );
};

const EditGroupRow = ({
  activities,
  isFirst,
  isLast,
}: {
  activities: TRequirementClarificationActivity[];
  isFirst: boolean;
  isLast: boolean;
}) => {
  const [expanded, setExpanded] = useState(false);
  const first = activities[0];
  const last = activities[activities.length - 1];
  const actor = actorDisplayName(first);

  if (activities.length === 1) {
    const fieldLabel = FIELD_LABELS[first.field ?? ""] ?? first.field ?? "";
    const isDirectSentence =
      first.verb === "linked" ||
      first.verb === "unlinked" ||
      first.verb === "attachment_uploaded" ||
      first.verb === "attachment_deleted";

    return (
      <TimelineRow node={<DotNode />} isFirst={isFirst} isLast={isLast}>
        <div className="flex min-h-7 items-baseline gap-1.5 pt-0.5 text-13 leading-5">
          <span className="font-medium text-primary">{actor}</span>
          {!isDirectSentence && fieldLabel && <span className="text-tertiary">修改了{fieldLabel}</span>}
          <div className="min-w-0 flex-1">
            <SingleActivityDetail act={first} />
          </div>
          <ActivityTime value={first.created_at} />
        </div>
      </TimelineRow>
    );
  }

  const fieldNames = [...new Set(activities.map((a) => FIELD_LABELS[a.field ?? ""] ?? a.field ?? "字段"))].join("、");

  return (
    <TimelineRow node={<DotNode />} isFirst={isFirst} isLast={isLast}>
      <div className="group/edit flex flex-col">
        <div className="flex min-h-7 items-baseline gap-1.5 pt-0.5 text-13 leading-5">
          <span className="font-medium text-primary">{actor}</span>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex min-w-0 items-center gap-1 text-left text-tertiary hover:text-primary"
          >
            <span className="shrink-0">修改了 {activities.length} 项</span>
            <span className="truncate text-12 text-placeholder">{fieldNames}</span>
            <ChevronDown
              className={cn(
                "size-3.5 shrink-0 text-tertiary transition-transform",
                expanded ? "rotate-180 opacity-100" : "opacity-0 group-hover/edit:opacity-100"
              )}
            />
          </button>
          <ActivityTime value={last.created_at} />
        </div>
        {expanded && (
          <ul className="mt-1.5 rounded-lg border border-subtle bg-layer-1 px-3 py-2">
            {activities.map((act) => {
              const label = FIELD_LABELS[act.field ?? ""] ?? act.field ?? "字段";
              return (
                <li
                  key={act.id}
                  className="grid grid-cols-[172px_minmax(0,1fr)] items-start gap-x-3 py-1 text-13 leading-5"
                >
                  <span className="text-12 text-tertiary">{label}</span>
                  <div className="min-w-0">
                    <SingleActivityDetail act={act} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </TimelineRow>
  );
};

export function ClarificationActivityTimeline({
  activities,
}: {
  activities: TRequirementClarificationActivity[];
}) {
  const [activeTab, setActiveTab] = useState<TTabKey>("all");
  const [sortOrder, setSortOrder] = useState<E_SORT_ORDER>(E_SORT_ORDER.DESC);
  const formatDay = useTimelineDayLabel();

  const { days, transitionCount, editCount, firstId, lastId } = useMemo(() => {
    const entries = buildEntries(activities);
    const transitions = entries.filter((e) => e.kind === "transition").length;
    const edits = entries.filter((e) => e.kind === "edits").length;

    let filtered = entries;
    if (activeTab === "transition") filtered = entries.filter((e) => e.kind === "transition");
    else if (activeTab === "edit") filtered = entries.filter((e) => e.kind === "edits");

    const ordered = sortOrder === E_SORT_ORDER.DESC ? [...filtered].reverse() : filtered;
    const grouped: { dayKey: string; items: TTimelineEntry[] }[] = [];
    for (const entry of ordered) {
      const parsed = parseISO(entry.at);
      const dayKey = Number.isNaN(parsed.getTime()) ? "unknown" : format(parsed, "yyyy-MM-dd");
      const lastGroup = grouped[grouped.length - 1];
      if (!lastGroup || lastGroup.dayKey !== dayKey) {
        grouped.push({ dayKey, items: [entry] });
      } else {
        lastGroup.items.push(entry);
      }
    }
    return {
      days: grouped,
      transitionCount: transitions,
      editCount: edits,
      firstId: ordered[0]?.id,
      lastId: ordered[ordered.length - 1]?.id,
    };
  }, [activities, activeTab, sortOrder]);

  const tabs: { key: TTabKey; label: string; count?: number }[] = [
    { key: "all", label: "全部" },
    { key: "transition", label: "流转", count: transitionCount },
    { key: "edit", label: "修改", count: editCount },
  ];

  return (
    <section className="border-t border-subtle pt-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-13 transition-colors",
                  active
                    ? "bg-layer-1 font-medium text-primary"
                    : "text-tertiary hover:bg-layer-transparent-hover hover:text-secondary"
                )}
              >
                <span>{tab.label}</span>
                {typeof tab.count === "number" && (
                  <span className="text-12 text-tertiary tabular-nums">{tab.count}</span>
                )}
              </button>
            );
          })}
        </div>

        <ActivitySortRoot
          variant="label"
          sortOrder={sortOrder}
          toggleSort={() =>
            setSortOrder((curr) => (curr === E_SORT_ORDER.ASC ? E_SORT_ORDER.DESC : E_SORT_ORDER.ASC))
          }
        />
      </div>

      {days.length === 0 ? (
        <p className="py-6 text-center text-13 text-placeholder">暂无相关活动记录</p>
      ) : (
        <ol className="list-none p-0">
          {days.map((group, groupIndex) => (
            <div key={group.dayKey}>
              <TimelineDaySeparator label={formatDay(group.dayKey)} isFirst={groupIndex === 0} />
              {group.items.map((entry) => {
                const isFirst = entry.id === firstId;
                const isLast = entry.id === lastId;

                if (entry.kind === "created") {
                  const act = entry.activity;
                  const actor = actorDisplayName(act);
                  const initialAssignee = (act.extra as { assignee_name?: string })?.assignee_name;
                  return (
                    <TimelineRow
                      key={entry.id}
                      node={
                        act.actor_detail ? (
                          <AvatarNode name={actor} src={act.actor_detail.avatar_url ?? undefined} />
                        ) : (
                          <StatusNode icon={Plus} tone="accent" />
                        )
                      }
                      isFirst={isFirst}
                      isLast={isLast}
                    >
                      <div className="flex min-h-7 items-baseline gap-1.5 pt-0.5 text-13 leading-5">
                        <span className="font-medium text-primary">{actor}</span>
                        <span className="text-secondary">创建了需求澄清</span>
                        <ActivityTime value={act.created_at} />
                      </div>
                      {initialAssignee && (
                        <p className="mt-0.5 text-12 text-tertiary">初始负责人：{initialAssignee}</p>
                      )}
                    </TimelineRow>
                  );
                }

                if (entry.kind === "transition") {
                  const act = entry.activity;
                  const actor = actorDisplayName(act);
                  const toStatus = act.new_value as TRequirementClarificationStatus;
                  const tone = toStatus === "closed" ? "success" : toStatus === "pending" ? "warning" : "accent";
                  const Icon = toStatus === "closed" ? Check : toStatus === "pending" ? Clock : CircleDot;
                  const note = (act.extra as { note?: string })?.note;
                  return (
                    <TimelineRow
                      key={entry.id}
                      node={<StatusNode icon={Icon} tone={tone} />}
                      isFirst={isFirst}
                      isLast={isLast}
                    >
                      <div className="flex min-h-7 items-baseline gap-1.5 pt-0.5 text-14 leading-5">
                        <span className="font-medium text-primary">{actor}</span>
                        <span className="text-secondary">
                          将状态从 <span className="text-tertiary">{statusLabel(act.old_value)}</span> 改为{" "}
                          <span className="font-medium text-primary">{statusLabel(act.new_value)}</span>
                        </span>
                        <ActivityTime value={act.created_at} />
                      </div>
                      {note && <p className="mt-0.5 text-12 text-tertiary">{note}</p>}
                    </TimelineRow>
                  );
                }

                return <EditGroupRow key={entry.id} activities={entry.activities} isFirst={isFirst} isLast={isLast} />;
              })}
            </div>
          ))}
        </ol>
      )}
    </section>
  );
}
