"use client";

import React from "react";
import { Transition } from "@headlessui/react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHead } from "@/components/core/page-title";
import { Breadcrumbs } from "@plane/ui";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { RESIZABLE_ANTD_TABLE_COMPONENTS, useColumnWidths } from "@/components/common/resizable-table-head";
import { TestHubEntityBar } from "@/components/qa/shared/testhub-entity-bar";
import { Row, Col, Card, Input, Tag, Spin, message, Button, Table, Select, Dropdown } from "antd";
import { AppModal as Modal } from "@/components/common/app-modal";
import { DownOutlined } from "@ant-design/icons";
import * as LucideIcons from "lucide-react";
import debounce from "lodash-es/debounce";
import { CaseService as CaseApiService } from "@/services/qa/case.service";
import { PlanService as PlanApiService } from "@/services/qa/plan.service";
import { getEnums } from "@/components/qa/shared/testhub/util";
import {
  RichTextEditor,
  STEPS_TABLE_TH_STYLE,
  STEPS_TABLE_TD_STYLE,
  STEPS_TABLE_ANTD_CLASSNAME,
  StepsTableFrame,
} from "../cases/util";
import { TitleInput } from "../cases/update-modal/title-input";
import { CaseMetaForm } from "../cases/update-modal/case-meta-form";
import { RequirementDisplayPanel } from "../cases/requirement-display-panel";
import { CaseReviewRecordsTable } from "../cases/case-review-records-table";
import { useMember } from "@/hooks/store/use-member";
import { useUser } from "@/hooks/store/user";
import { useProjectNavigationPreferences } from "@/hooks/use-navigation-preferences";
import { WorkItemDisplayModal } from "../cases/work-item-display-modal";
import { workItemTypeName } from "../cases/work-item-category";
import { ReviewRecordsPanel } from "../review/review-records";
import { CreateUpdateIssueModal } from "@/components/issues/issue-modal/modal";
import { ExecutionRecordsPanel, type ExecAttachment } from "./execution-records";
import { usePendingExecutionFiles } from "./use-pending-execution-files";
import { usePlanCaseRecords } from "./use-plan-case-records";
import { ExecutionResultComposer } from "./execution-result-composer";
import { ExecutionAttachmentsPanel } from "./execution-attachments-panel";
import { BugIssueModal } from "@/components/issues/issue-modal/bug-modal";
import { ExecutionCaseFilterBar, useExecutionCaseFilter } from "./execution-case-filter";
import {
  DEFAULT_PLAN_CASE_GROUP_BY,
  DEFAULT_PLAN_CASE_ORDERING,
  isPlanCaseGroupBy,
  isPlanCaseOrderBy,
  type TPlanCaseGroupBy,
  type TPlanCaseOrderBy,
} from "@/components/qa/plans/plan-case-display-filters";
import { PlanCaseGroupBySwitcher } from "@/components/qa/plans/plan-case-group-by-switcher";
import { buildPlanCaseAssigneeNodes, buildPlanCaseGroupNodes } from "@/components/qa/plans/plan-case-tree-nodes";
import {
  ModuleTreePanel,
  ModuleTreeResizeHandle,
  QA_CASE_LIST_WIDTH_STORAGE_KEY,
  UNASSIGNED_MODULE_KEY,
  buildRepositoryModuleNodes,
  findModuleTreeLabel,
  useModuleTreeResize,
  type TModuleTreeNode,
} from "@/components/qa/module-tree";
import { PlanCaseReviewStatusTag } from "@/components/qa/plans/plan-case-tags";
import { usePlanAssigneeTree } from "@/components/qa/plans/use-plan-assignee-tree";
import { usePlanGroupTree } from "@/components/qa/plans/use-plan-group-tree";
import { canDownloadFile, getDownloadErrorMessage } from "@/helpers/network-zone.helper";

type ReviewCaseRow = {
  id: string | number;
  case_id: string | number;
  name: string;
  priority: number;
  assignee: string | null;
  result: string;
  created_by: string | number | null;
};
type PlanCaseRow = {
  id: string | number;
  case: string | number;
  name: string;
  priority: number;
  assignee: string | null;
  result: string;
  review_status?: string;
  created_by: string | number | null;
};

// 单执行人：只有执行人本人可提交执行结果
const isPlanCaseAssignee = (row: PlanCaseRow | undefined, userId?: string | number | null) =>
  Boolean(userId) && String(row?.assignee ?? "") === String(userId);

const StepTypeSwitcher: React.FC<{ mode: number; onChange: (mode: number) => void }> = ({ mode, onChange }) => (
  <Dropdown
    trigger={["click"]}
    overlayStyle={{ zIndex: 1200 }}
    menu={{
      selectable: true,
      selectedKeys: [mode === 1 ? "text" : "step"],
      items: [
        { key: "step", label: "步骤描述" },
        { key: "text", label: "文本描述" },
      ],
      onClick: ({ key }) => onChange(key === "text" ? 1 : 0),
    }}
  >
    <Button type="text" size="small" className="px-0 text-sm font-medium text-tertiary hover:text-secondary">
      更改类型 <DownOutlined />
    </Button>
  </Dropdown>
);

export default function TestExecutionPage() {
  const { workspaceSlug, projectId } = useParams() as { workspaceSlug?: string; projectId?: string };
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const initialCaseId = searchParams.get("case_id") ?? undefined;
  const planId = searchParams.get("plan_id") ?? searchParams.get("planId") ?? "";
  const repositoryId = searchParams.get("repositoryId") ?? "";
  // 列表页「显示 → 分组方式」经 URL 带过来；直接进 URL 或值非法时回落到默认的模块树
  const groupByParam = searchParams.get("group_by");
  const groupBy: TPlanCaseGroupBy = isPlanCaseGroupBy(groupByParam) ? groupByParam : DEFAULT_PLAN_CASE_GROUP_BY;
  const { width: caseListWidth, isResizing: isResizingCaseList, startResize: startResizeCaseList } =
    useModuleTreeResize({
      defaultWidth: 360,
      minWidth: 280,
      maxWidth: 560,
      storageKey: QA_CASE_LIST_WIDTH_STORAGE_KEY,
    });
  // 排序从计划用例页随 URL 带过来，没带就用列表页同一个默认值，保证两边顺序一致
  const orderingParam = searchParams.get("ordering");
  const ordering: TPlanCaseOrderBy = isPlanCaseOrderBy(orderingParam) ? orderingParam : DEFAULT_PLAN_CASE_ORDERING;

  const [planName, setPlanName] = React.useState<string>(() => {
    if (typeof window !== "undefined") return sessionStorage.getItem("selectedPlanName") || "";
    return "";
  });

  const caseService = React.useMemo(() => new CaseApiService(), []);
  const planService = React.useMemo(() => new PlanApiService(), []);
  const {
    getUserDetails,
    workspace: { fetchWorkspaceMembers },
  } = useMember();
  const { data: currentUser } = useUser();

  const [listLoading, setListLoading] = React.useState<boolean>(false);
  const [error, setError] = React.useState<string | null>(null);
  const [cases, setCases] = React.useState<PlanCaseRow[]>([]);
  const [keyword, setKeyword] = React.useState<string>("");
  const [selectedCaseId, setSelectedCaseId] = React.useState<string | undefined>(initialCaseId ?? undefined);

  const [expandedKeys, setExpandedKeys] = React.useState<string[]>([]);
  const [treeLoading, setTreeLoading] = React.useState<boolean>(false);
  const [selectedTreeKey, setSelectedTreeKey] = React.useState<string>("root");
  const [selectedRepositoryId, setSelectedRepositoryId] = React.useState<string | null>(null);
  const [selectedModuleId, setSelectedModuleId] = React.useState<string | null>(null);
  const [planTree, setPlanTree] = React.useState<any | null>(null);
  // 执行人 / 类型 / 优先级 / 执行结果 分组下左树的选中值（执行人为用户 id 或 "unassigned"），null 表示「全部」
  const [selectedGroupValue, setSelectedGroupValue] = React.useState<string | null>(null);
  const { tree: assigneeTree, loading: assigneeTreeLoading } = usePlanAssigneeTree({
    workspaceSlug: workspaceSlug ? String(workspaceSlug) : undefined,
    planId: planId || null,
    enabled: groupBy === "assignee",
  });
  const {
    tree: groupTree,
    loading: groupTreeLoading,
    refresh: refreshGroupTree,
  } = usePlanGroupTree({
    workspaceSlug: workspaceSlug ? String(workspaceSlug) : undefined,
    planId: planId || null,
    groupBy,
  });

  const [detailLoading, setDetailLoading] = React.useState<boolean>(false);
  const [caseDetail, setCaseDetail] = React.useState<any>(null);
  const [enumsData, setEnumsData] = React.useState<{
    case_type?: Record<string, string>;
    case_priority?: Record<string, string>;
    case_state?: Record<string, string>;
    plan_case_result?: Record<string, string>;
    plan_case_review_status?: Record<string, string>;
  }>({});
  const {
    activeKey: executionFilterKey,
    setActiveKey: setExecutionFilterKey,
    items: executionFilterItems,
    filteredCases,
    isFiltering: isExecutionFiltering,
  } = useExecutionCaseFilter(cases, enumsData.plan_case_result, currentUser?.id);
  // 详情页同款属性行的数据准备：将 id/枚举值规范化为字符串，保证与下拉 options 的 value 类型一致
  const normalizeId = (v: any): string | undefined => {
    if (v === null || v === undefined) return undefined;
    if (typeof v === "object") {
      const id = v.id ?? v.value ?? v.uuid;
      return id ? String(id) : undefined;
    }
    return String(v);
  };
  const caseTypeOptions = React.useMemo(
    () =>
      Object.entries(enumsData.case_type || {}).map(([value, label]) => ({
        value,
        label,
        title: String(label),
      })),
    [enumsData.case_type]
  );
  const casePriorityOptions = React.useMemo(
    () =>
      Object.entries(enumsData.case_priority || {}).map(([value, label]) => ({
        value,
        label,
        title: String(label),
      })),
    [enumsData.case_priority]
  );
  const [attachments, setAttachments] = React.useState<any[]>([]);
  const [activeTab, setActiveTab] = React.useState<
    "basic" | "req-link" | "work" | "defect" | "history" | "review" | "attachment"
  >("basic");
  const [currentCount, setCurrentCount] = React.useState<number>(0);
  const [reviewValue, setReviewValue] = React.useState<string | null>(null);
  const [autoNext, setAutoNext] = React.useState<boolean>(true);
  const [reason, setReason] = React.useState<string>("");
  const [reasonModalOpen, setReasonModalOpen] = React.useState<boolean>(false);
  const [reasonDraft, setReasonDraft] = React.useState<string>("");
  const [submitLoading, setSubmitLoading] = React.useState<boolean>(false);
  const [recordsRefreshKey, setRecordsRefreshKey] = React.useState<number>(0);
  const [isCurrentUserAssignee, setIsCurrentUserAssignee] = React.useState<boolean>(false);
  /** 所属计划的复核人数，用于复核记录区的通过进度 */
  const [planReviewerCount, setPlanReviewerCount] = React.useState<number>(0);
  // 计划的产品：提缺陷时作为缺陷所属产品的默认值
  const [planProductId, setPlanProductId] = React.useState<string | null>(null);
  const [stepActualResultMap, setStepActualResultMap] = React.useState<Record<number, string>>({});
  const [stepExecResultMap, setStepExecResultMap] = React.useState<Record<number, string>>({});
  const [stepViewMode, setStepViewMode] = React.useState<number>(0);
  const [isCreateDefectOpen, setIsCreateDefectOpen] = React.useState<boolean>(false);
  const {
    pendingFiles,
    add: addPendingFile,
    updateMeta: updatePendingFileMeta,
    remove: removePendingFile,
    clear: clearPendingFiles,
    uploadAll: uploadPendingFiles,
  } = usePendingExecutionFiles();
  const {
    records: execRecords,
    loading: execRecordsLoading,
    error: execRecordsError,
    reload: reloadExecRecords,
  } = usePlanCaseRecords(workspaceSlug, planId, selectedCaseId);
  // 附件页签计数 = 待提交 + 各次执行的附件 + 用例附件
  const attachmentTabCount =
    pendingFiles.length +
    execRecords.reduce((n, r) => n + (r.attachments?.length ?? 0), 0) +
    attachments.length;
  const resultOptions = React.useMemo(
    () =>
      Object.fromEntries(
        Object.entries(enumsData?.plan_case_result || {}).filter(([k]) => k !== "未执行")
      ) as Record<string, string>,
    [enumsData?.plan_case_result]
  );

  const [mounted, setMounted] = React.useState(false);
  const leftRef = React.useRef<HTMLDivElement | null>(null);
  const rightRef = React.useRef<HTMLDivElement | null>(null);
  const syncingRef = React.useRef<boolean>(false);

  const { preferences: projectPreferences } = useProjectNavigationPreferences();
  const topOffset = projectPreferences.navigationMode === "horizontal" ? 180 : 130;

  // 分组树选中值 → 中间列表的精确过滤参数；模块分组或未选中时为空
  const buildGroupFilterParams = (groupValue: string | null) => {
    if (!groupValue) return {};
    if (groupBy === "assignee") {
      return groupValue === "unassigned" ? { assignee_isnull: true } : { assignee_id: groupValue };
    }
    if (groupBy === "type") return { case__type: groupValue };
    if (groupBy === "priority") return { case__priority: groupValue };
    if (groupBy === "result") return { result: groupValue };
    if (groupBy === "review_status") return { review_status: groupValue };
    return {};
  };

  const fetchCases = async (
    kw?: string,
    repoId: string | null = selectedRepositoryId,
    moduleId: string | null = selectedModuleId,
    autoSelectFirst?: boolean,
    silent = false,
    groupValue: string | null = selectedGroupValue
  ) => {
    if (!workspaceSlug) return;
    try {
      if (!silent) {
        setListLoading(true);
      }
      setError(null);
      const input = (kw ?? keyword).trim();
      const res = await planService.getPlanCaseList(String(workspaceSlug), String(planId), {
        all: true,
        ordering,
        ...(repoId ? { repository_id: repoId } : {}),
        ...(moduleId ? { module_id: moduleId } : {}),
        ...buildGroupFilterParams(groupValue),
        ...(input ? { name__icontains: input } : {}),
      });
      const nextCases = Array.isArray(res?.data) ? (res.data as PlanCaseRow[]) : [];
      setCases(nextCases);
      if (autoSelectFirst) {
        const first = nextCases?.[0];
        const firstCaseId = first?.case ? String(first.case) : undefined;
        setSelectedCaseId(firstCaseId);
        if (firstCaseId) {
          fetchCaseDetail(firstCaseId);
        } else {
          setCaseDetail(null);
        }
      }
    } catch (e: any) {
      const msg = e?.message || e?.detail || e?.error || "获取用例列表失败";
      setError(msg);
      message.error(msg);
    } finally {
      if (!silent) {
        setListLoading(false);
      }
    }
  };

  const fetchEnums = async () => {
    if (!workspaceSlug) return;
    try {
      const enums = await getEnums(String(workspaceSlug));
      setEnumsData({
        case_type: enums.case_type || {},
        case_priority: enums.case_priority || {},
        case_state: enums.case_state || {},
        plan_case_result: enums.plan_case_result || {},
        plan_case_review_status: enums.plan_case_review_status || {},
      });
    } catch {}
  };

  const fetchPlanTree = async () => {
    if (!workspaceSlug || !planId) return;
    setTreeLoading(true);
    try {
      const data = await caseService.getPlanCaseTree(String(workspaceSlug), { plan_id: String(planId) });
      setPlanTree(data || null);
    } catch {
      setPlanTree(null);
    } finally {
      setTreeLoading(false);
    }
  };

  const fetchCaseDetail = async (id?: string) => {
    const targetId = id ?? selectedCaseId;
    if (!workspaceSlug || !targetId) return;
    try {
      setDetailLoading(true);
      let data: any = null;
      try {
        if (planId) {
          data = await planService.getPlanCaseDetail(String(workspaceSlug), {
            plan_id: String(planId),
            case_id: String(targetId),
          });
        } else {
          data = await caseService.getCase(String(workspaceSlug), String(targetId));
        }
      } catch (err) {
        data = await caseService.getCase(String(workspaceSlug), String(targetId));
      }
      setCaseDetail(data);
      setStepViewMode(Number((data as any)?.mode) === 1 ? 1 : 0);
      try {
        const list = await caseService.getCaseAssetList(String(workspaceSlug), String(targetId));
        setAttachments(Array.isArray(list) ? list : []);
      } catch {
        setAttachments([]);
      }
      try {
        const stepsData =
          Array.isArray((data as any)?.execute_steps) && (data as any).execute_steps.length > 0
            ? ((data as any).execute_steps as any[])
            : Array.isArray((data as any)?.steps)
              ? ((data as any).steps as any[])
              : [];
        const initialActualMap: Record<number, string> = {};
        const initialExecMap: Record<number, string> = {};
        stepsData.forEach((s: any, idx: number) => {
          if (s && s.actual_result !== undefined && s.actual_result !== null) {
            initialActualMap[idx] = String(s.actual_result);
          }
          if (s && s.exec_result !== undefined && s.exec_result !== null) {
            initialExecMap[idx] = String(s.exec_result);
          }
        });
        setStepActualResultMap(initialActualMap);
        setStepExecResultMap(initialExecMap);
      } catch {}
    } catch (e: any) {
      const msg = e?.message || e?.detail || e?.error || "获取用例详情失败";
      message.error(msg);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDownloadAttachment = async (attachment: any) => {
    const aid = String(attachment?.id ?? "");
    if (!workspaceSlug || !selectedCaseId || !aid) return;
    if (!canDownloadFile(attachment)) return;
    try {
      const resp = await caseService.getCaseAsset(String(workspaceSlug), String(selectedCaseId), aid);
      const blob = resp?.data as Blob;
      const filename = String(attachment?.attributes?.name ?? "附件");
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e: unknown) {
      // responseType=blob 时 403 的 JSON 错误体也是 Blob，解出来才拿得到后端文案
      const err = e instanceof Blob ? await e.text().then((text) => JSON.parse(text) as unknown).catch(() => e) : e;
      message.error(getDownloadErrorMessage(err, "附件下载失败"));
    }
  };

  const handleDownloadExecutionFile = async (file: ExecAttachment) => {
    if (!workspaceSlug) return;
    if (!canDownloadFile(file)) return;
    try {
      const url = await planService.downloadExecutionFile(String(workspaceSlug), file.id);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (e: any) {
      message.error(e?.message || e?.error || "下载失败");
    }
  };

  React.useEffect(() => {
    setMounted(true);
  }, []);

  // 计划名可能已在 sessionStorage 里，但复核人数只能从接口拿，所以这里不再按 planName 短路
  React.useEffect(() => {
    if (!planId || !workspaceSlug || !projectId) return;
    planService
      .getPlanList(String(workspaceSlug), { project_id: String(projectId) })
      .then((list) => {
        const found = list.find((p) => String(p.id) === String(planId));
        if (found?.name) setPlanName(found.name);
        setPlanReviewerCount((found?.reviewers ?? []).length);
        setPlanProductId(found?.product ?? null);
      })
      .catch(() => {});
  }, [planId, workspaceSlug, projectId]);

  React.useEffect(() => {
    setSelectedTreeKey("root");
    setSelectedRepositoryId(null);
    setSelectedModuleId(null);
    setSelectedGroupValue(null);
    fetchCases(undefined, null, null, undefined, false, null);
    fetchPlanTree();
    fetchEnums();
    if (workspaceSlug) {
      try {
        fetchWorkspaceMembers(String(workspaceSlug));
      } catch (e: any) {
        const msg = e?.message || e?.detail || e?.error || "获取成员信息失败";
        message.error(msg);
      }
    }
  }, [workspaceSlug, planId, initialCaseId, groupBy, ordering]);

  React.useEffect(() => {
    if (initialCaseId) fetchCaseDetail(initialCaseId);
  }, [initialCaseId]);

  // 地址栏 case_id 跟随当前用例，刷新后停在这条。用 replaceState 绕过路由：
  // 走 router 会让 initialCaseId 变化，触发上面按 initialCaseId 重置整页的 effect
  React.useEffect(() => {
    if (!selectedCaseId) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("case_id") === selectedCaseId) return;
    url.searchParams.set("case_id", selectedCaseId);
    window.history.replaceState(window.history.state, "", url.toString());
  }, [selectedCaseId]);

  React.useEffect(() => {
    if (!selectedCaseId) return;
    const container = leftRef.current;
    if (!container) return;
    const el = container.querySelector(`[data-case-id="${selectedCaseId}"]`);
    if (el) {
      (el as HTMLElement).scrollIntoView({ block: "nearest" });
    }
  }, [selectedCaseId, filteredCases]);

  const debouncedSearch = React.useMemo(
    () =>
      debounce((v: string) => {
        fetchCases(v);
      }, 300),
    [workspaceSlug, planId, selectedRepositoryId, selectedModuleId, ordering]
  );

  const handleModuleTreeSelect = (key: string) => {
    setSelectedTreeKey(key);
    const meta = treeNodeMetaMap.get(key);

    if (!meta || meta.kind === "root") {
      setSelectedRepositoryId(null);
      setSelectedModuleId(null);
      setSelectedCaseId(undefined);
      setCaseDetail(null);
      fetchCases(keyword, null, null, true);
      return;
    }

    if (meta.kind === "repository" || meta.kind === "repository_modules_all") {
      const repoId = meta.repositoryId;
      setSelectedRepositoryId(repoId);
      setSelectedModuleId(null);
      setSelectedCaseId(undefined);
      setCaseDetail(null);
      fetchCases(keyword, repoId, null, true);
      return;
    }

    if (meta.kind === "module" || meta.kind === "repository_unassigned") {
      const repoId = meta.repositoryId;
      const moduleId = meta.moduleId;
      setSelectedRepositoryId(repoId);
      setSelectedModuleId(moduleId);
      setSelectedCaseId(undefined);
      setCaseDetail(null);
      fetchCases(keyword, repoId, moduleId, true);
    }
  };

  // 树头切换分组：只改 URL 的 group_by，下面按 groupBy 重置选中并重拉的 effect 会接手
  const handleGroupByChange = (nextGroupBy: TPlanCaseGroupBy) => {
    if (nextGroupBy === groupBy) return;
    // 读真实地址栏：case_id 是绕过路由用 replaceState 写的，路由里的 searchParams 是旧值
    const params = new URLSearchParams(window.location.search);
    params.set("group_by", nextGroupBy);
    router.replace(`${pathname}?${params.toString()}`);
  };

  // 执行人树 / 枚举分组树共用：key 形如 root、assignee:<id>、unassigned、<kind>:<枚举值>
  const handleGroupTreeSelect = (key: string) => {
    setSelectedTreeKey(key);
    // "unassigned" 不含冒号，indexOf 为 -1，slice(0) 仍是自身
    const nextGroupValue = key === "root" ? null : key.slice(key.indexOf(":") + 1);
    setSelectedGroupValue(nextGroupValue);
    setSelectedCaseId(undefined);
    setCaseDetail(null);
    fetchCases(keyword, null, null, true, false, nextGroupValue);
  };

  function getTreeNodeKey(node: any): string {
    const kind = String(node?.kind || "");
    const id = String(node?.id || "");
    const repositoryId = node?.repository_id ? String(node.repository_id) : null;

    if (kind === "root") return "root";
    if (kind === "repository") return `repo:${id}`;
    if (kind === "repository_modules_all") return `repo:${repositoryId}:all_modules`;
    if (kind === "repository_unassigned") return `repo:${repositoryId}:${UNASSIGNED_MODULE_KEY}`;
    if (kind === "module") return `module:${id}`;
    return id;
  }

  // 左栏三种分组的节点：模块（用例库 → 模块）/ 执行人 / 枚举值；「全部用例」是树的固定首行
  const moduleTreeNodes = React.useMemo<TModuleTreeNode[]>(
    () => buildRepositoryModuleNodes(planTree, getTreeNodeKey),
    [planTree]
  );
  const assigneeTreeNodes = React.useMemo<TModuleTreeNode[]>(
    () => buildPlanCaseAssigneeNodes(assigneeTree),
    [assigneeTree]
  );
  const groupTreeNodes = React.useMemo<TModuleTreeNode[]>(
    () => buildPlanCaseGroupNodes(groupTree, enumsData.plan_case_result, enumsData.plan_case_review_status),
    [groupTree, enumsData.plan_case_result, enumsData.plan_case_review_status]
  );
  const activeTree =
    groupBy === "module"
      ? { nodes: moduleTreeNodes, total: planTree?.count, loading: treeLoading, onSelect: handleModuleTreeSelect }
      : groupBy === "assignee"
        ? { nodes: assigneeTreeNodes, total: assigneeTree?.count, loading: assigneeTreeLoading, onSelect: handleGroupTreeSelect }
        : { nodes: groupTreeNodes, total: groupTree?.count, loading: groupTreeLoading, onSelect: handleGroupTreeSelect };
  const treeRailLabel =
    selectedTreeKey === "root" ? "全部用例" : findModuleTreeLabel(activeTree.nodes, selectedTreeKey) || "全部用例";

  // key → 节点种类 / 所属用例库 / 模块 id，模块树选中时据此决定列表过滤参数
  const treeNodeMetaMap = React.useMemo(() => {
    const map = new Map<string, { kind: string; repositoryId: string | null; moduleId: string | null }>();
    const visit = (node: any) => {
      const kind = String(node?.kind || "");
      map.set(getTreeNodeKey(node), {
        kind,
        repositoryId: node?.repository_id ? String(node.repository_id) : null,
        // 用例库下的「未归类」：moduleId 记为 none，配合 repositoryId 即「该库下未挂模块」
        moduleId:
          kind === "module" && node?.id
            ? String(node.id)
            : kind === "repository_unassigned"
              ? UNASSIGNED_MODULE_KEY
              : null,
      });
      (Array.isArray(node?.children) ? node.children : []).forEach(visit);
    };
    if (planTree) visit(planTree);
    return map;
  }, [planTree]);

  // 树刷新后默认展开各用例库，模块层级保持收起
  React.useEffect(() => {
    setExpandedKeys(moduleTreeNodes.map((node) => node.key));
  }, [moduleTreeNodes]);

  const handleChangeActual = React.useCallback(
    (idx: number, val: string) => setStepActualResultMap((prev) => ({ ...prev, [idx]: val })),
    []
  );
  const handleChangeExec = React.useCallback(
    (idx: number, val: string) => setStepExecResultMap((prev) => ({ ...prev, [idx]: val })),
    []
  );

  React.useEffect(() => {
    return () => {
      debouncedSearch.cancel();
    };
  }, [debouncedSearch]);

  React.useEffect(() => {
    const map: Record<string, string> = {
      work: workItemTypeName("Task"),
      defect: workItemTypeName("Bug"),
    };
    const type_name = map[activeTab];
    if (!type_name || !workspaceSlug || !selectedCaseId) {
      setCurrentCount(0);
      return;
    }
    caseService
      .issueList(String(workspaceSlug), { case_id: String(selectedCaseId), type_name })
      .then((res) => {
        const list = Array.isArray((res as any)?.data)
          ? ((res as any).data as any[])
          : Array.isArray(res)
            ? (res as any[])
            : [];
        const count = (res as any)?.count ?? list.length;
        setCurrentCount(count);
      })
      .catch(() => setCurrentCount(0));
  }, [activeTab, workspaceSlug, selectedCaseId]);

  React.useEffect(() => {
    const row = cases.find((item) => String(item.case) === String(selectedCaseId || ""));
    setIsCurrentUserAssignee(isPlanCaseAssignee(row, currentUser?.id));
  }, [cases, selectedCaseId, currentUser?.id]);

  React.useEffect(() => {
    setActiveTab("basic");
  }, [selectedCaseId]);

  React.useEffect(() => {
    if (!selectedCaseId) return;
    const row = cases.find((item) => String(item.case) === String(selectedCaseId || ""));
    const isAssignee = isPlanCaseAssignee(row, currentUser?.id);
    const map = enumsData?.plan_case_result || {};
    const keys = Object.keys(map).filter((k) => k !== "未执行");
    let def: string | null = null;
    if (isAssignee && keys.includes("通过")) def = "通过";
    else def = keys[0] ?? null;
    setReviewValue(def);
    setReason("");
    clearPendingFiles();
  }, [selectedCaseId, cases, currentUser?.id, enumsData?.plan_case_result]);

  const casesRef = React.useRef(filteredCases);
  const selectedCaseIdRef = React.useRef(selectedCaseId);
  const autoNextRef = React.useRef(autoNext);
  const pendingFilesRef = React.useRef(pendingFiles);
  React.useEffect(() => {
    casesRef.current = filteredCases;
    selectedCaseIdRef.current = selectedCaseId;
    autoNextRef.current = autoNext;
    pendingFilesRef.current = pendingFiles;
  });

  const goToNextCase = async () => {
    const list = casesRef.current;
    const curId = String(selectedCaseIdRef.current || "");
    const idx = list.findIndex((item) => String(item.case) === curId);
    if (idx >= 0 && idx < list.length - 1) {
      const next = list[idx + 1];
      const nextCaseId = String(next.case);
      setSelectedCaseId(nextCaseId);
      await fetchCaseDetail(nextCaseId);
    }
  };
  const goToNextCaseRef = React.useRef(goToNextCase);
  goToNextCaseRef.current = goToNextCase;

  const getErrorMessage = (e: any, fallback: string) => {
    if (!e) return fallback;
    if (typeof e === "string") return e;
    const direct =
      e?.msg ??
      e?.message ??
      e?.detail ??
      e?.error ??
      e?.data?.msg ??
      e?.data?.message ??
      e?.data?.detail ??
      e?.data?.error;
    if (direct) return String(direct);
    if (typeof e === "object") {
      const keys = Object.keys(e);
      if (keys.length > 0) {
        const v = (e as any)[keys[0]];
        if (typeof v === "string") return v;
        if (Array.isArray(v) && v.length > 0) return String(v[0]);
      }
    }
    return fallback;
  };

  const buildPayload = () => {
    if (!workspaceSlug || !planId || !selectedCaseId || !reviewValue || !currentUser?.id) return null;
    const chosenSteps =
      Array.isArray((caseDetail as any)?.execute_steps) && (caseDetail as any).execute_steps.length > 0
        ? ((caseDetail as any).execute_steps as any[])
        : Array.isArray((caseDetail as any)?.steps)
          ? ((caseDetail as any).steps as any[])
          : [];
    const stepsPayload = (chosenSteps || []).map((s: any, idx: number) => ({
      description: String(s?.description ?? ""),
      result: String(s?.result ?? ""),
      actual_result: String(stepActualResultMap[idx] || ""),
      exec_result: String(stepExecResultMap[idx] || ""),
    }));
    const payload: any = {
      plan_id: String(planId),
      case_id: String(selectedCaseId),
      result: String(reviewValue),
      steps: stepsPayload,
      assignee: String(currentUser.id),
      issue_ids: [],
    };
    if (reason && reason.trim()) payload.reason = reason.trim();
    return payload;
  };

  const debouncedSubmit = React.useMemo(
    () =>
      debounce(async (payload: any) => {
        if (!payload) return;
        setSubmitLoading(true);
        try {
          const res = await planService.caseExecute(String(workspaceSlug), payload);
          message.success("执行结果提交成功");

          // 提交成功后，将暂存的附件真正上传并绑定到本次执行记录
          const filesToUpload = pendingFilesRef.current;
          if (filesToUpload.length > 0) {
            const records: Array<{ case_id: string; record_id: string }> = Array.isArray((res as any)?.records)
              ? (res as any).records
              : [];
            const currentCaseId = String(selectedCaseIdRef.current || "");
            const recordId =
              records.find((r) => String(r.case_id) === currentCaseId)?.record_id ?? records[0]?.record_id;
            if (recordId) {
              const { failedCount } = await uploadPendingFiles(String(workspaceSlug), String(recordId), filesToUpload);
              if (failedCount > 0) {
                message.warning(`有 ${failedCount} 个附件上传失败`);
              }
              clearPendingFiles();
            } else {
              message.warning("未获取到执行记录，附件未上传");
            }
          }

          setReason("");
          setStepActualResultMap({});
          setStepExecResultMap({});
          // 新的执行记录与刚上传的附件要出现在执行 / 附件页签
          reloadExecRecords();
          await fetchCases(keyword, selectedRepositoryId, selectedModuleId, false, true);
          // 执行结果变了，「执行结果」分组树的计数要同步（非枚举分组时 no-op）
          void refreshGroupTree();
          if (autoNextRef.current) {
            await goToNextCaseRef.current();
          } else {
            const activeCaseId = String(selectedCaseIdRef.current || "");
            if (activeCaseId) {
              await fetchCaseDetail(activeCaseId);
            }
          }
        } catch (e: any) {
          const msg = getErrorMessage(e, "请稍后重试");
          message.error(msg.startsWith("执行失败") ? msg : `执行失败：${msg}`);
        } finally {
          setSubmitLoading(false);
        }
      }, 500),
    [
      workspaceSlug,
      keyword,
      selectedCaseId,
      selectedRepositoryId,
      selectedModuleId,
      selectedGroupValue,
      refreshGroupTree,
      uploadPendingFiles,
      clearPendingFiles,
      reloadExecRecords,
    ]
  );

  React.useEffect(() => {
    return () => {
      debouncedSubmit.cancel();
    };
  }, [debouncedSubmit]);

  const handleSubmitReview = () => {
    if (!isCurrentUserAssignee) {
      message.warning("当前用例仅执行人可提交执行结果");
      return;
    }
    const payload = buildPayload();
    if (!payload) {
      message.warning("缺少必要参数或用户信息，无法提交");
      return;
    }
    debouncedSubmit(payload);
  };

  const handleOpenCreateDefect = () => {
    if (!workspaceSlug) {
      message.warning("缺少工作空间信息，无法创建缺陷");
      return;
    }
    setIsCreateDefectOpen(true);
  };

  const onSyncScroll = (source: "left" | "right") => {
    if (syncingRef.current) return;
    const left = leftRef.current;
    const right = rightRef.current;
    if (!left || !right) return;
    syncingRef.current = true;
    const s = source === "left" ? left : right;
    const t = source === "left" ? right : left;
    const sMax = Math.max(1, s.scrollHeight - s.clientHeight);
    const tMax = Math.max(1, t.scrollHeight - t.clientHeight);
    const ratio = s.scrollTop / sMax;
    const targetTop = ratio >= 0.999 ? tMax : ratio * tMax;
    if (Math.abs(t.scrollTop - targetTop) > 1) {
      t.scrollTop = targetTop;
    }
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        syncingRef.current = false;
      });
    } else {
      setTimeout(() => {
        syncingRef.current = false;
      }, 0);
    }
  };

  type StepItem = { result: string; description: string; exec_result?: string; actual_result?: string; __key: string };
  const displaySteps = React.useMemo((): StepItem[] => {
    const execSteps = Array.isArray((caseDetail as any)?.execute_steps)
      ? ((caseDetail as any).execute_steps as any[])
      : null;
    const baseSteps = Array.isArray((caseDetail as any)?.steps) ? ((caseDetail as any).steps as any[]) : [];
    const chosen = execSteps && execSteps.length > 0 ? execSteps : baseSteps;
    return (chosen || []).map((s: any, i: number) => ({
      description: String(s?.description ?? ""),
      result: String(s?.result ?? ""),
      exec_result: String(s?.exec_result ?? ""),
      actual_result: String(s?.actual_result ?? ""),
      __key: `${String(s?.id ?? "")}-${String(s?.description ?? "")}-${i}`,
    }));
  }, [caseDetail]);
  // 新增缺陷时预填的描述：预置环境 / 操作步骤 / 预期结果 / 实际结果，步骤按「序号. 内容」逐行列出
  const buildDefectDescriptionHtml = React.useCallback((): string => {
    const escape = (s: string) =>
      s
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    const textToHtml = (s: string) => escape(s).replace(/\r?\n/g, "<br>");
    // 富文本字段（前置条件、文本模式描述）原样带入；旧数据若是纯文本则转义成段落
    const richToHtml = (v: unknown) => {
      const s = String(v ?? "").trim();
      if (!s) return "<p></p>";
      return /<[a-z][\s\S]*>/i.test(s) ? s : `<p>${textToHtml(s)}</p>`;
    };
    // 只列有内容的步骤，序号保持与用例步骤一致，便于三段对照
    const numbered = (values: string[]) => {
      const lines = values
        .map((v, i) => (v.trim() ? `<p>${i + 1}. ${textToHtml(v.trim())}</p>` : ""))
        .filter(Boolean);
      return lines.length > 0 ? lines.join("") : "<p></p>";
    };
    const section = (label: string, body: string) => `<p><strong>${label}：</strong></p>${body}`;

    const isTextMode = Number((caseDetail as any)?.mode) === 1;
    const stepsBody = isTextMode
      ? richToHtml((caseDetail as any)?.text_description)
      : numbered(displaySteps.map((s) => String(s.description || "")));
    const expectedBody = isTextMode
      ? richToHtml((caseDetail as any)?.text_result)
      : numbered(displaySteps.map((s) => String((s as any).expected_result || s.result || "")));
    const actualBody = isTextMode
      ? "<p></p>"
      : numbered(displaySteps.map((s, i) => String(stepActualResultMap[i] ?? s.actual_result ?? "")));

    return (
      section("预置环境", richToHtml(caseDetail?.precondition)) +
      section("操作步骤", stepsBody) +
      section("预期结果", expectedBody) +
      section("实际结果", actualBody)
    );
  }, [caseDetail, displaySteps, stepActualResultMap]);

  const StepsTableBase: React.FC<{
    steps?: StepItem[];
    actualMap: Record<number, string>;
    execMap: Record<number, string>;
    onChangeActual: (idx: number, val: string) => void;
    onChangeExec: (idx: number, val: string) => void;
  }> = ({ steps, actualMap, execMap, onChangeActual, onChangeExec }) => {
    const headerStyle = STEPS_TABLE_TH_STYLE;
    const cellStyle = STEPS_TABLE_TD_STYLE;
    const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
      { index: 48, description: 280, result: 280, actual_result: 240, exec_result: 110 },
      "qa-exec-steps-widths:v1"
    );
    const resultOptions = React.useMemo(() => {
      const map = enumsData?.plan_case_result || {};
      const options = Object.keys(map).map((key) => ({
        label: (
          <Tag color={map[key]} className="w-full m-0 text-center block py-1">
            {key}
          </Tag>
        ),
        value: key,
      }));
      const existingValues = Object.values(execMap || {}).filter(Boolean) as string[];
      existingValues.forEach((v) => {
        if (!options.find((o) => String(o.value) === String(v))) {
          options.push({
            label: (
              <Tag className="w-full m-0 text-center block py-1">
                {v}
              </Tag>
            ),
            value: v,
          } as any);
        }
      });
      return options;
    }, [enumsData, execMap]);

    const EditableTextArea: React.FC<{ value: string; onCommit: (v: string) => void; placeholder?: string }> = ({
      value,
      onCommit,
      placeholder,
    }) => {
      const [v, setV] = React.useState<string>(value || "");
      React.useEffect(() => {
        setV(value || "");
      }, [value]);
      return (
        <Input.TextArea
          value={v}
          onChange={(e) => setV(e.target.value)}
          onBlur={() => onCommit(v)}
          variant="borderless"
          autoSize={{ minRows: 1 }}
          style={{ maxHeight: 300, overflow: "auto" }}
          placeholder={placeholder || "点击输入结果"}
          className="resize-none !p-2.5 text-sm !leading-5 !bg-transparent focus:!shadow-none"
        />
      );
    };
    const dataSource = React.useMemo(
      () => (steps || []).map((s, idx) => ({ ...s, actualValue: actualMap[idx] || "", execValue: execMap[idx] || "" })),
      [steps, actualMap, execMap]
    );
    const stepHeaderCell = React.useCallback(
      (colKey: string, minWidth = 64) =>
        () => ({
          style: headerStyle,
          colKey,
          minWidth,
          onResizeStart: lockPrecedingColumns,
          onResize: (w: number) => setWidth(colKey, w),
        }),
      [headerStyle, lockPrecedingColumns, setWidth]
    );
    const columns = React.useMemo(
      () => [
        {
          title: "序号",
          key: "index",
          width: widthOf("index"),
          render: (_: any, __: any, idx: number) => <span>{idx + 1}</span>,
          onHeaderCell: stepHeaderCell("index", 44),
          onCell: () => ({ style: cellStyle }),
        },
        {
          title: "步骤描述",
          dataIndex: "description",
          key: "description",
          width: hasWidth("description") ? widthOf("description") : "30%",
          render: (text: any) => (
            <span className="whitespace-pre-wrap break-words leading-5">{String(text || "")}</span>
          ),
          onHeaderCell: stepHeaderCell("description", 120),
          onCell: () => ({ style: cellStyle }),
        },
        {
          title: "预期结果",
          dataIndex: "result",
          key: "result",
          width: hasWidth("result") ? widthOf("result") : "30%",
          render: (text: any) => (
            <span className="whitespace-pre-wrap break-words leading-5">
              {String(text || "")}
            </span>
          ),
          onHeaderCell: stepHeaderCell("result", 120),
          onCell: () => ({ style: cellStyle }),
        },
        {
          title: "实际结果",
          key: "actual_result",
          width: hasWidth("actual_result") ? widthOf("actual_result") : "25%",
          shouldCellUpdate: (record: any, prevRecord: any) => record.actualValue !== prevRecord.actualValue,
          render: (_: any, record: any, idx: number) => (
            <div className="w-full h-full">
              <EditableTextArea value={record.actualValue} onCommit={(val) => onChangeActual(idx, val)} />
            </div>
          ),
          onHeaderCell: stepHeaderCell("actual_result", 120),
          onCell: () => ({ style: { ...cellStyle, padding: 0 } }),
        },
        {
          title: "执行结果",
          width: hasWidth("exec_result") ? widthOf("exec_result") : "10%",
          key: "exec_result",
          shouldCellUpdate: (record: any, prevRecord: any) => record.execValue !== prevRecord.execValue,
          render: (_: any, record: any, idx: number) => (
            <Select
              placeholder="请选择"
              options={resultOptions}
              value={record.execValue || undefined}
              onChange={(v) => onChangeExec(idx, String(v))}
              variant="borderless"
              className="w-full [&_.ant-select-selector]:!p-0 [&_.ant-select-selection-item]:!flex [&_.ant-select-selection-item]:!justify-center"
              classNames={{ popup: { root: "min-w-[100px]" } }}
              suffixIcon={null}
            />
          ),
          onHeaderCell: stepHeaderCell("exec_result", 88),
          onCell: () => ({ style: cellStyle }),
        },
      ],
      [resultOptions, onChangeActual, onChangeExec, hasWidth, widthOf, stepHeaderCell, cellStyle]
    );
    if (!Array.isArray(steps) || steps.length === 0) {
      return <span className="text-secondary">暂无内容</span>;
    }
    return (
      <StepsTableFrame>
        <Table
          size="small"
          pagination={false}
          bordered={false}
          tableLayout="fixed"
          components={RESIZABLE_ANTD_TABLE_COMPONENTS}
          className={STEPS_TABLE_ANTD_CLASSNAME}
          rowKey={(r: any) => String(r?.__key)}
          dataSource={dataSource}
          columns={columns as any}
        />
      </StepsTableFrame>
    );
  };
  const StepsTable = React.memo(StepsTableBase);

  return (
    <div className="flex w-full flex-col">
      <PageHead title="用例详情" />
      <TestHubEntityBar icon={<LucideIcons.ClipboardList className="size-4" strokeWidth={1.75} />}>
        <Breadcrumbs.Item
          component={
            <BreadcrumbLink
              href={
                workspaceSlug && projectId && planId
                  ? `/${workspaceSlug}/projects/${projectId}/testhub/plan-cases?planId=${encodeURIComponent(planId)}${
                      repositoryId ? `&repositoryId=${encodeURIComponent(repositoryId)}` : ""
                    }`
                  : undefined
              }
              label={planName || "测试计划详情"}
            />
          }
        />
        <Breadcrumbs.Item component={<TestHubEntityBar.Current>用例详情</TestHubEntityBar.Current>} />
      </TestHubEntityBar>
      <div className="flex flex-col gap-3 p-4 w-full">

        <Transition show={mounted} enter="transition-opacity duration-200" enterFrom="opacity-0" enterTo="opacity-100">
          <Row className="w-full rounded-md border border-subtle overflow-hidden" gutter={0} wrap={false}>
            {/* 左树与右边两栏等高：Row 没定高，面板自带的 h-full 算不出值反而不拉伸，用 h-auto 盖掉让它 stretch，再靠 max-h 钉在视口内 */}
            <ModuleTreePanel
              className={topOffset === 180 ? "h-auto max-h-[calc(100dvh-180px)]" : "h-auto max-h-[calc(100dvh-130px)]"}
              headerLeft={<PlanCaseGroupBySwitcher value={groupBy} disabled={!planId} onChange={handleGroupByChange} />}
              root={{ key: "root", label: "全部用例", count: activeTree.total }}
              nodes={activeTree.nodes}
              selectedKey={selectedTreeKey}
              onSelect={activeTree.onSelect}
              expandedKeys={expandedKeys}
              onExpandedKeysChange={setExpandedKeys}
              loading={activeTree.loading}
              emptyText="计划里还没有用例"
              railLabel={treeRailLabel}
            />

            <Col
              flex="0 0 auto"
              className="relative border-r border-subtle max-h-[calc(100dvh-130px)] flex flex-col"
              style={{ width: caseListWidth, maxHeight: `calc(100dvh - ${topOffset}px)` }}
            >
              <div className="p-4 flex flex-col gap-3 flex-1 min-h-0 overflow-hidden">
                <div className="flex items-center gap-3">
                  <Input.Search
                    className="flex-1 min-w-0"
                    placeholder="按用例名称搜索"
                    allowClear
                    onSearch={(v) => {
                      setKeyword(v);
                      debouncedSearch.cancel();
                      fetchCases(v);
                    }}
                    onChange={(e) => {
                      const v = e.target.value;
                      setKeyword(v);
                      if (v.trim() === "") {
                        debouncedSearch.cancel();
                        fetchCases("");
                      } else {
                        debouncedSearch(v);
                      }
                    }}
                  />
                </div>
                <ExecutionCaseFilterBar
                  items={executionFilterItems}
                  activeKey={executionFilterKey}
                  onChange={setExecutionFilterKey}
                />
                {listLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Spin />
                  </div>
                ) : error ? (
                  <div className="bg-red-50 border border-red-200 rounded-md p-4 mb-2">
                    <div className="text-red-800 text-sm">{error}</div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 flex-1 min-h-0">
                    <div
                      ref={leftRef}
                      className="flex-1 min-h-0 overflow-y-auto vertical-scrollbar scrollbar-sm flex flex-col gap-3 pr-2 pl-1 py-1"
                      style={{ scrollbarGutter: "stable" }}
                    >
                      {filteredCases.length === 0 ? (
                        <div className="text-secondary py-12 text-center">
                          {isExecutionFiltering && cases.length > 0 ? "暂无匹配的筛选结果" : "暂无数据"}
                        </div>
                      ) : (
                        filteredCases.map((item) => {
                          const caseId = String(item.case);
                          const isActive = String(selectedCaseId || "") === caseId;
                          const assigneeName = item.assignee
                            ? getUserDetails(String(item.assignee))?.display_name || "未知用户"
                            : "未分配";
                          return (
                            <Card
                              key={item.id}
                              data-case-id={caseId}
                              variant="outlined"
                              hoverable
                              onClick={() => {
                                setSelectedCaseId(caseId);
                                fetchCaseDetail(caseId);
                              }}
                              className={`${isActive ? "ring-2 ring-accent-strong" : ""} rounded-md hover:shadow-sm transition-shadow`}
                            >
                              <div className="flex flex-col gap-2">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="text-sm leading-5 font-medium truncate">{item.name}</div>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <Tag color={(enumsData?.plan_case_result || {})[String(item.result)]}>
                                      {item.result || "-"}
                                    </Tag>
                                    {/* 未复核是默认态，不占位 */}
                                    {item.review_status && item.review_status !== "未复核" && (
                                      <PlanCaseReviewStatusTag
                                        value={item.review_status}
                                        colors={enumsData?.plan_case_review_status}
                                      />
                                    )}
                                  </div>
                                </div>
                                <div className="text-xs leading-4 text-secondary truncate">执行人: {assigneeName}</div>
                              </div>
                            </Card>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
              <ModuleTreeResizeHandle onMouseDown={startResizeCaseList} isResizing={isResizingCaseList} />
            </Col>

            <Col flex="auto" className="flex min-w-0 flex-col min-h-0" style={{ maxHeight: `calc(100dvh - ${topOffset}px)` }}>
              <div className="flex min-w-0 flex-col flex-1 min-h-0">
                <div
                  ref={rightRef}
                  className="flex-1 overflow-y-auto vertical-scrollbar scrollbar-sm"
                  style={{ scrollPaddingBottom: 80 }}
                >
                  {/* font-body：详情区在 antd Row 里，antd 会把字体族换成系统字体栈，这里拉回页面字体，与用例抽屉一致 */}
                  <div className="p-4 font-body" style={{ scrollPaddingBottom: 16 }}>
                    {!selectedCaseId ? (
                      <div className="text-secondary py-12 text-center">请从左侧选择一个用例</div>
                    ) : detailLoading ? (
                      <div className="flex items-center justify-center py-12">
                        <Spin />
                      </div>
                    ) : !caseDetail ? (
                      <div className="text-secondary py-12 text-center">未获取到用例详情</div>
                    ) : (
                      <div className="flex flex-col gap-4">
                        <div>
                          <TitleInput
                            disabled
                            value={String(caseDetail?.name ?? "")}
                            onChange={() => {}}
                            onBlur={() => {}}
                            code={String(caseDetail?.code ?? "")}
                          />
                          <CaseMetaForm
                            disabled
                            assignee={normalizeId(caseDetail?.assignee)}
                            onAssigneeChange={() => {}}
                            onAssigneeBlur={() => {}}
                            assigneeOptions={[]}
                            stateValue={undefined}
                            onStateChange={() => {}}
                            onStateBlur={() => {}}
                            caseStateOptions={[]}
                            typeValue={normalizeId(caseDetail?.type)}
                            onTypeChange={() => {}}
                            onTypeBlur={() => {}}
                            caseTypeOptions={caseTypeOptions}
                            priorityValue={normalizeId(caseDetail?.priority)}
                            onPriorityChange={() => {}}
                            onPriorityBlur={() => {}}
                            casePriorityOptions={casePriorityOptions}
                            labelList={Array.isArray(caseDetail?.labels) ? caseDetail.labels : []}
                          />
                        </div>
                        <div className="border-b border-gray-200">
                          <nav className="flex gap-4 overflow-x-auto">
                            {(
                              [
                                { key: "basic", label: "基本信息", count: 0 },
                                { key: "req-link", label: "需求", count: 0 },
                                { key: "work", label: "工作项", count: 0 },
                                { key: "defect", label: "缺陷", count: 0 },
                                { key: "history", label: "执行", count: execRecords.length },
                                { key: "review", label: "评审", count: 0 },
                                { key: "attachment", label: "附件", count: attachmentTabCount },
                              ] as const
                            ).map((tab) => (
                              <button
                                key={tab.key}
                                type="button"
                                onClick={() => setActiveTab(tab.key)}
                                className={`inline-flex items-center gap-1 px-2 py-3 text-sm leading-5 font-medium -mb-px border-b-2 whitespace-nowrap transition-colors ${
                                  activeTab === tab.key
                                    ? "text-accent-primary border-accent-strong"
                                    : "text-secondary border-transparent hover:text-accent-primary"
                                }`}
                              >
                                {tab.label}
                                {tab.count > 0 && (
                                  <span
                                    className={`text-12 font-normal ${activeTab === tab.key ? "text-accent-primary" : "text-placeholder"}`}
                                  >
                                    {tab.count}
                                  </span>
                                )}
                              </button>
                            ))}
                          </nav>
                        </div>

                        <div className="min-h-[550px]">
                          <Transition
                            show={activeTab === "basic"}
                            enter="transition duration-150 ease-out"
                            enterFrom="transform scale-95 opacity-0"
                            enterTo="transform scale-100 opacity-100"
                            leave="transition duration-100 ease-in"
                            leaveFrom="transform scale-100 opacity-100"
                            leaveTo="transform scale-95 opacity-0"
                          >
                            {activeTab === "basic" && (
                              <div className="flex flex-col gap-4 min-h-[550px]">
                                <div>
                                  <label className="mb-3 flex items-center gap-2 text-sm leading-5 font-medium text-secondary">
                                    前置条件
                                  </label>
                                  <RichTextEditor
                                    value={String(caseDetail?.precondition ?? "")}
                                    onChange={() => {}}
                                    onBlur={() => {}}
                                    aria-label="前置条件"
                                    placeholder="暂无内容"
                                    editable={false}
                                    readonlyTextClassName="text-sm leading-6 text-primary"
                                  />
                                </div>

                                {stepViewMode === 1 ? (
                                  <>
                                    <div>
                                      <div className="mb-2 flex items-center justify-between gap-6">
                                        <label className="flex items-center gap-2 text-sm leading-5 font-medium text-secondary">
                                          文本描述
                                        </label>
                                        <StepTypeSwitcher mode={stepViewMode} onChange={setStepViewMode} />
                                      </div>
                                      <RichTextEditor
                                        value={String(caseDetail?.text_description ?? "")}
                                        onChange={() => {}}
                                        onBlur={() => {}}
                                        aria-label="文本描述"
                                        placeholder="暂无内容"
                                        editable={false}
                                        readonlyTextClassName="text-sm leading-6 text-primary"
                                      />
                                    </div>
                                    <div>
                                      <label className="mb-2 flex items-center gap-2 text-sm leading-5 font-medium text-secondary">
                                        预期结果
                                      </label>
                                      <RichTextEditor
                                        value={String(caseDetail?.text_result ?? "")}
                                        onChange={() => {}}
                                        onBlur={() => {}}
                                        aria-label="预期结果"
                                        placeholder="暂无内容"
                                        editable={false}
                                        readonlyTextClassName="text-sm leading-6 text-primary"
                                      />
                                    </div>
                                  </>
                                ) : (
                                  <div>
                                    <div className="mb-2 flex items-center justify-between gap-6">
                                      <label className="flex items-center gap-2 text-sm leading-5 font-medium text-secondary">
                                        测试步骤
                                      </label>
                                      <StepTypeSwitcher mode={stepViewMode} onChange={setStepViewMode} />
                                    </div>
                                    <StepsTable
                                      steps={displaySteps}
                                      actualMap={stepActualResultMap}
                                      execMap={stepExecResultMap}
                                      onChangeActual={handleChangeActual}
                                      onChangeExec={handleChangeExec}
                                    />
                                  </div>
                                )}

                                <div>
                                  <label className="mb-2 flex items-center gap-2 text-sm leading-5 font-medium text-secondary">
                                    备注
                                  </label>
                                  <RichTextEditor
                                    value={caseDetail?.remark}
                                    onChange={() => {}}
                                    onBlur={() => {}}
                                    aria-label="备注"
                                    placeholder="暂无内容"
                                    editable={false}
                                    readonlyTextClassName="text-sm leading-6 text-primary"
                                  />
                                </div>

                              </div>
                            )}
                          </Transition>

                          <Transition
                            show={activeTab === "req-link"}
                            enter="transition duration-150 ease-out"
                            enterFrom="transform scale-95 opacity-0"
                            enterTo="transform scale-100 opacity-100"
                            leave="transition duration-100 ease-in"
                            leaveFrom="transform scale-100 opacity-100"
                            leaveTo="transform scale-95 opacity-0"
                          >
                            {activeTab === "req-link" && selectedCaseId && (
                              <div className="min-h-[550px]">
                                <RequirementDisplayPanel
                                  caseId={String(selectedCaseId)}
                                  projectId={projectId ? String(projectId) : undefined}
                                  canEdit={false}
                                />
                              </div>
                            )}
                          </Transition>

                          <Transition
                            show={activeTab === "work"}
                            enter="transition duration-150 ease-out"
                            enterFrom="transform scale-95 opacity-0"
                            enterTo="transform scale-100 opacity-100"
                            leave="transition duration-100 ease-in"
                            leaveFrom="transform scale-100 opacity-100"
                            leaveTo="transform scale-95 opacity-0"
                          >
                            {activeTab === "work" && selectedCaseId && (
                              <div className="-mt-7 min-h-[550px]">
                                <WorkItemDisplayModal caseId={String(selectedCaseId)} defaultType="Task" />
                              </div>
                            )}
                          </Transition>

                          <Transition
                            show={activeTab === "defect"}
                            enter="transition duration-150 ease-out"
                            enterFrom="transform scale-95 opacity-0"
                            enterTo="transform scale-100 opacity-100"
                            leave="transition duration-100 ease-in"
                            leaveFrom="transform scale-100 opacity-100"
                            leaveTo="transform scale-95 opacity-0"
                          >
                            {activeTab === "defect" && selectedCaseId && (
                              <div className="-mt-7 min-h-[550px]">
                                <WorkItemDisplayModal
                                  caseId={String(selectedCaseId)}
                                  defaultType="Bug"
                                  reloadToken={recordsRefreshKey}
                                />
                              </div>
                            )}
                          </Transition>

                          <Transition
                            show={activeTab === "attachment"}
                            enter="transition duration-150 ease-out"
                            enterFrom="transform scale-95 opacity-0"
                            enterTo="transform scale-100 opacity-100"
                            leave="transition duration-100 ease-in"
                            leaveFrom="transform scale-100 opacity-100"
                            leaveTo="transform scale-95 opacity-0"
                          >
                            {activeTab === "attachment" && (
                              <div id="attachments-section" className="min-h-[550px] min-w-0 scroll-mb-16">
                                <ExecutionAttachmentsPanel
                                  pendingFiles={pendingFiles}
                                  onUpdatePendingMeta={updatePendingFileMeta}
                                  onRemovePending={removePendingFile}
                                  onGoSubmit={() => setActiveTab("basic")}
                                  records={execRecords}
                                  recordsLoading={execRecordsLoading}
                                  resultColorMap={enumsData?.plan_case_result || {}}
                                  onDownloadExecutionFile={handleDownloadExecutionFile}
                                  resolveExecutionFileUrl={async (file) => {
                                    if (!workspaceSlug) return null;
                                    try {
                                      return (await planService.downloadExecutionFile(String(workspaceSlug), file.id)) || null;
                                    } catch {
                                      return null;
                                    }
                                  }}
                                  caseAttachments={attachments}
                                  onDownloadCaseAttachment={handleDownloadAttachment}
                                  resolveCaseAttachmentUrl={async (attachment) => {
                                    const aid = String(attachment?.id ?? "");
                                    if (!workspaceSlug || !selectedCaseId || !aid) return null;
                                    try {
                                      const resp = await caseService.getCaseAsset(String(workspaceSlug), String(selectedCaseId), aid);
                                      return window.URL.createObjectURL(resp?.data as Blob);
                                    } catch {
                                      return null;
                                    }
                                  }}
                                />
                              </div>
                            )}
                          </Transition>

                          <Transition
                            show={activeTab === "history"}
                            enter="transition duration-150 ease-out"
                            enterFrom="transform scale-95 opacity-0"
                            enterTo="transform scale-100 opacity-100"
                            leave="transition duration-100 ease-in"
                            leaveFrom="transform scale-100 opacity-100"
                            leaveTo="transform scale-95 opacity-0"
                          >
                            {activeTab === "history" && (
                              /* 每次执行的复核结论挂在对应的执行记录卡片下 */
                              <ExecutionRecordsPanel
                                key={selectedCaseId}
                                workspaceSlug={workspaceSlug}
                                records={execRecords}
                                loading={execRecordsLoading}
                                error={execRecordsError}
                                onReload={reloadExecRecords}
                                reviewerCount={planReviewerCount}
                                canEdit={isCurrentUserAssignee}
                              />
                            )}
                          </Transition>

                          <Transition
                            show={activeTab === "review"}
                            enter="transition duration-150 ease-out"
                            enterFrom="transform scale-95 opacity-0"
                            enterTo="transform scale-100 opacity-100"
                            leave="transition duration-100 ease-in"
                            leaveFrom="transform scale-100 opacity-100"
                            leaveTo="transform scale-95 opacity-0"
                          >
                            {activeTab === "review" && selectedCaseId && (
                              <div className="min-h-[550px]">
                                <CaseReviewRecordsTable
                                  workspaceSlug={String(workspaceSlug ?? "")}
                                  caseId={String(selectedCaseId)}
                                />
                              </div>
                            )}
                          </Transition>

                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {selectedCaseId && !detailLoading && caseDetail && activeTab === "basic" ? (
                  <ExecutionResultComposer
                    resultOptions={resultOptions}
                    result={reviewValue}
                    onResultChange={setReviewValue}
                    reason={reason}
                    onReasonChange={setReason}
                    onExpandReason={() => {
                      setReasonDraft(reason);
                      setReasonModalOpen(true);
                    }}
                    pendingFiles={pendingFiles}
                    onAddFiles={(files) => files.forEach(addPendingFile)}
                    onUpdateFileMeta={updatePendingFileMeta}
                    onRemoveFile={removePendingFile}
                    autoNext={autoNext}
                    onAutoNextChange={setAutoNext}
                    canSubmit={isCurrentUserAssignee}
                    submitLoading={submitLoading}
                    onSubmit={handleSubmitReview}
                    onCreateDefect={handleOpenCreateDefect}
                  />
                ) : null}
              </div>
            </Col>
          </Row>
        </Transition>
        <Modal
          title="执行原因"
          open={reasonModalOpen}
          cancelText="取消"
          okText="确定"
          onCancel={() => setReasonModalOpen(false)}
          onOk={() => {
            setReason(reasonDraft);
            setReasonModalOpen(false);
          }}
          destroyOnHidden
          width={600}
        >
          <Input.TextArea
            value={reasonDraft}
            onChange={(e) => setReasonDraft(e.target.value)}
            rows={4}
            placeholder="请输入原因"
            allowClear
            onKeyDownCapture={(e) => {
              if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Escape" || e.key === "Tab") return;
              e.stopPropagation();
            }}
          />
        </Modal>
        <BugIssueModal
          isOpen={isCreateDefectOpen}
          onClose={() => setIsCreateDefectOpen(false)}
          modalTitle="新增缺陷"
          isDraft={false}
          initialDescriptionHtml={buildDefectDescriptionHtml()}
          // 缺陷自动记上来源测试计划；计划有产品就带作默认产品
          data={{
            project_id: projectId,
            test_plan_id: planId || null,
            ...(planProductId ? { product_id: planProductId } : {}),
          }}
          isProjectSelectionDisabled={true}
          onSubmit={async (res) => {
            try {
              setIsCreateDefectOpen(false);
              if (activeTab === "defect") setRecordsRefreshKey((k) => k + 1);
              message.success("缺陷创建成功");
              const bugId = String((res as any)?.id ?? "");
              const caseId = String(selectedCaseId ?? "");
              if (workspaceSlug && bugId && caseId) {
                const plan = new PlanApiService();
                await plan.addCaseBug(String(workspaceSlug), { case_id: caseId, issue_id: bugId });
                message.success("已绑定缺陷与用例");
              }
            } catch (e: any) {
              const msg = e?.message || e?.detail || e?.error || "缺陷创建或绑定失败";
              message.error(msg);
            }
          }}
        />
      </div>
    </div>
  );
}
