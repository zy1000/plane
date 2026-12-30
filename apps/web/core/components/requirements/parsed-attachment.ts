import {
  PARSED_ATTACHMENT_COLUMN_KEYS,
  type TParsedAttachmentColumnConfig,
  type TParsedAttachmentColumnKey,
  type TRequirementAssetRef,
  type TRequirementField,
  type TRequirementFieldDraft,
  type TRequirementFieldType,
  type TRequirementFormRow,
} from "@plane/types";

export { PARSED_ATTACHMENT_COLUMN_KEYS };

export const PARSED_ATTACHMENT_STEP = 1000;

export type TParsedAttachmentMeta = {
  labelKey: string;
  defaultLabel: string;
  defaultVisible: boolean;
  editable: boolean;
  lockedVisible: boolean;
  summary: string;
};

export const PARSED_ATTACHMENT_META: Record<TParsedAttachmentColumnKey, TParsedAttachmentMeta> = {
  file_name: {
    labelKey: "requirement_fields.builder.parsed_columns.file_name",
    defaultLabel: "文件名",
    defaultVisible: true,
    editable: true,
    lockedVisible: true,
    summary: "文件 · 可改名",
  },
  file_description: {
    labelKey: "requirement_fields.builder.parsed_columns.file_description",
    defaultLabel: "文件描述",
    defaultVisible: true,
    editable: true,
    lockedVisible: false,
    summary: "文件 · 可编辑",
  },
  file_type: {
    labelKey: "requirement_fields.builder.parsed_columns.file_type",
    defaultLabel: "文件类型",
    defaultVisible: true,
    editable: false,
    lockedVisible: false,
    summary: "文件 · 只读",
  },
  file_size: {
    labelKey: "requirement_fields.builder.parsed_columns.file_size",
    defaultLabel: "文件大小",
    defaultVisible: true,
    editable: false,
    lockedVisible: false,
    summary: "文件 · 只读",
  },
  uploader: {
    labelKey: "requirement_fields.builder.parsed_columns.uploader",
    defaultLabel: "上传人",
    defaultVisible: true,
    editable: false,
    lockedVisible: false,
    summary: "文件 · 只读",
  },
  uploaded_at: {
    labelKey: "requirement_fields.builder.parsed_columns.uploaded_at",
    defaultLabel: "上传时间",
    defaultVisible: false,
    editable: false,
    lockedVisible: false,
    summary: "文件 · 只读",
  },
};

export const createDefaultParsedAttachmentColumns = (startSlot = 0): TParsedAttachmentColumnConfig[] =>
  PARSED_ATTACHMENT_COLUMN_KEYS.map((key, idx) => ({
    key,
    visible: PARSED_ATTACHMENT_META[key].defaultVisible,
    sort_order: (startSlot + idx + 1) * PARSED_ATTACHMENT_STEP,
  }));

export const normalizeParsedAttachmentColumns = (rawColumns: unknown): TParsedAttachmentColumnConfig[] => {
  const byKey = new Map<TParsedAttachmentColumnKey, Partial<TParsedAttachmentColumnConfig>>();
  if (Array.isArray(rawColumns)) {
    for (const item of rawColumns) {
      if (
        item &&
        typeof item === "object" &&
        "key" in item &&
        PARSED_ATTACHMENT_COLUMN_KEYS.includes((item as { key: TParsedAttachmentColumnKey }).key)
      ) {
        const key = (item as { key: TParsedAttachmentColumnKey }).key;
        if (!byKey.has(key)) byKey.set(key, item as Partial<TParsedAttachmentColumnConfig>);
      }
    }
  }

  const normalized: TParsedAttachmentColumnConfig[] = PARSED_ATTACHMENT_COLUMN_KEYS.map((key, index) => {
    const meta = PARSED_ATTACHMENT_META[key];
    const existing = byKey.get(key);
    if (existing) {
      const visible = meta.lockedVisible ? true : Boolean(existing.visible ?? meta.defaultVisible);
      const rawLabel = typeof existing.label === "string" ? existing.label.trim().slice(0, 255) : "";
      const numOrder = Number(existing.sort_order);
      const sort_order = Number.isFinite(numOrder) && numOrder > 0 ? Math.round(numOrder) : (index + 1) * PARSED_ATTACHMENT_STEP;
      return {
        key,
        visible,
        sort_order,
        ...(rawLabel && rawLabel !== meta.defaultLabel ? { label: rawLabel } : {}),
      };
    }
    return {
      key,
      visible: meta.defaultVisible,
      sort_order: (1000 + index + 1) * PARSED_ATTACHMENT_STEP,
    };
  });

  normalized.sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      PARSED_ATTACHMENT_COLUMN_KEYS.indexOf(a.key) - PARSED_ATTACHMENT_COLUMN_KEYS.indexOf(b.key)
  );
  return normalized;
};

export const getParsedColumnDisplayLabel = (col: Pick<TParsedAttachmentColumnConfig, "key" | "label">): string =>
  (col.label ?? "").trim() || PARSED_ATTACHMENT_META[col.key].defaultLabel;

export const getActiveParsedAttachmentChild = <
  T extends { field_type: TRequirementFieldType; is_active?: boolean },
>(
  children: T[] | undefined | null
): T | null =>
  (children ?? []).find((child) => (child.is_active ?? true) && child.field_type === "parsed_attachment") ?? null;

export const hasAnyParsedAttachmentChild = <T extends { field_type: TRequirementFieldType }>(
  children: T[] | undefined | null
): boolean => (children ?? []).some((child) => child.field_type === "parsed_attachment");

export const isFileDrivenForm = (
  form: { field_type?: TRequirementFieldType; children?: Array<{ field_type: TRequirementFieldType; is_active?: boolean }> } | null | undefined
): boolean => Boolean(form && form.field_type === "form" && getActiveParsedAttachmentChild(form.children));

export type TSubformBuilderColumnItem =
  | {
      kind: "parsed";
      sortKey: string;
      parsedKey: TParsedAttachmentColumnKey;
      colConfig: TParsedAttachmentColumnConfig;
      parsedField: TRequirementFieldDraft;
      sortOrder: number;
    }
  | {
      kind: "custom";
      sortKey: string;
      field: TRequirementFieldDraft;
      sortOrder: number;
    };

const draftKey = (field: TRequirementFieldDraft) => field.id ?? field.client_id ?? "";

/**
 * 将含解析附件的子表单子字段拆解为：
 * - allParsedColumnsByKey：按固定 6 键顺序排列，供顶部勾选栏渲染；
 * - visibleItems：当前启用中的解析列 + 自定义子字段，按 sort_order 混排，供 Sortable 拖拽排序。
 */
export const buildSubformInterleavedItems = (
  children: TRequirementFieldDraft[]
): {
  parsedField: TRequirementFieldDraft | null;
  allParsedColumns: TParsedAttachmentColumnConfig[];
  visibleItems: TSubformBuilderColumnItem[];
} => {
  const parsedField = getActiveParsedAttachmentChild(children);
  if (!parsedField) {
    const activeCustom = children.filter((c) => c.is_active);
    return {
      parsedField: null,
      allParsedColumns: [],
      visibleItems: activeCustom.map((field, index) => ({
        kind: "custom",
        sortKey: draftKey(field),
        field,
        sortOrder: field.sort_order ?? (index + 1) * PARSED_ATTACHMENT_STEP,
      })),
    };
  }

  const parsedKeyPrefix = draftKey(parsedField) || "parsed";
  const normalizedCols = normalizeParsedAttachmentColumns(parsedField.config?.columns);
  const colMap = new Map(normalizedCols.map((c) => [c.key, c]));
  const allParsedColumns = PARSED_ATTACHMENT_COLUMN_KEYS.map((k) => colMap.get(k)!);

  const activeCustom = children.filter((c) => c.is_active && c !== parsedField);
  const visibleItems: TSubformBuilderColumnItem[] = [
    ...normalizedCols
      .filter((col) => col.visible)
      .map(
        (col): TSubformBuilderColumnItem => ({
          kind: "parsed",
          sortKey: `${parsedKeyPrefix}::${col.key}`,
          parsedKey: col.key,
          colConfig: col,
          parsedField,
          sortOrder: col.sort_order,
        })
      ),
    ...activeCustom.map((field, idx): TSubformBuilderColumnItem => ({
      kind: "custom",
      sortKey: draftKey(field),
      field,
      sortOrder: field.sort_order ?? (normalizedCols.length + idx + 1) * PARSED_ATTACHMENT_STEP,
    })),
  ];

  visibleItems.sort((a, b) => a.sortOrder - b.sortOrder);
  return { parsedField, allParsedColumns, visibleItems };
};

/**
 * 根据调整后的可见混排项顺序（或解析列显隐/列标题变更）重算所有解析列与自定义列的互补 sort_order，
 * 并保持停用（回收站）子字段位于 children 尾部的不变量。
 */
export const reconcileSubformChildrenOrder = (
  currentChildren: TRequirementFieldDraft[],
  orderedVisibleItems: TSubformBuilderColumnItem[],
  overrideParsedCols?: TParsedAttachmentColumnConfig[]
): TRequirementFieldDraft[] => {
  const parsedField = getActiveParsedAttachmentChild(currentChildren);
  if (!parsedField) return currentChildren;

  const inactive = currentChildren.filter((c) => !c.is_active);
  const baseCols = overrideParsedCols ?? normalizeParsedAttachmentColumns(parsedField.config?.columns);
  const colByKey = new Map(baseCols.map((c) => [c.key, { ...c }]));

  const customByKey = new Map(
    currentChildren
      .filter((c) => c.is_active && c !== parsedField)
      .map((c) => [draftKey(c), c])
  );

  // 1. 先按 orderedVisibleItems 顺序编号所有当前可见项
  let slot = 0;
  const seenParsed = new Set<TParsedAttachmentColumnKey>();
  const orderedCustom: TRequirementFieldDraft[] = [];

  for (const item of orderedVisibleItems) {
    if (item.kind === "parsed") {
      const col = colByKey.get(item.parsedKey);
      if (!col || !col.visible) continue;
      seenParsed.add(item.parsedKey);
      slot += 1;
      col.sort_order = slot * PARSED_ATTACHMENT_STEP;
    } else {
      const custom = customByKey.get(item.sortKey) ?? item.field;
      customByKey.delete(item.sortKey);
      slot += 1;
      orderedCustom.push({ ...custom, sort_order: slot * PARSED_ATTACHMENT_STEP });
    }
  }

  // 2. 新刚勾选开启但尚未在 orderedVisibleItems 里的可见解析列排在可见尾部
  for (const key of PARSED_ATTACHMENT_COLUMN_KEYS) {
    const col = colByKey.get(key)!;
    if (col.visible && !seenParsed.has(key)) {
      seenParsed.add(key);
      slot += 1;
      col.sort_order = slot * PARSED_ATTACHMENT_STEP;
    }
  }

  // 3. 尚未排入的剩余启用自定义列
  for (const leftover of customByKey.values()) {
    slot += 1;
    orderedCustom.push({ ...leftover, sort_order: slot * PARSED_ATTACHMENT_STEP });
  }

  // 4. 隐藏的解析列排在启用项之后
  for (const key of PARSED_ATTACHMENT_COLUMN_KEYS) {
    const col = colByKey.get(key)!;
    if (!col.visible) {
      slot += 1;
      col.sort_order = slot * PARSED_ATTACHMENT_STEP;
    }
  }

  const nextCols = Array.from(colByKey.values()).sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      PARSED_ATTACHMENT_COLUMN_KEYS.indexOf(a.key) - PARSED_ATTACHMENT_COLUMN_KEYS.indexOf(b.key)
  );
  const fileNameOrder = colByKey.get("file_name")?.sort_order ?? PARSED_ATTACHMENT_STEP;

  const nextParsedField: TRequirementFieldDraft = {
    ...parsedField,
    is_required: true,
    sort_order: fileNameOrder,
    config: {
      ...parsedField.config,
      columns: nextCols,
    },
  };

  return [nextParsedField, ...orderedCustom, ...inactive];
};

export type TExpandFormDisplayOptions = {
  /** 主列表网格无独立行尾固定列时传 true，在子表单末尾追加一列「操作」（预览 / 下载 / 删除） */
  includeActionsColumn?: boolean;
  actionsLabel?: string;
};

/**
 * 展示层展开：将含 `parsed_attachment` 的子表单的 `children` 投影为各可见解析列 + 启用自定义列的混排列表。
 * 每个解析列拥有独立的稳定虚拟 ID `${parsedField.id}::${col.key}`（供列宽记忆、列固定、表头与 Diff 对齐），
 * 并通过 `config.parsed_source_field_id` 指回真实的存储字段 ID。
 */
export const expandFormForDisplay = (
  form: TRequirementField,
  options?: TExpandFormDisplayOptions
): TRequirementField => {
  if (form.field_type !== "form") return form;
  const parsedField = getActiveParsedAttachmentChild(form.children);
  if (!parsedField) return form;

  const cols = normalizeParsedAttachmentColumns(parsedField.config?.columns);
  const virtualParsedFields: TRequirementField[] = cols
    .filter((col) => col.visible)
    .map((col) => ({
      ...parsedField,
      id: `${parsedField.id}::${col.key}`,
      name: getParsedColumnDisplayLabel(col),
      field_type: "parsed_attachment",
      is_required: col.key === "file_name",
      is_active: true,
      sort_order: col.sort_order,
      config: {
        ...parsedField.config,
        parsed_source_field_id: parsedField.id,
        parsed_column_key: col.key,
      },
      default_value: null,
      children: [],
    }));

  const otherChildren = form.children.filter((child) => child.is_active && child.id !== parsedField.id);
  const merged = [...virtualParsedFields, ...otherChildren].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  );

  if (options?.includeActionsColumn) {
    const maxOrder = merged.reduce((acc, item) => Math.max(acc, item.sort_order ?? 0), 0);
    merged.push({
      ...parsedField,
      id: `${parsedField.id}::actions`,
      name: options.actionsLabel ?? "操作",
      field_type: "parsed_attachment",
      is_required: false,
      is_active: true,
      sort_order: maxOrder + PARSED_ATTACHMENT_STEP,
      config: {
        ...parsedField.config,
        parsed_source_field_id: parsedField.id,
        parsed_column_key: "actions",
      },
      default_value: null,
      children: [],
    });
  }

  return {
    ...form,
    children: merged,
  };
};

export const expandFieldsForDisplay = (
  fields: TRequirementField[],
  options?: TExpandFormDisplayOptions
): TRequirementField[] =>
  fields.map((field) => (field.field_type === "form" ? expandFormForDisplay(field, options) : field));

export const isParsedActionsColumn = (child: Pick<TRequirementField, "field_type" | "config">): boolean =>
  child.field_type === "parsed_attachment" && child.config?.parsed_column_key === "actions";

/** 主列表网格中子表单各列的合理默认列宽（避免文件名列过窄被挤压、操作列折行） */
export const getSubformColumnDefaultWidth = (
  child: Pick<TRequirementField, "field_type" | "config">,
  fallback = 144
): number => {
  if (child.field_type !== "parsed_attachment") return fallback;
  if (isParsedActionsColumn(child)) return 132;
  const colKey = getParsedColumnKey(child) ?? "file_name";
  switch (colKey) {
    case "file_name":
      return 248;
    case "file_description":
      return 192;
    case "file_type":
      return 108;
    case "file_size":
      return 96;
    case "uploader":
      return 116;
    case "uploaded_at":
      return 148;
    default:
      return fallback;
  }
};

/** 检查需求 data 中是否存在同一解析附件子表单内的同名文件 */
export const findDuplicateParsedFilename = (
  data: Record<string, unknown> | null | undefined,
  forms: TRequirementField[]
): { formName: string; fileName: string } | null => {
  if (!data) return null;
  for (const form of forms) {
    if (!isFileDrivenForm(form)) continue;
    const rawRows = data[form.id];
    if (!Array.isArray(rawRows) || rawRows.length < 2) continue;
    const seen = new Set<string>();
    for (const row of rawRows) {
      const asset = getFormRowFileAsset(form, row as TRequirementFormRow);
      const name = (asset?.name ?? "").trim();
      if (!name) continue;
      const folded = name.toLocaleLowerCase();
      if (seen.has(folded)) {
        return { formName: form.name, fileName: name };
      }
      seen.add(folded);
    }
  }
  return null;
};

/** 取子表单列在 `row.values` 中实际读写的字段 UUID（解析列回指所属 parsed_attachment 字段 ID） */
export const getSubformColumnDataFieldId = (child: Pick<TRequirementField, "id" | "config">): string => {
  const sourceId = child.config?.parsed_source_field_id;
  return typeof sourceId === "string" && sourceId ? sourceId : child.id;
};

export const getParsedColumnKey = (
  child: Pick<TRequirementField, "field_type" | "config">
): TParsedAttachmentColumnKey | null => {
  if (child.field_type !== "parsed_attachment") return null;
  const raw = child.config?.parsed_column_key;
  if (typeof raw === "string" && PARSED_ATTACHMENT_COLUMN_KEYS.includes(raw as TParsedAttachmentColumnKey)) {
    return raw as TParsedAttachmentColumnKey;
  }
  return "file_name";
};

export const getFormRowFileAsset = (
  form: TRequirementField,
  row: Pick<TRequirementFormRow, "values"> | null | undefined
): TRequirementAssetRef | null => {
  if (!row?.values) return null;
  const parsedField = getActiveParsedAttachmentChild(form.children);
  const sourceId = parsedField ? getSubformColumnDataFieldId(parsedField) : null;
  if (!sourceId) return null;
  const raw = row.values[sourceId];
  if (Array.isArray(raw) && raw.length > 0 && raw[0] && typeof raw[0] === "object" && "asset_id" in raw[0]) {
    return raw[0] as TRequirementAssetRef;
  }
  return null;
};

const FILE_TYPE_LABELS_BY_EXT: Record<string, string> = {
  pdf: "PDF 文档",
  xls: "Excel 表格",
  xlsx: "Excel 表格",
  csv: "CSV 表格",
  doc: "Word 文档",
  docx: "Word 文档",
  ppt: "PPT 演示稿",
  pptx: "PPT 演示稿",
  png: "PNG 图片",
  jpg: "JPEG 图片",
  jpeg: "JPEG 图片",
  gif: "GIF 图片",
  webp: "WebP 图片",
  svg: "SVG 矢量图",
  bmp: "BMP 图片",
  zip: "ZIP 压缩包",
  rar: "RAR 压缩包",
  "7z": "7Z 压缩包",
  tar: "TAR 归档",
  gz: "GZ 压缩包",
  txt: "文本文件",
  md: "Markdown 文档",
  json: "JSON 文件",
  xml: "XML 文件",
  xmind: "XMind 脑图",
};

export const formatParsedFileType = (filename: string, mimeType?: string): string => {
  const name = (filename || "").trim();
  const dotIdx = name.lastIndexOf(".");
  const ext = dotIdx > 0 && dotIdx < name.length - 1 ? name.slice(dotIdx + 1).toLowerCase() : "";
  if (ext && FILE_TYPE_LABELS_BY_EXT[ext]) return FILE_TYPE_LABELS_BY_EXT[ext];
  if (ext) return `${ext.toUpperCase()} 文件`;
  if (mimeType) {
    if (mimeType.startsWith("image/")) return "图片文件";
    if (mimeType.startsWith("text/")) return "文本文件";
    if (mimeType === "application/pdf") return "PDF 文档";
  }
  return "文件";
};

/**
 * 供变更单 / 历史快照对比按列精细判定解析附件的哪一列发生了变化：
 * 例如仅修改「文件描述」时，只高亮「文件描述」单元格，而不把大小/类型/上传人整排标红。
 */
export const extractSubformCellComparableValue = (
  child: Pick<TRequirementField, "field_type" | "config">,
  rawValue: unknown
): unknown => {
  if (child.field_type !== "parsed_attachment") return rawValue;
  const arr = Array.isArray(rawValue) ? rawValue : [];
  const item = (arr[0] ?? null) as Partial<TRequirementAssetRef> | null;
  if (!item || !item.asset_id) return null;
  const colKey = getParsedColumnKey(child) ?? "file_name";
  switch (colKey) {
    case "file_name":
      return [item.asset_id, item.name ?? ""];
    case "file_description":
      return [item.asset_id, item.description ?? ""];
    case "file_type":
      return [item.asset_id, formatParsedFileType(item.name ?? "", item.type)];
    case "file_size":
      return [item.asset_id, item.size ?? 0];
    case "uploader":
      return [item.asset_id, item.created_by ?? item.created_by_name ?? ""];
    case "uploaded_at":
      return [item.asset_id, item.created_at ?? ""];
    default:
      return [item.asset_id];
  }
};
