import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  TRequirement,
  TRequirementAssetRef,
  TRequirementBuiltinValues,
  TRequirementItemStatus,
  TRequirementStatusUpdatePayload,
  TRequirementTrailEntry,
  TRequirementData,
} from "@plane/types";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { pickBuiltinValues } from "@/components/requirements/requirement-builtin-fields";
import { firstValidationMessage } from "@/components/requirements/requirement-error";
import { RequirementService, type TRequirementOwnerTarget } from "@/services/requirement.service";

const requirementService = new RequirementService();

/** 后端乐观锁冲突的 code，见 apps/api/plane/app/views/requirement/row_base.py */
/** 详情侧一次内容 PATCH 能改的东西；每个键都是「不带 = 不改」 */
export type TRequirementDetailPatch = {
  builtin?: Partial<TRequirementBuiltinValues>;
  data?: TRequirementData;
  code?: string;
  /** 需求级附件整组替换。给的是更新函数而不是新数组，见 sendPatch 里的说明 */
  attachments?: (current: TRequirementAssetRef[]) => TRequirementAssetRef[];
};

const VERSION_CONFLICT_CODE = "REQUIREMENT_VERSION_CONFLICT";

const isVersionConflict = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: string }).code === VERSION_CONFLICT_CODE;

/** 变更轨迹一次取满：单条需求被改的次数是个位数量级，分页只会多一次交互 */
const TRAIL_PAGE_SIZE = 50;
/** 子需求同理 —— 真要到几十条，说明拆得有问题，那时再加分页 */
const CHILDREN_PAGE_SIZE = 50;

type TArgs = {
  workspaceSlug: string;
  /** 产品需求详情 */
  productId?: string;
  /** 项目客户需求详情 */
  projectCustomerId?: string;
  /** 标准库条目详情 */
  libraryId?: string;
  requirementId: string | null;
  /**
   * 网格里已经有这一行时直接传进来，省掉一次请求。
   * 整页路由（深链、刷新）拿不到，留空即可。
   */
  seed?: TRequirement | null;
};

/**
 * 一条需求的详情数据。
 *
 * 取单行走列表的 `?ids=` —— 草稿层与作用域解析由列表那条链路统一处理。
 * 支持产品研发需求、项目客户需求与标准库条目三种归属。
 */
export const useRequirementDetail = ({
  workspaceSlug,
  productId,
  projectCustomerId,
  libraryId,
  requirementId,
  seed,
}: TArgs) => {
  const { t } = useTranslation();
  const [fetched, setFetched] = useState<TRequirement | null>(null);
  const [children, setChildren] = useState<TRequirement[]>([]);
  const [trail, setTrail] = useState<TRequirementTrailEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // seed 只是初值，之后以本地状态为准 —— 抽屉里改一个字段不该被上层的旧行覆盖回去
  const requirement = fetched ?? seed ?? null;
  const entityKind: "product" | "project_customer" | "library" =
    libraryId && !productId && !projectCustomerId
      ? "library"
      : projectCustomerId && !productId
        ? "project_customer"
        : "product";
  const entityId =
    (entityKind === "library" ? libraryId : entityKind === "project_customer" ? projectCustomerId : productId) ?? "";
  const ownerTarget = useMemo<TRequirementOwnerTarget | null>(
    () => (entityKind === "library" || !entityId ? null : { kind: entityKind, id: entityId }),
    [entityId, entityKind]
  );
  const canQuery = Boolean(workspaceSlug && entityId && requirementId);

  /**
   * 提交时读 ref 而不是闭包里的 requirement。
   *
   * 闭包捕获的是发起那一帧的快照，两次提交挨得近时会带着同一个 version 出门，
   * 后端严格比较 version 后把第二个打成 409。ref 保证永远读到最新一行。
   */
  const requirementRef = useRef<TRequirement | null>(requirement);
  requirementRef.current = requirement;

  const applyRow = useCallback((row: TRequirement) => {
    requirementRef.current = row;
    setFetched(row);
  }, []);

  const listRows = useCallback(
    (params: {
      ids?: string[];
      filters?: { field_id: string; operator: "equals"; value: string }[];
      perPage: number;
    }) =>
      entityKind === "library"
        ? requirementService.listLibraryItems(workspaceSlug, entityId, params)
        : requirementService.listRequirements(workspaceSlug, { kind: entityKind, id: entityId }, params),
    [entityId, entityKind, workspaceSlug]
  );

  /** 返回取到的行 —— 回滚之后调用方要拿它回灌列表，见 requirement-peek-overview 的 handleRolledBack */
  const loadRequirement = useCallback(async () => {
    if (!canQuery || !requirementId) return null;
    setIsLoading(true);
    setError(null);
    try {
      const response = await listRows({
        ids: [requirementId],
        perPage: 1,
      });
      const row = response?.results?.[0] ?? null;
      if (row) applyRow(row);
      else {
        setFetched(null);
        setError("Requirement not found.");
      }
      return row;
    } catch {
      setError("Unable to load this requirement.");
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [applyRow, canQuery, listRows, requirementId]);

  const loadChildren = useCallback(async () => {
    if (!canQuery || !requirementId) return;
    try {
      const response = await listRows({
        // parent_id 是可筛选的内置列，子需求不需要额外的后端支持
        filters: [{ field_id: "parent_id", operator: "equals", value: requirementId }],
        perPage: CHILDREN_PAGE_SIZE,
      });
      setChildren(response?.results ?? []);
    } catch {
      setChildren([]);
    }
  }, [canQuery, listRows, requirementId]);

  const loadTrail = useCallback(async () => {
    // 标准库不走审批，没有变更轨迹端点
    if (!ownerTarget || !canQuery || !requirementId) return;
    try {
      const response = await requirementService.listRequirementTrail(workspaceSlug, ownerTarget, requirementId, {
        perPage: TRAIL_PAGE_SIZE,
      });
      setTrail(response?.results ?? []);
    } catch {
      // 变更轨迹是附加信息，取不到就空着，不该把整个详情打成错误态
      setTrail([]);
    }
  }, [canQuery, ownerTarget, requirementId, workspaceSlug]);

  // 换一条需求时先清干净，否则新行渲染出来之前会闪一下上一条的子需求与轨迹
  useEffect(() => {
    setFetched(null);
    setChildren([]);
    setTrail([]);
    setError(null);
  }, [requirementId]);

  useEffect(() => {
    if (!canQuery) return;
    // seed 已经给了完整一行，只有整页深链才需要真的去取
    if (!seed) void loadRequirement();
    void loadChildren();
    void loadTrail();
  }, [canQuery, loadChildren, loadRequirement, loadTrail, seed]);

  /** 单独取一行，供版本冲突后重放用（后端没有 retrieve，走列表的 ?ids=） */
  const fetchRow = useCallback(
    async (id: string) => {
      const response = await listRows({ ids: [id], perPage: 1 });
      return response?.results?.[0] ?? null;
    },
    [listRows]
  );

  /**
   * 真正发一次 PATCH。
   *
   * 内置列整组传 —— 后端按缺省值补齐没传的列，只传改动的那个等于把其余七列清空。
   * 撞上乐观锁就重取最新行、把这次改动重放到新版本上再发一次；只重放一次，
   * 连续冲突说明是真的多端并发，交给调用方处理。
   */
  const sendPatch = useCallback(
    async (patch: TRequirementDetailPatch) => {
      const current = requirementRef.current;
      if (!workspaceSlug || !entityId || !current) return null;

      const payloadFor = (row: TRequirement) => ({
        data: patch.data ?? row.data,
        builtin: { ...pickBuiltinValues(row), ...(patch.builtin ?? {}) },
        version: row.version,
        // 库条目手填编号：只在这次 patch 改它时才带上（不带 = 不改）；
        // 产品行没有改编号的入口，永远不会带
        ...(patch.code !== undefined ? { code: patch.code } : {}),
        // 需求级附件同样「不带 = 不改」。函数式：排队等待与冲突重放时都按当时最新的行算，
        // 两次连着上传不会互相覆盖
        ...(patch.attachments ? { attachments: patch.attachments(row.attachments ?? []) } : {}),
      });

      const persist = (id: string, payload: ReturnType<typeof payloadFor>) =>
        entityKind === "library"
          ? requirementService.updateLibraryItem(workspaceSlug, entityId, id, payload)
          : requirementService.updateRequirement(workspaceSlug, { kind: entityKind, id: entityId }, id, payload);

      try {
        const response = await persist(current.id, payloadFor(current));
        applyRow(response);
        return response;
      } catch (error) {
        // in_review 之类的 409 是业务闸门，重放没有意义，只有版本冲突才重试
        if (!isVersionConflict(error)) throw error;
        const latest = await fetchRow(current.id);
        if (!latest) throw error;
        applyRow(latest);
        const replayed = await persist(latest.id, payloadFor(latest));
        applyRow(replayed);
        return replayed;
      }
    },
    [applyRow, entityId, entityKind, fetchRow, workspaceSlug]
  );

  /**
   * 提交排队：同一时刻只允许一个 PATCH 在飞。
   *
   * 后端每次写入都会 version += 1 且严格比较，所以并发提交必然自撞。排队后
   * 后一个提交发出时前一个的响应已经落进 ref，version 天然是连续的。
   */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  const submitPatch = useCallback(
    (patch: TRequirementDetailPatch) => {
      const next = queueRef.current.then(
        () => sendPatch(patch),
        () => sendPatch(patch)
      );
      // 调用方一律 void 掉返回值，失败必须在这里说出来，否则改动悄无声息地丢了
      queueRef.current = next.catch((error: unknown) => {
        const payload = error as { error?: string } | null;
        // 编号错误码埋在字段级错误结构里（{"code": [...]}），整体检索后翻译成人话
        const raw = JSON.stringify(error ?? {});
        const codeError = raw.includes("REQUIREMENT_CODE_ALREADY_EXISTS")
          ? t("requirements.identifier.code_duplicate")
          : raw.includes("REQUIREMENT_CODE_REQUIRED")
            ? t("requirements.identifier.code_required")
            : null;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message:
            codeError ??
            payload?.error ??
            firstValidationMessage(error) ??
            t("workspace_products.requirements.toast.failed"),
        });
      });
      return queueRef.current;
    },
    [sendPatch, t]
  );

  /**
   * 改需求级交付状态。走独立的状态端点（不带 version、不 bump version、评审中也能改）。
   *
   * 响应虽是整行，但**只合并 status / can_submit_review** 进当前行 —— 状态端点不 bump
   * version，整行替换会把在飞的内容 PATCH 刚写回的 version 盖成旧值，下一次内容提交
   * 必然 409。挂进同一条 queueRef 串行链：排在它前面的内容 PATCH 已经落进 ref，合并
   * 时读到的就是最新一行。返回合并后的行，供抽屉回灌给网格 store。
   */
  const sendStatus = useCallback(
    async (statusOrPayload: TRequirementItemStatus | TRequirementStatusUpdatePayload) => {
      const current = requirementRef.current;
      if (!workspaceSlug || !ownerTarget || !current) return null;
      const response = await requirementService.updateRequirementStatus(
        workspaceSlug,
        ownerTarget,
        current.id,
        statusOrPayload
      );
      const latest = requirementRef.current ?? current;
      const merged: TRequirement = {
        ...latest,
        status: response.status,
        can_submit_review: response.can_submit_review,
        close_reason_id: response.close_reason_id,
        close_reason_detail: response.close_reason_detail,
        close_reason_note: response.close_reason_note,
        closed_at: response.closed_at,
      };
      applyRow(merged);
      return merged;
    },
    [applyRow, ownerTarget, workspaceSlug]
  );

  const updateStatus = useCallback(
    (statusOrPayload: TRequirementItemStatus | TRequirementStatusUpdatePayload) => {
      const next = queueRef.current.then(
        () => sendStatus(statusOrPayload),
        () => sendStatus(statusOrPayload)
      );
      queueRef.current = next.catch((error: unknown) => {
        const payload = error as { error?: string } | null;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: payload?.error ?? t("workspace_products.requirements.toast.failed"),
        });
      });
      return queueRef.current;
    },
    [sendStatus, t]
  );

  const sendModule = useCallback(
    async (moduleId: string | null, moduleName: string | null) => {
      const current = requirementRef.current;
      if (!workspaceSlug || !entityId || !current) return null;
      await requirementService.setRequirementModule(
        workspaceSlug,
        entityKind === "library"
          ? { libraryId: entityId }
          : entityKind === "project_customer"
            ? { projectCustomerId: entityId }
            : { productId: entityId },
        { requirement_ids: [current.id], module_id: moduleId }
      );
      const latest = requirementRef.current ?? current;
      const merged: TRequirement = { ...latest, module_id: moduleId, module_name: moduleName };
      applyRow(merged);
      return merged;
    },
    [applyRow, entityId, entityKind, workspaceSlug]
  );

  const updateModule = useCallback(
    (moduleId: string | null, moduleName: string | null) => {
      const next = queueRef.current.then(
        () => sendModule(moduleId, moduleName),
        () => sendModule(moduleId, moduleName)
      );
      queueRef.current = next.catch((error: unknown) => {
        const payload = error as { error?: string } | null;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: payload?.error ?? t("workspace_products.requirements.toast.failed"),
        });
      });
      return queueRef.current;
    },
    [sendModule, t]
  );

  const parentIds = useMemo(() => [requirement?.parent_id], [requirement?.parent_id]);

  return {
    requirement,
    children,
    trail,
    isLoading: isLoading && !requirement,
    error,
    parentIds,
    submitPatch,
    updateStatus,
    updateModule,
    refresh: loadRequirement,
    refreshTrail: loadTrail,
  };
};
