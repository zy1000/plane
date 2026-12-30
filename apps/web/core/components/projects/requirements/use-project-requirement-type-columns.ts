import { useCallback, useMemo } from "react";
import { useTranslation } from "@plane/i18n";
import type { TProjectRequirement, TRequirementTypeSchema } from "@plane/types";
import {
  expandFieldsForDisplay,
  getSubformColumnDefaultWidth,
} from "@/components/requirements/parsed-attachment";
import {
  mergeBuiltinAndFields,
  REQUIREMENT_BUILTIN_TITLE_COLUMN,
} from "@/components/requirements/requirement-builtin-layout";
import {
  FORM_ROW_NUMBER_COLUMN_WIDTH,
  getRequirementColumnWidth,
  REQUIREMENT_GRID_COLUMN_WIDTH,
  REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH,
  resolveRequirementTitleColumnWidth,
  useRequirementGridColumnResize,
} from "@/components/requirements/requirement-grid-shared";
import { isRequirementClosed } from "@/components/requirements/requirement-status-cell";
import {
  useRequirementColumnPinning,
  type TPinningLeafColumn,
} from "@/components/requirements/use-requirement-column-pinning";
import { useRequirementColumnPreferences } from "@/components/requirements/use-requirement-column-preferences";
import { PROJECT_REQUIREMENT_ACTION_COLUMN_WIDTH } from "./project-requirement-action-column";
import { COLUMN_LABEL_KEYS } from "./project-requirements-columns";

/** 描述是富文本，挤在格子里看不全，默认收起（与「全部」视图一致），要看再从「显示」勾回 */
const DEFAULT_HIDDEN_IDS = ["description_html"];

const getLegacyStorageKey = (projectId: string, requirementTypeId: string) =>
  `project-requirements-type-columns__${projectId}__${requirementTypeId}`;

/**
 * 项目需求类型视图的列显隐与左侧固定偏好：
 * 按工作区用户 × 需求类型持久化记忆（同一用户在不同项目打开同类型需求沿用同一习惯）。
 */
export const useProjectRequirementTypeColumns = (
  workspaceSlug: string | undefined,
  projectId: string,
  requirementTypeId: string | null
) => {
  const { hiddenIds, pinnedIds, setHiddenIds, setPinnedIds } = useRequirementColumnPreferences({
    workspaceSlug,
    scopeKey: requirementTypeId ? `project:type:${requirementTypeId}` : null,
    defaultHiddenIds: DEFAULT_HIDDEN_IDS,
    legacyHiddenStorageKey: requirementTypeId ? getLegacyStorageKey(projectId, requirementTypeId) : null,
  });

  const toggleColumn = useCallback(
    (id: string) =>
      setHiddenIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])),
    [setHiddenIds]
  );

  return { hiddenIds, toggleColumn, pinnedIds, setPinnedIds };
};

type TUseProjectRequirementTypeColumnLayoutParams = {
  requirementType: TRequirementTypeSchema | null;
  requirements: TProjectRequirement[];
  hiddenIds: string[];
  pinnedIds: string[];
  onPinnedIdsChange: (columnIds: string[]) => void;
  containerWidth: number;
  showProductColumn: boolean;
  showActionColumn: boolean;
  editableProductIds: Set<string>;
};

/**
 * 项目需求类型视图的列宽与固定列布局（工具栏「显示」面板与 ProjectRequirementTypeTable 共用同一实例，
 * 避免两处各自维护固定列规则导致宽度校验与前缀固定行为不一致）。
 */
export const useProjectRequirementTypeColumnLayout = ({
  requirementType,
  requirements,
  hiddenIds,
  pinnedIds,
  onPinnedIdsChange,
  containerWidth,
  showProductColumn: showProductColumnProp,
  showActionColumn,
  editableProductIds,
}: TUseProjectRequirementTypeColumnLayoutParams) => {
  const { t } = useTranslation();
  const { getWidth, startResize } = useRequirementGridColumnResize(requirementType?.id ?? null);

  const isHidden = useCallback((id: string) => hiddenIds.includes(id), [hiddenIds]);
  const activeFields = useMemo(
    () =>
      requirementType
        ? expandFieldsForDisplay(
            requirementType.fields.filter((field) => field.is_active),
            {
              includeActionsColumn: true,
              actionsLabel: t("requirement_fields.fields.actions"),
            }
          )
        : [],
    [requirementType, t]
  );
  // 保留类型里配置的字段顺序，只按显隐 / 停用过滤（子表单的子字段同理）
  const visibleRootFields = useMemo(
    () =>
      activeFields
        .filter((field) => !hiddenIds.includes(field.id))
        .map((field) =>
          field.field_type === "form"
            ? Object.assign({}, field, {
                children: field.children.filter((child) => child.is_active && !hiddenIds.includes(child.id)),
              })
            : field
        ),
    [activeFields, hiddenIds]
  );
  const formFields = useMemo(
    () => visibleRootFields.filter((field) => field.field_type === "form"),
    [visibleRootFields]
  );
  const orderedColumns = useMemo(
    () =>
      requirementType
        ? mergeBuiltinAndFields("product", requirementType.builtin_fields, visibleRootFields).filter(
            (descriptor) => descriptor.kind !== "builtin" || !hiddenIds.includes(descriptor.entry.key)
          )
        : [],
    [requirementType, visibleRootFields, hiddenIds]
  );

  const showDisplayIdColumn = !isHidden("display_id");
  const showModuleColumn = !isHidden("module");
  const showTitleColumn = !isHidden("title");
  const showFallbackLeadingColumn = !showDisplayIdColumn && !showModuleColumn && !showTitleColumn;
  const showProductColumn = showProductColumnProp && !isHidden("product");
  const showIssuesColumn = !isHidden("issues");
  const showClarificationsColumn = !isHidden("clarifications");
  const showApprovalColumn = !isHidden("approval");
  const leadingActionHost: "display_id" | "module" | "title" | "fallback" = showDisplayIdColumn
    ? "display_id"
    : showModuleColumn
      ? "module"
      : showTitleColumn
        ? "title"
        : "fallback";
  const selectHost = showActionColumn ? leadingActionHost : null;
  const fallbackLeadingWidth = showFallbackLeadingColumn ? REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH : 0;
  /** 子表单行首的序号 / 拖拽把手与末尾的 + ⋯：整页只读时收起 */
  const showActionGutter = requirements.some(
    (requirement) =>
      Boolean(requirement.product_id && editableProductIds.has(requirement.product_id)) &&
      !requirement.is_locked &&
      !isRequirementClosed(requirement)
  );

  const gutterWidth = formFields.reduce(
    (sum, field) =>
      field.children.length && showActionGutter ? sum + FORM_ROW_NUMBER_COLUMN_WIDTH : sum,
    0
  );
  /** 行尾「操作」列（发起澄清 / 解除关联），与勾选同门控 */
  const actionColumnWidth = showActionColumn ? PROJECT_REQUIREMENT_ACTION_COLUMN_WIDTH : 0;
  const defaultNonTitleWidth =
    fallbackLeadingWidth +
    (showDisplayIdColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    (showModuleColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    (showProductColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    orderedColumns.reduce((sum, descriptor) => {
      if (descriptor.kind === "builtin") return sum + getRequirementColumnWidth(descriptor.entry.key);
      const field = descriptor.field;
      if (field.field_type !== "form" || !field.children.length) return sum + REQUIREMENT_GRID_COLUMN_WIDTH;
      return field.children.reduce(
        (acc, child) => acc + getSubformColumnDefaultWidth(child, REQUIREMENT_GRID_COLUMN_WIDTH),
        0
      );
    }, 0) +
    gutterWidth +
    (showIssuesColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    (showClarificationsColumn ? 104 : 0) +
    (showApprovalColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    actionColumnWidth;
  const defaultTitleColumnWidth = resolveRequirementTitleColumnWidth(containerWidth, defaultNonTitleWidth);

  const columnSnapshot = useMemo(() => {
    const snapshot: Record<string, number> = {};
    if (showDisplayIdColumn) snapshot.display_id = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (showTitleColumn) snapshot.title = defaultTitleColumnWidth;
    if (showModuleColumn) snapshot.module = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (showProductColumn) snapshot.product = REQUIREMENT_GRID_COLUMN_WIDTH;
    orderedColumns.forEach((descriptor) => {
      if (descriptor.kind === "builtin") {
        snapshot[descriptor.entry.key] = getRequirementColumnWidth(descriptor.entry.key);
        return;
      }
      const field = descriptor.field;
      if (field.field_type !== "form" || !field.children.length) {
        snapshot[field.id] = REQUIREMENT_GRID_COLUMN_WIDTH;
        return;
      }
      field.children.forEach((child) => {
        snapshot[child.id] = getSubformColumnDefaultWidth(child, REQUIREMENT_GRID_COLUMN_WIDTH);
      });
    });
    if (showIssuesColumn) snapshot.issues = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (showClarificationsColumn) snapshot.clarifications = 104;
    if (showApprovalColumn) snapshot.approval = REQUIREMENT_GRID_COLUMN_WIDTH;
    return snapshot;
  }, [
    defaultTitleColumnWidth,
    orderedColumns,
    showApprovalColumn,
    showClarificationsColumn,
    showDisplayIdColumn,
    showIssuesColumn,
    showModuleColumn,
    showProductColumn,
    showTitleColumn,
  ]);

  const displayIdWidth = showDisplayIdColumn ? getWidth("display_id", REQUIREMENT_GRID_COLUMN_WIDTH) : 0;
  const moduleWidth = showModuleColumn ? getWidth("module", REQUIREMENT_GRID_COLUMN_WIDTH) : 0;
  const titleColumnWidth = showTitleColumn ? getWidth("title", defaultTitleColumnWidth) : 0;
  const tableWidth =
    fallbackLeadingWidth +
    Object.entries(columnSnapshot).reduce((sum, [key, width]) => sum + getWidth(key, width), 0) +
    gutterWidth +
    actionColumnWidth;

  const leafColumns = useMemo<TPinningLeafColumn[]>(() => {
    if (!requirementType) return [];
    const cols: TPinningLeafColumn[] = [];
    if (showFallbackLeadingColumn) cols.push({ id: "fallback", width: fallbackLeadingWidth, pinnable: false });
    if (showDisplayIdColumn) {
      cols.push({ id: "display_id", label: t("requirements.identifier.column"), width: displayIdWidth });
    }
    if (showModuleColumn) {
      cols.push({ id: "module", label: t("requirement_modules.column"), width: moduleWidth });
    }
    if (showTitleColumn) {
      cols.push({
        id: "title",
        label: t(REQUIREMENT_BUILTIN_TITLE_COLUMN.labelKey),
        width: titleColumnWidth,
      });
    }
    if (showProductColumn) {
      cols.push({
        id: "product",
        label: t(COLUMN_LABEL_KEYS.product ?? ""),
        width: getWidth("product", REQUIREMENT_GRID_COLUMN_WIDTH),
      });
    }
    orderedColumns.forEach((descriptor) => {
      if (descriptor.kind === "builtin") {
        const entry = descriptor.entry;
        cols.push({
          id: entry.key,
          label: t(entry.column.labelKey),
          width: getWidth(entry.key, getRequirementColumnWidth(entry.key)),
        });
        return;
      }
      const field = descriptor.field;
      if (field.field_type !== "form" || !field.children.length) {
        cols.push({
          id: field.id,
          label: field.name,
          width: getWidth(field.id, REQUIREMENT_GRID_COLUMN_WIDTH),
        });
        return;
      }
      if (showActionGutter) {
        cols.push({ id: `${field.id}::row-number`, width: FORM_ROW_NUMBER_COLUMN_WIDTH, pinnable: false });
      }
      field.children.forEach((child) => {
        cols.push({
          id: child.id,
          label: `${field.name} / ${child.name}`,
          width: getWidth(child.id, getSubformColumnDefaultWidth(child, REQUIREMENT_GRID_COLUMN_WIDTH)),
        });
      });
    });
    if (showIssuesColumn) {
      cols.push({
        id: "issues",
        label: t(COLUMN_LABEL_KEYS.issues ?? ""),
        width: getWidth("issues", REQUIREMENT_GRID_COLUMN_WIDTH),
      });
    }
    if (showClarificationsColumn) {
      cols.push({
        id: "clarifications",
        label: t(COLUMN_LABEL_KEYS.clarifications ?? ""),
        width: getWidth("clarifications", 104),
      });
    }
    if (showApprovalColumn) {
      cols.push({
        id: "approval",
        label: t(COLUMN_LABEL_KEYS.approval ?? ""),
        width: getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH),
      });
    }
    if (showActionColumn) {
      cols.push({ id: "actions", width: actionColumnWidth, pinnable: false });
    }
    return cols;
  }, [
    actionColumnWidth,
    displayIdWidth,
    fallbackLeadingWidth,
    getWidth,
    moduleWidth,
    orderedColumns,
    requirementType,
    showActionColumn,
    showActionGutter,
    showApprovalColumn,
    showClarificationsColumn,
    showDisplayIdColumn,
    showFallbackLeadingColumn,
    showIssuesColumn,
    showModuleColumn,
    showProductColumn,
    showTitleColumn,
    t,
    titleColumnWidth,
  ]);

  const pinning = useRequirementColumnPinning({
    leafColumns,
    pinnedIds,
    onPinnedIdsChange,
    containerWidth,
  });

  return {
    visibleRootFields,
    formFields,
    orderedColumns,
    showDisplayIdColumn,
    showModuleColumn,
    showTitleColumn,
    showFallbackLeadingColumn,
    showProductColumn,
    showIssuesColumn,
    showClarificationsColumn,
    showApprovalColumn,
    leadingActionHost,
    selectHost,
    fallbackLeadingWidth,
    displayIdWidth,
    moduleWidth,
    titleColumnWidth,
    actionColumnWidth,
    tableWidth,
    showActionGutter,
    columnSnapshot,
    getWidth,
    startResize,
    pinning,
  };
};

export type TProjectRequirementTypeColumnLayout = ReturnType<typeof useProjectRequirementTypeColumnLayout>;
