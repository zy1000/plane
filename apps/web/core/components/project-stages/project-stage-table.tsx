import type { ReactNode } from "react";
import { useMemo } from "react";
import { useParams } from "next/navigation";
import { ChevronRight, ClipboardCheck, Flag } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { TProjectStage, TUpdateProjectStagePayload } from "@plane/types";
import { Checkbox } from "@plane/ui";
import { cn } from "@plane/utils";
import { HoverEditableCell, HoverInlineTextCell } from "@/components/common/hover-editable-cell";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { TableExternalLink } from "@/components/common/table-external-link";
import { handleTableRowClick } from "@/helpers/table-interaction";
import { useCycleFilter } from "@/hooks/store/use-cycle-filter";
import { useAppRouter } from "@/hooks/use-app-router";
import type { TProjectStageFlashedCells } from "./bulk/use-project-stage-bulk-edit";
import {
  Empty,
  ProjectStageDateCell,
  ProjectStageDurationCell,
  ProjectStageOwnerCell,
  ProjectStageRatioCell,
} from "./project-stage-cells";
import { ProjectStageDelayedTag } from "./project-stage-delayed-tag";
import type { TProjectStageRow } from "./project-stage-rows";
import {
  collectProjectStageSubtreeIds,
  delayedDays,
  getProjectStageIssueTotal,
  getProjectStageProgress,
  sumProjectStageStateCounts,
  sumProjectStageSubtree,
} from "./project-stage-rows";
import { ProjectStageStatusCell } from "./project-stage-status-cell";

const I18N = "project_stage";

export type TProjectStageColumn =
  | "code"
  | "owner"
  | "ratio"
  | "start_date"
  | "end_date"
  | "duration_days"
  | "actual_start"
  | "actual_end"
  | "status"
  | "progress"
  | "cycle_count"
  | "issue_count";

export const PROJECT_STAGE_COLUMNS: TProjectStageColumn[] = [
  "code",
  "owner",
  "ratio",
  "start_date",
  "end_date",
  "duration_days",
  "actual_start",
  "actual_end",
  "status",
  "progress",
  "cycle_count",
  "issue_count",
];

const DEFAULT_STAGE_COLUMN_WIDTHS: Record<string, number> = {
  name: 300,
  code: 92,
  owner: 148,
  ratio: 88,
  start_date: 116,
  end_date: 116,
  duration_days: 88,
  actual_start: 96,
  actual_end: 96,
  status: 124,
  progress: 136,
  cycle_count: 88,
  issue_count: 88,
  actions: 184,
};

/** 「迭代 / 工作项」计数格：0 显示 —，大于 0 显示成外链，点了跳到对应列表 */
const CountCell = ({ count, title, onClick }: { count: number; title: string; onClick: () => void }) =>
  count > 0 ? (
    <TableExternalLink title={title} onClick={onClick} className="text-13 tabular-nums">
      {count}
    </TableExternalLink>
  ) : (
    <Empty />
  );

/** 同阶段评审 / 工作项表格：每格左边一道竖线，与行底线一起画出格子 */
const CELL_CLASS = "flex h-full min-w-0 items-center border-l border-subtle px-3";

const shortDate = (value: string) => value.slice(5, 10);

/** 行左侧留白里的勾选框：平时藏着，悬停该行或已经有勾选时才出来，不占列宽 */
const RowCheckbox = ({
  checked,
  indeterminate,
  visible,
  hoverGroup,
  title,
  onToggle,
}: {
  checked: boolean;
  indeterminate?: boolean;
  visible: boolean;
  hoverGroup: "header" | "row";
  title: string;
  onToggle: () => void;
}) => (
  <span
    className="absolute inset-y-0 left-1.5 z-[1] grid w-3.5 place-items-center"
    title={title}
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => event.stopPropagation()}
    role="presentation"
  >
    <Checkbox
      className="size-3.5 !outline-none"
      iconClassName="size-3"
      checked={checked}
      indeterminate={indeterminate}
      aria-label={title}
      onChange={onToggle}
      containerClassName={cn(
        "pointer-events-none opacity-0 transition-opacity",
        hoverGroup === "header"
          ? "group-hover/stage-header:pointer-events-auto group-hover/stage-header:opacity-100"
          : "group-hover/row:pointer-events-auto group-hover/row:opacity-100",
        (visible || checked) && "pointer-events-auto opacity-100"
      )}
    />
  </span>
);

export type TProjectStageTableSelection = {
  selectedSet: Set<string>;
  allSelected: boolean;
  someSelected: boolean;
  onToggle: (stageId: string) => void;
  onToggleAll: () => void;
};

export type TProjectStageRowActions = {
  onEdit: (stage: TProjectStage) => void;
  onAddChild: (stage: TProjectStage) => void;
  onDelete: (stage: TProjectStage) => void;
  /** 格子里就地改：负责人 / 占比 / 计划起止 / 周期 / 状态，每次只带改的那个字段 */
  onUpdate: (stage: TProjectStage, payload: TUpdateProjectStagePayload) => void;
};

/** 「操作」列的文字按钮（同产品分类页）；置灰时 title 说明原因 */
const ActionButton = ({
  title,
  onClick,
  disabled = false,
  danger = false,
  children,
}: {
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: ReactNode;
}) => (
  <button
    type="button"
    title={title}
    disabled={disabled}
    className={cn(
      "shrink-0 text-13 whitespace-nowrap hover:underline disabled:cursor-not-allowed disabled:text-placeholder disabled:no-underline",
      danger ? "text-danger-primary" : "text-accent-primary"
    )}
    onClick={(event) => {
      event.stopPropagation();
      onClick();
    }}
  >
    {children}
  </button>
);

/**
 * 树形阶段表：名称列带展开箭头 + 里程碑旗标 + 已延期标签，子阶段按深度缩进并画一段树线；
 * 有维护权限时负责人 / 占比 / 计划起止 / 周期 / 状态点格子就地改（同工作项表格），父阶段的占比
 * 是子之和、只读；实际日期跟着状态走、只读；名称与类型走编辑弹窗。行尾「操作」列常显编辑 / 新建子阶段 / 删除
 * 三个文字按钮；有子阶段或有评审已开始的阶段删除按钮置灰，悬停说明原因。
 */
export const ProjectStageTable = ({
  projectId,
  stages,
  rows,
  today,
  workloadRemaining,
  canManage,
  expandedIds,
  onToggleExpand,
  selection,
  actions,
  flashedCells,
  showCycleCount = true,
}: {
  projectId: string;
  /** 全量阶段（含折叠起来没出行的），迭代 / 工作项列要按子树合计 */
  stages: TProjectStage[];
  rows: TProjectStageRow[];
  /** `YYYY-MM-DD` */
  today: string;
  /** 叶子占比还可分配多少，占比格子校验用 */
  workloadRemaining: number;
  canManage: boolean;
  expandedIds: Set<string>;
  onToggleExpand: (stageId: string) => void;
  /** 不传就没有勾选（没有维护权限） */
  selection?: TProjectStageTableSelection;
  actions?: TProjectStageRowActions;
  flashedCells?: TProjectStageFlashedCells | null;
  /** 项目关了「迭代」功能时不出「迭代」计数列 */
  showCycleCount?: boolean;
}) => {
  const { t } = useTranslation();
  const { workspaceSlug } = useParams();
  const router = useAppRouter();
  const { updateFilters: updateCycleFilters } = useCycleFilter();
  const columns = useMemo(
    () => (showCycleCount ? PROJECT_STAGE_COLUMNS : PROJECT_STAGE_COLUMNS.filter((column) => column !== "cycle_count")),
    [showCycleCount]
  );
  const cycleTotals = useMemo(() => sumProjectStageSubtree(stages, (stage) => stage.cycle_count ?? 0), [stages]);
  // 列表口径（同阶段详情页的条数）：issue_count 含已归档 / 草稿，只给删除确认用
  const issueTotals = useMemo(() => sumProjectStageSubtree(stages, getProjectStageIssueTotal), [stages]);
  // 迭代列表按该阶段筛选后再跳；工作项进阶段详情页（列的就是该阶段含子阶段的工作项）
  const openCycles = (stage: TProjectStage) => {
    // 计数含子阶段，筛选也要带上整棵子树，否则父阶段点开是空列表
    updateCycleFilters(projectId, { stage: collectProjectStageSubtreeIds(stages, stage.id) });
    router.push(`/${workspaceSlug}/projects/${projectId}/cycles/`);
  };
  const stageHref = (stage: TProjectStage) => `/${workspaceSlug}/projects/${projectId}/stages/${stage.id}`;
  const openIssues = (stage: TProjectStage) => {
    router.push(stageHref(stage));
  };
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    DEFAULT_STAGE_COLUMN_WIDTHS,
    workspaceSlug ? `project-stages-column-widths:v1:${String(workspaceSlug)}` : undefined
  );
  const nameLocked = hasWidth("name");
  const gridTemplateColumns = useMemo(() => {
    const nameTrack = nameLocked ? `${widthOf("name")}px` : "minmax(260px, 1fr)";
    const middleTracks = columns.map((column, idx) => {
      const isLastVisible = !actions && idx === columns.length - 1;
      return nameLocked && isLastVisible ? `minmax(${widthOf(column)}px, 1fr)` : `${widthOf(column)}px`;
    });
    const actionsTrack = actions
      ? nameLocked
        ? `minmax(${widthOf("actions")}px, 1fr)`
        : `${widthOf("actions")}px`
      : "0px";
    return [nameTrack, ...middleTracks, actionsTrack].join(" ");
  }, [actions, columns, nameLocked, widthOf]);
  const unassigned = t(`${I18N}.table.unassigned`);
  const hasSelection = Boolean(selection && selection.selectedSet.size > 0);
  const onUpdate = canManage ? actions?.onUpdate : undefined;
  // 行是树先序铺的，看得见的行它的父也一定在行里
  const stageById = new Map(rows.map(({ stage }) => [stage.id, stage]));

  const renderCell = (column: TProjectStageColumn, stage: TProjectStage, hasChildren: boolean) => {
    const update = onUpdate ? (payload: TUpdateProjectStagePayload) => onUpdate(stage, payload) : undefined;
    const parent = stage.parent_id ? stageById.get(stage.parent_id) : undefined;
    switch (column) {
      case "code":
        return <span className="font-mono text-12 tabular-nums text-tertiary">{stage.code}</span>;
      case "owner":
        return (
          <HoverEditableCell canEdit={Boolean(update)} className="-mx-3 w-[calc(100%+1.5rem)] px-3">
            {({ closeEditing }) => (
              <ProjectStageOwnerCell
                stage={stage}
                projectId={projectId}
                unassigned={unassigned}
                onClose={closeEditing}
                onChange={update && ((ownerId) => update({ owner_id: ownerId }))}
              />
            )}
          </HoverEditableCell>
        );
      case "ratio":
        return (
          <HoverEditableCell
            canEdit={Boolean(update && !hasChildren)}
            compactPadding
            className="-mx-3 w-[calc(100%+1.5rem)] px-3"
          >
            {({ closeEditing }) => (
              <ProjectStageRatioCell
                stage={stage}
                hasChildren={hasChildren}
                workloadRemaining={workloadRemaining}
                onClose={closeEditing}
                onChange={update && ((ratio) => update({ workload_ratio: ratio }))}
              />
            )}
          </HoverEditableCell>
        );
      case "start_date":
        // 必填不可清空；有周期时结束会跟着顺延，开始不受当前结束限制（同编辑弹窗）
        return (
          <HoverEditableCell canEdit={Boolean(update)} compactPadding className="-mx-3 w-[calc(100%+1.5rem)] px-3">
            {({ closeEditing }) => (
              <ProjectStageDateCell
                value={stage.start_date}
                minDate={parent?.start_date}
                maxDate={(stage.duration_days ? null : stage.end_date) ?? parent?.end_date}
                clearable={false}
                onClose={closeEditing}
                onChange={update && ((date) => date && update({ start_date: date }))}
              />
            )}
          </HoverEditableCell>
        );
      case "end_date":
        return (
          <HoverEditableCell canEdit={Boolean(update)} compactPadding className="-mx-3 w-[calc(100%+1.5rem)] px-3">
            {({ closeEditing }) => (
              <ProjectStageDateCell
                value={stage.end_date}
                isLate={stage.is_delayed}
                minDate={stage.start_date ?? parent?.start_date}
                maxDate={parent?.end_date}
                clearable
                onClose={closeEditing}
                onChange={update && ((date) => update({ end_date: date }))}
              />
            )}
          </HoverEditableCell>
        );
      case "duration_days":
        return (
          <HoverEditableCell canEdit={Boolean(update)} compactPadding className="-mx-3 w-[calc(100%+1.5rem)] px-3">
            {({ closeEditing }) => (
              <ProjectStageDurationCell
                stage={stage}
                onClose={closeEditing}
                onChange={update && ((days) => update({ duration_days: days }))}
              />
            )}
          </HoverEditableCell>
        );
      case "actual_start":
        return stage.actual_start ? (
          <span className="text-13 tabular-nums text-secondary">{shortDate(stage.actual_start)}</span>
        ) : (
          <Empty />
        );
      case "actual_end":
        return stage.actual_end ? (
          <span className="text-13 tabular-nums text-secondary">{shortDate(stage.actual_end)}</span>
        ) : (
          <Empty />
        );
      case "status":
        return (
          <HoverEditableCell canEdit={Boolean(update)} className="-mx-3 w-[calc(100%+1.5rem)] px-3">
            {({ closeEditing }) => (
              <ProjectStageStatusCell
                status={stage.status}
                onClose={closeEditing}
                onChange={update && ((status) => update({ status }))}
              />
            )}
          </HoverEditableCell>
        );
      case "cycle_count":
        return (
          <CountCell
            count={cycleTotals.get(stage.id) ?? 0}
            title={t(`${I18N}.table.cycle_count`)}
            onClick={() => openCycles(stage)}
          />
        );
      case "issue_count":
        return (
          <CountCell
            count={issueTotals.get(stage.id) ?? 0}
            title={t(`${I18N}.table.issue_count`)}
            onClick={() => openIssues(stage)}
          />
        );
      case "progress": {
        // 含子阶段；已完成 ÷（总数 − 已取消），同阶段详情页
        const progress = getProjectStageProgress(sumProjectStageStateCounts(stages, stage.id));
        if (progress.total === 0) return <Empty />;
        return (
          <span className="flex w-full min-w-0 items-center gap-2" title={`${progress.percent}%`}>
            <span className="block h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-layer-3">
              <span className="block h-full rounded-full bg-success-primary" style={{ width: `${progress.percent}%` }} />
            </span>
            <span className="shrink-0 text-12 tabular-nums text-secondary">
              {progress.completed}/{progress.effective}
            </span>
          </span>
        );
      }
    }
  };

  return (
    <div className="min-w-fit">
      <div
        className="group/stage-header sticky top-0 z-[2] grid h-9 items-center border-b border-subtle bg-layer-1 text-12 text-tertiary"
        style={{ gridTemplateColumns }}
      >
        {selection && (
          <RowCheckbox
            checked={selection.allSelected}
            indeterminate={selection.someSelected}
            visible={hasSelection}
            hoverGroup="header"
            title={t(`${I18N}.bulk.select_all`)}
            onToggle={selection.onToggleAll}
          />
        )}
        <span data-col-key="name" className="group/header relative flex h-full min-w-0 items-center pr-3 pl-6">
          <span className="truncate">{t(`${I18N}.table.name`)}</span>
          <ColumnResizeHandle minWidth={180} onResize={(w) => setWidth("name", w)} />
        </span>
        {columns.map((column) => (
          <span key={column} data-col-key={column} className={cn(CELL_CLASS, "group/header relative")}>
            <span className="truncate">{t(`${I18N}.table.${column}`)}</span>
            <ColumnResizeHandle
              minWidth={64}
              onResizeStart={lockPrecedingColumns}
              onResize={(w) => setWidth(column, w)}
            />
          </span>
        ))}
        {actions ? (
          <span data-col-key="actions" className={cn(CELL_CLASS, "group/header relative")}>
            <span className="truncate">{t(`${I18N}.table.actions`)}</span>
            <ColumnResizeHandle
              minWidth={120}
              onResizeStart={lockPrecedingColumns}
              onResize={(w) => setWidth("actions", w)}
            />
          </span>
        ) : (
          <span />
        )}
      </div>

      {rows.map(({ stage, depth, hasChildren, isExpanded }) => {
        const flashed = flashedCells?.ids.has(stage.id) ? flashedCells.columns : null;
        const selected = selection?.selectedSet.has(stage.id) ?? false;
        const rowHref = stageHref(stage);
        return (
          <div
            key={stage.id}
            onClick={(event) => handleTableRowClick(event, () => router.push(rowHref), { href: rowHref })}
            className={cn(
              "group/row relative grid h-11 cursor-pointer items-center border-b border-subtle transition-colors",
              selected ? "bg-accent-subtle" : "hover:bg-layer-1"
            )}
            style={{ gridTemplateColumns }}
          >
            {selection && (
              <RowCheckbox
                checked={selected}
                visible={hasSelection}
                hoverGroup="row"
                title={t(`${I18N}.bulk.select_row`)}
                onToggle={() => selection.onToggle(stage.id)}
              />
            )}
            <span
              className="relative flex h-full min-w-0 items-center gap-1.5"
              style={{ paddingLeft: 24 + depth * 20 }}
            >
              {depth > 0 && (
                <span
                  className="absolute top-0 h-1/2 w-3 rounded-bl-md border-b border-l border-subtle"
                  style={{ left: 24 + depth * 20 - 12 }}
                  aria-hidden
                />
              )}
              {hasChildren ? (
                <button
                  type="button"
                  data-row-click-ignore="true"
                  className="grid size-5 shrink-0 place-items-center rounded text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
                  aria-expanded={isExpanded}
                  aria-label={t(isExpanded ? `${I18N}.table.collapse` : `${I18N}.table.expand`)}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleExpand(stage.id);
                  }}
                >
                  <ChevronRight className={cn("size-3.5 transition-transform", isExpanded && "rotate-90")} />
                </button>
              ) : (
                <span className="size-5 shrink-0" aria-hidden />
              )}
              <HoverInlineTextCell
                value={stage.name}
                canEdit={Boolean(onUpdate)}
                onSave={(name) => onUpdate?.(stage, { name })}
                editLabel={t(`${I18N}.table.edit`)}
                compactPadding
                className={cn("min-w-0 flex-1 pl-0.5", !onUpdate && "pr-3")}
                inputClassName="text-13"
                renderDisplay={() => (
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                    <span
                      className={cn("truncate text-13", depth === 0 ? "font-medium text-primary" : "text-primary")}
                      title={stage.name}
                    >
                      {stage.name}
                    </span>
                    {stage.is_milestone && (
                      <span
                        className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-layer-3 px-1.5 text-11 font-medium text-secondary"
                        title={t(`${I18N}.milestone`)}
                      >
                        <Flag className="size-3" />
                        {t(`${I18N}.milestone`)}
                      </span>
                    )}
                    {stage.is_delayed && stage.end_date && (
                      <ProjectStageDelayedTag days={delayedDays(stage.end_date, today)} />
                    )}
                    {hasChildren && (
                      <span className="shrink-0 text-11 text-placeholder">
                        {t(`${I18N}.table.children`, { count: stage.children_count })}
                      </span>
                    )}
                    {stage.review_count > 0 && (
                      <span
                        className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-layer-3 px-1.5 text-11 font-medium text-tertiary"
                        title={t(`${I18N}.table.review_count_hint`)}
                      >
                        <ClipboardCheck className="size-3" />
                        {t(`${I18N}.table.review_count`, { count: stage.review_count })}
                      </span>
                    )}
                  </span>
                )}
              />
            </span>
            {columns.map((column) => (
              <span
                key={column}
                className={cn(CELL_CLASS, "transition-colors duration-700", flashed?.has(column) && "bg-success-subtle")}
              >
                {renderCell(column, stage, hasChildren)}
              </span>
            ))}
            {actions ? (
              <span
                data-row-click-ignore="true"
                onClick={(event) => event.stopPropagation()}
                className={cn(CELL_CLASS, "cursor-default gap-3")}
              >
                <ActionButton onClick={() => actions.onEdit(stage)}>{t(`${I18N}.table.edit`)}</ActionButton>
                <ActionButton onClick={() => actions.onAddChild(stage)}>{t(`${I18N}.table.add_child`)}</ActionButton>
                <ActionButton
                  danger
                  title={
                    hasChildren
                      ? t(`${I18N}.table.delete_blocked_children`)
                      : stage.started_review_count > 0
                        ? t(`${I18N}.table.delete_blocked_started`, { count: stage.started_review_count })
                        : undefined
                  }
                  disabled={hasChildren || stage.started_review_count > 0}
                  onClick={() => actions.onDelete(stage)}
                >
                  {t(`${I18N}.table.delete`)}
                </ActionButton>
              </span>
            ) : (
              <span />
            )}
          </div>
        );
      })}
    </div>
  );
};
