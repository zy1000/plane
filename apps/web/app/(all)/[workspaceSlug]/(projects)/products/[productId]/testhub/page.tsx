"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { useSearchParams } from "react-router";
import { Layers } from "lucide-react";
import {
  PRODUCT_TEST_CASE_REPOSITORY_MANAGE_PERMISSION_KEY,
  PRODUCT_TEST_CASE_VIEW_PERMISSION_KEY,
} from "@plane/constants";
import type { TRequirementSource } from "@plane/types";
import { Breadcrumbs } from "@plane/ui";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PageHead } from "@/components/core/page-title";
import { useProductsContext } from "@/components/products/context";
import { RequirementSourceSwitcher } from "@/components/products/requirements/product-set/requirement-set-cells";
import type { TModuleTreeNode } from "@/components/qa/module-tree";
import { UNASSIGNED_MODULE_KEY } from "@/components/qa/module-tree";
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

const countDescendants = (node: TModuleTreeNode): number =>
  (node.children ?? []).reduce((sum, child) => sum + 1 + countDescendants(child), 0);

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
    fetchRepositories(1, pageSize, newFilters);
  };

  const columns: TableProps<any>["columns"] = [
    {
      title: "用例库",
      dataIndex: "name",
      key: "name",
      width: 190,
      render: (text, record) => (
        <a
          onClick={() => {
            primeRepositoryMetaCache([record], { persist: true });
            sessionStorage.setItem("selectedRepositoryId", record.id);
            sessionStorage.setItem("selectedRepositoryName", record.name);
            const ws = String(workspaceSlug || "");
            const pid = String(productId || "");
            const target = `/${ws}/products/${pid}/testhub/cases/?repositoryId=${encodeURIComponent(String(record.id))}`;
            router.push(target);
          }}
          className="block min-w-0 cursor-pointer font-medium"
        >
          <span className="block truncate text-accent-primary hover:underline">{text || "-"}</span>
        </a>
      ),
      ...getColumnSearchProps("name"),
    },
    ...(parentSet
      ? [
          {
            title: "来源",
            key: "source",
            width: 104,
            render: (_: any, record: any) =>
              record.is_reference ? (
                <span
                  title={`来自产品集「${parentSet.name}」，只读`}
                  className="inline-flex h-[22px] items-center gap-1 rounded-md bg-accent-subtle px-2 text-12 font-medium text-accent-primary"
                >
                  <Layers className="size-3" />
                  产品集
                </span>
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
      width: 88,
      align: "right",
      render: (count?: number) => <span className="tabular-nums">{(count ?? 0).toLocaleString()}</span>,
    },
    {
      title: "所属模块",
      dataIndex: "module_id",
      key: "module_id",
      width: 190,
      render: (moduleId: string | null) => {
        const path = moduleId ? modulePathMap.get(moduleId) : undefined;
        if (!path) return <span className="text-placeholder">—</span>;
        return (
          <span
            className="inline-block max-w-full truncate rounded-sm bg-layer-1 px-1.5 py-0.5 align-middle text-12 text-secondary"
            title={path}
          >
            {path}
          </span>
        );
      },
    },
    {
      title: "描述",
      dataIndex: "description",
      key: "description",
      render: (description: string) => {
        const descriptionText = String(description ?? "").trim();

        if (!descriptionText) return null;

        return (
          <Tooltip title={descriptionText} placement="topLeft">
            <span className="block max-w-[420px] truncate">{descriptionText}</span>
          </Tooltip>
        );
      },
    },
    {
      title: "创建者",
      key: "created_by",
      dataIndex: "created_by",
      width: 124,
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
      width: 190,
      render: (dateString: string) => <span className="whitespace-nowrap">{formatDateTime(dateString)}</span>,
      defaultSortOrder: "descend",
      sorter: (a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    },
    {
      title: "操作",
      key: "actions",
      width: 96,
      render: (_: any, record: any) =>
        // 引用的库归产品集维护，或无用例库管理权限时不能编辑 / 删除
        record.is_reference || !canManageRepositories ? (
          <span className="text-placeholder">—</span>
        ) : (
          <Space>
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
    sourceParam: TRequirementSource | undefined = source
  ) => {
    if (!workspaceSlug) return;
    try {
      setLoading(true);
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
      setError("获取用例库数据失败，请稍后重试");
    } finally {
      setLoading(false);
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
    fetchRepositories(page, newPageSize, filters);
  };

  const handlePageSizeChange = (_current: number, size: number) => {
    fetchRepositories(1, size, filters);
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
    fetchRepositories(1, pageSize, filters, urlModuleId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlModuleId]);

  const handleSourceChange = (next: TRequirementSource | undefined) => {
    setSource(next);
    fetchRepositories(1, pageSize, filters, selectedModuleId, next);
  };

  const handleSelectModule = (moduleId: string | null) => {
    syncedModuleRef.current = moduleId;
    setSelectedModuleId(moduleId);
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
          />
          <div className="min-w-0 flex-1 overflow-auto">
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
                    font-size: 13px !important;
                    font-weight: 500 !important;
                    color: var(--text-color-secondary) !important;
                  }
                `,
              }}
            />
            {!loading && !error && (
              <>
                <div className={`${styles.reviewLikeAntTable} testhub-overview-table-scroll`}>
                  <Table
                    dataSource={repositories}
                    columns={columns}
                    loading={loading}
                    rowKey="id"
                    bordered={true}
                    tableLayout="fixed"
                    pagination={{
                      current: currentPage,
                      pageSize: pageSize,
                      total: total,
                      showSizeChanger: true,
                      showQuickJumper: true,
                      showTotal: (total, range) => `第 ${range[0]}-${range[1]} 条，共 ${total} 条`,
                      pageSizeOptions: ["10", "20", "50", "100"],
                      onChange: handlePaginationChange,
                      onShowSizeChange: handlePageSizeChange,
                    }}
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
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
