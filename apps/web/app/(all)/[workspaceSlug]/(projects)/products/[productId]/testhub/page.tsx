"use client";

import {
  useEffect,
  useMemo,
  useState,
  useRef,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type ThHTMLAttributes,
} from "react";
import { useParams, useRouter } from "next/navigation";
import { useSearchParams } from "react-router";
import { GripVertical, Layers } from "lucide-react";
import {
  PRODUCT_TEST_CASE_REPOSITORY_MANAGE_PERMISSION_KEY,
  PRODUCT_TEST_CASE_VIEW_PERMISSION_KEY,
} from "@plane/constants";
import { Button as PlaneButton } from "@plane/propel/button";
import type { TRequirementSource } from "@plane/types";
import { Breadcrumbs } from "@plane/ui";
import { cn } from "@plane/utils";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";
import { HoverEditableCell, HoverInlineTextCell } from "@/components/common/hover-editable-cell";
import { PaginationBar } from "@/components/common/pagination-bar";
import { useColumnWidths } from "@/components/common/resizable-table-head";
import { TableExternalLink } from "@/components/common/table-external-link";
import { handleTableRowClick } from "@/helpers/table-interaction";
import { PageHead } from "@/components/core/page-title";
import { useProductsContext } from "@/components/products/context";
import { RequirementSourceSwitcher } from "@/components/products/requirements/product-set/requirement-set-cells";
import type { TModuleTreeNode } from "@/components/qa/module-tree";
import { UNASSIGNED_MODULE_KEY } from "@/components/qa/module-tree";
import { MoveRepositoriesToModuleModal } from "@/components/qa/move-repositories-to-module-modal";
import { RepositoryModuleInlineSelect } from "@/components/qa/repository-module-inline-select";
import { RequirementModuleSidebar, type TModuleSidebarStore } from "@/components/requirements/module-tree";
import {
  buildRepositoryModulePathMap,
  primeRepositoryMetaCache,
  useCaseRepositoryModules,
} from "@/hooks/store/use-case-repository-modules";
import { useProductPermissions } from "@/hooks/store/use-product-permissions";
import { useProductTemplate } from "@/hooks/store/use-product-template";
import { RepositoryService } from "@/services/qa/repository.service";
import { Space, Table, Tag, Input, Button, Modal, message, Tooltip } from "antd";
import { SearchOutlined, EditOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import type { TableProps, InputRef, TableColumnType } from "antd";
import type { FilterDropdownProps } from "antd/es/table/interface";
import { formatDateTime, getEnums, globalEnums } from "@/components/qa/shared/testhub/util";

import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import RepositoryModal from "@/components/qa/repository-modal";
import { useTestHub } from "@/components/qa/shared/testhub/testhub-context";
import { TestHubEntityBar } from "@/components/qa/shared/testhub-entity-bar";
import styles from "./reviews/reviews.module.css";

const repositoryService = new RepositoryService();

const SELECTION_COLUMN_WIDTH = 50;
/** 定长列保持紧凑恒定宽度，不随大屏放大留白；大屏富余空间只分给「用例库」与「描述」两列 */
const FIXED_COLUMN_WIDTHS = {
  source: 88,
  case_count: 84,
  module_id: 160,
  created_by: 108,
  created_at: 160,
  actions: 76,
} as const;

type TResizableHeaderCellProps = ThHTMLAttributes<HTMLTableCellElement> & {
  onResizeDelta?: (delta: number, startWidth: number, nextSiblingStartWidth: number) => void;
};

/**
 * 无横向滚动条的全宽表格表头格：
 * 按住右缘拖动时同时拿到当前列与右侧相邻列的起始宽度，按容器内联动调宽，不撑出横向滚动条。
 */
const ResizableHeaderCell = ({ onResizeDelta, children, className, ...rest }: TResizableHeaderCellProps) => {
  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!onResizeDelta || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    const th = event.currentTarget.parentElement;
    const nextTh = th?.nextElementSibling as HTMLElement | null;
    const startX = event.clientX;
    const startWidth = th?.getBoundingClientRect().width ?? 0;
    const nextStartWidth = nextTh?.getBoundingClientRect().width ?? 0;

    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMouseMove = (moveEvent: MouseEvent) => {
      onResizeDelta(moveEvent.clientX - startX, startWidth, nextStartWidth);
    };

    const handleMouseUp = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  return (
    <th {...rest} className={cn(className, onResizeDelta && "group/header")}>
      {children}
      {onResizeDelta && (
        <div
          className="group/resizer absolute top-0 right-0 z-[1] h-full w-2 cursor-col-resize"
          onMouseDown={handleMouseDown}
          onClick={(event) => event.stopPropagation()}
          role="presentation"
        >
          <span className="absolute top-0 right-0 h-full w-px bg-transparent transition-colors group-hover/header:bg-accent-primary/40 group-hover/resizer:bg-accent-primary" />
        </div>
      )}
    </th>
  );
};

const TABLE_COMPONENTS = {
  header: {
    cell: ResizableHeaderCell,
  },
};

const countDescendants = (node: TModuleTreeNode): number =>
  (node.children ?? []).reduce((sum, child) => sum + 1 + countDescendants(child), 0);

/** 拖拽用例库到左侧目录时的紧凑胶囊预览，避免整行遮挡目录树 */
const attachRepositoryDragGhost = (event: DragEvent<HTMLElement>, label: string) => {
  if (typeof document === "undefined") return;
  const ghost = document.createElement("div");
  ghost.textContent = label;
  Object.assign(ghost.style, {
    position: "fixed",
    top: "-9999px",
    left: "-9999px",
    maxWidth: "240px",
    padding: "6px 12px",
    borderRadius: "8px",
    background: "#ffffff",
    border: "1px solid #c2e2f2",
    boxShadow: "0 6px 18px rgba(15, 23, 42, 0.14)",
    color: "#1f2328",
    fontSize: "13px",
    fontWeight: "500",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    pointerEvents: "none",
    zIndex: "9999",
  });
  document.body.appendChild(ghost);
  event.dataTransfer.setDragImage(ghost, 14, 16);
  requestAnimationFrame(() => ghost.remove());
};

/** 删除模块的确认文案：子模块一并删除，用例库移到「未归类」 */
const getModuleDeleteContent = (node: TModuleTreeNode) => {
  const childCount = countDescendants(node);
  const repositoryCount = node.count ?? 0;
  const parts = [`确定删除模块「${node.label}」吗？`];
  if (childCount > 0) parts.push(`其下 ${childCount} 个子模块将一并删除。`);
  if (repositoryCount > 0) parts.push(`所含 ${repositoryCount} 个用例库移至「未归类」，用例库及其中的用例不受影响。`);
  return parts.join("");
};

export default function TestManagementHomePage() {
  const { workspaceSlug, productId } = useParams<{ workspaceSlug: string; productId: string }>();
  const router = useRouter();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlModuleId = searchParams.get("moduleId") || null;
  const [repositories, setRepositories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchText, setSearchText] = useState("");
  const [searchedColumn, setSearchedColumn] = useState("");

  useEffect(() => {
    const initializeEnums = async () => {
      if (workspaceSlug) {
        try {
          const enumTypes = await getEnums(workspaceSlug);
          globalEnums.setEnums(enumTypes);
        } catch {}
      }
    };
    initializeEnums();
  }, [workspaceSlug]);

  useEffect(() => {
    const repositoryIdFromUrl = searchParams.get("repositoryId");
    if (!workspaceSlug || !repositoryIdFromUrl) return;
    try {
      sessionStorage.setItem("selectedRepositoryId", repositoryIdFromUrl);
    } catch {}
    const redirectTo = searchParams.get("redirect_to");
    const ws = String(workspaceSlug || "");
    const pid = String(productId || "");
    let target = redirectTo ? decodeURIComponent(redirectTo) : `/${ws}/products/${pid}/testhub/cases`;
    target = target.includes("?")
      ? `${target}&repositoryId=${encodeURIComponent(String(repositoryIdFromUrl))}`
      : `${target}?repositoryId=${encodeURIComponent(String(repositoryIdFromUrl))}`;
    router.push(target);
  }, [searchParams, workspaceSlug, productId, router]);

  const searchInput = useRef<InputRef>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [filters, setFilters] = useState<{ name?: string }>({});
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [apiLoading, setApiLoading] = useState(false);
  // 勾选批量移动 & 拖拽到左侧目录树
  const [selectedRepositoryIds, setSelectedRepositoryIds] = useState<string[]>([]);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [draggingRepoIds, setDraggingRepoIds] = useState<string[]>([]);
  const draggingRepoIdsRef = useRef<string[]>([]);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  useEffect(() => {
    const el = tableContainerRef.current;
    if (!el) return;
    const update = () => {
      const next = el.clientWidth;
      if (next > 0) setContainerWidth((prev) => (prev === next ? prev : next));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading, error]);
  // 左侧用例库模块树：null = 全部用例库，UNASSIGNED_MODULE_KEY = 未归类；与 URL ?moduleId= 双向同步
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(urlModuleId);
  const syncedModuleRef = useRef<string | null>(urlModuleId);
  /*
   * 本产品属于某个产品集（后端 utils/case_product_scope.py）：列表并入引用了用例的产品集用例库，
   * 多「来源」列和「全部 / 自有 / 引用」分段；引用的库只读（不能编辑 / 删除），点进去只看本产品引用的用例。
   */
  const { products } = useProductsContext();
  const currentProduct = products.find((item) => item.id === String(productId || ""));
  const parentSet = currentProduct?.product_set_detail ?? null;
  const { fetched: permissionsFetched, hasPermission } = useProductPermissions(workspaceSlug, productId);
  const canViewCases = permissionsFetched && hasPermission(PRODUCT_TEST_CASE_VIEW_PERMISSION_KEY);
  const canManageRepositories =
    permissionsFetched && hasPermission(PRODUCT_TEST_CASE_REPOSITORY_MANAGE_PERMISSION_KEY);
  // 产品设置了产品模板且有用例一级模块时，左栏用例库模块树第一层受控
  const { template: productTemplate } = useProductTemplate(
    workspaceSlug ? String(workspaceSlug) : undefined,
    currentProduct?.product_template_id
  );
  const [source, setSource] = useState<TRequirementSource | undefined>(undefined);
  const [sourceCounts, setSourceCounts] = useState<{ own: number; referenced: number } | null>(null);
  const [referenceTotals, setReferenceTotals] = useState<{ repositories: number; cases: number }>({
    repositories: 0,
    cases: 0,
  });
  const moduleStore = useCaseRepositoryModules(
    workspaceSlug ? String(workspaceSlug) : undefined,
    productId ? String(productId) : undefined
  );
  const { refresh: refreshModules } = moduleStore;
  // 产品模板从无到有（产品集在本页补选产品大类）：后端刚按模板建了受控的一级模块，左栏重新取
  const previousTemplateIdRef = useRef<string | null | undefined>(currentProduct?.product_template_id);
  useEffect(() => {
    const next = currentProduct?.product_template_id;
    if (previousTemplateIdRef.current === null && next) void refreshModules().catch(() => undefined);
    previousTemplateIdRef.current = next;
  }, [currentProduct?.product_template_id, refreshModules]);
  const modulePathMap = useMemo(() => buildRepositoryModulePathMap(moduleStore.modules), [moduleStore.modules]);

  const { registerOpenNewModal, registerOverviewSearch, setOverviewSearchValue } = useTestHub();
  useEffect(() => {
    registerOpenNewModal(() => {
      if (!canManageRepositories) return;
      setEditing(null);
      setModalOpen(true);
    });
  }, [canManageRepositories, registerOpenNewModal]);

  const handleOverviewSearch = (query: string) => {
    const trimmedQuery = query.trim();
    const newFilters = { ...filters };
    if (trimmedQuery) newFilters.name = trimmedQuery;
    else delete newFilters.name;
    setSearchText(trimmedQuery);
    setSearchedColumn("name");
    setFilters(newFilters);
    setOverviewSearchValue(trimmedQuery);
    setSelectedRepositoryIds([]);
    fetchRepositories(1, pageSize, newFilters);
  };

  useEffect(() => {
    registerOverviewSearch(handleOverviewSearch);
  }, [handleOverviewSearch, registerOverviewSearch]);

  useEffect(() => {
    setOverviewSearchValue("");
    return () => setOverviewSearchValue("");
  }, [setOverviewSearchValue]);

  const getColumnSearchProps = (dataIndex: keyof any | string): TableColumnType<any> => ({
    filterDropdown: ({ setSelectedKeys, selectedKeys, confirm, clearFilters, close }: FilterDropdownProps) => (
      <div style={{ padding: 8 }} onKeyDown={(e) => e.stopPropagation()}>
        <Input
          ref={searchInput}
          placeholder="搜索名称"
          value={selectedKeys[0]}
          onChange={(e) => setSelectedKeys(e.target.value ? [e.target.value] : [])}
          onPressEnter={() => handleSearch(selectedKeys as string[], dataIndex, close)}
          style={{ marginBottom: 8, display: "block" }}
        />
        <Space>
          <Button
            type="primary"
            onClick={() => handleSearch(selectedKeys as string[], dataIndex, close)}
            icon={<SearchOutlined />}
            size="small"
            style={{ width: 90 }}
          >
            搜索
          </Button>
          <Button
            onClick={() => clearFilters && handleReset(clearFilters, dataIndex)}
            size="small"
            style={{ width: 90 }}
          >
            重置
          </Button>
        </Space>
      </div>
    ),
    filterIcon: (filtered: boolean) => <SearchOutlined style={{ color: filtered ? "#1677ff" : undefined }} />,
    onFilterDropdownOpenChange: (visible) => {
      if (visible) setTimeout(() => searchInput.current?.select(), 100);
    },
    filteredValue: dataIndex === "name" && filters.name ? [filters.name] : null,
  });

  const handleSearch = (selectedKeys: string[], dataIndex: keyof any | string, close?: () => void) => {
    setSearchText(selectedKeys[0]);
    setSearchedColumn(String(dataIndex));
    const newFilters = { ...filters };
    if (selectedKeys[0]) {
      if (dataIndex === "name") newFilters.name = selectedKeys[0];
    } else {
      if (dataIndex === "name") delete newFilters.name;
    }
    setFilters(newFilters);
    if (dataIndex === "name") setOverviewSearchValue(selectedKeys[0] || "");
    setSelectedRepositoryIds([]);
    fetchRepositories(1, pageSize, newFilters);
    close?.();
  };

  const handleReset = (clearFilters: () => void, dataIndex: keyof any | string) => {
    clearFilters();
    setSearchText("");
    const newFilters = { ...filters };
    if (dataIndex === "name") delete newFilters.name;
    setFilters(newFilters);
    if (dataIndex === "name") setOverviewSearchValue("");
    setSelectedRepositoryIds([]);
    fetchRepositories(1, pageSize, newFilters);
  };

  // 定长列（用例数/所属模块/创建者/创建时间/操作）保持贴合内容的紧凑宽度；
  // 剩余空间由「用例库」（约 52%，略宽于描述）与弹性「描述」列（约 48%）共享
  const responsiveDefaults = useMemo<Record<string, number>>(() => {
    const fixedTotal =
      (canManageRepositories ? SELECTION_COLUMN_WIDTH : 0) +
      (parentSet ? FIXED_COLUMN_WIDTHS.source : 0) +
      FIXED_COLUMN_WIDTHS.case_count +
      FIXED_COLUMN_WIDTHS.module_id +
      FIXED_COLUMN_WIDTHS.created_by +
      FIXED_COLUMN_WIDTHS.created_at +
      FIXED_COLUMN_WIDTHS.actions;
    const textBudget = Math.max(380, containerWidth - fixedTotal);
    const defaultNameWidth = Math.min(360, Math.max(220, Math.round(textBudget * 0.4)));
    return {
      name: defaultNameWidth,
      source: FIXED_COLUMN_WIDTHS.source,
      case_count: FIXED_COLUMN_WIDTHS.case_count,
      module_id: FIXED_COLUMN_WIDTHS.module_id,
      description: Math.max(160, textBudget - defaultNameWidth),
      created_by: FIXED_COLUMN_WIDTHS.created_by,
      created_at: FIXED_COLUMN_WIDTHS.created_at,
      actions: FIXED_COLUMN_WIDTHS.actions,
    };
  }, [canManageRepositories, containerWidth, parentSet]);

  const { widthOf, setWidth } = useColumnWidths(
    responsiveDefaults,
    workspaceSlug ? `testhub-repositories-column-widths:v5:${workspaceSlug}` : undefined
  );

  const draggingRepoIdSet = useMemo(() => new Set(draggingRepoIds), [draggingRepoIds]);

  /**
   * 统一移动用例库目录（拖拽到左树 / 行内所属模块切换 / 批量移动到目录共用）：
   * 过滤无变化项，分批并发 PUT 更新 module_id，同步更新共享元信息缓存并静默刷新列表与目录树。
   */
  const moveRepositories = async (
    repoIds: string[],
    targetModuleId: string | null,
    options: { notifySuccess?: boolean } = {}
  ) => {
    if (!workspaceSlug || !repoIds.length) return;
    const repoById = new Map(repositories.map((item) => [String(item.id), item]));
    const targetIds = repoIds.filter((id) => {
      const repo = repoById.get(id);
      if (!repo) return true;
      if (repo.is_reference) return false;
      return (repo.module_id ?? null) !== targetModuleId;
    });
    if (!targetIds.length) {
      if (options.notifySuccess) message.info("所选用例库已在目标目录下");
      return;
    }

    const ws = String(workspaceSlug);
    const updatedRecords: any[] = [];
    let failedCount = 0;
    let firstErrorMsg = "";

    const BATCH_SIZE = 5;
    for (let i = 0; i < targetIds.length; i += BATCH_SIZE) {
      const chunk = targetIds.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        chunk.map((id) => repositoryService.updateRepository(ws, { id, module_id: targetModuleId }))
      );
      results.forEach((result) => {
        if (result.status === "fulfilled") {
          if (result.value) updatedRecords.push(result.value);
        } else {
          failedCount += 1;
          if (!firstErrorMsg) {
            const err: any = result.reason;
            firstErrorMsg = err?.message || err?.detail || err?.error || "";
          }
        }
      });
    }

    const succeededCount = targetIds.length - failedCount;
    if (updatedRecords.length) {
      primeRepositoryMetaCache(updatedRecords, { persist: true });
      const updatedMap = new Map(updatedRecords.map((item) => [String(item.id), item]));
      setRepositories((prev) =>
        prev.map((item) => {
          const updated = updatedMap.get(String(item.id));
          return updated ? { ...item, module_id: updated.module_id ?? targetModuleId } : item;
        })
      );
    }

    if (succeededCount > 0) {
      setSelectedRepositoryIds((prev) => prev.filter((id) => !targetIds.includes(id)));
      const nextPage =
        selectedModuleId !== null && repositories.length <= succeededCount && currentPage > 1
          ? currentPage - 1
          : currentPage;
      await Promise.allSettled([
        fetchRepositories(nextPage, pageSize, filters, selectedModuleId, source, { silent: true }),
        moduleStore.refresh(),
      ]);
    }

    if (failedCount > 0) {
      message.error(
        succeededCount > 0
          ? `已移动 ${succeededCount} 个用例库，${failedCount} 个失败${firstErrorMsg ? `（${firstErrorMsg}）` : ""}`
          : firstErrorMsg || "移动目录失败，请稍后重试"
      );
    } else if (options.notifySuccess) {
      message.success(`已移动 ${succeededCount} 个用例库`);
    }
  };

  // 拖到左侧模块树或「未归类」上松手：立刻保存，成功不弹打扰提示
  const handleDropToModule = (targetKey: string) => {
    const ids = draggingRepoIdsRef.current.length ? draggingRepoIdsRef.current : draggingRepoIds;
    draggingRepoIdsRef.current = [];
    setDraggingRepoIds([]);
    if (!ids.length) return;
    const targetModuleId = targetKey === UNASSIGNED_MODULE_KEY ? null : targetKey;
    void moveRepositories(ids, targetModuleId, { notifySuccess: false });
  };

  const DESCRIPTION_MIN_WIDTH = 100;
  /** 除弹性「描述」列外其余列当前占用的总宽，用来限制左侧列拖宽上限，防止撑出横向滚动条 */
  const fixedColsTotal =
    (canManageRepositories ? SELECTION_COLUMN_WIDTH : 0) +
    widthOf("name") +
    (parentSet ? widthOf("source") : 0) +
    widthOf("case_count") +
    widthOf("module_id") +
    widthOf("created_by") +
    widthOf("created_at") +
    widthOf("actions");

  /** 「描述」左侧各列：直接改自身宽度，弹性「描述」列自动吸收增减，且保证给「描述」留出最小宽度 */
  const leftColumnHeader = (key: string, minWidth: number) => () =>
    ({
      onResizeDelta: (delta: number, startWidth: number) => {
        const currentDescSlack =
          containerWidth > 0 ? Math.max(0, containerWidth - (fixedColsTotal - widthOf(key)) - DESCRIPTION_MIN_WIDTH) : Infinity;
        const nextWidth = Math.round(Math.min(Math.max(minWidth, startWidth + delta), Math.max(minWidth, currentDescSlack)));
        setWidth(key, nextWidth);
      },
    }) as ThHTMLAttributes<HTMLTableCellElement>;

  /** 「描述」列自身右缘（描述 | 创建者）：反向调整右侧「创建者」宽度，「描述」随之跟手伸缩 */
  const descriptionHeader = () =>
    ({
      onResizeDelta: (delta: number, startDescWidth: number, startCreatorWidth: number) => {
        const maxReduceDesc = startDescWidth - DESCRIPTION_MIN_WIDTH;
        const maxReduceCreator = startCreatorWidth - 92;
        const clampedDelta = Math.min(Math.max(delta, -maxReduceDesc), maxReduceCreator);
        setWidth("created_by", Math.round(startCreatorWidth - clampedDelta));
      },
    }) as ThHTMLAttributes<HTMLTableCellElement>;

  /** 「描述」右侧相邻两列（如 创建者 | 创建时间、创建时间 | 操作）：双列对调宽度，总宽恒定不出滚动条 */
  const pairedColumnHeader = (leftKey: string, leftMin: number, rightKey: string, rightMin: number) => () =>
    ({
      onResizeDelta: (delta: number, startLeft: number, startRight: number) => {
        const clamped = Math.min(Math.max(delta, -(startLeft - leftMin)), startRight - rightMin);
        setWidth(leftKey, Math.round(startLeft + clamped));
        setWidth(rightKey, Math.round(startRight - clamped));
      },
    }) as ThHTMLAttributes<HTMLTableCellElement>;

  const updateRepositoryField = async (record: any, patch: { name?: string; description?: string }) => {
    if (!workspaceSlug || !record?.id) return;
    try {
      const updated = await repositoryService.updateRepository(String(workspaceSlug), {
        id: record.id,
        ...patch,
      });
      if (updated) primeRepositoryMetaCache([updated], { persist: true });
      setRepositories((prev) =>
        prev.map((item) => (String(item.id) === String(record.id) ? { ...item, ...patch } : item))
      );
      void fetchRepositories(currentPage, pageSize, filters, selectedModuleId, source, { silent: true });
    } catch (e: any) {
      message.error(e?.message || e?.detail || e?.error || "更新失败，请稍后重试");
    }
  };

  const handleEnterRepository = (record: any) => {
    primeRepositoryMetaCache([record], { persist: true });
    sessionStorage.setItem("selectedRepositoryId", record.id);
    sessionStorage.setItem("selectedRepositoryName", record.name);
    const ws = String(workspaceSlug || "");
    const pid = String(productId || "");
    const target = `/${ws}/products/${pid}/testhub/cases/?repositoryId=${encodeURIComponent(String(record.id))}`;
    router.push(target);
  };

  const columns: TableProps<any>["columns"] = [
    {
      title: "用例库",
      dataIndex: "name",
      key: "name",
      width: widthOf("name"),
      onHeaderCell: leftColumnHeader("name", 150),
      render: (text, record) => (
        <HoverInlineTextCell
          value={text}
          canEdit={canManageRepositories && !record.is_reference}
          editLabel="编辑用例库名称"
          className="-mx-3 h-[46px] w-[calc(100%+24px)] px-3"
          onSave={(nextName) => updateRepositoryField(record, { name: nextName })}
          renderDisplay={() => (
            <span className="block w-full truncate font-medium text-primary" title={text || ""}>
              {text || "-"}
            </span>
          )}
        />
      ),
      ...getColumnSearchProps("name"),
    },
    ...(parentSet
      ? [
          {
            title: "来源",
            key: "source",
            width: widthOf("source"),
            onHeaderCell: leftColumnHeader("source", 72),
            render: (_: any, record: any) =>
              record.is_reference ? (
                <TableExternalLink
                  href={`/${String(workspaceSlug || "")}/products/${parentSet.id}/testhub`}
                  title={`前往产品集「${parentSet.name}」用例库`}
                  className="text-12 font-medium"
                >
                  <Layers className="size-3 shrink-0" />
                  <span>产品集</span>
                </TableExternalLink>
              ) : (
                <span className="text-13 text-secondary">自有</span>
              ),
          },
        ]
      : []),
    {
      title: "用例数",
      dataIndex: "case_count",
      key: "case_count",
      width: widthOf("case_count"),
      onHeaderCell: leftColumnHeader("case_count", 72),
      render: (count?: number) => <span className="whitespace-nowrap tabular-nums">{(count ?? 0).toLocaleString()}</span>,
    },
    {
      title: "所属模块",
      dataIndex: "module_id",
      key: "module_id",
      width: widthOf("module_id"),
      onHeaderCell: leftColumnHeader("module_id", 110),
      render: (moduleId: string | null, record: any) => {
        const canEditModule = !Boolean(record.is_reference) && canManageRepositories;
        return (
          <HoverEditableCell
            canEdit={canEditModule}
            editLabel="编辑所属模块"
            className="-mx-3 h-[46px] w-[calc(100%+24px)] px-3"
          >
            {({ isEditing, closeEditing }) => (
              <RepositoryModuleInlineSelect
                modules={moduleStore.modules}
                value={moduleId ?? null}
                pathMap={modulePathMap}
                disabled={!canEditModule}
                isEditing={isEditing}
                onClose={closeEditing}
                onChange={(nextModuleId) => moveRepositories([String(record.id)], nextModuleId, { notifySuccess: false })}
              />
            )}
          </HoverEditableCell>
        );
      },
    },
    {
      title: "描述",
      dataIndex: "description",
      key: "description",
      // 不设死 width：作为唯一弹性列自动贴合 100% 容器宽度，彻底消除横向滚动条并锁住右侧「操作」列紧凑宽度
      onHeaderCell: descriptionHeader,
      render: (description: string, record: any) => {
        const descriptionText = String(description ?? "").trim();
        const canEditRepo = canManageRepositories && !record.is_reference;
        return (
          <HoverInlineTextCell
            value={descriptionText}
            canEdit={canEditRepo}
            allowEmpty
            maxLength={500}
            placeholder="添加描述"
            editLabel="编辑描述"
            className="-mx-3 h-[46px] w-[calc(100%+24px)] px-3"
            onSave={(nextDescription) => updateRepositoryField(record, { description: nextDescription })}
            renderDisplay={() =>
              descriptionText ? (
                <Tooltip title={descriptionText} placement="topLeft">
                  <span className="block w-full truncate">{descriptionText}</span>
                </Tooltip>
              ) : (
                <span className="text-placeholder">—</span>
              )
            }
          />
        );
      },
    },
    {
      title: "创建者",
      key: "created_by",
      dataIndex: "created_by",
      width: widthOf("created_by"),
      onHeaderCell: pairedColumnHeader("created_by", 92, "created_at", 145),
      render: (_: any, record: any) => (
        <MemberDropdown
          multiple={true}
          value={[record.created_by.id]}
          onChange={() => {}}
          disabled={true}
          placeholder={"未知用户"}
          className="w-full text-sm"
          buttonContainerClassName="w-full text-left p-0 cursor-default"
          buttonVariant="transparent-with-text"
          buttonClassName="text-sm p-0 hover:bg-transparent hover:bg-inherit"
          showUserDetails={true}
          optionsClassName="z-[60]"
        />
      ),
    },
    {
      title: "创建时间",
      key: "created_at",
      dataIndex: "created_at",
      width: widthOf("created_at"),
      onHeaderCell: pairedColumnHeader("created_at", 145, "actions", 72),
      render: (dateString: string) => <span className="whitespace-nowrap">{formatDateTime(dateString)}</span>,
      defaultSortOrder: "descend",
      sorter: (a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    },
    {
      title: "操作",
      key: "actions",
      width: widthOf("actions"),
      align: "center",
      onCell: () => ({
        onClick: (event) => event.stopPropagation(),
        className: "cursor-default",
      }),
      render: (_: any, record: any) =>
        // 引用的库归产品集维护，或无用例库管理权限时不能编辑 / 删除
        record.is_reference || !canManageRepositories ? (
          <span className="text-placeholder">—</span>
        ) : (
          <Space size={4}>
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => {
                setEditing(record);
                setModalOpen(true);
              }}
            />
            <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => confirmDelete(record)} />
          </Space>
        ),
    },
  ];

  const fetchRepositories = async (
    page: number = currentPage,
    size: number = pageSize,
    filterParams = filters,
    moduleId: string | null = selectedModuleId,
    sourceParam: TRequirementSource | undefined = source,
    options: { silent?: boolean } = {}
  ) => {
    if (!workspaceSlug) return;
    try {
      if (!options.silent) setLoading(true);
      setError(null);
      const queryParams: any = { page, page_size: size };
      if (filterParams.name) queryParams.name__icontains = filterParams.name;
      // 属于产品集：用 reference_product_id 取「自有 ∪ 引用」（不能同时带 product_id，会被收窄成只剩自有）
      if (parentSet && productId) {
        queryParams.reference_product_id = String(productId);
        if (sourceParam) queryParams.source = sourceParam;
      } else if (productId) queryParams.product_id = String(productId);
      if (moduleId) queryParams.module_id = moduleId;
      const response: any = await repositoryService.getRepositories(String(workspaceSlug), queryParams);
      const list = response?.data || [];
      primeRepositoryMetaCache(list);
      setSourceCounts(response?.source_counts ?? null);
      if (response?.reference_totals) setReferenceTotals(response.reference_totals);
      setRepositories(list);
      setTotal(response.count || list.length || 0);
      setCurrentPage(page);
      setPageSize(size);
    } catch (err) {
      if (!options.silent) setError("获取用例库数据失败，请稍后重试");
    } finally {
      if (!options.silent) setLoading(false);
    }
  };

  const confirmDelete = (repo: any) => {
    Modal.confirm({
      title: "确认删除",
      content: `确定删除用例库“${repo.name}”吗？删除后不可恢复。`,
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        if (!workspaceSlug || !repo?.id) return;
        try {
          setApiLoading(true);
          await repositoryService.deleteRepository(String(workspaceSlug), { ids: [repo.id] });
          message.success("删除成功");
          setSelectedRepositoryIds((prev) => prev.filter((id) => id !== String(repo.id)));
          await fetchRepositories(1, pageSize, filters);
          void moduleStore.refresh().catch(() => undefined);
        } catch (e: any) {
          message.error(e?.message || e?.detail || e?.error || "删除失败，请稍后重试");
        } finally {
          setApiLoading(false);
        }
      },
    });
  };

  const handlePaginationChange = (page: number, size?: number) => {
    const newPageSize = size || pageSize;
    setSelectedRepositoryIds([]);
    fetchRepositories(page, newPageSize, filters);
  };

  useEffect(() => {
    if (!workspaceSlug) return;
    setRepositories([]);
    setTotal(0);
    setCurrentPage(1);
    setPageSize(20);
    setSearchText("");
    setSearchedColumn("");
    setFilters({});
    setOverviewSearchValue("");
    setSelectedRepositoryIds([]);
    syncedModuleRef.current = urlModuleId;
    setSelectedModuleId(urlModuleId);
    setSource(undefined);
    fetchRepositories(1, 20, {}, urlModuleId, undefined);
    // parentSet 来自产品列表，晚于首屏到达时保留当前 URL 目录按引用口径重拉一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, productId, parentSet?.id]);

  // 浏览器前进/后退或点击顶部「测试用例」页签改变 ?moduleId= 时同步左树和列表
  useEffect(() => {
    if (urlModuleId === syncedModuleRef.current) return;
    syncedModuleRef.current = urlModuleId;
    setSelectedModuleId(urlModuleId);
    setSelectedRepositoryIds([]);
    fetchRepositories(1, pageSize, filters, urlModuleId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlModuleId]);

  const handleSourceChange = (next: TRequirementSource | undefined) => {
    setSource(next);
    setSelectedRepositoryIds([]);
    fetchRepositories(1, pageSize, filters, selectedModuleId, next);
  };

  const handleSelectModule = (moduleId: string | null) => {
    syncedModuleRef.current = moduleId;
    setSelectedModuleId(moduleId);
    setSelectedRepositoryIds([]);
    const next = new URLSearchParams(searchParams);
    if (moduleId) next.set("moduleId", moduleId);
    else next.delete("moduleId");
    setSearchParams(next, { replace: true });
    fetchRepositories(1, pageSize, filters, moduleId);
  };

  // URL 带入的 moduleId 已失效（如模块被删除）时自动退回「全部用例库」
  useEffect(() => {
    if (!moduleStore.hasLoaded || !selectedModuleId || selectedModuleId === UNASSIGNED_MODULE_KEY) return;
    if (!modulePathMap.has(selectedModuleId)) {
      handleSelectModule(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleStore.hasLoaded, modulePathMap, selectedModuleId]);

  // 删模块后其下的库回到「未归类」：看「全部 / 未归类」时右表要重拉；
  // 选中项在被删子树里时侧栏会退回「全部」（走 handleSelectModule），其余模块的列表不受影响
  const sidebarStore: TModuleSidebarStore = {
    ...moduleStore,
    // 「全部用例库」含引用的产品集用例库（它们不属于本产品的任何模块）
    total: moduleStore.total + referenceTotals.repositories,
    deleteModule: async (moduleId: string) => {
      await moduleStore.deleteModule(moduleId);
      if (selectedModuleId === null || selectedModuleId === UNASSIGNED_MODULE_KEY) {
        void fetchRepositories(1, pageSize, filters);
      }
    },
  };

  const refreshAfterRepositoryChange = () => {
    fetchRepositories(1, pageSize, filters);
    void moduleStore.refresh().catch(() => undefined);
  };

  if (permissionsFetched && !canViewCases) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  return (
    <>
      <PageHead title="测试管理" />
      <div className="flex h-full w-full flex-col overflow-hidden">
        {/* 实体栏：与库内用例页同一位置、同一样式，这里只有「用例库」一级 */}
        <TestHubEntityBar
          meta={
            !moduleStore.isLoading && (
              <>
                <TestHubEntityBar.Meta label="用例库">
                  {(moduleStore.total + referenceTotals.repositories).toLocaleString()}
                </TestHubEntityBar.Meta>
                <TestHubEntityBar.Divider />
                <TestHubEntityBar.Meta label="用例">
                  {(moduleStore.caseTotal + referenceTotals.cases).toLocaleString()}
                </TestHubEntityBar.Meta>
                {parentSet && sourceCounts && (
                  <RequirementSourceSwitcher
                    value={source}
                    counts={{
                      all: sourceCounts.own + sourceCounts.referenced,
                      own: sourceCounts.own,
                      referenced: sourceCounts.referenced,
                    }}
                    onChange={handleSourceChange}
                  />
                )}
              </>
            )
          }
        >
          <Breadcrumbs.Item component={<TestHubEntityBar.Current>用例库</TestHubEntityBar.Current>} />
        </TestHubEntityBar>
        <div className="flex min-h-0 w-full flex-1 overflow-hidden">
          <RequirementModuleSidebar
            key={String(productId || "")}
            store={sidebarStore}
            selectedModuleId={selectedModuleId}
            onSelect={handleSelectModule}
            readonly={!canManageRepositories}
            lockedRootCategoryName={productTemplate?.case_modules.length ? productTemplate.name : undefined}
            allLabel="全部用例库"
            getDeleteConfirmContent={getModuleDeleteContent}
            onModuleMoved={() => fetchRepositories(1, pageSize, filters)}
            externalDrop={
              canManageRepositories ? { active: draggingRepoIds.length > 0, onDrop: handleDropToModule } : undefined
            }
          />
          <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
            <div
              ref={tableContainerRef}
              className={`min-w-0 flex-1 overflow-auto${selectedRepositoryIds.length > 0 ? " pb-16" : ""}`}
            >
              {loading && (
                <div className="flex items-center justify-center py-12">
                  <div className="text-secondary">加载中...</div>
                </div>
              )}
              {error && (
                <div className="bg-red-50 border-red-200 mb-4 rounded-md border p-4">
                  <div className="text-red-800 text-sm">{error}</div>
                </div>
              )}
              <style
                dangerouslySetInnerHTML={{
                  __html: `
                    .testhub-overview-table-scroll .ant-table-thead > tr > th {
                      background: var(--bg-layer-1) !important;
                      border-color: var(--border-subtle) !important;
                      padding: 0 12px !important;
                      font-size: 13px !important;
                      font-weight: 500 !important;
                      color: var(--text-color-secondary) !important;
                      white-space: nowrap;
                    }
                    .testhub-overview-table-scroll .ant-table-tbody > tr > td {
                      padding: 0 12px !important;
                    }
                    .testhub-overview-table-scroll .ant-table-selection-column {
                      padding: 0 !important;
                      text-align: center !important;
                    }
                    .testhub-overview-table-scroll .ant-table-tbody > tr.repo-row-dragging > td {
                      opacity: 0.45;
                    }
                  `,
                }}
              />
              {!loading && !error && (
                <div className={`${styles.reviewLikeAntTable} testhub-overview-table-scroll`}>
                  <Table
                    dataSource={repositories}
                    columns={columns}
                    components={TABLE_COMPONENTS}
                    loading={loading}
                    rowKey="id"
                    bordered={true}
                    tableLayout="fixed"
                    rowClassName={(record) =>
                      cn("cursor-pointer", draggingRepoIdSet.has(String(record.id)) && "repo-row-dragging")
                    }
                    onRow={(record) => ({
                      onClick: (event) => handleTableRowClick(event, () => handleEnterRepository(record)),
                    })}
                    rowSelection={
                      canManageRepositories
                        ? {
                            columnWidth: SELECTION_COLUMN_WIDTH,
                            selectedRowKeys: selectedRepositoryIds,
                            onChange: (keys) => setSelectedRepositoryIds(keys.map(String)),
                            getCheckboxProps: (record) => ({ disabled: Boolean(record.is_reference) }),
                            onCell: () => ({
                              onClick: (event) => event.stopPropagation(),
                              className: "cursor-default",
                            }),
                            columnTitle: (checkboxNode) => (
                              <div className="flex h-full w-full items-center justify-center gap-1">
                                <span className="inline-block size-4 shrink-0" aria-hidden="true" />
                                <span className="inline-flex shrink-0 items-center justify-center">{checkboxNode}</span>
                              </div>
                            ),
                            renderCell: (_checked, record, _index, originNode) => (
                              <div
                                data-row-click-ignore="true"
                                onClick={(event) => event.stopPropagation()}
                                className="flex h-[46px] w-full items-center justify-center gap-1"
                              >
                                {!record.is_reference ? (
                                  <span
                                    draggable
                                    title="按住拖动到左侧目录可更换归属"
                                    onDragStart={(event) => {
                                      const id = String(record.id);
                                      // 拖动的是已勾选项之一时，将所选多个用例库一起拖入目标目录
                                      const movingIds = selectedRepositoryIds.includes(id)
                                        ? selectedRepositoryIds
                                        : [id];
                                      event.dataTransfer.effectAllowed = "move";
                                      event.dataTransfer.setData("text/plain", movingIds.join(","));
                                      attachRepositoryDragGhost(
                                        event,
                                        movingIds.length > 1
                                          ? `移动 ${movingIds.length} 个用例库`
                                          : String(record.name || "用例库")
                                      );
                                      draggingRepoIdsRef.current = movingIds;
                                      setDraggingRepoIds(movingIds);
                                    }}
                                    onDragEnd={() => {
                                      draggingRepoIdsRef.current = [];
                                      setDraggingRepoIds([]);
                                    }}
                                    className="inline-flex size-4 shrink-0 cursor-grab items-center justify-center rounded-sm text-placeholder transition-colors hover:bg-layer-1 hover:text-secondary active:cursor-grabbing"
                                  >
                                    <GripVertical className="size-3.5" />
                                  </span>
                                ) : (
                                  <span className="inline-block size-4 shrink-0" aria-hidden="true" />
                                )}
                                <span className="inline-flex shrink-0 items-center justify-center">{originNode}</span>
                              </div>
                            ),
                          }
                        : undefined
                    }
                    pagination={false}
                  />
                  {apiLoading && <div className="sr-only">processing...</div>}
                  <RepositoryModal
                    open={modalOpen}
                    workspaceSlug={String(workspaceSlug || "")}
                    productId={String(productId || "")}
                    initialValues={editing}
                    modules={moduleStore.modules}
                    defaultModuleId={
                      selectedModuleId && selectedModuleId !== UNASSIGNED_MODULE_KEY ? selectedModuleId : null
                    }
                    onCancel={() => setModalOpen(false)}
                    onSuccess={refreshAfterRepositoryChange}
                  />
                  <MoveRepositoriesToModuleModal
                    open={bulkMoveOpen}
                    modules={moduleStore.modules}
                    selectedCount={selectedRepositoryIds.length}
                    onCancel={() => setBulkMoveOpen(false)}
                    onConfirm={(targetModuleId) =>
                      moveRepositories(selectedRepositoryIds, targetModuleId, { notifySuccess: true })
                    }
                  />
                </div>
              )}
            </div>
            {!loading && !error && (
              <PaginationBar
                current={currentPage}
                pageSize={pageSize}
                total={total}
                onChange={handlePaginationChange}
                floatingContent={
                  canManageRepositories && selectedRepositoryIds.length > 0 ? (
                    <BulkOperationsBar
                      selectedCount={selectedRepositoryIds.length}
                      selectedLabel={`已选 ${selectedRepositoryIds.length} 个用例库`}
                      onClearSelection={() => setSelectedRepositoryIds([])}
                    >
                      <PlaneButton variant="ghost" size="lg" onClick={() => setBulkMoveOpen(true)}>
                        移动到目录
                      </PlaneButton>
                      <PlaneButton variant="ghost" size="lg" onClick={() => setSelectedRepositoryIds([])}>
                        取消选择
                      </PlaneButton>
                    </BulkOperationsBar>
                  ) : undefined
                }
              />
            )}
          </div>
        </div>
      </div>
    </>
  );
}
