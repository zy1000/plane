import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TRequirement,
  TRequirementCloseReasonDetail,
  TRequirementConfiguration,
  TRequirementBatchSavePayload,
  TRequirementBuiltinValues,
  TRequirementBulkUpdatePayload,
  TRequirementData,
  TRequirementFilter,
  TRequirementImportPayload,
  TRequirementItemStatus,
  TRequirementSource,
  TRequirementsResponse,
  TRequirementStatusUpdatePayload,
  TRequirementTypeSchema,
} from "@plane/types";
import type { TRequirementSort } from "@/components/requirements/requirement-column-header-menu";
import { RequirementService, type TRequirementOwnerTarget } from "@/services/requirement.service";

const requirementService = new RequirementService();

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const payload = error as { error?: string; detail?: string };
    return payload.error ?? payload.detail ?? "Unable to load product requirements.";
  }
  return "Unable to load product requirements.";
};

const EMPTY_PAGE: TRequirementsResponse = {
  results: [],
  total_count: 0,
  total_pages: 0,
  count: 0,
};

/** 稳定引用，避免每次渲染都产生新数组把下游 memo 打穿 */
const EMPTY_REQUIREMENT_TYPES: TRequirementTypeSchema[] = [];
const EMPTY_CLOSE_REASONS: TRequirementCloseReasonDetail[] = [];

/**
 * 产品研发需求 / 项目客户需求的统一数据入口：只读配置（写权限 / 待审计数 / 字段与需求类型）+ 游标分页的需求条目。
 *
 * 配置没有写入口 —— 评审人与通过规则随每次提交评审给定。
 */
export const useProductRequirements = ({
  workspaceSlug,
  productId,
  ownerScope,
  initialModuleId,
}: {
  workspaceSlug: string | undefined;
  productId?: string | undefined;
  /** 传 ownerScope 时按指定作用域请求（如 project_customer）；不传默认走 productId */
  ownerScope?: { kind: "product" | "project_customer"; id: string };
  /** 首屏就带着模块过滤（URL ?moduleId=）时传进来，免得挂载后再追平初值、多打一次列表 */
  initialModuleId?: string | null;
}) => {
  const { t } = useTranslation();
  const scopeKind = ownerScope?.kind ?? "product";
  const entityId = ownerScope?.id ?? productId;
  const ownerTarget = useMemo<TRequirementOwnerTarget | undefined>(
    () => (entityId ? { kind: scopeKind, id: entityId } : undefined),
    [entityId, scopeKind]
  );

  const [configuration, setConfiguration] = useState<TRequirementConfiguration | null>(null);
  const [requirementsPage, setRequirementsPage] = useState<TRequirementsResponse>(EMPTY_PAGE);
  const [isConfigurationLoading, setIsConfigurationLoading] = useState(Boolean(workspaceSlug && entityId));
  const [isRequirementsLoading, setIsRequirementsLoading] = useState(Boolean(workspaceSlug && entityId));
  const [isMutating, setIsMutating] = useState(false);
  const [configurationError, setConfigurationError] = useState<string | null>(null);
  const [requirementsError, setRequirementsError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<TRequirementFilter[]>([]);
  const [cursor, setCursor] = useState<string | undefined>();
  const [perPage, setPerPage] = useState(20);
  /** 当前需求类型视图；undefined = 不按类型过滤（默认视图 / 单类型） */
  const [requirementTypeFilter, setRequirementTypeFilter] = useState<string | undefined>();
  /** 左侧模块树的过滤（含子模块）；null = 「全部」（含未挂靠的需求） */
  const [moduleId, setModuleId] = useState<string | null>(initialModuleId ?? null);
  /** 产品属于某个产品集时的「全部 / 自有 / 引用」分段；undefined = 全部 */
  const [source, setSource] = useState<TRequirementSource | undefined>();
  /** 当前页面会话内的表头排序（不计入用户偏好） */
  const [sort, setSortState] = useState<TRequirementSort>(null);
  const fetchReqSeqRef = useRef(0);
  const skipNextCursorEffectRef = useRef(false);

  const fetchConfiguration = useCallback(async () => {
    if (!workspaceSlug || !ownerTarget) return null;
    setIsConfigurationLoading(true);
    setConfigurationError(null);
    try {
      const response = await requirementService.getConfiguration(workspaceSlug, ownerTarget);
      setConfiguration(response);
      return response;
    } catch (requestError) {
      setConfigurationError(getErrorMessage(requestError));
      throw requestError;
    } finally {
      setIsConfigurationLoading(false);
    }
  }, [ownerTarget, workspaceSlug]);

  const fetchRequirements = useCallback(
    async (override?: { cursor: string | undefined }) => {
      if (!workspaceSlug || !ownerTarget) return EMPTY_PAGE;
      const seq = ++fetchReqSeqRef.current;
      setIsRequirementsLoading(true);
      setRequirementsError(null);
      try {
        const response = await requirementService.listRequirements(workspaceSlug, ownerTarget, {
          cursor: override ? override.cursor : cursor,
          perPage,
          search,
          filters,
          requirementTypeId: requirementTypeFilter,
          moduleId: moduleId ?? undefined,
          source: scopeKind === "product" ? source : undefined,
          orderBy: sort?.field,
          order: sort?.order,
        });
        if (seq === fetchReqSeqRef.current) {
          setRequirementsPage(response);
        }
        return response;
      } catch (requestError) {
        if (seq === fetchReqSeqRef.current) {
          setRequirementsError(getErrorMessage(requestError));
        }
        throw requestError;
      } finally {
        if (seq === fetchReqSeqRef.current) {
          setIsRequirementsLoading(false);
        }
      }
    },
    [cursor, filters, moduleId, ownerTarget, perPage, requirementTypeFilter, scopeKind, search, sort, source, workspaceSlug]
  );

  const loadPageByCursor = useCallback(
    async (nextCursor: string | undefined) => {
      if (nextCursor !== cursor) {
        skipNextCursorEffectRef.current = true;
        setCursor(nextCursor);
      }
      return fetchRequirements({ cursor: nextCursor });
    },
    [cursor, fetchRequirements]
  );

  useEffect(() => {
    fetchReqSeqRef.current += 1;
    setConfiguration(null);
    setRequirementsPage(EMPTY_PAGE);
    setCursor(undefined);
    // 「自有 / 引用」分段只对当前产品有意义：换到不属于产品集的产品时分段被隐藏，残留的「引用」会让列表一直为空
    setSource(undefined);
    setSortState(null);
    void fetchConfiguration().catch(() => undefined);
  }, [fetchConfiguration]);

  useEffect(() => {
    if (skipNextCursorEffectRef.current) {
      skipNextCursorEffectRef.current = false;
      return;
    }
    void fetchRequirements().catch(() => undefined);
  }, [fetchRequirements]);

  const createRequirement = useCallback(
    async (
      data: TRequirementData,
      requirementTypeId: string,
      position: { before_id?: string; after_id?: string; module_id?: string | null } = {}
    ) => {
      if (!workspaceSlug || !ownerTarget) throw new Error("Scope entity is required.");
      setIsMutating(true);
      try {
        const response = await requirementService.createRequirement(workspaceSlug, ownerTarget, {
          data,
          requirement_type_id: requirementTypeId,
          ...position,
        });
        await fetchRequirements();
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [fetchRequirements, ownerTarget, workspaceSlug]
  );

  /**
   * 从一个或多个标准库导入（仅产品研发需求使用）。
   */
  const importFromLibraries = useCallback(
    async (payloads: TRequirementImportPayload[]) => {
      if (!workspaceSlug || !entityId || scopeKind !== "product") throw new Error("Product is required.");
      if (!payloads.length) return [];
      setIsMutating(true);
      try {
        const responses = [];
        for (const payload of payloads) {
          responses.push(await requirementService.importLibraryItems(workspaceSlug, entityId, payload));
        }
        // 先刷配置：引用的需求类型集合可能变大了，视图切换器与默认视图的字段都要跟上
        await fetchConfiguration();
        await fetchRequirements();
        return responses;
      } finally {
        setIsMutating(false);
      }
    },
    [entityId, fetchConfiguration, fetchRequirements, scopeKind, workspaceSlug]
  );

  /** builtin 必须整组传：后端按缺省值补齐没传的列，漏传等于把它清空 */
  const updateRequirement = useCallback(
    async (
      requirementId: string,
      payload: { data: TRequirementData; builtin: TRequirementBuiltinValues; version: number }
    ) => {
      if (!workspaceSlug || !ownerTarget) throw new Error("Scope entity is required.");
      setIsMutating(true);
      try {
        const response = await requirementService.updateRequirement(
          workspaceSlug,
          ownerTarget,
          requirementId,
          payload
        );
        setRequirementsPage((current) => ({
          ...current,
          results: current.results.map((item) => (item.id === response.id ? response : item)),
        }));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [ownerTarget, workspaceSlug]
  );

  /**
   * 把服务端返回的整行合并回当前页，不重拉列表。
   *
   * 更新类操作（网格改一格存一格、详情抽屉的 PATCH）返回的就是列表在用的那份序列化
   * 结果，行数与排序都不变，重拉买不到任何东西，反而会把 isRequirementsLoading 打开、
   * 让骨架屏顶掉表格 —— 骨架比表格窄得多，浏览器会顺手把横向滚动位置夹到 0 且不还原。
   * 只有新增与删除会改变本页构成，那时候才必须走 fetchRequirements。
   */
  const syncRequirements = useCallback((rows: TRequirement[]) => {
    if (!rows.length) return;
    const byId = new Map(rows.map((row) => [row.id, row]));
    setRequirementsPage((current) => ({
      ...current,
      results: current.results.map((item) => byId.get(item.id) ?? item),
    }));
  }, []);

  /**
   * 改一行的需求级交付状态（网格状态格的写入口）。
   *
   * 走独立的状态端点，与内容 PATCH / bulk_save 分开：不带 version、不 bump version、
   * 评审中也能改。响应虽是整行，但**只合并 status / can_submit_review** 进当前页 ——
   * 整行替换会与网格 autosave 在飞的内容保存交错（那边回写的 version 会被盖回旧值）。
   * 失败在这里统一 toast，调用方 void 掉即可。
   */
  const updateStatus = useCallback(
    async (
      requirementId: string,
      statusOrPayload: TRequirementItemStatus | TRequirementStatusUpdatePayload
    ) => {
      if (!workspaceSlug || !ownerTarget) return null;
      try {
        const response = await requirementService.updateRequirementStatus(
          workspaceSlug,
          ownerTarget,
          requirementId,
          statusOrPayload
        );
        setRequirementsPage((current) => ({
          ...current,
          results: current.results.map((item) =>
            item.id === requirementId
              ? {
                  ...item,
                  status: response.status,
                  can_submit_review: response.can_submit_review,
                  close_reason_id: response.close_reason_id,
                  close_reason_detail: response.close_reason_detail,
                  close_reason_note: response.close_reason_note,
                  closed_at: response.closed_at,
                }
              : item
          ),
        }));
        return response;
      } catch (requestError) {
        const payload = requestError as { error?: string; detail?: string } | null;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: payload?.error ?? payload?.detail ?? t("workspace_products.requirements.toast.failed"),
        });
        return null;
      }
    },
    [ownerTarget, t, workspaceSlug]
  );

  /** 产品集的需求改完使用范围：把新的产品 id 回写到列表那一行 */
  const setScopeProductIds = useCallback((requirementId: string, productIds: string[]) => {
    setRequirementsPage((current) => ({
      ...current,
      results: current.results.map((item) =>
        item.id === requirementId ? { ...item, scope_product_ids: productIds } : item
      ),
    }));
  }, []);

  /** 批量设置使用范围后回写：{需求 id: 产品 id[]}，没出现在映射里的行使用范围为空 */
  const applyScopeProductIds = useCallback((requirementIds: string[], scopes: Record<string, string[]>) => {
    const touched = new Set(requirementIds);
    setRequirementsPage((current) => ({
      ...current,
      results: current.results.map((item) =>
        touched.has(item.id) ? { ...item, scope_product_ids: scopes[item.id] ?? [] } : item
      ),
    }));
  }, []);

  /**
   * 转为自有（单条 / 批量同一入口）：引用的行换成本产品新建的需求（编号 MP01-3-1）。逐条调转换接口（副编号是来源需求下的流水号，串行避免抢号），失败的不中断，
   * 全部跑完再统一刷新一次列表与配置。
   */
  const convertReferences = useCallback(
    async (requirementIds: string[]) => {
      if (!workspaceSlug || !entityId || scopeKind !== "product") throw new Error("Product is required.");
      const failed: { id: string; error?: string }[] = [];
      setIsMutating(true);
      try {
        for (const requirementId of requirementIds) {
          try {
            await requirementService.convertReferencedRequirement(workspaceSlug, entityId, requirementId);
          } catch (error) {
            failed.push({ id: requirementId, error: (error as { error?: string } | null)?.error });
          }
        }
        await Promise.all([fetchRequirements(), fetchConfiguration()]);
        return { converted: requirementIds.length - failed.length, failed };
      } finally {
        setIsMutating(false);
      }
    },
    [entityId, fetchConfiguration, fetchRequirements, scopeKind, workspaceSlug]
  );

  const deleteRequirements = useCallback(
    async (requirementIds: string[]) => {
      if (!workspaceSlug || !ownerTarget) throw new Error("Scope entity is required.");
      if (!requirementIds.length) return;
      setIsMutating(true);
      try {
        if (requirementIds.length === 1) {
          await requirementService.deleteRequirement(workspaceSlug, ownerTarget, requirementIds[0]);
        } else {
          await requirementService.bulkDeleteRequirements(workspaceSlug, ownerTarget, requirementIds);
        }
        await fetchRequirements();
      } finally {
        setIsMutating(false);
      }
    },
    [fetchRequirements, ownerTarget, workspaceSlug]
  );

  const saveRequirementBatch = useCallback(
    async (payload: TRequirementBatchSavePayload) => {
      if (!workspaceSlug || !ownerTarget) throw new Error("Scope entity is required.");
      setIsMutating(true);
      try {
        const response = await requirementService.bulkSaveRequirements(workspaceSlug, ownerTarget, payload);
        // 配置里的需求类型只含当前作用域已用到的：新建用了新类型（含空状态建第一条）要先重取配置，
        // 否则页面还停在空状态、视图切换器也没有这个类型
        const knownTypeIds = new Set(configuration?.requirement_types.map((item) => item.id));
        if (response.created.some((item) => !knownTypeIds.has(item.requirement.requirement_type_id))) {
          await fetchConfiguration();
        }
        // 网格是「改一格存一格」，纯更新一律走本地回填；见 syncRequirements
        if (payload.creates.length || payload.deletes.length) {
          await fetchRequirements();
        } else {
          syncRequirements(response.updated);
        }
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [configuration, fetchConfiguration, fetchRequirements, ownerTarget, syncRequirements, workspaceSlug]
  );

  const fetchAllMatchingIds = useCallback(async () => {
    if (!workspaceSlug || !ownerTarget) return [];
    return requirementService.listRequirementIds(workspaceSlug, ownerTarget, {
      search,
      filters,
      requirementTypeId: requirementTypeFilter,
      moduleId: moduleId ?? undefined,
      source: scopeKind === "product" ? source : undefined,
    });
  }, [filters, moduleId, ownerTarget, requirementTypeFilter, scopeKind, search, source, workspaceSlug]);

  const bulkUpdateProperties = useCallback(
    async (payload: TRequirementBulkUpdatePayload) => {
      if (!workspaceSlug || !ownerTarget) throw new Error("Scope entity is required.");
      setIsMutating(true);
      try {
        const response = await requirementService.bulkUpdateRequirements(workspaceSlug, ownerTarget, payload);
        if (response.updated_rows.length > 0) {
          syncRequirements(response.updated_rows);
        }
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [ownerTarget, syncRequirements, workspaceSlug]
  );

  const updateSearch = useCallback((value: string) => {
    setCursor(undefined);
    setSearch(value);
  }, []);
  const updateFilters = useCallback((value: TRequirementFilter[]) => {
    setCursor(undefined);
    setFilters(value);
  }, []);
  const updatePerPage = useCallback((value: number) => {
    setCursor(undefined);
    setPerPage(value);
  }, []);
  const updateModuleId = useCallback((value: string | null) => {
    setCursor(undefined);
    setModuleId(value);
  }, []);
  const updateSource = useCallback((value: TRequirementSource | undefined) => {
    setCursor(undefined);
    setSource(value);
  }, []);
  const updateSort = useCallback((value: TRequirementSort) => {
    setCursor(undefined);
    setSortState(value);
  }, []);
  /** 切类型视图。搜索与筛选一并清空 —— 筛选条件是按字段 ID 定的，换个类型就没有意义了 */
  const updateRequirementTypeFilter = useCallback((value: string | undefined) => {
    setCursor(undefined);
    setSearch("");
    setFilters([]);
    setSortState(null);
    /*
     * 行也要一并清掉。列随类型走，行却是上一个类型的 —— 网格已经不再用骨架屏遮住
     * 加载中的这一帧（见 requirement-grid.tsx 的 isLoading && !requirements.length），
     * 留着旧行就会闪出「新类型的列配旧类型的行」。
     */
    setRequirementsPage(EMPTY_PAGE);
    setRequirementTypeFilter(value);
  }, []);

  return {
    configuration,
    /** 能不能录入/修改需求条目；配置没到之前按不能改处理 */
    canEdit: configuration?.can_edit ?? false,
    /** 以下按动作拆开，来自产品角色 */
    canCreate: configuration?.can_create ?? false,
    canDelete: configuration?.can_delete ?? false,
    canExport: configuration?.can_export ?? false,
    canManageModules: configuration?.can_manage_modules ?? false,
    canSubmitReview: configuration?.can_submit_review ?? false,
    canManageBaselines: configuration?.can_manage_baselines ?? false,
    pendingChangeRequestCount: configuration?.pending_change_request_count ?? 0,
    requirementTypes: configuration?.requirement_types ?? EMPTY_REQUIREMENT_TYPES,
    closeReasons: configuration?.close_reasons ?? EMPTY_CLOSE_REASONS,
    lockedByDevModeName: configuration?.locked_by_dev_mode_name ?? null,
    scopeIdentifier: configuration?.scope_identifier,
    requirementsPage,
    isConfigurationLoading,
    isRequirementsLoading,
    isMutating,
    configurationError,
    requirementsError,
    search,
    filters,
    moduleId,
    source,
    sort,
    cursor,
    perPage,
    requirementTypeFilter,
    setSearch: updateSearch,
    setFilters: updateFilters,
    setModuleId: updateModuleId,
    setSource: updateSource,
    setSort: updateSort,
    setCursor,
    setPerPage: updatePerPage,
    setRequirementTypeFilter: updateRequirementTypeFilter,
    fetchConfiguration,
    fetchRequirements,
    loadPageByCursor,
    createRequirement,
    updateRequirement,
    updateStatus,
    convertReferences,
    setScopeProductIds,
    applyScopeProductIds,
    deleteRequirements,
    saveRequirementBatch,
    syncRequirements,
    importFromLibraries,
    fetchAllMatchingIds,
    bulkUpdateProperties,
  };
};

/** 项目客户需求页的薄封装：走同一套统一需求引擎，仅作用域为 project_customer */
export const useProjectCustomerRequirements = ({
  workspaceSlug,
  projectId,
  initialModuleId,
}: {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  initialModuleId?: string | null;
}) => {
  const ownerScope = useMemo(
    () => (projectId ? ({ kind: "project_customer", id: projectId } as const) : undefined),
    [projectId]
  );
  return useProductRequirements({
    workspaceSlug,
    ownerScope,
    initialModuleId,
  });
};
