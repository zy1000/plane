"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type ThHTMLAttributes,
} from "react";
import { useRouter } from "next/navigation";
import { useSearchParams } from "react-router";
import { Modal, Table, Tooltip, message, type TableProps } from "antd";
import { Database, GripVertical, Layers, Lock } from "lucide-react";
import { Button as PlaneButton } from "@plane/propel/button";
import type { TRequirementSource } from "@plane/types";
import { cn } from "@plane/utils";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";
import { HoverEditableCell, HoverInlineTextCell } from "@/components/common/hover-editable-cell";
import { PaginationBar } from "@/components/common/pagination-bar";
import { useColumnWidths } from "@/components/common/resizable-table-head";
import { TableExternalLink } from "@/components/common/table-external-link";
import { handleTableRowClick } from "@/helpers/table-interaction";
import { PageHead } from "@/components/core/page-title";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { RequirementSourceSwitcher } from "@/components/products/requirements/product-set/requirement-set-cells";
import { UNASSIGNED_MODULE_KEY } from "@/components/qa/module-tree";
import { MoveRepositoriesToModuleModal } from "@/components/qa/move-repositories-to-module-modal";
import RepositoryModal, { type TRepositoryProductOption } from "@/components/qa/repository-modal";
import { RepositoryModuleInlineSelect } from "@/components/qa/repository-module-inline-select";
import {
  buildRepositoryModulePathMap,
  primeRepositoryMetaCache,
} from "@/hooks/store/use-case-repository-modules";
import { RepositoryService } from "@/services/qa/repository.service";
import { LinkedProductLoadError } from "../linked-product-select";
import {
  collectRepoModuleSubtreeIds,
  findRepoModuleTrail,
  ProjectRepositoryScopeTree,
  type TDraggingRepositoriesPayload,
  type TProjectRepoScopeSelection,
} from "./project-case-scope-tree";
import {
  useLinkedProductRepositories,
  writeLastProduct,
  writeLastRepository,
  type TScopeProductGroup,
  type TScopeRepository,
} from "./project-case-scope";
import { NoLinkedProductState } from "./project-product-entry";
import { tmProjectProductBasePath } from "./route-helpers";
import { useTestHub } from "./testhub-context";
import { formatDateTime } from "./util";

const repositoryService = new RepositoryService();

const SELECTION_COLUMN_WIDTH = 50;
const DESCRIPTION_MIN_WIDTH = 120;
const FIXED_COLUMN_WIDTHS = {
  product: 176,
  source: 86,
  module_id: 172,
  case_count: 84,
  created_by: 108,
  created_at: 156,
  actions: 92,
} as const;

type TProjectRepositoryRow = TScopeRepository & {
  rowKey: string;
  productId: string;
  productName: string;
  productIdentifier: string;
  canManage: boolean;
};

type TResizableHeaderCellProps = ThHTMLAttributes<HTMLTableCellElement> & {
  onResizeDelta?: (delta: number, startWidth: number, nextSiblingStartWidth: number) => void;
};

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

const parseScopeSelection = (productId: string | null, moduleId: string | null): TProjectRepoScopeSelection => {
  if (!productId) return { kind: "all", productId: null, moduleId: null };
  if (!moduleId) return { kind: "product", productId, moduleId: null };
  if (moduleId === UNASSIGNED_MODULE_KEY) {
    return { kind: "unassigned", productId, moduleId: UNASSIGNED_MODULE_KEY };
  }
  return { kind: "module", productId, moduleId };
};

type TProps = {
  workspaceSlug: string;
  projectId: string;
};

export const ProjectRepositoriesView = ({ workspaceSlug, projectId }: TProps) => {
  const router = useRouter();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlProductId = searchParams.get("productId");
  const urlModuleId = searchParams.get("moduleId");

  const {
    groups,
    linksLoading,
    linksError,
    repositoriesLoading,
    hasNoLinkedProduct,
    refresh,
  } = useLinkedProductRepositories(workspaceSlug, projectId);

  const selection = useMemo(
    () => parseScopeSelection(urlProductId, urlModuleId),
    [urlProductId, urlModuleId]
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [source, setSource] = useState<TRequirementSource | undefined>(undefined);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
  const [draggingPayload, setDraggingPayload] = useState<TDraggingRepositoriesPayload | null>(null);
  const draggingPayloadRef = useRef<TDraggingRepositoriesPayload | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<TProjectRepositoryRow | null>(null);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);

  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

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
  }, [linksLoading, repositoriesLoading, groups.length]);

  const groupById = useMemo(() => new Map(groups.map((g) => [g.productId, g])), [groups]);
  const modulePathMapByProduct = useMemo(() => {
    const map = new Map<string, Map<string, string>>();
    for (const group of groups) {
      map.set(group.productId, buildRepositoryModulePathMap(group.repositoryModules));
    }
    return map;
  }, [groups]);

  const activeGroup = selection.productId ? groupById.get(selection.productId) : undefined;

  // URL 携带的产品或目录已不存在时，自动退回上一级有效范围
  useEffect(() => {
    if (linksLoading || repositoriesLoading || !selection.productId) return;
    const targetGroup = groupById.get(selection.productId);
    if (!targetGroup) {
      setSearchParams(new URLSearchParams(), { replace: true });
      return;
    }
    if (selection.kind === "module") {
      const pathMap = modulePathMapByProduct.get(targetGroup.productId);
      if (!pathMap?.has(selection.moduleId)) {
        const next = new URLSearchParams();
        next.set("productId", targetGroup.productId);
        setSearchParams(next, { replace: true });
      }
    }
  }, [linksLoading, repositoriesLoading, selection, groupById, modulePathMapByProduct, setSearchParams]);

  const handleSelectScope = useCallback(
    (next: TProjectRepoScopeSelection) => {
      setSelectedRowKeys([]);
      setSource(undefined);
      setCurrentPage(1);
      const params = new URLSearchParams();
      if (next.productId) {
        params.set("productId", next.productId);
        writeLastProduct(projectId, next.productId);
      }
      if (next.moduleId) params.set("moduleId", next.moduleId);
      setSearchParams(params, { replace: true });
    },
    [projectId, setSearchParams]
  );

  const writableProductOptions = useMemo<TRepositoryProductOption[]>(
    () =>
      groups
        .filter((g) => !g.failed && g.canManageRepositories)
        .map((g) => ({
          id: g.productId,
          name: g.productName,
          identifier: g.productIdentifier,
          isSet: g.productIsSet,
          modules: g.repositoryModules,
        })),
    [groups]
  );

  const canCreateAnyRepository = selection.productId
    ? Boolean(activeGroup && !activeGroup.failed && activeGroup.canManageRepositories)
    : writableProductOptions.length > 0;

  const {
    registerOpenNewModal,
    registerOverviewSearch,
    setOverviewSearchValue,
    setOverviewCanCreate,
  } = useTestHub();

  useEffect(() => {
    setOverviewCanCreate(canCreateAnyRepository);
    return () => setOverviewCanCreate(true);
  }, [canCreateAnyRepository, setOverviewCanCreate]);

  useEffect(() => {
    registerOpenNewModal(() => {
      if (!canCreateAnyRepository) return;
      setEditingRow(null);
      setModalOpen(true);
    });
  }, [canCreateAnyRepository, registerOpenNewModal]);

  useEffect(() => {
    registerOverviewSearch((query: string) => {
      const trimmed = query.trim();
      setSearchQuery(trimmed);
      setOverviewSearchValue(trimmed);
      setSelectedRowKeys([]);
      setCurrentPage(1);
    });
  }, [registerOverviewSearch, setOverviewSearchValue]);

  useEffect(() => {
    setOverviewSearchValue("");
    return () => setOverviewSearchValue("");
  }, [setOverviewSearchValue]);

  // 展平所有可读关联产品的用例库行（引用库和自有库通过 rowKey = `${productId}:${repo.id}` 唯一区分）
  const allRows = useMemo<TProjectRepositoryRow[]>(() => {
    const out: TProjectRepositoryRow[] = [];
    for (const group of groups) {
      if (group.failed) continue;
      for (const repo of group.repositories) {
        out.push({
          ...repo,
          rowKey: `${group.productId}:${repo.id}`,
          productId: group.productId,
          productName: group.productName,
          productIdentifier: group.productIdentifier,
          canManage: group.canManageRepositories && !repo.isReference,
        });
      }
    }
    return out;
  }, [groups]);

  // 当前产品级范围下的自有/引用计数（供产品集成员顶部分段开关展示）
  const activeProductSourceCounts = useMemo(() => {
    if (selection.kind !== "product" || !activeGroup || !activeGroup.productSetId) return null;
    let own = 0;
    let referenced = 0;
    for (const repo of activeGroup.repositories) {
      if (repo.isReference) referenced += 1;
      else own += 1;
    }
    return { all: own + referenced, own, referenced };
  }, [selection.kind, activeGroup]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.toLowerCase();
    let subtreeIds: Set<string> | null = null;
    if (selection.kind === "module" && activeGroup) {
      subtreeIds = collectRepoModuleSubtreeIds(activeGroup.repositoryModules, selection.moduleId);
    }

    return allRows.filter((row) => {
      if (selection.kind !== "all" && row.productId !== selection.productId) return false;
      if (selection.kind === "unassigned" && (row.isReference || row.moduleId !== null)) return false;
      if (selection.kind === "module") {
        if (row.isReference || !row.moduleId) return false;
        if (subtreeIds ? !subtreeIds.has(row.moduleId) : row.moduleId !== selection.moduleId) return false;
      }
      if (activeProductSourceCounts) {
        if (source === "own" && row.isReference) return false;
        if (source === "referenced" && !row.isReference) return false;
      }
      if (q && !row.name.toLowerCase().includes(q) && !row.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [allRows, selection, activeGroup, activeProductSourceCounts, source, searchQuery]);

  const totalCasesInScope = useMemo(
    () => filteredRows.reduce((sum, row) => sum + (row.caseCount ?? 0), 0),
    [filteredRows]
  );

  const [createdAtSortOrder, setCreatedAtSortOrder] = useState<"ascend" | "descend" | null>("descend");
  const sortedRows = useMemo(() => {
    if (!createdAtSortOrder) return filteredRows;
    const dir = createdAtSortOrder === "ascend" ? 1 : -1;
    return [...filteredRows].sort(
      (a, b) => (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()) * dir
    );
  }, [filteredRows, createdAtSortOrder]);

  const safeCurrentPage = Math.min(currentPage, Math.max(1, Math.ceil(sortedRows.length / pageSize)));
  const pagedRows = useMemo(
    () => sortedRows.slice((safeCurrentPage - 1) * pageSize, safeCurrentPage * pageSize),
    [sortedRows, safeCurrentPage, pageSize]
  );

  const showProductColumn = selection.kind === "all";
  const hasAnyManageableRow = useMemo(() => allRows.some((r) => r.canManage), [allRows]);

  const responsiveDefaults = useMemo<Record<string, number>>(() => {
    const fixedTotal =
      (hasAnyManageableRow ? SELECTION_COLUMN_WIDTH : 0) +
      (showProductColumn ? FIXED_COLUMN_WIDTHS.product : 0) +
      FIXED_COLUMN_WIDTHS.source +
      FIXED_COLUMN_WIDTHS.module_id +
      FIXED_COLUMN_WIDTHS.case_count +
      FIXED_COLUMN_WIDTHS.created_by +
      FIXED_COLUMN_WIDTHS.created_at +
      FIXED_COLUMN_WIDTHS.actions;
    const textBudget = Math.max(360, containerWidth - fixedTotal);
    const defaultNameWidth = Math.min(320, Math.max(190, Math.round(textBudget * 0.42)));
    return {
      name: defaultNameWidth,
      product: FIXED_COLUMN_WIDTHS.product,
      source: FIXED_COLUMN_WIDTHS.source,
      module_id: FIXED_COLUMN_WIDTHS.module_id,
      case_count: FIXED_COLUMN_WIDTHS.case_count,
      description: Math.max(150, textBudget - defaultNameWidth),
      created_by: FIXED_COLUMN_WIDTHS.created_by,
      created_at: FIXED_COLUMN_WIDTHS.created_at,
      actions: FIXED_COLUMN_WIDTHS.actions,
    };
  }, [hasAnyManageableRow, showProductColumn, containerWidth]);

  const { widthOf, setWidth } = useColumnWidths(
    responsiveDefaults,
    workspaceSlug ? `testhub-project-repositories-widths:v1:${workspaceSlug}` : undefined
  );

  const fixedColsTotal =
    (hasAnyManageableRow ? SELECTION_COLUMN_WIDTH : 0) +
    widthOf("name") +
    (showProductColumn ? widthOf("product") : 0) +
    widthOf("source") +
    widthOf("module_id") +
    widthOf("case_count") +
    widthOf("created_by") +
    widthOf("created_at") +
    widthOf("actions");

  const leftColumnHeader = (key: string, minWidth: number) => () =>
    ({
      onResizeDelta: (delta: number, startWidth: number) => {
        const currentDescSlack =
          containerWidth > 0
            ? Math.max(0, containerWidth - (fixedColsTotal - widthOf(key)) - DESCRIPTION_MIN_WIDTH)
            : Infinity;
        const nextWidth = Math.round(
          Math.min(Math.max(minWidth, startWidth + delta), Math.max(minWidth, currentDescSlack))
        );
        setWidth(key, nextWidth);
      },
    }) as ThHTMLAttributes<HTMLTableCellElement>;

  const descriptionHeader = () =>
    ({
      onResizeDelta: (delta: number, startDescWidth: number, startCreatorWidth: number) => {
        const maxReduceDesc = startDescWidth - DESCRIPTION_MIN_WIDTH;
        const maxReduceCreator = startCreatorWidth - 92;
        const clampedDelta = Math.min(Math.max(delta, -maxReduceDesc), maxReduceCreator);
        setWidth("created_by", Math.round(startCreatorWidth - clampedDelta));
      },
    }) as ThHTMLAttributes<HTMLTableCellElement>;

  const pairedColumnHeader = (leftKey: string, leftMin: number, rightKey: string, rightMin: number) => () =>
    ({
      onResizeDelta: (delta: number, startLeft: number, startRight: number) => {
        const clamped = Math.min(Math.max(delta, -(startLeft - leftMin)), startRight - rightMin);
        setWidth(leftKey, Math.round(startLeft + clamped));
        setWidth(rightKey, Math.round(startRight - clamped));
      },
    }) as ThHTMLAttributes<HTMLTableCellElement>;

  const rowByKey = useMemo(() => new Map(allRows.map((r) => [r.rowKey, r])), [allRows]);
  const selectedRows = useMemo(
    () => selectedRowKeys.map((k) => rowByKey.get(k)).filter((r): r is TProjectRepositoryRow => Boolean(r)),
    [selectedRowKeys, rowByKey]
  );

  /** 移动一个或多个同产品自有用例库到目标模块 */
  const moveRepositories = async (
    targetRows: TProjectRepositoryRow[],
    targetModuleId: string | null,
    options: { notifySuccess?: boolean } = {}
  ) => {
    const actionable = targetRows.filter((r) => r.canManage && (r.moduleId ?? null) !== targetModuleId);
    if (!actionable.length) {
      if (options.notifySuccess) message.info("所选用例库已在目标目录下");
      return;
    }
    const updatedRecords: any[] = [];
    let failedCount = 0;
    let firstErrorMsg = "";
    const BATCH_SIZE = 5;
    for (let i = 0; i < actionable.length; i += BATCH_SIZE) {
      const chunk = actionable.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        chunk.map((item) => repositoryService.updateRepository(workspaceSlug, { id: item.id, module_id: targetModuleId }))
      );
      results.forEach((res) => {
        if (res.status === "fulfilled") {
          if (res.value) updatedRecords.push(res.value);
        } else {
          failedCount += 1;
          if (!firstErrorMsg) {
            const err: any = res.reason;
            firstErrorMsg = err?.message || err?.detail || err?.error || "";
          }
        }
      });
    }
    if (updatedRecords.length) {
      primeRepositoryMetaCache(updatedRecords, { persist: true });
    }
    const succeededCount = actionable.length - failedCount;
    if (succeededCount > 0) {
      const movedKeys = new Set(actionable.map((r) => r.rowKey));
      setSelectedRowKeys((prev) => prev.filter((k) => !movedKeys.has(k)));
      await refresh();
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

  const handleDropToTreeModule = async (targetProductId: string, targetModuleId: string | null) => {
    const payload = draggingPayloadRef.current ?? draggingPayload;
    draggingPayloadRef.current = null;
    setDraggingPayload(null);
    if (!payload || payload.productId !== targetProductId) return;
    const rows = payload.repositoryIds
      .map((rid) => rowByKey.get(`${targetProductId}:${rid}`))
      .filter((r): r is TProjectRepositoryRow => Boolean(r));
    await moveRepositories(rows, targetModuleId, { notifySuccess: false });
  };

  const handleOpenBulkMove = () => {
    if (!selectedRows.length) return;
    const distinctProducts = new Set(selectedRows.map((r) => r.productId));
    if (distinctProducts.size > 1) {
      message.warning("不同产品的目录相互独立，请只勾选同一产品下的用例库进行移动");
      return;
    }
    setBulkMoveOpen(true);
  };

  const confirmDelete = (row: TProjectRepositoryRow) => {
    Modal.confirm({
      title: "确认删除",
      content: `确定删除用例库“${row.name}”吗？删除后不可恢复。`,
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await repositoryService.deleteRepository(workspaceSlug, { ids: [row.id] });
          message.success("删除成功");
          setSelectedRowKeys((prev) => prev.filter((k) => k !== row.rowKey));
          await refresh();
        } catch (e: any) {
          message.error(e?.message || e?.detail || e?.error || "删除失败，请稍后重试");
        }
      },
    });
  };

  const updateRepositoryField = async (
    row: TProjectRepositoryRow,
    patch: { name?: string; description?: string }
  ) => {
    try {
      const updated = await repositoryService.updateRepository(workspaceSlug, { id: row.id, ...patch });
      if (updated) primeRepositoryMetaCache([updated], { persist: true });
      await refresh();
    } catch (e: any) {
      message.error(e?.message || e?.detail || e?.error || "更新失败，请稍后重试");
    }
  };

  const handleEnterRepository = (row: TProjectRepositoryRow) => {
    primeRepositoryMetaCache(
      [
        {
          id: row.id,
          name: row.name,
          module_id: row.moduleId,
          case_count: row.caseCount,
          created_by: row.createdBy ?? undefined,
          product: row.isReference && row.sourceSetId ? { id: row.sourceSetId } : { id: row.productId },
        },
      ],
      { persist: true }
    );
    writeLastProduct(projectId, row.productId);
    writeLastRepository(row.productId, row.id);
    try {
      sessionStorage.setItem("selectedRepositoryId", row.id);
      sessionStorage.setItem("selectedRepositoryName", row.name);
    } catch {}
    router.push(
      `${tmProjectProductBasePath(workspaceSlug, projectId, row.productId)}/cases?repositoryId=${encodeURIComponent(row.id)}`
    );
  };

  const draggingRepoIdSet = useMemo(
    () =>
      new Set(
        draggingPayload
          ? draggingPayload.repositoryIds.map((rid) => `${draggingPayload.productId}:${rid}`)
          : []
      ),
    [draggingPayload]
  );

  const columns: TableProps<TProjectRepositoryRow>["columns"] = [
    {
      title: "用例库",
      dataIndex: "name",
      key: "name",
      width: widthOf("name"),
      onHeaderCell: leftColumnHeader("name", 150),
      render: (text: string, record) => (
        <HoverInlineTextCell
          value={text}
          canEdit={record.canManage}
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
    },
    ...(showProductColumn
      ? [
          {
            title: "所属产品",
            key: "product",
            width: widthOf("product"),
            onHeaderCell: leftColumnHeader("product", 120),
            render: (_: unknown, record: TProjectRepositoryRow) => (
              <TableExternalLink
                href={`/${workspaceSlug}/products/${record.productId}/overview`}
                title={`${record.productIdentifier ? `${record.productIdentifier} ` : ""}${record.productName}`}
                className="text-13"
              >
                {record.productIdentifier && (
                  <span className="shrink-0 rounded bg-layer-1 px-1 font-mono text-11 font-semibold leading-[17px] text-accent-primary">
                    {record.productIdentifier}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{record.productName}</span>
              </TableExternalLink>
            ),
          },
        ]
      : []),
    {
      title: "来源",
      key: "source",
      width: widthOf("source"),
      onHeaderCell: leftColumnHeader("source", 74),
      render: (_: unknown, record: TProjectRepositoryRow) =>
        record.isReference ? (
          record.sourceSetId ? (
            <TableExternalLink
              href={`/${workspaceSlug}/products/${record.sourceSetId}/testhub`}
              title={record.sourceSetName ? `前往产品集「${record.sourceSetName}」用例库` : "前往产品集用例库"}
              className="text-12 font-medium"
            >
              <Layers className="size-3 shrink-0" />
              <span>产品集</span>
            </TableExternalLink>
          ) : (
            <span
              title={record.sourceSetName ? `产品集「${record.sourceSetName}」引用用例库，只读` : "产品集引用用例库，只读"}
              className="inline-flex h-[22px] items-center gap-1 rounded-md bg-accent-subtle px-2 text-12 font-medium text-accent-primary"
            >
              <Layers className="size-3" />
              产品集
            </span>
          )
        ) : (
          <span className="text-13 text-secondary">自有</span>
        ),
    },
    {
      title: "所属模块",
      dataIndex: "moduleId",
      key: "module_id",
      width: widthOf("module_id"),
      onHeaderCell: leftColumnHeader("module_id", 116),
      render: (moduleId: string | null, record) => {
        if (record.isReference) return <span className="text-placeholder">—</span>;
        const prodGroup = groupById.get(record.productId);
        const pathMap = modulePathMapByProduct.get(record.productId) ?? new Map<string, string>();
        return (
          <HoverEditableCell
            canEdit={record.canManage}
            editLabel="编辑所属模块"
            className="-mx-3 h-[46px] w-[calc(100%+24px)] px-3"
          >
            {({ isEditing, closeEditing }) => (
              <RepositoryModuleInlineSelect
                modules={prodGroup?.repositoryModules ?? []}
                value={moduleId ?? null}
                pathMap={pathMap}
                disabled={!record.canManage}
                isEditing={isEditing}
                onClose={closeEditing}
                onChange={(nextModuleId) => moveRepositories([record], nextModuleId, { notifySuccess: false })}
              />
            )}
          </HoverEditableCell>
        );
      },
    },
    {
      title: "用例数",
      dataIndex: "caseCount",
      key: "case_count",
      width: widthOf("case_count"),
      onHeaderCell: leftColumnHeader("case_count", 72),
      render: (count?: number) => <span className="whitespace-nowrap tabular-nums">{(count ?? 0).toLocaleString()}</span>,
    },
    {
      title: "描述",
      dataIndex: "description",
      key: "description",
      onHeaderCell: descriptionHeader,
      render: (description: string, record) => {
        const text = String(description ?? "").trim();
        return (
          <HoverInlineTextCell
            value={text}
            canEdit={record.canManage}
            allowEmpty
            maxLength={500}
            placeholder="添加描述"
            editLabel="编辑描述"
            className="-mx-3 h-[46px] w-[calc(100%+24px)] px-3"
            onSave={(nextDescription) => updateRepositoryField(record, { description: nextDescription })}
            renderDisplay={() =>
              text ? (
                <Tooltip title={text} placement="topLeft">
                  <span className="block w-full truncate text-secondary">{text}</span>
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
      width: widthOf("created_by"),
      onHeaderCell: pairedColumnHeader("created_by", 92, "created_at", 145),
      render: (_: unknown, record) =>
        record.createdBy?.id ? (
          <MemberDropdown
            multiple={true}
            value={[record.createdBy.id]}
            onChange={() => {}}
            disabled={true}
            placeholder="—"
            className="w-full text-sm"
            buttonContainerClassName="w-full text-left p-0 cursor-default"
            buttonVariant="transparent-with-text"
            buttonClassName="text-sm p-0 hover:bg-transparent hover:bg-inherit"
            showUserDetails={true}
            optionsClassName="z-[60]"
          />
        ) : (
          <span className="text-placeholder">—</span>
        ),
    },
    {
      title: "创建时间",
      dataIndex: "createdAt",
      key: "created_at",
      width: widthOf("created_at"),
      onHeaderCell: pairedColumnHeader("created_at", 145, "actions", 84),
      render: (dateStr?: string | null) => (
        <span className="whitespace-nowrap tabular-nums text-secondary">
          {dateStr ? formatDateTime(dateStr) : "—"}
        </span>
      ),
      sortOrder: createdAtSortOrder,
      sorter: true,
    },
    {
      title: "操作",
      key: "actions",
      width: widthOf("actions"),
      fixed: "right",
      onCell: () => ({
        onClick: (event) => event.stopPropagation(),
        className: "cursor-default",
      }),
      render: (_: unknown, record) =>
        !record.canManage ? (
          <span className="text-placeholder">—</span>
        ) : (
          <div className="inline-flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setEditingRow(record);
                setModalOpen(true);
              }}
              className="cursor-pointer text-13 font-medium whitespace-nowrap text-accent-primary hover:underline"
            >
              编辑
            </button>
            <button
              type="button"
              onClick={() => confirmDelete(record)}
              className="cursor-pointer text-13 font-medium whitespace-nowrap text-danger-primary hover:underline"
            >
              删除
            </button>
          </div>
        ),
    },
  ];

  if (linksError) return <LinkedProductLoadError message={linksError} />;
  if (hasNoLinkedProduct) return <NoLinkedProductState workspaceSlug={workspaceSlug} projectId={projectId} />;

  const isLoading = linksLoading || repositoriesLoading;
  const activeTrail =
    selection.kind === "module" && activeGroup
      ? findRepoModuleTrail(activeGroup.repositoryModules, selection.moduleId)
      : null;

  const bulkMoveTargetProduct: TScopeProductGroup | undefined = selectedRows[0]
    ? groupById.get(selectedRows[0].productId)
    : undefined;

  return (
    <>
      <PageHead title="测试用例" />
      <div className="flex h-full w-full overflow-hidden">
        <ProjectRepositoryScopeTree
          workspaceSlug={workspaceSlug}
          groups={groups}
          loading={isLoading}
          selection={selection}
          onSelect={handleSelectScope}
          onOpenProductDetail={(pid) => router.push(`/${workspaceSlug}/products/${pid}/overview`)}
          draggingRepositories={draggingPayload}
          onDropRepositoriesToModule={handleDropToTreeModule}
          onRefreshScope={() => void refresh()}
        />

        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-surface-1">
          {/* 范围路径摘要与产品集来源分段栏 */}
          <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-subtle bg-surface-1 px-4">
            <div className="flex min-w-0 items-center gap-1.5 text-13">
              {selection.kind === "all" ? (
                <span className="font-semibold text-primary">全部关联产品</span>
              ) : activeGroup ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleSelectScope({ kind: "all", productId: null, moduleId: null })}
                    className="shrink-0 cursor-pointer text-secondary hover:text-accent-primary"
                  >
                    全部用例库
                  </button>
                  <span className="text-placeholder">›</span>
                  {activeGroup.productIdentifier && (
                    <span className="shrink-0 rounded bg-layer-1 px-1 font-mono text-11 font-semibold leading-[17px] text-secondary">
                      {activeGroup.productIdentifier}
                    </span>
                  )}
                  {selection.kind === "product" ? (
                    <span className="truncate font-semibold text-primary">{activeGroup.productName}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        handleSelectScope({ kind: "product", productId: activeGroup.productId, moduleId: null })
                      }
                      className="max-w-[240px] truncate cursor-pointer text-secondary hover:text-accent-primary"
                    >
                      {activeGroup.productName}
                    </button>
                  )}
                  {selection.kind === "unassigned" && (
                    <>
                      <span className="text-placeholder">›</span>
                      <span className="shrink-0 font-semibold text-primary">未归类</span>
                    </>
                  )}
                  {selection.kind === "module" &&
                    activeTrail?.map((mod, idx) => (
                      <Fragment key={mod.id}>
                        <span className="text-placeholder">›</span>
                        {idx === activeTrail.length - 1 ? (
                          <span className="truncate font-semibold text-primary">{mod.name}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              handleSelectScope({
                                kind: "module",
                                productId: activeGroup.productId,
                                moduleId: mod.id,
                              })
                            }
                            className="max-w-[160px] truncate cursor-pointer text-secondary hover:text-accent-primary"
                          >
                            {mod.name}
                          </button>
                        )}
                      </Fragment>
                    ))}
                </>
              ) : null}

              {!isLoading && !activeGroup?.failed && (
                <span className="ml-1 shrink-0 text-12 text-tertiary tabular-nums">
                  （{filteredRows.length} 个用例库，共 {totalCasesInScope.toLocaleString()} 条用例）
                </span>
              )}
            </div>

            {activeProductSourceCounts && (
              <RequirementSourceSwitcher
                value={source}
                counts={activeProductSourceCounts}
                onChange={(next) => {
                  setSource(next);
                  setSelectedRowKeys([]);
                  setCurrentPage(1);
                }}
              />
            )}
          </div>

          {/* 右侧表格 / 空态区域 */}
          <div
            ref={tableContainerRef}
            className={cn("min-w-0 flex-1 overflow-auto", selectedRowKeys.length > 0 && "pb-16")}
          >
            {isLoading ? (
              <div className="flex h-full items-center justify-center py-12">
                <span className="text-13 text-secondary">加载中…</span>
              </div>
            ) : activeGroup?.failed ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-10 pb-10 text-center">
                <span className="mb-2 flex size-14 items-center justify-center rounded-2xl bg-layer-1 text-secondary">
                  <Lock className="size-7" strokeWidth={1.5} />
                </span>
                <h3 className="text-[16px] font-semibold text-primary">无权查看该产品的用例</h3>
                <p className="text-13 text-tertiary">需要具备该产品的测试用例查看权限。</p>
              </div>
            ) : filteredRows.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-1.5 px-10 pb-10 text-center">
                <span className="mb-2 flex size-14 items-center justify-center rounded-2xl bg-layer-1 text-tertiary">
                  <Database className="size-7" strokeWidth={1.5} />
                </span>
                <h3 className="text-[15px] font-semibold text-primary">
                  {activeGroup && activeGroup.repositories.length === 0 && !searchQuery
                    ? "该产品暂无用例库"
                    : "当前范围内暂无用例库"}
                </h3>
                <p className="text-13 text-tertiary">
                  {activeGroup && activeGroup.repositories.length === 0 && !searchQuery
                    ? "可通过右上角「新建用例库」创建用例库。"
                    : "可切换左侧产品或目录范围，或清空搜索条件。"}
                </p>
              </div>
            ) : (
              <>
                <style
                  dangerouslySetInnerHTML={{
                    __html: `
                      .project-repos-ant-table .ant-table {
                        background: var(--bg-surface-1);
                        color: var(--text-color-primary);
                      }
                      .project-repos-ant-table .ant-table-container {
                        border-color: var(--border-subtle) !important;
                      }
                      .project-repos-ant-table .ant-table-thead > tr > th {
                        position: sticky;
                        top: 0;
                        z-index: 5;
                        height: 44px;
                        background: var(--bg-layer-1) !important;
                        border-color: var(--border-subtle) !important;
                        padding: 0 12px !important;
                        font-size: 13px !important;
                        font-weight: 500 !important;
                        color: var(--text-color-secondary) !important;
                        white-space: nowrap;
                      }
                      .project-repos-ant-table .ant-table-thead > tr > th::before {
                        display: none !important;
                      }
                      .project-repos-ant-table .ant-table-tbody > tr > td {
                        height: 46px;
                        padding: 0 12px !important;
                        border-color: var(--border-subtle) !important;
                        color: var(--text-color-primary);
                        vertical-align: middle;
                      }
                      .project-repos-ant-table .ant-table-tbody > tr.ant-table-row:hover > td {
                        background: var(--bg-surface-2) !important;
                      }
                      .project-repos-ant-table .ant-table-cell-fix-right {
                        background: var(--bg-surface-1) !important;
                      }
                      .project-repos-ant-table .ant-table-thead .ant-table-cell-fix-right {
                        background: var(--bg-layer-1) !important;
                      }
                      .project-repos-ant-table .ant-table-tbody > tr.ant-table-row:hover > td.ant-table-cell-fix-right {
                        background: var(--bg-surface-2) !important;
                      }
                      .project-repos-ant-table .ant-table-selection-column {
                        padding: 0 !important;
                        text-align: center !important;
                      }
                      .project-repos-ant-table .ant-table-tbody > tr.repo-row-dragging > td {
                        opacity: 0.45;
                      }
                    `,
                  }}
                />
                <div className="project-repos-ant-table">
                  <Table<TProjectRepositoryRow>
                    dataSource={pagedRows}
                    columns={columns}
                    components={TABLE_COMPONENTS}
                    rowKey="rowKey"
                    bordered={true}
                    tableLayout="fixed"
                    rowClassName={(record) =>
                      cn("cursor-pointer", draggingRepoIdSet.has(record.rowKey) && "repo-row-dragging")
                    }
                    onRow={(record) => ({
                      onClick: (event) => handleTableRowClick(event, () => handleEnterRepository(record)),
                    })}
                    rowSelection={
                      hasAnyManageableRow
                        ? {
                            columnWidth: SELECTION_COLUMN_WIDTH,
                            selectedRowKeys,
                            preserveSelectedRowKeys: true,
                            onChange: (keys) => setSelectedRowKeys(keys.map(String)),
                            getCheckboxProps: (record) => ({ disabled: !record.canManage }),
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
                                {record.canManage ? (
                                  <span
                                    draggable
                                    title="按住拖动到左侧同产品目录可更换归属"
                                    onDragStart={(event) => {
                                      const sameProductSelected = selectedRows.filter(
                                        (item) => item.productId === record.productId && item.canManage
                                      );
                                      const isRecordSelected = sameProductSelected.some((item) => item.id === record.id);
                                      const movingIds = isRecordSelected
                                        ? sameProductSelected.map((item) => item.id)
                                        : [record.id];
                                      event.dataTransfer.effectAllowed = "move";
                                      event.dataTransfer.setData("text/plain", movingIds.join(","));
                                      attachRepositoryDragGhost(
                                        event,
                                        movingIds.length > 1
                                          ? `移动 ${movingIds.length} 个用例库`
                                          : String(record.name || "用例库")
                                      );
                                      const next = { productId: record.productId, repositoryIds: movingIds };
                                      draggingPayloadRef.current = next;
                                      setDraggingPayload(next);
                                    }}
                                    onDragEnd={() => {
                                      draggingPayloadRef.current = null;
                                      setDraggingPayload(null);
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
                    onChange={(_pagination, _filters, sorter) => {
                      const active = Array.isArray(sorter) ? sorter[0] : sorter;
                      setCreatedAtSortOrder((active?.order as "ascend" | "descend" | null) ?? null);
                    }}
                    pagination={false}
                  />
                </div>
              </>
            )}
          </div>

          {!isLoading && (
            <PaginationBar
              current={safeCurrentPage}
              pageSize={pageSize}
              total={sortedRows.length}
              onChange={(page, size) => {
                setCurrentPage(page);
                if (size !== pageSize) setPageSize(size);
              }}
              floatingContent={
                selectedRows.length > 0 ? (
                  <BulkOperationsBar
                    selectedCount={selectedRows.length}
                    selectedLabel={`已选 ${selectedRows.length} 个用例库`}
                    onClearSelection={() => setSelectedRowKeys([])}
                  >
                    <PlaneButton variant="ghost" size="lg" onClick={handleOpenBulkMove}>
                      移动到目录
                    </PlaneButton>
                    <PlaneButton variant="ghost" size="lg" onClick={() => setSelectedRowKeys([])}>
                      取消选择
                    </PlaneButton>
                  </BulkOperationsBar>
                ) : undefined
              }
            />
          )}
        </div>
      </div>

      <RepositoryModal
        open={modalOpen}
        workspaceSlug={workspaceSlug}
        productId={editingRow ? editingRow.productId : (selection.productId ?? undefined)}
        productOptions={writableProductOptions}
        initialValues={
          editingRow
            ? {
                id: editingRow.id,
                name: editingRow.name,
                description: editingRow.description,
                module_id: editingRow.moduleId,
              }
            : null
        }
        defaultModuleId={selection.kind === "module" ? selection.moduleId : null}
        onCancel={() => {
          setModalOpen(false);
          setEditingRow(null);
        }}
        onSuccess={() => void refresh()}
      />

      <MoveRepositoriesToModuleModal
        open={bulkMoveOpen}
        modules={bulkMoveTargetProduct?.repositoryModules ?? []}
        selectedCount={selectedRows.length}
        onCancel={() => setBulkMoveOpen(false)}
        onConfirm={(targetModuleId) => moveRepositories(selectedRows, targetModuleId, { notifySuccess: true })}
      />
    </>
  );
};
