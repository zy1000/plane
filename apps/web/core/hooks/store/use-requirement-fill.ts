import { useCallback, useEffect, useMemo, useState } from "react";
import type { TRequirementBuiltinFieldConfig, TRequirementField, TRequirementTypeSchema } from "@plane/types";
import {
  RequirementFillService,
  type TFillCandidateProduct,
  type TFillPreviewRow,
  type TFillPreviewRowCategory,
  type TRequirementFillApplyResponse,
  type TRequirementFillExtraSubformMode,
  type TRequirementFillOverwriteMode,
  type TRequirementFillPreviewPayload,
  type TRequirementFillPreviewResponse,
} from "@/services/requirement-fill.service";

const fillService = new RequirementFillService();

export type TFillMatchKeyOption = {
  id: string;
  name: string;
};

export type TFillRootAttrRow = {
  key: string;
  name: string;
  typeLabel: string;
  fieldType: string;
  showInLibrary: boolean;
  isBuiltin: boolean;
};

export type TFillSubformChildRow = {
  id: string;
  name: string;
  typeLabel: string;
  fieldType: string;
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

export type TFillPreviewFilterTab = "all" | TFillPreviewRowCategory;

const BUILTIN_DEFAULT_IN_LIBRARY: Record<string, boolean> = {
  title: true,
  description_html: true,
  priority: true,
  assignee_id: false,
  start_date: false,
  target_date: false,
};

const FILLABLE_BUILTINS: { key: string; name: string; typeLabel: string; fieldType: string }[] = [
  { key: "title", name: "标题", typeLabel: "文本", fieldType: "text" },
  { key: "description_html", name: "描述", typeLabel: "富文本", fieldType: "rich_text" },
  { key: "priority", name: "优先级", typeLabel: "单选", fieldType: "select" },
  { key: "assignee_id", name: "负责人", typeLabel: "成员", fieldType: "member" },
  { key: "start_date", name: "开始日期", typeLabel: "日期", fieldType: "date" },
  { key: "target_date", name: "截止日期", typeLabel: "日期", fieldType: "date" },
];

function getFieldTypeLabel(field: TRequirementField): string {
  switch (field.field_type) {
    case "text":
      return "文本";
    case "rich_text":
      return "富文本";
    case "select":
      return field.config?.selection_mode === "multiple" ? "多选" : "单选";
    case "boolean":
      return "布尔";
    case "member":
      return "成员";
    case "attachment":
      return "附件";
    case "image":
      return "图片";
    case "rule":
      return "取值规则";
    case "rule_value":
      return "动态取值";
    case "form":
      return "表单";
    default:
      return field.field_type;
  }
}

function isMatchKeyEligibleField(field: TRequirementField): boolean {
  return (
    field.is_active &&
    field.field_type !== "form" &&
    field.field_type !== "attachment" &&
    field.field_type !== "image"
  );
}

function buildMatchKeyOptions(schema: TRequirementTypeSchema | undefined): TFillMatchKeyOption[] {
  const base: TFillMatchKeyOption[] = [
    { id: "source_display_id", name: "标准库编号" },
    { id: "title", name: "标题" },
    { id: "display_id", name: "需求编号" },
  ];
  if (!schema) return base;
  for (const field of schema.fields) {
    if (isMatchKeyEligibleField(field)) {
      base.push({ id: field.id, name: field.name });
    }
  }
  return base;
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
    typeLabel: b.typeLabel,
    fieldType: b.fieldType,
    showInLibrary: builtinInLib[b.key] ?? true,
    isBuiltin: true,
  }));

  for (const field of schema.fields) {
    if (!field.is_active || field.field_type === "form") continue;
    rows.push({
      key: field.id,
      name: field.name,
      typeLabel: getFieldTypeLabel(field),
      fieldType: field.field_type,
      showInLibrary: Boolean(field.show_in_library),
      isBuiltin: false,
    });
  }
  return rows;
}

function buildSubformGroups(schema: TRequirementTypeSchema | undefined): TFillSubformGroup[] {
  if (!schema) return [];
  const groups: TFillSubformGroup[] = [];
  for (const field of schema.fields) {
    if (!field.is_active || field.field_type !== "form") continue;
    const activeChildren = (field.children ?? []).filter((c) => c.is_active);
    const keyCandidates = activeChildren
      .filter((c) => c.field_type !== "attachment" && c.field_type !== "image")
      .map((c) => ({ id: c.id, name: c.name }));
    groups.push({
      formId: field.id,
      formName: field.name,
      keyCandidates,
      children: activeChildren.map((c) => ({
        id: c.id,
        name: c.name,
        typeLabel: getFieldTypeLabel(c),
        fieldType: c.field_type,
        showInLibrary: Boolean(c.show_in_library),
      })),
    });
  }
  return groups;
}

function pickDefaultSubformKey(candidates: TFillMatchKeyOption[], preferred?: { id: string; name: string }): string {
  if (!candidates.length) return "";
  if (preferred) {
    const sameId = candidates.find((c) => c.id === preferred.id);
    if (sameId) return sameId.id;
    const sameName = candidates.find((c) => c.name.trim().toLowerCase() === preferred.name.trim().toLowerCase());
    if (sameName) return sameName.id;
  }
  const exactParamCode = candidates.find((c) => c.name.trim() === "参数编号" || c.name.trim() === "编号");
  if (exactParamCode) return exactParamCode.id;
  const containsCode = candidates.find(
    (c) => c.name.includes("参数编号") || c.name.includes("编号") || c.name.includes("编码")
  );
  if (containsCode) return containsCode.id;
  return candidates[0].id;
}

function matchBestSourceField(
  target: { key: string; name: string; fieldType: string },
  sourceCandidates: { key: string; name: string; fieldType: string }[]
): string {
  if (!sourceCandidates.length) return "";
  const sameId = sourceCandidates.find((s) => s.key === target.key);
  if (sameId) return sameId.key;
  const norm = target.name.trim().toLowerCase();
  const sameName = sourceCandidates.find((s) => s.name.trim().toLowerCase() === norm);
  if (sameName) return sameName.key;
  const fuzzyName = sourceCandidates.find((s) => {
    const sn = s.name.trim().toLowerCase();
    return (sn.includes(norm) || norm.includes(sn)) && (s.fieldType === target.fieldType || target.fieldType === "text");
  });
  if (fuzzyName) return fuzzyName.key;
  const sameType = sourceCandidates.find((s) => s.fieldType === target.fieldType);
  return sameType?.key ?? sourceCandidates[0].key;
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
  const [targetMatchKey, setTargetMatchKey] = useState<string>("source_display_id");
  const [sourceMatchKey, setSourceMatchKey] = useState<string>("source_display_id");
  const [overwriteMode, setOverwriteMode] = useState<TRequirementFillOverwriteMode>("non_empty");
  const [extraSubformRows, setExtraSubformRows] = useState<TRequirementFillExtraSubformMode>("ignore");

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
  const [previewTab, setPreviewTab] = useState<TFillPreviewFilterTab>("all");
  const [previewSearch, setPreviewSearch] = useState("");
  const [selectedRequirementIds, setSelectedRequirementIds] = useState<string[]>([]);
  const [expandedRequirementIds, setExpandedRequirementIds] = useState<string[]>([]);
  const [showUnmatchedSourceDetail, setShowUnmatchedSourceDetail] = useState(false);

  const targetSchema = useMemo(
    () => targetRequirementTypes.find((t) => t.id === targetTypeId),
    [targetRequirementTypes, targetTypeId]
  );

  const selectedSourceProduct = useMemo(
    () => candidateProducts.find((p) => p.id === sourceProductId),
    [candidateProducts, sourceProductId]
  );

  const sourceSchema = useMemo(() => {
    if (!sourceTypeId) return undefined;
    return sourceTypeSchemasById[sourceTypeId] ?? targetRequirementTypes.find((t) => t.id === sourceTypeId);
  }, [sourceTypeId, sourceTypeSchemasById, targetRequirementTypes]);

  const targetMatchKeyOptions = useMemo(() => buildMatchKeyOptions(targetSchema), [targetSchema]);
  const sourceMatchKeyOptions = useMemo(() => buildMatchKeyOptions(sourceSchema), [sourceSchema]);

  const targetRootRows = useMemo(() => buildRootAttrRows(targetSchema), [targetSchema]);
  const sourceRootRows = useMemo(() => buildRootAttrRows(sourceSchema), [sourceSchema]);

  const targetSubforms = useMemo(() => buildSubformGroups(targetSchema), [targetSchema]);
  const sourceSubforms = useMemo(() => buildSubformGroups(sourceSchema), [sourceSchema]);

  // 根据当前 targetSchema & sourceSchema 初始化默认属性配对与勾选
  const initializeMappings = useCallback(
    (nextTargetSchema: TRequirementTypeSchema | undefined, nextSourceSchema: TRequirementTypeSchema | undefined) => {
      const tRoots = buildRootAttrRows(nextTargetSchema);
      const sRoots = buildRootAttrRows(nextSourceSchema);
      const tForms = buildSubformGroups(nextTargetSchema);
      const sForms = buildSubformGroups(nextSourceSchema);

      const sRootCandidates = sRoots.map((r) => ({ key: r.key, name: r.name, fieldType: r.fieldType }));
      const nextRootMap: Record<string, string> = {};
      for (const tr of tRoots) {
        nextRootMap[tr.key] = matchBestSourceField(
          { key: tr.key, name: tr.name, fieldType: tr.fieldType },
          sRootCandidates
        );
      }

      const nextSubConfigs: Record<string, TSubformConfigState> = {};
      let nonLibraryCustomCount = tRoots.filter((r) => !r.isBuiltin && !r.showInLibrary && nextRootMap[r.key]).length;

      for (const tf of tForms) {
        const matchedSourceForm =
          sForms.find((sf) => sf.formId === tf.formId) ??
          sForms.find((sf) => sf.formName.trim().toLowerCase() === tf.formName.trim().toLowerCase()) ??
          sForms[0];

        const tKeyId = pickDefaultSubformKey(tf.keyCandidates);
        const tKeyMeta = tf.keyCandidates.find((k) => k.id === tKeyId);
        const sKeyId = matchedSourceForm ? pickDefaultSubformKey(matchedSourceForm.keyCandidates, tKeyMeta) : "";

        const sChildCandidates = (matchedSourceForm?.children ?? []).map((c) => ({
          key: c.id,
          name: c.name,
          fieldType: c.fieldType,
        }));
        const childMap: Record<string, string> = {};
        for (const tc of tf.children) {
          childMap[tc.id] = matchedSourceForm
            ? matchBestSourceField({ key: tc.id, name: tc.name, fieldType: tc.fieldType }, sChildCandidates)
            : "";
          if (tc.id !== tKeyId && !tc.showInLibrary && childMap[tc.id]) {
            nonLibraryCustomCount += 1;
          }
        }

        nextSubConfigs[tf.formId] = {
          sourceFormId: matchedSourceForm?.formId ?? "",
          targetKeyId: tKeyId,
          sourceKeyId: sKeyId,
          selectedChildren: {},
          childMapping: childMap,
        };
      }

      // 若存在未纳入标准库的自定义属性，默认勾选它们；否则勾选全部已匹配来源的自定义属性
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

      for (const tf of tForms) {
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

  const pickBestSourceType = useCallback(
    (prod: TFillCandidateProduct | undefined, currentTargetTypeId: string, tTypes: TRequirementTypeSchema[]) => {
      if (!prod || !prod.requirement_types.length) return "";
      const exact = prod.requirement_types.find((rt) => rt.id === currentTargetTypeId);
      if (exact) return exact.id;
      const targetName = tTypes.find((t) => t.id === currentTargetTypeId)?.name?.trim().toLowerCase();
      if (targetName) {
        const byName = prod.requirement_types.find((rt) => rt.name.trim().toLowerCase() === targetName);
        if (byName) return byName.id;
      }
      return prod.requirement_types[0].id;
    },
    []
  );

  // 打开弹窗时拉取候选产品并初始化默认状态
  useEffect(() => {
    if (!isOpen || !workspaceSlug || !productId) return;
    let cancelled = false;

    setStep("configure");
    setError(null);
    setPreviewData(null);
    setPreviewTab("all");
    setPreviewSearch("");
    setSelectedRequirementIds([]);
    setExpandedRequirementIds([]);
    setShowUnmatchedSourceDetail(false);
    setTargetMatchKey("source_display_id");
    setSourceMatchKey("source_display_id");
    setOverwriteMode("non_empty");
    setExtraSubformRows("ignore");

    const initTargetTypeId =
      defaultTargetTypeId && targetRequirementTypes.some((t) => t.id === defaultTargetTypeId)
        ? defaultTargetTypeId
        : (targetRequirementTypes[0]?.id ?? "");
    setTargetTypeId(initTargetTypeId);

    setIsLoadingCandidates(true);
    fillService
      .getCandidates(workspaceSlug, productId)
      .then((res) => {
        if (cancelled) return;
        const schemasMap: Record<string, TRequirementTypeSchema> = {};
        for (const item of res.requirement_types ?? []) {
          schemasMap[item.id] = item;
        }
        setSourceTypeSchemasById(schemasMap);
        setCandidateProducts(res.products ?? []);

        const bestProduct =
          res.products.find((p) => p.requirement_types.some((rt) => rt.id === initTargetTypeId)) ??
          res.products[0];
        const nextSrcProdId = bestProduct?.id ?? "";
        const nextSrcTypeId = pickBestSourceType(bestProduct, initTargetTypeId, targetRequirementTypes);

        setSourceProductId(nextSrcProdId);
        setSourceTypeId(nextSrcTypeId);

        const tSchema = targetRequirementTypes.find((t) => t.id === initTargetTypeId);
        const sSchema = schemasMap[nextSrcTypeId] ?? targetRequirementTypes.find((t) => t.id === nextSrcTypeId);
        initializeMappings(tSchema, sSchema);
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
    // 仅在弹窗打开瞬间初始化一次，避免父组件重绘重置用户正在编辑的表单
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, workspaceSlug, productId]);

  const handleSourceProductChange = useCallback(
    (nextProdId: string) => {
      setSourceProductId(nextProdId);
      const prod = candidateProducts.find((p) => p.id === nextProdId);
      const nextSrcTypeId = pickBestSourceType(prod, targetTypeId, targetRequirementTypes);
      setSourceTypeId(nextSrcTypeId);
      const tSchema = targetRequirementTypes.find((t) => t.id === targetTypeId);
      const sSchema = sourceTypeSchemasById[nextSrcTypeId] ?? targetRequirementTypes.find((t) => t.id === nextSrcTypeId);
      setSourceMatchKey("source_display_id");
      initializeMappings(tSchema, sSchema);
    },
    [candidateProducts, initializeMappings, pickBestSourceType, sourceTypeSchemasById, targetRequirementTypes, targetTypeId]
  );

  const handleTargetTypeChange = useCallback(
    (nextTargetTypeId: string) => {
      setTargetTypeId(nextTargetTypeId);
      const nextSrcTypeId = pickBestSourceType(selectedSourceProduct, nextTargetTypeId, targetRequirementTypes);
      setSourceTypeId(nextSrcTypeId);
      setTargetMatchKey("source_display_id");
      setSourceMatchKey("source_display_id");
      const tSchema = targetRequirementTypes.find((t) => t.id === nextTargetTypeId);
      const sSchema = sourceTypeSchemasById[nextSrcTypeId] ?? targetRequirementTypes.find((t) => t.id === nextSrcTypeId);
      initializeMappings(tSchema, sSchema);
    },
    [initializeMappings, pickBestSourceType, selectedSourceProduct, sourceTypeSchemasById, targetRequirementTypes]
  );

  const handleSourceTypeChange = useCallback(
    (nextSourceTypeId: string) => {
      setSourceTypeId(nextSourceTypeId);
      setSourceMatchKey("source_display_id");
      const tSchema = targetRequirementTypes.find((t) => t.id === targetTypeId);
      const sSchema =
        sourceTypeSchemasById[nextSourceTypeId] ?? targetRequirementTypes.find((t) => t.id === nextSourceTypeId);
      initializeMappings(tSchema, sSchema);
    },
    [initializeMappings, sourceTypeSchemasById, targetRequirementTypes, targetTypeId]
  );

  const toggleRootAttr = useCallback((key: string, checked: boolean) => {
    setSelectedRoots((prev) => ({ ...prev, [key]: checked }));
  }, []);

  const changeRootMapping = useCallback((targetKey: string, sourceKey: string) => {
    setRootMapping((prev) => ({ ...prev, [targetKey]: sourceKey }));
  }, []);

  const updateSubformSourceForm = useCallback(
    (targetFormId: string, nextSourceFormId: string) => {
      const tf = targetSubforms.find((f) => f.formId === targetFormId);
      const sf = sourceSubforms.find((f) => f.formId === nextSourceFormId);
      if (!tf) return;

      setSubformConfigs((prev) => {
        const current = prev[targetFormId];
        const tKeyId = current?.targetKeyId || pickDefaultSubformKey(tf.keyCandidates);
        const tKeyMeta = tf.keyCandidates.find((k) => k.id === tKeyId);
        const sKeyId = sf ? pickDefaultSubformKey(sf.keyCandidates, tKeyMeta) : "";
        const sChildCandidates = (sf?.children ?? []).map((c) => ({
          key: c.id,
          name: c.name,
          fieldType: c.fieldType,
        }));
        const childMap: Record<string, string> = {};
        const sel: Record<string, boolean> = {};
        for (const tc of tf.children) {
          childMap[tc.id] = sf
            ? matchBestSourceField({ key: tc.id, name: tc.name, fieldType: tc.fieldType }, sChildCandidates)
            : "";
          sel[tc.id] = Boolean(sf && tc.id !== tKeyId && childMap[tc.id] && !tc.showInLibrary);
        }
        return {
          ...prev,
          [targetFormId]: {
            sourceFormId: nextSourceFormId,
            targetKeyId: tKeyId,
            sourceKeyId: sKeyId,
            selectedChildren: sel,
            childMapping: childMap,
          },
        };
      });
    },
    [sourceSubforms, targetSubforms]
  );

  const updateSubformTargetKey = useCallback((targetFormId: string, nextTargetKeyId: string) => {
    setSubformConfigs((prev) => {
      const current = prev[targetFormId];
      if (!current) return prev;
      return {
        ...prev,
        [targetFormId]: {
          ...current,
          targetKeyId: nextTargetKeyId,
          selectedChildren: {
            ...current.selectedChildren,
            [nextTargetKeyId]: false,
          },
        },
      };
    });
  }, []);

  const updateSubformSourceKey = useCallback((targetFormId: string, nextSourceKeyId: string) => {
    setSubformConfigs((prev) => {
      const current = prev[targetFormId];
      if (!current) return prev;
      return {
        ...prev,
        [targetFormId]: {
          ...current,
          sourceKeyId: nextSourceKeyId,
        },
      };
    });
  }, []);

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

  const changeSubformChildMapping = useCallback((targetFormId: string, targetChildId: string, sourceChildId: string) => {
    setSubformConfigs((prev) => {
      const current = prev[targetFormId];
      if (!current) return prev;
      return {
        ...prev,
        [targetFormId]: {
          ...current,
          childMapping: {
            ...current.childMapping,
            [targetChildId]: sourceChildId,
          },
        },
      };
    });
  }, []);

  const applyAttrPreset = useCallback(
    (preset: "non_library" | "all" | "none") => {
      const nextRoots: Record<string, boolean> = {};
      for (const tr of targetRootRows) {
        if (!rootMapping[tr.key]) {
          nextRoots[tr.key] = false;
        } else if (preset === "all") {
          nextRoots[tr.key] = true;
        } else if (preset === "none") {
          nextRoots[tr.key] = false;
        } else {
          nextRoots[tr.key] = !tr.showInLibrary;
        }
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
            } else if (preset === "all") {
              nextSel[tc.id] = true;
            } else if (preset === "none") {
              nextSel[tc.id] = false;
            } else {
              nextSel[tc.id] = !tc.showInLibrary;
            }
          }
          next[tf.formId] = { ...current, selectedChildren: nextSel };
        }
        return next;
      });
    },
    [rootMapping, targetRootRows, targetSubforms]
  );

  // 统计可选属性总数与当前已勾选属性数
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
      target_match_key: targetMatchKey,
      source_match_key: sourceMatchKey,
      overwrite_mode: overwriteMode,
      extra_subform_rows: extraSubformRows,
      field_mappings: fieldMappings,
      subform_mappings: subformMappings,
    };
  }, [
    extraSubformRows,
    overwriteMode,
    rootMapping,
    selectedRoots,
    sourceMatchKey,
    sourceProductId,
    sourceTypeId,
    subformConfigs,
    targetMatchKey,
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
      const defaultSelected = res.results.filter((r) => r.selectable).map((r) => r.requirement_id);
      setSelectedRequirementIds(defaultSelected);
      // 默认展开第一条有部分子行未匹配或可更新的条目，方便用户直观核对新旧值
      const firstInteresting =
        res.results.find((r) => r.category === "partial" && (r.root_diffs.length || r.subform_diffs.length)) ??
        res.results.find((r) => r.selectable && (r.root_diffs.length || r.subform_diffs.length));
      setExpandedRequirementIds(firstInteresting ? [firstInteresting.requirement_id] : []);
      setPreviewTab("all");
      setPreviewSearch("");
      setShowUnmatchedSourceDetail(false);
      setStep("preview");
    } catch (err: any) {
      setError(err?.error ?? "生成匹配预览失败，请检查字段配置后重试。");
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

  const filteredPreviewRows = useMemo<TFillPreviewRow[]>(() => {
    const rows = previewData?.results ?? [];
    const q = previewSearch.trim().toLowerCase();
    return rows.filter((row) => {
      if (previewTab !== "all" && row.category !== previewTab) return false;
      if (q) {
        const hay = `${row.target_display_id} ${row.target_title} ${row.match_value} ${row.source_display_id ?? ""}`.toLowerCase();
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
    candidateProducts,
    selectedSourceProduct,
    sourceTypeSchemasById,
    error,
    setError,

    sourceProductId,
    targetTypeId,
    sourceTypeId,
    targetMatchKey,
    sourceMatchKey,
    overwriteMode,
    extraSubformRows,

    targetMatchKeyOptions,
    sourceMatchKeyOptions,
    targetRootRows,
    sourceRootRows,
    targetSubforms,
    sourceSubforms,

    selectedRoots,
    rootMapping,
    subformConfigs,
    attrSelectionCounts,

    handleSourceProductChange,
    handleTargetTypeChange,
    handleSourceTypeChange,
    setTargetMatchKey,
    setSourceMatchKey,
    setOverwriteMode,
    setExtraSubformRows,
    toggleRootAttr,
    changeRootMapping,
    updateSubformSourceForm,
    updateSubformTargetKey,
    updateSubformSourceKey,
    toggleSubformChild,
    toggleSubformAllChildren,
    changeSubformChildMapping,
    applyAttrPreset,

    isPreviewing,
    isApplying,
    previewData,
    previewTab,
    setPreviewTab,
    previewSearch,
    setPreviewSearch,
    filteredPreviewRows,
    selectedRequirementIds,
    expandedRequirementIds,
    showUnmatchedSourceDetail,
    setShowUnmatchedSourceDetail,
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
