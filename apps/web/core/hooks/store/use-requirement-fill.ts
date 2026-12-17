import { useCallback, useEffect, useMemo, useState } from "react";
import type { TRequirementBuiltinFieldConfig, TRequirementField, TRequirementTypeSchema } from "@plane/types";
import {
  RequirementFillService,
  type TFillCandidateProduct,
  type TFillCandidatesResponse,
  type TFillPreviewRow,
  type TRequirementFillApplyResponse,
  type TRequirementFillOverwriteMode,
  type TRequirementFillPreviewPayload,
  type TRequirementFillPreviewResponse,
} from "@/services/requirement-fill.service";

const fillService = new RequirementFillService();

const CANDIDATES_CACHE_TTL_MS = 60_000;

type TCandidatesCacheEntry = {
  data?: TFillCandidatesResponse;
  fetchedAt?: number;
  promise?: Promise<TFillCandidatesResponse>;
};

const candidatesCache = new Map<string, TCandidatesCacheEntry>();

function getCandidatesCacheKey(workspaceSlug: string, productId: string): string {
  return `${workspaceSlug}:${productId}`;
}

function peekFillCandidatesCache(workspaceSlug: string, productId: string): TFillCandidatesResponse | null {
  const entry = candidatesCache.get(getCandidatesCacheKey(workspaceSlug, productId));
  if (entry?.data && entry.fetchedAt && Date.now() - entry.fetchedAt < CANDIDATES_CACHE_TTL_MS) {
    return entry.data;
  }
  return null;
}

function fetchFillCandidatesCached(workspaceSlug: string, productId: string): Promise<TFillCandidatesResponse> {
  const cached = peekFillCandidatesCache(workspaceSlug, productId);
  if (cached) return Promise.resolve(cached);

  const key = getCandidatesCacheKey(workspaceSlug, productId);
  const existing = candidatesCache.get(key);
  if (existing?.promise) return existing.promise;

  const reqPromise = fillService
    .getCandidates(workspaceSlug, productId)
    .then((res) => {
      candidatesCache.set(key, { data: res, fetchedAt: Date.now() });
      return res;
    })
    .catch((err) => {
      const current = candidatesCache.get(key);
      if (current?.promise === reqPromise) {
        candidatesCache.delete(key);
      }
      throw err;
    });

  candidatesCache.set(key, { ...existing, promise: reqPromise });
  return reqPromise;
}

/** 鼠标移入「导入」按钮时静默预热候选产品列表，点击打开弹窗即零等待直出表单 */
export function prefetchRequirementFillCandidates(workspaceSlug: string, productId: string): void {
  if (!workspaceSlug || !productId) return;
  void fetchFillCandidatesCached(workspaceSlug, productId).catch(() => undefined);
}

export type TFillMatchKeyOption = {
  id: string;
  sourceId: string;
  name: string;
};

export type TFillRootAttrRow = {
  key: string;
  name: string;
  showInLibrary: boolean;
  isBuiltin: boolean;
};

export type TFillSubformChildRow = {
  id: string;
  name: string;
  showInLibrary: boolean;
};

export type TFillSubformGroup = {
  formId: string;
  formName: string;
  keyCandidates: TFillMatchKeyOption[];
  children: TFillSubformChildRow[];
};

export type TSubformConfigState = {
  sourceFormId: string;
  targetKeyId: string;
  sourceKeyId: string;
  /** childTargetId -> selected */
  selectedChildren: Record<string, boolean>;
  /** childTargetId -> childSourceId */
  childMapping: Record<string, string>;
};

export type TFillAvailableProduct = TFillCandidateProduct & {
  matchedSourceTypeId: string;
  matchedTypeCount: number;
};

export type TFillPreviewFilterTab = "updatable" | "skipped";

const BUILTIN_DEFAULT_IN_LIBRARY: Record<string, boolean> = {
  title: true,
  description_html: true,
  priority: true,
  assignee_id: false,
  start_date: false,
  target_date: false,
};

const FILLABLE_BUILTINS: { key: string; name: string }[] = [
  { key: "title", name: "标题" },
  { key: "description_html", name: "描述" },
  { key: "priority", name: "优先级" },
  { key: "assignee_id", name: "负责人" },
  { key: "start_date", name: "开始日期" },
  { key: "target_date", name: "截止日期" },
];

function findStrictCounterpart(
  target: { id: string; name: string },
  candidates: { id: string; name: string }[]
): string {
  if (!candidates.length) return "";
  const sameId = candidates.find((c) => c.id === target.id);
  if (sameId) return sameId.id;
  const norm = target.name.trim().toLowerCase();
  const sameName = candidates.find((c) => c.name.trim().toLowerCase() === norm);
  return sameName?.id ?? "";
}

function isMatchKeyEligibleField(field: TRequirementField): boolean {
  return (
    field.is_active &&
    field.field_type !== "form" &&
    field.field_type !== "attachment" &&
    field.field_type !== "image"
  );
}

function buildPairedMatchKeyOptions(
  targetSchema: TRequirementTypeSchema | undefined,
  sourceSchema: TRequirementTypeSchema | undefined
): TFillMatchKeyOption[] {
  const options: TFillMatchKeyOption[] = [
    { id: "source_display_id", sourceId: "source_display_id", name: "标准库编号" },
    { id: "title", sourceId: "title", name: "标题" },
    { id: "display_id", sourceId: "display_id", name: "需求编号" },
  ];
  if (!targetSchema) return options;

  const sourceEligible = (sourceSchema?.fields ?? [])
    .filter(isMatchKeyEligibleField)
    .map((f) => ({ id: f.id, name: f.name }));

  for (const field of targetSchema.fields) {
    if (!isMatchKeyEligibleField(field)) continue;
    const sourceFieldId = sourceSchema
      ? findStrictCounterpart({ id: field.id, name: field.name }, sourceEligible)
      : field.id;
    if (sourceFieldId) {
      options.push({ id: field.id, sourceId: sourceFieldId, name: field.name });
    }
  }
  return options;
}

function buildBuiltinInLibraryMap(layout?: TRequirementBuiltinFieldConfig[]): Record<string, boolean> {
  const map = { ...BUILTIN_DEFAULT_IN_LIBRARY };
  for (const entry of layout ?? []) {
    if (entry.key in map) {
      map[entry.key] = Boolean(entry.show_in_library);
    }
  }
  map.title = true;
  return map;
}

function buildRootAttrRows(schema: TRequirementTypeSchema | undefined): TFillRootAttrRow[] {
  if (!schema) return [];
  const builtinInLib = buildBuiltinInLibraryMap(schema.builtin_fields);
  const rows: TFillRootAttrRow[] = FILLABLE_BUILTINS.map((b) => ({
    key: b.key,
    name: b.name,
    showInLibrary: builtinInLib[b.key] ?? true,
    isBuiltin: true,
  }));

  for (const field of schema.fields) {
    if (!field.is_active || field.field_type === "form") continue;
    rows.push({
      key: field.id,
      name: field.name,
      showInLibrary: Boolean(field.show_in_library),
      isBuiltin: false,
    });
  }
  return rows;
}

function buildRawSubforms(schema: TRequirementTypeSchema | undefined) {
  if (!schema) return [];
  const list: {
    formId: string;
    formName: string;
    rawKeyCandidates: { id: string; name: string }[];
    children: TFillSubformChildRow[];
  }[] = [];

  for (const field of schema.fields) {
    if (!field.is_active || field.field_type !== "form") continue;
    const activeChildren = (field.children ?? []).filter((c) => c.is_active);
    const rawKeyCandidates = activeChildren
      .filter((c) => c.field_type !== "attachment" && c.field_type !== "image")
      .map((c) => ({ id: c.id, name: c.name }));
    list.push({
      formId: field.id,
      formName: field.name,
      rawKeyCandidates,
      children: activeChildren.map((c) => ({
        id: c.id,
        name: c.name,
        showInLibrary: Boolean(c.show_in_library),
      })),
    });
  }
  return list;
}

function pickDefaultSubformKeyOption(candidates: TFillMatchKeyOption[]): TFillMatchKeyOption | undefined {
  if (!candidates.length) return undefined;
  const exactParamCode = candidates.find((c) => c.name.trim() === "参数编号" || c.name.trim() === "编号");
  if (exactParamCode) return exactParamCode;
  const containsCode = candidates.find(
    (c) => c.name.includes("参数编号") || c.name.includes("编号") || c.name.includes("编码")
  );
  if (containsCode) return containsCode;
  return candidates[0];
}

function findMatchingSourceTypeEntry(
  product: TFillCandidateProduct,
  targetTypeId: string,
  targetTypes: TRequirementTypeSchema[]
): { id: string; count: number } | null {
  if (!targetTypeId || !product.requirement_types.length) return null;
  const exact = product.requirement_types.find((rt) => rt.id === targetTypeId);
  if (exact && exact.count > 0) return { id: exact.id, count: exact.count };
  const targetName = targetTypes.find((t) => t.id === targetTypeId)?.name?.trim().toLowerCase();
  if (targetName) {
    const byName = product.requirement_types.find((rt) => rt.name.trim().toLowerCase() === targetName && rt.count > 0);
    if (byName) return { id: byName.id, count: byName.count };
  }
  return null;
}

type TUseRequirementFillParams = {
  isOpen: boolean;
  workspaceSlug: string;
  productId: string;
  targetRequirementTypes: TRequirementTypeSchema[];
  defaultTargetTypeId?: string;
  onApplied?: (response: TRequirementFillApplyResponse) => void | Promise<void>;
};

export function useRequirementFill({
  isOpen,
  workspaceSlug,
  productId,
  targetRequirementTypes,
  defaultTargetTypeId,
  onApplied,
}: TUseRequirementFillParams) {
  const [step, setStep] = useState<"configure" | "preview">("configure");
  const [isLoadingCandidates, setIsLoadingCandidates] = useState(false);
  const [candidateProducts, setCandidateProducts] = useState<TFillCandidateProduct[]>([]);
  const [sourceTypeSchemasById, setSourceTypeSchemasById] = useState<Record<string, TRequirementTypeSchema>>({});
  const [error, setError] = useState<string | null>(null);

  const [sourceProductId, setSourceProductId] = useState<string>("");
  const [targetTypeId, setTargetTypeId] = useState<string>("");
  const [sourceTypeId, setSourceTypeId] = useState<string>("");
  const [matchKey, setMatchKeyState] = useState<string>("source_display_id");
  const [overwriteMode, setOverwriteMode] = useState<TRequirementFillOverwriteMode>("only_empty");

  /** rootTargetKey -> boolean */
  const [selectedRoots, setSelectedRoots] = useState<Record<string, boolean>>({});
  /** rootTargetKey -> rootSourceKey */
  const [rootMapping, setRootMapping] = useState<Record<string, string>>({});
  /** targetFormId -> TSubformConfigState */
  const [subformConfigs, setSubformConfigs] = useState<Record<string, TSubformConfigState>>({});

  // Step 2 Preview State
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [previewData, setPreviewData] = useState<TRequirementFillPreviewResponse | null>(null);
  const [previewTab, setPreviewTab] = useState<TFillPreviewFilterTab>("updatable");
  const [previewSearch, setPreviewSearch] = useState("");
  const [selectedRequirementIds, setSelectedRequirementIds] = useState<string[]>([]);
  const [expandedRequirementIds, setExpandedRequirementIds] = useState<string[]>([]);

  const targetSchema = useMemo(
    () => targetRequirementTypes.find((t) => t.id === targetTypeId),
    [targetRequirementTypes, targetTypeId]
  );

  const sourceSchema = useMemo(() => {
    if (!sourceTypeId) return undefined;
    return sourceTypeSchemasById[sourceTypeId] ?? targetRequirementTypes.find((t) => t.id === sourceTypeId);
  }, [sourceTypeId, sourceTypeSchemasById, targetRequirementTypes]);

  /** 当前选定需求类型下包含同类型数据的候选来源产品 */
  const availableProducts = useMemo<TFillAvailableProduct[]>(() => {
    const result: TFillAvailableProduct[] = [];
    for (const prod of candidateProducts) {
      const matched = findMatchingSourceTypeEntry(prod, targetTypeId, targetRequirementTypes);
      if (matched) {
        result.push({
          ...prod,
          matchedSourceTypeId: matched.id,
          matchedTypeCount: matched.count,
        });
      }
    }
    return result;
  }, [candidateProducts, targetRequirementTypes, targetTypeId]);

  const selectedSourceProduct = useMemo(
    () => availableProducts.find((p) => p.id === sourceProductId),
    [availableProducts, sourceProductId]
  );

  const matchKeyOptions = useMemo(
    () => buildPairedMatchKeyOptions(targetSchema, sourceSchema),
    [sourceSchema, targetSchema]
  );

  const targetRootRows = useMemo(() => buildRootAttrRows(targetSchema), [targetSchema]);

  const targetSubforms = useMemo<TFillSubformGroup[]>(() => {
    const tRaw = buildRawSubforms(targetSchema);
    const sRaw = buildRawSubforms(sourceSchema);
    const sFormEntries = sRaw.map((sf) => ({ id: sf.formId, name: sf.formName }));

    return tRaw.map((tf) => {
      const matchedSourceFormId = findStrictCounterpart({ id: tf.formId, name: tf.formName }, sFormEntries);
      const matchedSf = sRaw.find((sf) => sf.formId === matchedSourceFormId);
      const pairedKeys: TFillMatchKeyOption[] = [];
      for (const tk of tf.rawKeyCandidates) {
        const skId = matchedSf ? findStrictCounterpart(tk, matchedSf.rawKeyCandidates) : "";
        if (skId) {
          pairedKeys.push({ id: tk.id, sourceId: skId, name: tk.name });
        }
      }
      return {
        formId: tf.formId,
        formName: tf.formName,
        keyCandidates: pairedKeys,
        children: tf.children,
      };
    });
  }, [sourceSchema, targetSchema]);

  // 自动配对同名/同 ID 字段并初始化默认勾选
  const initializeMappings = useCallback(
    (nextTargetSchema: TRequirementTypeSchema | undefined, nextSourceSchema: TRequirementTypeSchema | undefined) => {
      const tRoots = buildRootAttrRows(nextTargetSchema);
      const sRoots = buildRootAttrRows(nextSourceSchema);
      const sRootCandidates = sRoots.map((r) => ({ id: r.key, name: r.name }));

      const nextRootMap: Record<string, string> = {};
      for (const tr of tRoots) {
        nextRootMap[tr.key] = nextSourceSchema
          ? findStrictCounterpart({ id: tr.key, name: tr.name }, sRootCandidates)
          : "";
      }

      const tRawForms = buildRawSubforms(nextTargetSchema);
      const sRawForms = buildRawSubforms(nextSourceSchema);
      const sFormCandidates = sRawForms.map((sf) => ({ id: sf.formId, name: sf.formName }));

      const nextSubConfigs: Record<string, TSubformConfigState> = {};
      let nonLibraryCustomCount = tRoots.filter((r) => !r.isBuiltin && !r.showInLibrary && nextRootMap[r.key]).length;

      for (const tf of tRawForms) {
        const matchedSourceFormId = nextSourceSchema
          ? findStrictCounterpart({ id: tf.formId, name: tf.formName }, sFormCandidates)
          : "";
        const matchedSf = sRawForms.find((sf) => sf.formId === matchedSourceFormId);

        const pairedKeys: TFillMatchKeyOption[] = [];
        for (const tk of tf.rawKeyCandidates) {
          const skId = matchedSf ? findStrictCounterpart(tk, matchedSf.rawKeyCandidates) : "";
          if (skId) pairedKeys.push({ id: tk.id, sourceId: skId, name: tk.name });
        }

        const pickedKey = pickDefaultSubformKeyOption(pairedKeys);
        const tKeyId = pickedKey?.id ?? "";
        const sKeyId = pickedKey?.sourceId ?? "";

        const sChildCandidates = (matchedSf?.children ?? []).map((c) => ({ id: c.id, name: c.name }));
        const childMap: Record<string, string> = {};
        for (const tc of tf.children) {
          childMap[tc.id] = matchedSf ? findStrictCounterpart({ id: tc.id, name: tc.name }, sChildCandidates) : "";
          if (tc.id !== tKeyId && !tc.showInLibrary && childMap[tc.id]) {
            nonLibraryCustomCount += 1;
          }
        }

        nextSubConfigs[tf.formId] = {
          sourceFormId: matchedSourceFormId,
          targetKeyId: tKeyId,
          sourceKeyId: sKeyId,
          selectedChildren: {},
          childMapping: childMap,
        };
      }

      const preferNonLibraryOnly = nonLibraryCustomCount > 0;
      const nextSelectedRoots: Record<string, boolean> = {};
      for (const tr of tRoots) {
        if (!nextRootMap[tr.key]) {
          nextSelectedRoots[tr.key] = false;
        } else if (preferNonLibraryOnly) {
          nextSelectedRoots[tr.key] = !tr.isBuiltin && !tr.showInLibrary;
        } else {
          nextSelectedRoots[tr.key] = !tr.isBuiltin;
        }
      }

      for (const tf of tRawForms) {
        const cfg = nextSubConfigs[tf.formId];
        if (!cfg) continue;
        const sel: Record<string, boolean> = {};
        for (const tc of tf.children) {
          if (tc.id === cfg.targetKeyId || !cfg.sourceFormId || !cfg.childMapping[tc.id]) {
            sel[tc.id] = false;
          } else if (preferNonLibraryOnly) {
            sel[tc.id] = !tc.showInLibrary;
          } else {
            sel[tc.id] = true;
          }
        }
        cfg.selectedChildren = sel;
      }

      setRootMapping(nextRootMap);
      setSelectedRoots(nextSelectedRoots);
      setSubformConfigs(nextSubConfigs);
    },
    []
  );

  const applyCandidatesPayload = useCallback(
    (res: TFillCandidatesResponse, fallbackTypeId: string) => {
      const schemasMap: Record<string, TRequirementTypeSchema> = {};
      for (const item of res.requirement_types ?? []) {
        schemasMap[item.id] = item;
      }
      const products = res.products ?? [];
      setSourceTypeSchemasById(schemasMap);
      setCandidateProducts(products);

      // 若未指定固定类型，优先选一个在其他产品中已有数据的需求类型
      let resolvedTargetTypeId = fallbackTypeId;
      if (!defaultTargetTypeId || !targetRequirementTypes.some((t) => t.id === defaultTargetTypeId)) {
        const typeWithData = targetRequirementTypes.find((rt) =>
          products.some((p) => findMatchingSourceTypeEntry(p, rt.id, targetRequirementTypes) !== null)
        );
        if (typeWithData) resolvedTargetTypeId = typeWithData.id;
      }
      setTargetTypeId(resolvedTargetTypeId);

      let pickedProdId = "";
      let pickedSrcTypeId = "";
      for (const p of products) {
        const matched = findMatchingSourceTypeEntry(p, resolvedTargetTypeId, targetRequirementTypes);
        if (matched) {
          pickedProdId = p.id;
          pickedSrcTypeId = matched.id;
          break;
        }
      }

      setSourceProductId(pickedProdId);
      setSourceTypeId(pickedSrcTypeId);

      const tSchema = targetRequirementTypes.find((t) => t.id === resolvedTargetTypeId);
      const sSchema = pickedSrcTypeId
        ? (schemasMap[pickedSrcTypeId] ?? targetRequirementTypes.find((t) => t.id === pickedSrcTypeId))
        : undefined;
      initializeMappings(tSchema, sSchema);
    },
    [defaultTargetTypeId, initializeMappings, targetRequirementTypes]
  );

  // 打开弹窗时优先同步读取预热缓存，零骨架屏直出；未命中时复用去重请求拉取
  useEffect(() => {
    if (!isOpen || !workspaceSlug || !productId) return;
    let cancelled = false;

    setStep("configure");
    setError(null);
    setPreviewData(null);
    setPreviewTab("updatable");
    setPreviewSearch("");
    setSelectedRequirementIds([]);
    setExpandedRequirementIds([]);
    setMatchKeyState("source_display_id");
    setOverwriteMode("only_empty");

    const fallbackTypeId =
      defaultTargetTypeId && targetRequirementTypes.some((t) => t.id === defaultTargetTypeId)
        ? defaultTargetTypeId
        : (targetRequirementTypes[0]?.id ?? "");

    const cached = peekFillCandidatesCache(workspaceSlug, productId);
    if (cached) {
      setIsLoadingCandidates(false);
      applyCandidatesPayload(cached, fallbackTypeId);
      return;
    }

    setTargetTypeId(fallbackTypeId);
    setIsLoadingCandidates(true);
    fetchFillCandidatesCached(workspaceSlug, productId)
      .then((res) => {
        if (cancelled) return;
        applyCandidatesPayload(res, fallbackTypeId);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.error ?? "加载候选来源产品失败，请稍后重试。");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingCandidates(false);
      });

    return () => {
      cancelled = true;
    };
    // 仅在弹窗打开瞬间初始化一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, workspaceSlug, productId]);

  const handleSourceProductChange = useCallback(
    (nextProdId: string) => {
      setSourceProductId(nextProdId);
      const prod = candidateProducts.find((p) => p.id === nextProdId);
      const matched = prod ? findMatchingSourceTypeEntry(prod, targetTypeId, targetRequirementTypes) : null;
      const nextSrcTypeId = matched?.id ?? "";
      setSourceTypeId(nextSrcTypeId);

      const tSchema = targetRequirementTypes.find((t) => t.id === targetTypeId);
      const sSchema = nextSrcTypeId
        ? (sourceTypeSchemasById[nextSrcTypeId] ?? targetRequirementTypes.find((t) => t.id === nextSrcTypeId))
        : undefined;

      const nextKeys = buildPairedMatchKeyOptions(tSchema, sSchema);
      setMatchKeyState((prev) => (nextKeys.some((k) => k.id === prev) ? prev : "source_display_id"));
      initializeMappings(tSchema, sSchema);
    },
    [candidateProducts, initializeMappings, sourceTypeSchemasById, targetRequirementTypes, targetTypeId]
  );

  const handleTargetTypeChange = useCallback(
    (nextTargetTypeId: string) => {
      setTargetTypeId(nextTargetTypeId);

      // 若当前选中的来源产品也包含新类型的需求，保持该产品；否则切到第一个包含新类型的产品
      let nextProdId = "";
      let nextSrcTypeId = "";
      const currentProd = candidateProducts.find((p) => p.id === sourceProductId);
      const currentMatched = currentProd
        ? findMatchingSourceTypeEntry(currentProd, nextTargetTypeId, targetRequirementTypes)
        : null;

      if (currentProd && currentMatched) {
        nextProdId = currentProd.id;
        nextSrcTypeId = currentMatched.id;
      } else {
        for (const p of candidateProducts) {
          const matched = findMatchingSourceTypeEntry(p, nextTargetTypeId, targetRequirementTypes);
          if (matched) {
            nextProdId = p.id;
            nextSrcTypeId = matched.id;
            break;
          }
        }
      }

      setSourceProductId(nextProdId);
      setSourceTypeId(nextSrcTypeId);
      setMatchKeyState("source_display_id");

      const tSchema = targetRequirementTypes.find((t) => t.id === nextTargetTypeId);
      const sSchema = nextSrcTypeId
        ? (sourceTypeSchemasById[nextSrcTypeId] ?? targetRequirementTypes.find((t) => t.id === nextSrcTypeId))
        : undefined;
      initializeMappings(tSchema, sSchema);
    },
    [candidateProducts, initializeMappings, sourceProductId, sourceTypeSchemasById, targetRequirementTypes]
  );

  const toggleRootAttr = useCallback((key: string, checked: boolean) => {
    setSelectedRoots((prev) => ({ ...prev, [key]: checked }));
  }, []);

  const toggleAllRoots = useCallback(
    (checked: boolean) => {
      const next: Record<string, boolean> = {};
      for (const tr of targetRootRows) {
        next[tr.key] = Boolean(rootMapping[tr.key]) && checked;
      }
      setSelectedRoots(next);
    },
    [rootMapping, targetRootRows]
  );

  const updateSubformKey = useCallback(
    (targetFormId: string, nextTargetKeyId: string) => {
      const tf = targetSubforms.find((f) => f.formId === targetFormId);
      const keyOpt = tf?.keyCandidates.find((k) => k.id === nextTargetKeyId);
      if (!keyOpt) return;

      setSubformConfigs((prev) => {
        const current = prev[targetFormId];
        if (!current) return prev;
        return {
          ...prev,
          [targetFormId]: {
            ...current,
            targetKeyId: keyOpt.id,
            sourceKeyId: keyOpt.sourceId,
            selectedChildren: {
              ...current.selectedChildren,
              [keyOpt.id]: false,
            },
          },
        };
      });
    },
    [targetSubforms]
  );

  const toggleSubformChild = useCallback((targetFormId: string, childId: string, checked: boolean) => {
    setSubformConfigs((prev) => {
      const current = prev[targetFormId];
      if (!current || childId === current.targetKeyId) return prev;
      return {
        ...prev,
        [targetFormId]: {
          ...current,
          selectedChildren: {
            ...current.selectedChildren,
            [childId]: checked,
          },
        },
      };
    });
  }, []);

  const toggleSubformAllChildren = useCallback(
    (targetFormId: string, checked: boolean) => {
      const tf = targetSubforms.find((f) => f.formId === targetFormId);
      if (!tf) return;
      setSubformConfigs((prev) => {
        const current = prev[targetFormId];
        if (!current || !current.sourceFormId) return prev;
        const nextSel: Record<string, boolean> = {};
        for (const tc of tf.children) {
          if (tc.id === current.targetKeyId || !current.childMapping[tc.id]) {
            nextSel[tc.id] = false;
          } else {
            nextSel[tc.id] = checked;
          }
        }
        return {
          ...prev,
          [targetFormId]: {
            ...current,
            selectedChildren: nextSel,
          },
        };
      });
    },
    [targetSubforms]
  );

  const setAllFields = useCallback(
    (checked: boolean) => {
      const nextRoots: Record<string, boolean> = {};
      for (const tr of targetRootRows) {
        nextRoots[tr.key] = Boolean(rootMapping[tr.key]) && checked;
      }
      setSelectedRoots(nextRoots);

      setSubformConfigs((prev) => {
        const next = { ...prev };
        for (const tf of targetSubforms) {
          const current = next[tf.formId];
          if (!current) continue;
          const nextSel: Record<string, boolean> = {};
          for (const tc of tf.children) {
            if (tc.id === current.targetKeyId || !current.sourceFormId || !current.childMapping[tc.id]) {
              nextSel[tc.id] = false;
            } else {
              nextSel[tc.id] = checked;
            }
          }
          next[tf.formId] = { ...current, selectedChildren: nextSel };
        }
        return next;
      });
    },
    [rootMapping, targetRootRows, targetSubforms]
  );

  // 统计可选字段总数与当前已勾选字段数
  const attrSelectionCounts = useMemo(() => {
    let total = 0;
    let selected = 0;
    for (const tr of targetRootRows) {
      if (!rootMapping[tr.key]) continue;
      total += 1;
      if (selectedRoots[tr.key]) selected += 1;
    }
    for (const tf of targetSubforms) {
      const cfg = subformConfigs[tf.formId];
      for (const tc of tf.children) {
        if (cfg && tc.id === cfg.targetKeyId) continue;
        if (!cfg?.sourceFormId || !cfg.childMapping[tc.id]) continue;
        total += 1;
        if (cfg.selectedChildren[tc.id]) selected += 1;
      }
    }
    return { total, selected };
  }, [rootMapping, selectedRoots, subformConfigs, targetRootRows, targetSubforms]);

  const buildPayload = useCallback((): TRequirementFillPreviewPayload | null => {
    if (!sourceProductId || !targetTypeId || !sourceTypeId) return null;

    const pairedMatch = matchKeyOptions.find((item) => item.id === matchKey);
    const resolvedTargetMatchKey = pairedMatch?.id ?? "source_display_id";
    const resolvedSourceMatchKey = pairedMatch?.sourceId ?? "source_display_id";

    const fieldMappings = targetRootRows
      .filter((tr) => selectedRoots[tr.key] && rootMapping[tr.key])
      .map((tr) => ({
        target_field: tr.key,
        source_field: rootMapping[tr.key],
      }));

    const subformMappings = targetSubforms
      .map((tf) => {
        const cfg = subformConfigs[tf.formId];
        if (!cfg || !cfg.sourceFormId || !cfg.targetKeyId || !cfg.sourceKeyId) return null;
        const childMappings = tf.children
          .filter((tc) => tc.id !== cfg.targetKeyId && cfg.selectedChildren[tc.id] && cfg.childMapping[tc.id])
          .map((tc) => ({
            target_field_id: tc.id,
            source_field_id: cfg.childMapping[tc.id],
          }));
        if (!childMappings.length) return null;
        return {
          target_form_field_id: tf.formId,
          source_form_field_id: cfg.sourceFormId,
          target_key_field_id: cfg.targetKeyId,
          source_key_field_id: cfg.sourceKeyId,
          child_mappings: childMappings,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    if (!fieldMappings.length && !subformMappings.length) return null;

    return {
      source_product_id: sourceProductId,
      target_requirement_type_id: targetTypeId,
      source_requirement_type_id: sourceTypeId,
      target_match_key: resolvedTargetMatchKey,
      source_match_key: resolvedSourceMatchKey,
      overwrite_mode: overwriteMode,
      extra_subform_rows: "ignore",
      field_mappings: fieldMappings,
      subform_mappings: subformMappings,
    };
  }, [
    matchKey,
    matchKeyOptions,
    overwriteMode,
    rootMapping,
    selectedRoots,
    sourceProductId,
    sourceTypeId,
    subformConfigs,
    targetRootRows,
    targetSubforms,
    targetTypeId,
  ]);

  const requestPreview = useCallback(async () => {
    const payload = buildPayload();
    if (!payload || !workspaceSlug || !productId) return;

    setIsPreviewing(true);
    setError(null);
    try {
      const res = await fillService.previewFill(workspaceSlug, productId, payload);
      setPreviewData(res);
      const updatableRows = res.results.filter((r) => r.selectable);
      setSelectedRequirementIds(updatableRows.map((r) => r.requirement_id));

      // 默认展开第一条有变更的可填充需求，方便直观核对新旧值
      const firstExpandable = updatableRows.find(
        (r) =>
          r.root_diffs.some((d) => d.changed) ||
          r.subform_diffs.some((g) => g.rows.some((sr) => sr.row_kind === "updated" || sr.row_kind === "source_append"))
      );
      setExpandedRequirementIds(firstExpandable ? [firstExpandable.requirement_id] : []);
      setPreviewTab(updatableRows.length > 0 ? "updatable" : "skipped");
      setPreviewSearch("");
      setStep("preview");
    } catch (err: any) {
      setError(err?.error ?? "生成匹配预览失败，请检查字段选择后重试。");
    } finally {
      setIsPreviewing(false);
    }
  }, [buildPayload, productId, workspaceSlug]);

  const confirmApply = useCallback(async (): Promise<TRequirementFillApplyResponse | null> => {
    const payload = buildPayload();
    if (!payload || !selectedRequirementIds.length || !workspaceSlug || !productId) return null;

    setIsApplying(true);
    setError(null);
    try {
      const res = await fillService.applyFill(workspaceSlug, productId, {
        ...payload,
        selected_requirement_ids: selectedRequirementIds,
      });
      await onApplied?.(res);
      return res;
    } catch (err: any) {
      setError(err?.error ?? "执行填充失败，请返回重新生成预览后重试。");
      return null;
    } finally {
      setIsApplying(false);
    }
  }, [buildPayload, onApplied, productId, selectedRequirementIds, workspaceSlug]);

  const previewCounts = useMemo(() => {
    const rows = previewData?.results ?? [];
    const updatable = rows.filter((r) => r.selectable).length;
    return {
      updatable,
      skipped: rows.length - updatable,
    };
  }, [previewData]);

  const filteredPreviewRows = useMemo<TFillPreviewRow[]>(() => {
    const rows = previewData?.results ?? [];
    const q = previewSearch.trim().toLowerCase();
    return rows.filter((row) => {
      if (previewTab === "updatable" && !row.selectable) return false;
      if (previewTab === "skipped" && row.selectable) return false;
      if (q) {
        const hay =
          `${row.target_display_id} ${row.target_title} ${row.match_value} ${row.source_display_id ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [previewData, previewSearch, previewTab]);

  const toggleSelectRequirement = useCallback((reqId: string, checked: boolean) => {
    setSelectedRequirementIds((prev) => {
      if (checked) return prev.includes(reqId) ? prev : [...prev, reqId];
      return prev.filter((id) => id !== reqId);
    });
  }, []);

  const toggleSelectAllVisible = useCallback(
    (checked: boolean) => {
      const visibleSelectableIds = filteredPreviewRows.filter((r) => r.selectable).map((r) => r.requirement_id);
      if (!visibleSelectableIds.length) return;
      const visibleSet = new Set(visibleSelectableIds);
      setSelectedRequirementIds((prev) => {
        if (checked) {
          const merged = new Set([...prev, ...visibleSelectableIds]);
          return Array.from(merged);
        }
        return prev.filter((id) => !visibleSet.has(id));
      });
    },
    [filteredPreviewRows]
  );

  const toggleExpandRequirement = useCallback((reqId: string) => {
    setExpandedRequirementIds((prev) =>
      prev.includes(reqId) ? prev.filter((id) => id !== reqId) : [...prev, reqId]
    );
  }, []);

  return {
    step,
    setStep,
    isLoadingCandidates,
    hasAnyCandidateProducts: candidateProducts.length > 0,
    availableProducts,
    selectedSourceProduct,
    error,
    setError,

    sourceProductId,
    targetTypeId,
    matchKey,
    overwriteMode,

    matchKeyOptions,
    targetRootRows,
    targetSubforms,

    selectedRoots,
    rootMapping,
    subformConfigs,
    attrSelectionCounts,

    handleSourceProductChange,
    handleTargetTypeChange,
    setMatchKey: setMatchKeyState,
    setOverwriteMode,
    toggleRootAttr,
    toggleAllRoots,
    updateSubformKey,
    toggleSubformChild,
    toggleSubformAllChildren,
    setAllFields,

    isPreviewing,
    isApplying,
    previewCounts,
    previewTab,
    setPreviewTab,
    previewSearch,
    setPreviewSearch,
    filteredPreviewRows,
    selectedRequirementIds,
    expandedRequirementIds,
    toggleSelectRequirement,
    toggleSelectAllVisible,
    toggleExpandRequirement,

    canProceedToPreview: Boolean(
      sourceProductId && targetTypeId && sourceTypeId && attrSelectionCounts.selected > 0 && !isLoadingCandidates
    ),
    requestPreview,
    confirmApply,
  };
}
