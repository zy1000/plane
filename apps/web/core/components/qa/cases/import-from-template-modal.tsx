"use client";

// 从模板导入（同屏三栏）：把工作区级模板用例库（is_template=true）中的用例复制进目标用例库。
// - 左栏：源模板用例库 + 模块树（只列与目标产品「产品大类」相同的模板库）；
// - 中栏：当前节点下的模板用例列表；
// - 右栏：目标产品/目标用例库（项目入口下可切）、目标模块选择、目录结构方式（带入二级及以下目录 / 平铺到目标模块）及实时目录预览树。

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Empty, Input, Modal, Pagination, Select, Spin, Table, Tooltip, Tree, message } from "antd";
import type { TableProps, TreeProps } from "antd";
import { Layers, Library, Search, X } from "lucide-react";
import {
  buildSourceModulePathMap,
  findImportTargetModulePath,
  formatSourceModuleCell,
  IMPORT_TARGET_UNASSIGNED,
  ImportTargetModulePanel,
  normalizeImportTargetModules,
  resolveImportTargetSubmission,
} from "@/components/common/import-target-module-panel";
import { ProductTemplateEmptyState } from "@/components/products/product-template-empty-state";
import {
  MODULE_TREE_SKIN_CLASS,
  ModuleTreeResizeHandle,
  ModuleTreeSkinStyles,
  ModuleTreeTitle,
  moduleTreeSwitcherIcon,
  useModuleTreeResize,
} from "@/components/qa/module-tree";
import type { TScopeProductGroup } from "@/components/qa/shared/testhub/project-case-scope";
import { useCaseScopeTarget } from "@/components/qa/shared/testhub/use-case-scope-target";
import { useRepositoryProductTemplate } from "@/hooks/store/use-repository-product-template";
import { CaseService } from "@/services/qa/case.service";
import type { ModuleCountResponse } from "@/services/qa/case.service";
import { RepositoryService } from "@/services/qa/repository.service";
import { CasePriorityBadge } from "../shared/case-priority-badge";
import {
  CASE_PICKER_MODAL_CLASS,
  CasePickerModalStyles,
  CaseTypePill,
} from "../shared/case-picker-modal-styles";

type Props = {
  isOpen: boolean;
  handleClose: () => void;
  workspaceSlug: string;
  targetRepositoryId: string;
  targetRepositoryName?: string;
  /** 当前用例库所属产品；配合 scopeGroups 使用 */
  productId?: string;
  /** 项目入口传关联产品及各自用例库：「目标产品 / 目标用例库」可改；不传则固定当前库 */
  scopeGroups?: TScopeProductGroup[];
  /** 用例页左侧当前选中的模块：默认选中为目标模块；为空时目标模块保持待选必选态 */
  defaultModule?: { id: string; name: string } | null;
  /** 目标产品没设置产品大类时，空态里「设置产品大类」按钮的去处 */
  onSetProductTemplate?: () => void;
  onSuccess?: () => void;
};

type TemplateRepo = { id: string; name: string; modules: any[] };

type TemplateCase = {
  id: string;
  code?: string;
  name: string;
  module?: { id?: string; name?: string } | null;
  type?: number;
  priority?: number;
};

type CaseScope = { repositoryId: string; moduleId: string | null };

/** 选中用例的归属信息（用于树节点全选/半选统计及二级及以下目录结构推导） */
type TSelectedCaseInfo = { repositoryId: string; moduleId: string | null };

const caseService = new CaseService();
const repositoryService = new RepositoryService();

const DEFAULT_PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 350;
const REPO_PAGE_SIZE = 100;

const extractErrMsg = (e: unknown, fallback: string): string => {
  const anyErr = e as any;
  const msg = anyErr?.error || anyErr?.detail || anyErr?.message;
  return typeof msg === "string" && msg ? msg : fallback;
};

const normalizeListResponse = (res: any): any[] => (Array.isArray(res) ? res : res?.data || res?.results || []);

const buildLeftModuleNodes = (
  list: any[],
  repositoryId: string,
  ancestorKeys: string[],
  counts?: Partial<ModuleCountResponse>
): { nodes: any[]; keys: string[] } => {
  const nodes: any[] = [];
  const keys: string[] = [];
  (Array.isArray(list) ? list : []).forEach((mod: any) => {
    const moduleId = String(mod?.id ?? "");
    if (!moduleId) return;
    const key = `module:${moduleId}`;
    const name = String(mod?.name ?? "-");
    const child = buildLeftModuleNodes(mod?.children || [], repositoryId, [...ancestorKeys, key], counts);
    const count = counts?.[moduleId];
    nodes.push({
      title: <ModuleTreeTitle label={name} count={typeof count === "number" ? count : undefined} />,
      key,
      kind: "module",
      moduleId,
      name,
      repositoryId,
      ancestorKeys,
      descendantKeys: child.keys,
      checkable: true,
      children: child.nodes,
    });
    keys.push(key, ...child.keys);
  });
  return { nodes, keys };
};

const buildLeftTreeData = (repos: TemplateRepo[], repoCounts: Record<string, Partial<ModuleCountResponse>>): any[] =>
  repos.map((repo) => {
    const repoKey = `repo:${repo.id}`;
    const { nodes, keys } = buildLeftModuleNodes(repo.modules, repo.id, [repoKey], repoCounts[repo.id]);
    const total = repoCounts[repo.id]?.total;
    const isEmptyRepo = typeof total === "number" && total === 0;
    return {
      title: (
        <ModuleTreeTitle
          label={repo.name}
          icon={<Library className="size-3.5" />}
          count={typeof total === "number" ? total : undefined}
          muted={isEmptyRepo}
        />
      ),
      key: repoKey,
      kind: "repository",
      repositoryId: repo.id,
      name: repo.name,
      checkable: true,
      disableCheckbox: isEmptyRepo,
      descendantKeys: keys,
      children: nodes,
    };
  });

const useDebouncedInvoke = () => {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  return useCallback((fn: () => void, delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(fn, delay);
  }, []);
};

export const ImportFromTemplateModal: React.FC<Props> = ({
  isOpen,
  handleClose,
  workspaceSlug,
  targetRepositoryId,
  productId,
  scopeGroups,
  defaultModule,
  onSetProductTemplate,
  onSuccess,
}) => {
  const [selectedTarget, setSelectedTarget] = useState<string | null>(
    defaultModule?.id ? String(defaultModule.id) : null
  );
  const [includeSubmodules, setIncludeSubmodules] = useState<boolean>(true);
  const [targetRawModules, setTargetRawModules] = useState<any[]>([]);
  const [targetModulesLoading, setTargetModulesLoading] = useState<boolean>(false);

  const scopeTarget = useCaseScopeTarget({
    groups: scopeGroups,
    productId,
    repositoryId: targetRepositoryId,
    isOpen,
    onRepositoryChange: (nextRepoId) => {
      if (nextRepoId && nextRepoId === targetRepositoryId && defaultModule?.id) {
        setSelectedTarget(String(defaultModule.id));
      } else {
        setSelectedTarget(null);
      }
    },
  });

  const activeTargetRepoId = scopeTarget.repositoryId || targetRepositoryId;

  const { templateId, template } = useRepositoryProductTemplate(
    workspaceSlug || undefined,
    isOpen ? activeTargetRepoId : null
  );
  const templateIdRef = useRef<string | null | undefined>(templateId);
  templateIdRef.current = templateId;

  // 弹窗打开时重置目标模块初始态
  useEffect(() => {
    if (!isOpen) return;
    setSelectedTarget(defaultModule?.id ? String(defaultModule.id) : null);
    setIncludeSubmodules(true);
  }, [isOpen, defaultModule?.id]);

  // 拉取当前目标测试库的模块树，供右栏选择目标模块与匹配「已有 / 新建」子目录
  useEffect(() => {
    if (!isOpen || !workspaceSlug || !activeTargetRepoId) {
      setTargetRawModules([]);
      return;
    }
    let cancelled = false;
    setTargetModulesLoading(true);
    caseService
      .getModules(workspaceSlug, activeTargetRepoId)
      .then((res) => {
        if (!cancelled) setTargetRawModules(Array.isArray(res) ? res : []);
      })
      .catch(() => {
        if (!cancelled) setTargetRawModules([]);
      })
      .finally(() => {
        if (!cancelled) setTargetModulesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceSlug, activeTargetRepoId]);

  const normalizedTargetModules = useMemo(() => normalizeImportTargetModules(targetRawModules), [targetRawModules]);

  // 左栏：模板库 + 模块树
  const {
    width: leftWidth,
    isResizing,
    startResize,
  } = useModuleTreeResize({ defaultWidth: 256, minWidth: 210, maxWidth: 400 });
  const [repos, setRepos] = useState<TemplateRepo[]>([]);
  /** 累积缓存所有拉取过的源模板库模块树，避免左树搜索过滤后丢失已选用例的源路径 */
  const [cachedSourceModulesByRepo, setCachedSourceModulesByRepo] = useState<Record<string, any[]>>({});
  const [repoLoading, setRepoLoading] = useState<boolean>(false);
  const [repoSearchInput, setRepoSearchInput] = useState<string>("");
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [autoExpandParent, setAutoExpandParent] = useState<boolean>(true);

  const [selected, setSelected] = useState<Record<string, TSelectedCaseInfo>>({});
  const [repoCounts, setRepoCounts] = useState<Record<string, Partial<ModuleCountResponse>>>({});
  const [pendingCheckKeys, setPendingCheckKeys] = useState<Set<string>>(new Set());
  const nodeIdsCacheRef = useRef<Record<string, { id: string; module_id: string | null }[]>>({});
  const selectionEpochRef = useRef<number>(0);
  const fetchedCountsRef = useRef<Set<string>>(new Set());

  // 中栏：模板用例
  const [scope, setScope] = useState<CaseScope | null>(null);
  const [cases, setCases] = useState<TemplateCase[]>([]);
  const [casesLoading, setCasesLoading] = useState<boolean>(false);
  const [casesTotal, setCasesTotal] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [caseSearchInput, setCaseSearchInput] = useState<string>("");

  const [submitting, setSubmitting] = useState<boolean>(false);

  const debounceRepoSearch = useDebouncedInvoke();
  const debounceCaseSearch = useDebouncedInvoke();

  const fetchCases = useCallback(
    async (opts: { page: number; pageSize: number; repositoryId: string; moduleId: string | null; keyword: string }) => {
      if (!workspaceSlug) return;
      setCasesLoading(true);
      try {
        const params: any = {
          repository_id: opts.repositoryId,
          page: opts.page,
          page_size: opts.pageSize,
        };
        if (opts.moduleId) params.module_id = opts.moduleId;
        const keyword = opts.keyword.trim();
        if (keyword) params.search = keyword;
        const res = await caseService.getTemplateCases(workspaceSlug, params);
        setCases(res?.data || []);
        setCasesTotal(Number(res?.count || 0));
        setPage(opts.page);
        setPageSize(opts.pageSize);
      } catch (e) {
        console.error("获取模板用例失败:", e);
        message.error(extractErrMsg(e, "获取模板用例失败"));
        setCases([]);
        setCasesTotal(0);
      } finally {
        setCasesLoading(false);
      }
    },
    [workspaceSlug]
  );

  const selectScope = useCallback(
    (repositoryId: string, moduleId: string | null) => {
      setScope({ repositoryId, moduleId });
      setCaseSearchInput("");
      fetchCases({ page: 1, pageSize: DEFAULT_PAGE_SIZE, repositoryId, moduleId, keyword: "" });
    },
    [fetchCases]
  );

  const fetchRepoCounts = useCallback(
    (repoIds: string[]) => {
      if (!workspaceSlug) return;
      repoIds.forEach((repoId) => {
        if (fetchedCountsRef.current.has(repoId)) return;
        fetchedCountsRef.current.add(repoId);
        caseService
          .getModulesCount(workspaceSlug, repoId)
          .then((counts) => setRepoCounts((prev) => ({ ...prev, [repoId]: counts || {} })))
          .catch(() => {
            fetchedCountsRef.current.delete(repoId);
          });
      });
    },
    [workspaceSlug]
  );

  const fetchTemplateRepos = useCallback(
    async (search: string, autoSelectFirst: boolean) => {
      if (!workspaceSlug) return;
      const currentTemplateId = templateIdRef.current;
      if (!currentTemplateId) {
        setRepos([]);
        return;
      }
      setRepoLoading(true);
      try {
        const params: any = {
          is_template: true,
          workspace__slug: workspaceSlug,
          product_category_id: currentTemplateId,
          page: 1,
          page_size: REPO_PAGE_SIZE,
        };
        if (search) params.search = search;
        const res = await repositoryService.getRepositories(workspaceSlug, params);
        const list = normalizeListResponse(res);

        const repoIds = list.map((r: any) => String(r?.id ?? "")).filter(Boolean);
        const modulesByRepo: Record<string, any[]> = {};
        if (repoIds.length) {
          const bulkModules = await caseService.getModulesByRepositoryIds(workspaceSlug, repoIds).catch(() => []);
          (bulkModules || []).forEach((moduleNode: any) => {
            const repoId = String(moduleNode?.repository ?? "");
            if (!repoId) return;
            if (!modulesByRepo[repoId]) modulesByRepo[repoId] = [];
            modulesByRepo[repoId].push(moduleNode);
          });
        }

        const rows: TemplateRepo[] = list.map((repo: any) => ({
          id: String(repo?.id),
          name: String(repo?.name || "-"),
          modules: modulesByRepo[String(repo?.id)] || [],
        }));
        setRepos(rows);
        setCachedSourceModulesByRepo((prev) => ({ ...prev, ...modulesByRepo }));
        fetchRepoCounts(rows.map((r) => r.id));
        setExpandedKeys(search ? rows.map((r) => `repo:${r.id}`) : rows[0] ? [`repo:${rows[0].id}`] : []);
        setAutoExpandParent(true);
        if (autoSelectFirst && rows.length > 0) selectScope(rows[0].id, null);
      } catch (e) {
        console.error("获取模板库失败:", e);
        message.error(extractErrMsg(e, "获取模板库失败"));
      } finally {
        setRepoLoading(false);
      }
    },
    [workspaceSlug, selectScope, fetchRepoCounts]
  );

  useEffect(() => {
    if (!isOpen || templateId === undefined) return;
    selectionEpochRef.current += 1;
    setRepos([]);
    setCachedSourceModulesByRepo({});
    setRepoSearchInput("");
    setExpandedKeys([]);
    setSelected({});
    setRepoCounts({});
    setPendingCheckKeys(new Set());
    nodeIdsCacheRef.current = {};
    fetchedCountsRef.current = new Set();
    setScope(null);
    setCases([]);
    setCasesTotal(0);
    setPage(1);
    setPageSize(DEFAULT_PAGE_SIZE);
    setCaseSearchInput("");
    if (!workspaceSlug || !targetRepositoryId) return;
    fetchTemplateRepos("", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, templateId]);

  const leftTreeData = useMemo(() => buildLeftTreeData(repos, repoCounts), [repos, repoCounts]);

  const sourceModulePathById = useMemo(
    () => buildSourceModulePathMap(Object.values(cachedSourceModulesByRepo)),
    [cachedSourceModulesByRepo]
  );

  const pickedSubPaths = useMemo(
    () =>
      Object.values(selected).map((info) => {
        if (!info.moduleId) return [];
        const fullPath = sourceModulePathById.get(String(info.moduleId));
        return fullPath && fullPath.length > 1 ? fullPath.slice(1) : [];
      }),
    [selected, sourceModulePathById]
  );

  const moduleMeta = useMemo(() => {
    const meta: Record<string, { repositoryId: string; ancestorModuleIds: string[] }> = {};
    const walk = (nodes: any[]) => {
      for (const node of nodes || []) {
        if (node.kind === "module" && node.moduleId) {
          meta[String(node.moduleId)] = {
            repositoryId: String(node.repositoryId),
            ancestorModuleIds: (node.ancestorKeys || [])
              .filter((k: string) => k.startsWith("module:"))
              .map((k: string) => k.slice("module:".length)),
          };
        }
        walk(node.children || []);
      }
    };
    walk(leftTreeData);
    return meta;
  }, [leftTreeData]);

  const selectionStats = useMemo(() => {
    const byRepo: Record<string, number> = {};
    const byModule: Record<string, number> = {};
    for (const info of Object.values(selected)) {
      byRepo[info.repositoryId] = (byRepo[info.repositoryId] ?? 0) + 1;
      if (info.moduleId) {
        byModule[info.moduleId] = (byModule[info.moduleId] ?? 0) + 1;
        const meta = moduleMeta[info.moduleId];
        (meta?.ancestorModuleIds ?? []).forEach((aid) => {
          byModule[aid] = (byModule[aid] ?? 0) + 1;
        });
      }
    }
    return { byRepo, byModule };
  }, [selected, moduleMeta]);

  const treeCheckedState = useMemo(() => {
    const checked: string[] = [];
    const halfChecked: string[] = [];
    const walk = (nodes: any[]) => {
      for (const node of nodes || []) {
        if (node.kind === "repository") {
          const repoId = String(node.repositoryId);
          const total = repoCounts[repoId]?.total;
          const sel = selectionStats.byRepo[repoId] ?? 0;
          if (typeof total === "number" && total > 0 && sel >= total) checked.push(String(node.key));
          else if (sel > 0) halfChecked.push(String(node.key));
        } else if (node.kind === "module" && node.moduleId) {
          const total = repoCounts[String(node.repositoryId)]?.[String(node.moduleId)] as number | undefined;
          const sel = selectionStats.byModule[String(node.moduleId)] ?? 0;
          if (typeof total === "number" && total > 0 && sel >= total) checked.push(String(node.key));
          else if (sel > 0) halfChecked.push(String(node.key));
        }
        walk(node.children || []);
      }
    };
    walk(leftTreeData);
    return { checked, halfChecked };
  }, [leftTreeData, repoCounts, selectionStats]);

  const selectedTreeKeys = useMemo(() => {
    if (!scope) return [];
    return [scope.moduleId ? `module:${scope.moduleId}` : `repo:${scope.repositoryId}`];
  }, [scope]);

  const onExpand: TreeProps["onExpand"] = (keys) => {
    setExpandedKeys(keys);
    setAutoExpandParent(false);
  };

  const onTreeSelect: TreeProps["onSelect"] = (_keys, info: any) => {
    if (!info?.selected) return;
    const node = info?.node;
    if (!node) return;
    if (node.kind === "repository" && node.repositoryId) {
      selectScope(String(node.repositoryId), null);
      return;
    }
    if (node.kind === "module" && node.moduleId) {
      selectScope(String(node.repositoryId), String(node.moduleId));
    }
  };

  const getNodeCaseIds = useCallback(
    async (node: any): Promise<{ id: string; module_id: string | null }[]> => {
      const key = String(node.key);
      if (nodeIdsCacheRef.current[key]) return nodeIdsCacheRef.current[key];
      const queries: { repository_id: string; module_id?: string } = {
        repository_id: String(node.repositoryId),
      };
      if (node.kind === "module") queries.module_id = String(node.moduleId);
      const res = await caseService.getTemplateCaseIds(workspaceSlug, queries);
      const rows = (res?.data ?? []).map((r) => ({
        id: String(r.id),
        module_id: r.module_id ? String(r.module_id) : null,
      }));
      nodeIdsCacheRef.current[key] = rows;
      return rows;
    },
    [workspaceSlug]
  );

  const onTreeCheck: TreeProps["onCheck"] = (_keys, info: any) => {
    const node = info?.node;
    if (!node) return;
    const nodeKey = String(node.key);

    if (info.checked) {
      if (pendingCheckKeys.has(nodeKey)) return;
      const epoch = selectionEpochRef.current;
      setPendingCheckKeys((prev) => new Set(prev).add(nodeKey));
      if (node.kind === "repository") {
        setExpandedKeys((prev) => (prev.includes(node.key) ? prev : [...prev, node.key]));
      }
      void getNodeCaseIds(node)
        .then((rows) => {
          if (selectionEpochRef.current !== epoch) return;
          setSelected((prev) => {
            const next = { ...prev };
            rows.forEach((row) => {
              next[row.id] = { repositoryId: String(node.repositoryId), moduleId: row.module_id };
            });
            return next;
          });
        })
        .catch((e) => message.error(extractErrMsg(e, "获取勾选范围失败")))
        .finally(() =>
          setPendingCheckKeys((prev) => {
            const next = new Set(prev);
            next.delete(nodeKey);
            return next;
          })
        );
      return;
    }

    selectionEpochRef.current += 1;
    if (node.kind === "repository") {
      const repoId = String(node.repositoryId);
      setSelected((prev) => {
        const next: Record<string, TSelectedCaseInfo> = {};
        for (const [id, infoItem] of Object.entries(prev)) {
          if (infoItem.repositoryId !== repoId) next[id] = infoItem;
        }
        return next;
      });
      return;
    }
    if (node.kind === "module" && node.moduleId) {
      const subtreeModuleIds = new Set<string>([
        String(node.moduleId),
        ...((node.descendantKeys || []) as string[]).map((k) => k.slice("module:".length)),
      ]);
      setSelected((prev) => {
        const next: Record<string, TSelectedCaseInfo> = {};
        for (const [id, infoItem] of Object.entries(prev)) {
          if (!(infoItem.moduleId && subtreeModuleIds.has(infoItem.moduleId))) next[id] = infoItem;
        }
        return next;
      });
    }
  };

  const handleRepoSearchChange = (value: string) => {
    setRepoSearchInput(value);
    debounceRepoSearch(() => fetchTemplateRepos(value.trim(), false), SEARCH_DEBOUNCE_MS);
  };

  const handleCaseSearchChange = (value: string) => {
    setCaseSearchInput(value);
    if (!scope) return;
    const { repositoryId, moduleId } = scope;
    debounceCaseSearch(
      () => fetchCases({ page: 1, pageSize, repositoryId, moduleId, keyword: value }),
      SEARCH_DEBOUNCE_MS
    );
  };

  const handlePaginationChange = (nextPage: number, nextSize?: number) => {
    if (!scope) return;
    const size = nextSize || pageSize;
    fetchCases({
      page: size !== pageSize ? 1 : nextPage,
      pageSize: size,
      repositoryId: scope.repositoryId,
      moduleId: scope.moduleId,
      keyword: caseSearchInput,
    });
  };

  const columns: TableProps<TemplateCase>["columns"] = [
    {
      title: "用例名称",
      dataIndex: "name",
      key: "name",
      ellipsis: { showTitle: false },
      render: (v?: string) => {
        const value = v ?? "-";
        return (
          <Tooltip title={value}>
            <div className="truncate text-primary">{value}</div>
          </Tooltip>
        );
      },
    },
    {
      title: "源库所属模块",
      dataIndex: "module",
      key: "module",
      width: 156,
      ellipsis: { showTitle: false },
      render: (v: any) => {
        const modId = v?.id != null ? String(v.id) : "";
        const rawPath = modId ? sourceModulePathById.get(modId) : undefined;
        const formatted = rawPath
          ? formatSourceModuleCell(rawPath, "未归类")
          : { display: v?.name || "未归类", full: v?.name || "未归类" };
        return (
          <Tooltip title={formatted.full}>
            <div className="truncate text-xs text-secondary">{formatted.display}</div>
          </Tooltip>
        );
      },
    },
    {
      title: "类型",
      dataIndex: "type",
      key: "type",
      width: 82,
      render: (v: number) => <CaseTypePill value={v} />,
    },
    {
      title: "优先级",
      dataIndex: "priority",
      key: "priority",
      width: 68,
      render: (v: number) => <CasePriorityBadge value={v} />,
    },
  ];

  const pageSelectedKeys = useMemo(
    () => cases.filter((c) => selected[String(c.id)]).map((c) => String(c.id)),
    [cases, selected]
  );

  const selectedCount = useMemo(() => Object.keys(selected).length, [selected]);

  const activeScopeHeading = useMemo(() => {
    if (!scope) return { title: "", breadcrumb: "" };
    const repoName = repos.find((r) => r.id === scope.repositoryId)?.name ?? "";
    if (!scope.moduleId) {
      return { title: repoName, breadcrumb: "" };
    }
    const modPath = sourceModulePathById.get(scope.moduleId) ?? [];
    if (!modPath.length) return { title: repoName, breadcrumb: "" };
    return {
      title: modPath[modPath.length - 1],
      breadcrumb: [repoName, ...modPath.slice(0, -1)].filter(Boolean).join(" / "),
    };
  }, [repos, scope, sourceModulePathById]);

  const fallbackTargetName = useMemo(() => {
    if (!selectedTarget || scopeTarget.movedElsewhere) return undefined;
    if (defaultModule?.id && String(defaultModule.id) === selectedTarget) {
      return defaultModule.name;
    }
    return undefined;
  }, [defaultModule?.id, defaultModule?.name, scopeTarget.movedElsewhere, selectedTarget]);

  const resolvedSubmission = useMemo(
    () => resolveImportTargetSubmission(selectedTarget, includeSubmodules),
    [includeSubmodules, selectedTarget]
  );

  const selectedTargetDisplayLabel = useMemo(() => {
    if (!selectedTarget) return "";
    if (selectedTarget === IMPORT_TARGET_UNASSIGNED) return "未归类";
    const found = findImportTargetModulePath(normalizedTargetModules, selectedTarget);
    return found ? found.pathNames.join(" / ") : fallbackTargetName || "";
  }, [fallbackTargetName, normalizedTargetModules, selectedTarget]);

  const handleClearSelection = () => {
    selectionEpochRef.current += 1;
    setSelected({});
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const casesId = Object.keys(selected);
    if (casesId.length === 0) {
      message.warning("请先选择要导入的用例");
      return;
    }
    const importRepositoryId = scopeTarget.repositoryId;
    if (!importRepositoryId) {
      message.warning("请选择目标用例库");
      return;
    }
    if (!resolvedSubmission.canSubmitTarget) {
      message.warning("请先选择目标模块");
      return;
    }
    setSubmitting(true);
    try {
      await caseService.importTemplateCases(workspaceSlug, {
        cases_id: casesId,
        repository_id: importRepositoryId,
        ...(resolvedSubmission.moduleId ? { module_id: resolvedSubmission.moduleId } : {}),
        include_submodules: resolvedSubmission.includeSubmodules,
      });
      message.success(
        scopeTarget.movedElsewhere && scopeTarget.targetLabel ? `已导入到「${scopeTarget.targetLabel}」` : "导入成功"
      );
      onSuccess?.();
      handleClose();
    } catch (e) {
      message.error(extractErrMsg(e, "导入失败"));
    } finally {
      setSubmitting(false);
    }
  };

  const renderCasesPanel = () => {
    if (!scope) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 py-12 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-layer-1 text-tertiary">
            <Layers className="size-6" />
          </span>
          <div className="text-sm text-secondary">请先在左侧选择模板库或模块</div>
        </div>
      );
    }
    if (cases.length === 0) {
      return (
        <div className="flex h-full items-center justify-center py-12">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <span className="text-xs text-tertiary">
                {caseSearchInput.trim() ? "未找到匹配的模板用例" : "暂无模板用例"}
              </span>
            }
          />
        </div>
      );
    }
    return (
      <>
        <div className="table-scroll min-h-0 flex-1">
          <Table<TemplateCase>
            dataSource={cases}
            columns={columns}
            rowKey="id"
            tableLayout="fixed"
            pagination={false}
            rowSelection={{
              selectedRowKeys: pageSelectedKeys,
              onChange: (keys) => {
                const keySet = new Set((keys as React.Key[]).map(String));
                setSelected((prev) => {
                  const next = { ...prev };
                  cases.forEach((c) => {
                    const id = String(c.id);
                    if (keySet.has(id)) {
                      if (!next[id]) {
                        next[id] = {
                          repositoryId: scope.repositoryId,
                          moduleId: c.module?.id ? String(c.module.id) : null,
                        };
                      }
                    } else if (next[id]) {
                      delete next[id];
                    }
                  });
                  return next;
                });
              },
            }}
          />
        </div>
        <div className="modal-pagination-bar flex-shrink-0 border-t border-subtle bg-surface-1 px-4 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-tertiary">
              {casesTotal > 0
                ? `第 ${(page - 1) * pageSize + 1}-${Math.min(page * pageSize, casesTotal)} 条，共 ${casesTotal} 条`
                : ""}
            </span>
            <Pagination
              simple
              size="small"
              current={page}
              pageSize={pageSize}
              total={casesTotal}
              showSizeChanger
              pageSizeOptions={["10", "20", "50", "100"]}
              onChange={handlePaginationChange}
              onShowSizeChange={handlePaginationChange}
            />
          </div>
        </div>
      </>
    );
  };

  return (
    <Modal
      open={isOpen}
      onCancel={handleClose}
      footer={null}
      closable={false}
      title={null}
      width={1260}
      centered
      styles={{
        content: { padding: 0, borderRadius: 14, overflow: "hidden" },
        body: { padding: 0 },
        mask: { background: "rgba(2,6,23,0.5)", backdropFilter: "blur(3px)" },
      }}
    >
      <div className={`${CASE_PICKER_MODAL_CLASS} flex w-full flex-col bg-surface-1 text-sm text-primary`}>
        <CasePickerModalStyles />
        <ModuleTreeSkinStyles />

        {/* Header：简洁无副标题 */}
        <div className="flex h-[54px] shrink-0 items-center justify-between gap-4 border-b border-subtle px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <h3 className="truncate text-16 font-semibold text-primary">从模板导入</h3>
            {template && (
              <span className="inline-flex h-[22px] shrink-0 items-center rounded bg-accent-subtle px-2 text-12 font-medium text-accent-primary">
                产品大类 · {template.name}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="关闭"
            className="flex size-8 items-center justify-center rounded-md text-tertiary transition-colors hover:bg-layer-1-hover hover:text-secondary"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Body：目标产品没设置产品大类时只剩空态 */}
        {templateId === null ? (
          <div className="flex h-[68vh] items-center justify-center">
            <ProductTemplateEmptyState
              title="未设置产品大类"
              description="设置产品大类后，可导入使用同一产品大类的模板用例库。"
              actionLabel={onSetProductTemplate ? "设置产品大类" : undefined}
              onAction={
                onSetProductTemplate
                  ? () => {
                      handleClose();
                      onSetProductTemplate();
                    }
                  : undefined
              }
            />
          </div>
        ) : (
          <div className="flex h-[68vh] overflow-hidden">
            {/* 左栏：源模板用例库 + 模块树 */}
            <div
              className="relative flex shrink-0 flex-col border-r border-subtle bg-surface-2"
              style={{ width: leftWidth }}
            >
              <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
                <span className="text-12 font-semibold text-tertiary">源模板用例库</span>
                {pendingCheckKeys.size > 0 && <span className="text-xs text-tertiary">正在载入…</span>}
              </div>
              <div className="px-3 pb-2">
                <Input
                  placeholder="搜索库或模块名称"
                  allowClear
                  prefix={<Search className="size-3.5 text-placeholder" />}
                  value={repoSearchInput}
                  onChange={(e) => handleRepoSearchChange(e.target.value)}
                />
              </div>
              <Spin spinning={repoLoading}>
                <div className="tree-scroll h-[calc(68vh-88px)] min-h-0 px-1.5 pb-3">
                  {repos.length === 0 ? (
                    !repoLoading && (
                      <div className="flex h-full items-center justify-center">
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description={
                            <span className="text-xs text-tertiary">
                              {repoSearchInput.trim()
                                ? "未找到匹配的模板库"
                                : template
                                  ? `暂无使用产品大类「${template.name}」的模板用例库`
                                  : "暂无模板用例库"}
                            </span>
                          }
                        />
                      </div>
                    )
                  ) : (
                    <Tree
                      blockNode
                      checkable
                      checkStrictly
                      expandAction="click"
                      switcherIcon={moduleTreeSwitcherIcon}
                      treeData={leftTreeData}
                      expandedKeys={expandedKeys}
                      autoExpandParent={autoExpandParent}
                      onExpand={onExpand}
                      onSelect={onTreeSelect}
                      onCheck={onTreeCheck}
                      selectedKeys={selectedTreeKeys}
                      checkedKeys={{ checked: treeCheckedState.checked, halfChecked: treeCheckedState.halfChecked }}
                      className={MODULE_TREE_SKIN_CLASS}
                    />
                  )}
                </div>
              </Spin>
              <ModuleTreeResizeHandle onMouseDown={startResize} isResizing={isResizing} />
            </div>

            {/* 中栏：模板用例列表 */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface-1">
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-subtle px-4 pt-3 pb-2.5">
                <div className="min-w-0 flex-1">
                  {activeScopeHeading.breadcrumb && (
                    <div className="truncate text-12 text-tertiary">{activeScopeHeading.breadcrumb}</div>
                  )}
                  <div className="mt-0.5 flex min-w-0 items-center gap-2">
                    <span className="truncate text-15 font-semibold text-primary">
                      {activeScopeHeading.title || "模板用例"}
                    </span>
                    {scope?.moduleId && (
                      <span className="shrink-0 rounded bg-layer-1 px-1.5 py-0.5 text-12 whitespace-nowrap text-tertiary">
                        含子模块
                      </span>
                    )}
                  </div>
                </div>
                <Input
                  placeholder="搜索用例编号或名称"
                  allowClear
                  prefix={<Search className="size-3.5 text-placeholder" />}
                  value={caseSearchInput}
                  onChange={(e) => handleCaseSearchChange(e.target.value)}
                  className="w-52 shrink-0"
                  disabled={!scope}
                />
              </div>
              {casesLoading ? (
                <div className="flex flex-1 items-center justify-center py-12">
                  <div className="flex flex-col items-center gap-3 text-tertiary">
                    <span className="size-6 animate-spin rounded-full border-2 border-subtle border-t-accent-primary" />
                    <span className="text-sm text-secondary">加载中...</span>
                  </div>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col">{renderCasesPanel()}</div>
              )}
            </div>

            {/* 右栏：常驻目标模块选择与导入目录结构预览 */}
            <ImportTargetModulePanel
              topSlot={
                scopeTarget.enabled ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <label className="flex items-center text-12 font-medium text-secondary">
                        <span>目标产品</span>
                        <span className="ml-0.5 font-semibold text-danger-primary">*</span>
                      </label>
                      <Select
                        value={scopeTarget.productId}
                        options={scopeTarget.productOptions}
                        onChange={scopeTarget.changeProduct}
                        popupMatchSelectWidth={false}
                        showSearch
                        optionFilterProp="label"
                        className="w-full"
                      />
                    </div>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <label className="flex items-center text-12 font-medium text-secondary">
                        <span>目标用例库</span>
                        <span className="ml-0.5 font-semibold text-danger-primary">*</span>
                      </label>
                      <Select
                        value={scopeTarget.repositoryId}
                        options={scopeTarget.repositoryOptions}
                        onChange={scopeTarget.changeRepository}
                        notFoundContent="该产品暂无用例库"
                        popupMatchSelectWidth={false}
                        showSearch
                        optionFilterProp="label"
                        className="w-full"
                      />
                    </div>
                  </div>
                ) : undefined
              }
              targetModules={normalizedTargetModules}
              isTargetModulesLoading={targetModulesLoading}
              selectedTarget={selectedTarget}
              fallbackTargetName={fallbackTargetName}
              onSelectTarget={setSelectedTarget}
              includeSubmodules={includeSubmodules}
              onChangeIncludeSubmodules={setIncludeSubmodules}
              pickedSubPaths={pickedSubPaths}
            />
          </div>
        )}

        {/* Footer：纯文字按钮，无图标 */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-4 border-t border-subtle bg-surface-1 px-5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="shrink-0 text-13 text-secondary">
              已选 <span className="px-0.5 font-semibold text-accent-primary tabular-nums">{selectedCount}</span> 条用例
            </span>
            {selectedCount > 0 && (
              <button
                type="button"
                onClick={handleClearSelection}
                className="shrink-0 text-13 text-secondary transition-colors hover:text-primary"
              >
                清空
              </button>
            )}
            <span className="h-3.5 w-px shrink-0 bg-subtle" aria-hidden />
            {!selectedTarget ? (
              <span className="truncate text-12 text-danger-primary">请在右侧选择目标模块后导入</span>
            ) : (
              <span className="truncate text-12 text-tertiary">
                导入至：
                {scopeTarget.movedElsewhere && scopeTarget.targetLabel
                  ? `${scopeTarget.targetLabel} / ${selectedTargetDisplayLabel}`
                  : selectedTargetDisplayLabel}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="h-8 rounded-lg border border-subtle bg-surface-1 px-3.5 text-13 font-medium text-primary transition-colors hover:bg-layer-1"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting || selectedCount === 0 || !resolvedSubmission.canSubmitTarget}
              className="h-8 rounded-lg bg-accent-primary px-3.5 text-13 font-medium text-on-color transition-colors hover:bg-accent-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? "导入中..." : selectedCount > 0 ? `导入 ${selectedCount} 条` : "导入"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default ImportFromTemplateModal;
