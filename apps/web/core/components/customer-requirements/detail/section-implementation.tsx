import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  ISearchIssueResponse,
  TIssue,
  TProjectRequirementCreatePayload,
  TRequirement,
  TRisk,
} from "@plane/types";
import { Avatar, CustomMenu } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { AddWorkItemsModal } from "@/components/core/modals/add-work-items-modal";
import { CreateUpdateIssueModal } from "@/components/issues/issue-modal/modal";
import { IssuePeekOverview } from "@/components/issues/peek-overview";
import { ProjectRequirementCreateModal } from "@/components/projects/requirements/project-requirement-create-modal";
import { RequirementPickerModal } from "@/components/requirements/requirement-picker-modal";
import { RiskLevelBadge, RiskStatusBadge } from "@/components/risks/badges";
import { RiskCodeLabel } from "@/components/risks/risk-code-label";
import { RiskSelectModal } from "@/components/risks/risk-select-modal";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProducts } from "@/hooks/store/use-products";
import { useProject } from "@/hooks/store/use-project";
import { useProjectIssueTypes } from "@/hooks/store/use-project-issue-types";
import { useProjectProducts } from "@/hooks/store/use-project-products";
import { useAppRouter } from "@/hooks/use-app-router";
import { RequirementService } from "@/services/requirement.service";
import type {
  TCustomerRequirementImplementationSummary,
  TCustomerRequirementLinkedTestCase,
  TCustomerRequirementWorkbenchDevReq,
  TCustomerRequirementWorkbenchIssue,
} from "@/types/customer-requirement";
import {
  CR_CARD_ACCENT_BTN,
  CR_CARD_SEC_BTN,
  CR_PILL_BASE_CLASS,
  CR_PILL_TONE,
  CUSTOMER_REQUIREMENT_PRIORITY_LABEL,
  CUSTOMER_REQUIREMENT_STATUS_LABEL,
  cx,
} from "../constants";
import { CustomerTestCasePickerModal } from "../modals/customer-testcase-picker-modal";

const reqService = new RequirementService();

const EXEC_STATUS_BADGE: Record<string, { label: string; className: string }> = {
  passed: { label: "通过", className: CR_PILL_TONE.ok },
  failed: { label: "失败", className: CR_PILL_TONE.danger },
  blocked: { label: "阻塞", className: CR_PILL_TONE.warn },
  pending: { label: "待执行", className: CR_PILL_TONE.slate },
};

const MENU_PANEL_CLASS =
  "min-w-[172px] !overflow-y-auto rounded-lg border border-subtle bg-surface-1 p-1 shadow-raised-200";

const MENU_GROUP_LABEL_CLASS = "px-2.5 pt-1.5 pb-0.5 text-12 font-medium text-placeholder";

const MENU_DIVIDER_CLASS = "my-1 border-t border-subtle-1";

const MENU_ITEM_CLASS =
  "rounded-md px-2.5 py-1.5 text-13 font-medium text-primary hover:bg-layer-1-hover";

const UNLINK_BTN_CLASS =
  "rounded px-1.5 py-0.5 text-12 font-medium whitespace-nowrap text-tertiary transition-colors hover:bg-danger-subtle hover:text-danger-primary";

type TProps = {
  workspaceSlug: string;
  projectId: string;
  requirement: TRequirement;
  implementation: {
    summary: TCustomerRequirementImplementationSummary;
    dev_requirements: TCustomerRequirementWorkbenchDevReq[];
    tasks: TCustomerRequirementWorkbenchIssue[];
    test_cases: TCustomerRequirementLinkedTestCase[];
    defects: TCustomerRequirementWorkbenchIssue[];
    risks: TRisk[];
  };
  canEdit: boolean;
  onLinkDevRequirements: (ids: string[]) => Promise<boolean>;
  onUnlinkDevRequirement: (id: string) => Promise<boolean>;
  onLinkIssues: (ids: string[]) => Promise<boolean>;
  onUnlinkIssue: (id: string) => Promise<boolean>;
  onLinkTestCases: (ids: string[]) => Promise<boolean>;
  onUnlinkTestCase: (id: string) => Promise<boolean>;
  onLinkRisks: (ids: string[]) => Promise<boolean>;
  onUnlinkRisk: (id: string) => Promise<boolean>;
  onRefresh: () => void;
};

/**
 * 实现状态追踪区块（去套娃盒子：顶部轻量指标条 + 三个清净轻分割子分节）。
 */
export function SectionImplementation({
  workspaceSlug,
  projectId,
  requirement,
  implementation,
  canEdit,
  onLinkDevRequirements,
  onUnlinkDevRequirement,
  onLinkIssues,
  onUnlinkIssue,
  onLinkTestCases,
  onUnlinkTestCase,
  onLinkRisks,
  onUnlinkRisk,
  onRefresh,
}: TProps) {
  const router = useAppRouter();
  const { getProjectById } = useProject();
  const { setPeekIssue } = useIssueDetail();
  const { issueTypes } = useProjectIssueTypes(workspaceSlug, projectId);
  const { products, isLoading: isProductsLoading } = useProducts(workspaceSlug);
  const { links: linkedProducts } = useProjectProducts({ workspaceSlug, projectId });

  const isClosed = requirement.status === "closed";
  const editable = canEdit && !isClosed;

  const [isDevReqPickerOpen, setIsDevReqPickerOpen] = useState(false);
  const [isDevReqCreateOpen, setIsDevReqCreateOpen] = useState(false);
  const [issuePickerTitle, setIssuePickerTitle] = useState<string | null>(null);
  const [createIssueKind, setCreateIssueKind] = useState<"task" | "defect" | null>(null);
  const [isTestCasePickerOpen, setIsTestCasePickerOpen] = useState(false);
  const [isRiskPickerOpen, setIsRiskPickerOpen] = useState(false);

  const defectTypeId = useMemo(
    () => issueTypes?.find((t) => t.category_name === "缺陷" || t.system_key === "bug")?.id,
    [issueTypes]
  );
  const taskTypeId = useMemo(
    () =>
      issueTypes?.find(
        (t) => t.category_name !== "缺陷" && (t.system_key === "task" || t.is_default)
      )?.id ?? issueTypes?.find((t) => t.category_name !== "缺陷")?.id,
    [issueTypes]
  );

  const linkedProductIdSet = useMemo(
    () => new Set(linkedProducts.map((lp) => lp.product)),
    [linkedProducts]
  );
  const defaultProductId = linkedProducts[0]?.product ?? products[0]?.id ?? null;

  const {
    summary,
    dev_requirements: devReqs,
    tasks,
    test_cases: testCases,
    defects,
    risks,
  } = implementation;

  const targetLabel = `${requirement.display_id || ""} ${requirement.title}`.trim();

  const handleLinkPickedIssues = async (rows: ISearchIssueResponse[]) => {
    const ok = await onLinkIssues(rows.map((r) => r.id));
    if (!ok) throw new Error("关联失败");
    setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${rows.length} 项` });
  };

  const handleCreateDevRequirement = async (payload: TProjectRequirementCreatePayload) => {
    const res = await reqService.createProjectRequirement(workspaceSlug, projectId, payload);
    if (res.requirement?.id) {
      await onLinkDevRequirements([res.requirement.id]);
    } else {
      onRefresh();
    }
    return res;
  };

  const openWorkItemPeek = (issue: TCustomerRequirementWorkbenchIssue) => {
    setPeekIssue({
      workspaceSlug,
      projectId: issue.project_id || projectId,
      issueId: issue.id,
      isArchived: Boolean(issue.archived_at),
    });
  };

  const statusChips = [
    summary.done > 0 ? { label: "已完成", count: summary.done, dotColor: "#10b981" } : null,
    summary.in_progress > 0
      ? { label: "进行中", count: summary.in_progress, dotColor: "#2563eb" }
      : null,
    summary.blocked > 0 ? { label: "阻塞中", count: summary.blocked, dotColor: "#ef4444" } : null,
    summary.todo > 0 ? { label: "未开始", count: summary.todo, dotColor: "#94a3b8" } : null,
  ].filter((x): x is { label: string; count: number; dotColor: string } => Boolean(x));

  return (
    <section
      id="sec-cr-implementation"
      className="scroll-mt-4 overflow-hidden rounded-[10px] border border-subtle bg-surface-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle-1 px-5 py-3.5">
        <h3 className="text-14 font-semibold text-primary">实现状态追踪</h3>

        {editable && (
          <CustomMenu
            placement="bottom-end"
            closeOnSelect
            customButtonClassName={CR_CARD_ACCENT_BTN}
            optionsClassName={MENU_PANEL_CLASS}
            customButton={
              <>
                <span>添加</span>
                <ChevronDown className="size-3.5 opacity-80" />
              </>
            }
            ariaLabel="添加研发需求或任务"
          >
            <div className={MENU_GROUP_LABEL_CLASS}>研发需求</div>
            <CustomMenu.MenuItem
              className={MENU_ITEM_CLASS}
              onClick={() => setIsDevReqPickerOpen(true)}
            >
              关联已有研发需求
            </CustomMenu.MenuItem>
            <CustomMenu.MenuItem
              className={MENU_ITEM_CLASS}
              onClick={() => setIsDevReqCreateOpen(true)}
            >
              新建并关联研发需求
            </CustomMenu.MenuItem>
            <div className={MENU_DIVIDER_CLASS} />
            <div className={MENU_GROUP_LABEL_CLASS}>开发任务</div>
            <CustomMenu.MenuItem
              className={MENU_ITEM_CLASS}
              onClick={() => setIssuePickerTitle("关联工作项")}
            >
              关联已有开发任务
            </CustomMenu.MenuItem>
            <CustomMenu.MenuItem
              className={MENU_ITEM_CLASS}
              onClick={() => setCreateIssueKind("task")}
            >
              新建并关联开发任务
            </CustomMenu.MenuItem>
          </CustomMenu>
        )}
      </div>

      <div className="px-5 py-[18px]">
        {/* 顶部轻量指标条（无灰底套盒） */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4 border-b border-subtle-1 pb-4">
          <div className="flex min-w-[220px] max-w-[460px] flex-1 items-center gap-3.5">
            <span className="text-13 font-medium whitespace-nowrap text-secondary">
              综合实现进度
            </span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-layer-3">
              <div
                className="h-full rounded-full bg-accent-primary transition-all"
                style={{ width: `${summary.pct}%` }}
              />
            </div>
            <span className="text-18 leading-none font-bold whitespace-nowrap text-accent-primary tabular-nums">
              {summary.pct}%
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3.5">
            {statusChips.length === 0 ? (
              <span className="text-12 text-tertiary">尚未拆解研发需求或任务</span>
            ) : (
              statusChips.map((chip) => (
                <span
                  key={chip.label}
                  className="inline-flex items-center gap-1.5 text-13 whitespace-nowrap text-secondary"
                >
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: chip.dotColor }}
                  />
                  <span>{chip.label}</span>
                  <span className="font-semibold text-primary tabular-nums">{chip.count}</span>
                </span>
              ))
            )}
          </div>
        </div>

        {/* 子分节 1：研发需求与开发任务 */}
        <div>
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-13 font-semibold text-primary">
              <span>研发需求与开发任务</span>
              <span className="text-12 font-medium text-tertiary tabular-nums">
                {devReqs.length + tasks.length}
              </span>
            </span>
          </div>

          {devReqs.length === 0 && tasks.length === 0 ? (
            <div className="py-5 text-center text-13 text-placeholder">
              暂未关联研发需求或开发任务
            </div>
          ) : (
            <div className="horizontal-scrollbar scrollbar-sm overflow-x-auto rounded-lg border border-subtle-1">
              <table className="w-full min-w-[660px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-subtle-1 bg-layer-1 text-12 font-medium text-tertiary">
                    <th className="w-[128px] px-3 py-2.5">编号</th>
                    <th className="w-[98px] px-3 py-2.5">类型</th>
                    <th className="px-3 py-2.5">标题</th>
                    <th className="w-[116px] px-3 py-2.5">负责人</th>
                    <th className="w-[100px] px-3 py-2.5">执行状态</th>
                    <th className="w-[108px] px-3 py-2.5">截止日期</th>
                    {editable && <th className="w-[72px] px-3 py-2.5 text-right">操作</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle-1 text-13 text-primary">
                  {devReqs.map((dr) => (
                    <tr key={`dr-${dr.id}`} className="hover:bg-layer-1/60">
                      <td className="px-3 py-2.5 font-code text-12 font-semibold whitespace-nowrap text-accent-primary">
                        {dr.display_id}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.purple)}>
                          研发需求
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (dr.product_id) {
                              router.push(
                                `/${workspaceSlug}/products/${dr.product_id}/requirements/${dr.id}`
                              );
                            }
                          }}
                          className="text-left font-medium text-primary hover:text-accent-primary hover:underline"
                        >
                          {dr.title || "未命名研发需求"}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {dr.assignee_detail ? (
                          <span className="inline-flex items-center gap-1.5 text-13 text-secondary">
                            <Avatar
                              name={dr.assignee_detail.display_name}
                              src={getFileURL(dr.assignee_detail.avatar_url ?? "")}
                              fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(
                                dr.assignee_detail
                              )}
                              size={18}
                              showTooltip={false}
                            />
                            <span className="truncate">{dr.assignee_detail.display_name}</span>
                          </span>
                        ) : (
                          <span className="text-13 text-placeholder">未分配</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={cx(
                            CR_PILL_BASE_CLASS,
                            dr.status === "released" || dr.status === "closed"
                              ? CR_PILL_TONE.ok
                              : dr.status === "in_progress" || dr.status === "projected"
                                ? CR_PILL_TONE.info
                                : CR_PILL_TONE.slate
                          )}
                        >
                          {CUSTOMER_REQUIREMENT_STATUS_LABEL[dr.status] ?? dr.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-12 whitespace-nowrap text-tertiary tabular-nums">
                        {dr.target_date || "—"}
                      </td>
                      {editable && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void onUnlinkDevRequirement(dr.id)}
                            className={UNLINK_BTN_CLASS}
                          >
                            解除
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}

                  {tasks.map((task) => {
                    const owner = task.assignees_detail?.[0];
                    const stateTone =
                      task.state_group === "completed"
                        ? CR_PILL_TONE.ok
                        : task.state_group === "started"
                          ? CR_PILL_TONE.info
                          : CR_PILL_TONE.slate;

                    return (
                      <tr key={`task-${task.id}`} className="hover:bg-layer-1/60">
                        <td className="px-3 py-2.5 font-code text-12 font-semibold whitespace-nowrap text-accent-primary">
                          {task.code}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.slate)}>
                            {task.type_name || "任务"}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => openWorkItemPeek(task)}
                            className="text-left font-medium text-primary hover:text-accent-primary hover:underline"
                          >
                            {task.name}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {owner ? (
                            <span className="inline-flex items-center gap-1.5 text-13 text-secondary">
                              <Avatar
                                name={owner.display_name}
                                src={getFileURL(owner.avatar_url ?? "")}
                                fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(owner)}
                                size={18}
                                showTooltip={false}
                              />
                              <span className="truncate">{owner.display_name}</span>
                            </span>
                          ) : (
                            <span className="text-13 text-placeholder">未分配</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className={cx(CR_PILL_BASE_CLASS, stateTone)}>
                            {task.state_name || "未开始"}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-12 whitespace-nowrap text-tertiary tabular-nums">
                          {task.target_date || "—"}
                        </td>
                        {editable && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void onUnlinkIssue(task.id)}
                              className={UNLINK_BTN_CLASS}
                            >
                              解除
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 子分节 2：测试用例 */}
        <div className="mt-4 border-t border-subtle-1 pt-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-13 font-semibold text-primary">
              <span>测试用例</span>
              <span className="text-12 font-medium text-tertiary tabular-nums">
                {testCases.length}
              </span>
            </span>
            {editable && (
              <button
                type="button"
                onClick={() => setIsTestCasePickerOpen(true)}
                className={CR_CARD_SEC_BTN}
              >
                关联用例
              </button>
            )}
          </div>

          {testCases.length === 0 ? (
            <div className="py-4 text-center text-13 text-placeholder">暂未关联测试用例</div>
          ) : (
            <div className="divide-y divide-subtle-1 border-t border-subtle-1">
              {testCases.map((tc) => {
                const execMeta = EXEC_STATUS_BADGE[tc.execution_status] ?? EXEC_STATUS_BADGE.pending;
                return (
                  <div
                    key={tc.id}
                    className="flex items-center justify-between gap-3 px-1 py-2.5 text-13 hover:bg-layer-1/60"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="shrink-0 font-code text-12 font-semibold whitespace-nowrap text-accent-primary">
                        {tc.code || "TC"}
                      </span>
                      <span className="truncate text-primary" title={tc.name}>
                        {tc.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={cx(CR_PILL_BASE_CLASS, execMeta.className)}>
                        {execMeta.label}
                      </span>
                      {editable && (
                        <button
                          type="button"
                          onClick={() => void onUnlinkTestCase(tc.id)}
                          className={UNLINK_BTN_CLASS}
                        >
                          解除
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 子分节 3：缺陷与风险 */}
        <div className="mt-4 border-t border-subtle-1 pt-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-13 font-semibold text-primary">
              <span>缺陷与风险</span>
              <span className="text-12 font-medium text-tertiary tabular-nums">
                {defects.length + risks.length}
              </span>
            </span>
            {editable && (
              <CustomMenu
                placement="bottom-end"
                closeOnSelect
                customButtonClassName={CR_CARD_SEC_BTN}
                optionsClassName={MENU_PANEL_CLASS}
                customButton={
                  <>
                    <span>关联缺陷或风险</span>
                    <ChevronDown className="size-3.5 opacity-75" />
                  </>
                }
                ariaLabel="关联缺陷或项目风险"
              >
                <CustomMenu.MenuItem
                  className={MENU_ITEM_CLASS}
                  onClick={() => setIssuePickerTitle("关联缺陷")}
                >
                  关联已有缺陷
                </CustomMenu.MenuItem>
                <CustomMenu.MenuItem
                  className={MENU_ITEM_CLASS}
                  onClick={() => setCreateIssueKind("defect")}
                >
                  新建并关联缺陷
                </CustomMenu.MenuItem>
                <div className={MENU_DIVIDER_CLASS} />
                <CustomMenu.MenuItem
                  className={MENU_ITEM_CLASS}
                  onClick={() => setIsRiskPickerOpen(true)}
                >
                  关联项目风险
                </CustomMenu.MenuItem>
              </CustomMenu>
            )}
          </div>

          {defects.length === 0 && risks.length === 0 ? (
            <div className="py-4 text-center text-13 text-placeholder">暂未关联缺陷与风险</div>
          ) : (
            <div className="divide-y divide-subtle-1 border-t border-subtle-1">
              {defects.map((bug) => (
                <div
                  key={`bug-${bug.id}`}
                  className="flex items-center justify-between gap-3 px-1 py-2.5 text-13 hover:bg-layer-1/60"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="shrink-0 font-code text-12 font-semibold whitespace-nowrap text-danger-primary">
                      {bug.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => openWorkItemPeek(bug)}
                      className="truncate text-left text-primary hover:text-accent-primary hover:underline"
                    >
                      {bug.name}
                    </button>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.slate)}>
                      缺陷 · {CUSTOMER_REQUIREMENT_PRIORITY_LABEL[bug.priority] ?? "一般"}
                    </span>
                    <span
                      className={cx(
                        CR_PILL_BASE_CLASS,
                        bug.state_group === "completed" || bug.state_group === "cancelled"
                          ? CR_PILL_TONE.ok
                          : CR_PILL_TONE.danger
                      )}
                    >
                      {bug.state_name || "待修复"}
                    </span>
                    {editable && (
                      <button
                        type="button"
                        onClick={() => void onUnlinkIssue(bug.id)}
                        className={UNLINK_BTN_CLASS}
                      >
                        解除
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {risks.map((risk) => (
                <div
                  key={`risk-${risk.id}`}
                  className="flex items-center justify-between gap-3 px-1 py-2.5 text-13 hover:bg-layer-1/60"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <RiskCodeLabel risk={risk} className="shrink-0 whitespace-nowrap" />
                    <button
                      type="button"
                      onClick={() =>
                        router.push(`/${workspaceSlug}/projects/${projectId}/risks?peek=${risk.id}`)
                      }
                      className="truncate text-left text-primary hover:text-accent-primary hover:underline"
                    >
                      {risk.name}
                    </button>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <RiskLevelBadge level={risk.risk_level} />
                    <RiskStatusBadge status={risk.status} />
                    {editable && (
                      <button
                        type="button"
                        onClick={() => void onUnlinkRisk(risk.id)}
                        className={UNLINK_BTN_CLASS}
                      >
                        解除
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 选择器与创建弹窗 */}
      <RequirementPickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={isDevReqPickerOpen}
        targetKind="customer_requirement"
        targetLabel={targetLabel}
        exclude={{ customerRequirementId: requirement.id }}
        onClose={() => setIsDevReqPickerOpen(false)}
        onSubmit={async (ids) => {
          const ok = await onLinkDevRequirements(ids);
          if (ok) {
            setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${ids.length} 条研发需求` });
          }
        }}
      />

      {isDevReqCreateOpen && (
        <ProjectRequirementCreateModal
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          projectName={getProjectById(projectId)?.name}
          products={products}
          isProductsLoading={isProductsLoading}
          linkedProductIds={linkedProductIdSet}
          defaultProductId={defaultProductId}
          onClose={() => setIsDevReqCreateOpen(false)}
          onSubmit={handleCreateDevRequirement}
        />
      )}

      <AddWorkItemsModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        kind="customer_requirement"
        targetId={requirement.id}
        title={issuePickerTitle ?? "关联工作项"}
        targetLabel={targetLabel}
        isOpen={Boolean(issuePickerTitle)}
        handleClose={() => setIssuePickerTitle(null)}
        handleOnSubmit={handleLinkPickedIssues}
      />

      {createIssueKind && (
        <CreateUpdateIssueModal
          isOpen
          modalTitle={createIssueKind === "defect" ? "新建关联缺陷" : "新建关联任务"}
          data={
            {
              project_id: projectId,
              type_id: createIssueKind === "defect" ? defectTypeId : taskTypeId,
            } as Partial<TIssue>
          }
          onClose={() => setCreateIssueKind(null)}
          onSubmit={async (created) => {
            if (created?.id) {
              await onLinkIssues([created.id]);
            }
          }}
        />
      )}

      <CustomerTestCasePickerModal
        isOpen={isTestCasePickerOpen}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        customerRequirementId={requirement.id}
        multiple
        linkedCaseIds={testCases.map((tc) => tc.id)}
        onClose={() => setIsTestCasePickerOpen(false)}
        onSubmit={async (selected) => {
          const ok = await onLinkTestCases(selected.map((s) => s.id));
          if (ok) {
            setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${selected.length} 条测试用例` });
          }
        }}
      />

      <RiskSelectModal
        isOpen={isRiskPickerOpen}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        linkedRiskIds={risks.map((r) => r.id)}
        onClose={() => setIsRiskPickerOpen(false)}
        onSubmit={async (riskIds) => {
          const ok = await onLinkRisks(riskIds);
          if (!ok) throw new Error("关联风险失败");
          setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${riskIds.length} 条项目风险` });
        }}
      />

      <IssuePeekOverview />
    </section>
  );
}
