import { useCallback } from "react";
import { PROJECT_DISPLAY_PROPERTIES, PROJECT_ORDER_BY_OPTIONS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { getFilterPropertyLabels, getFilterSummaryRow } from "@/components/views/in-page";
import type { TInPageView, TViewSnapshot, TViewSummaryRow } from "@/components/views/in-page";
import { useProjectFilter } from "@/hooks/store/use-project-filter";
import type { TProjectRichFilter, TProjectViewSnapshotInput } from "@/store/project/project_filter.store";
import { parseOrderBy } from "../display/display-dropdown";
import { projectFiltersAdapter } from "../filters/adapter";

const MAX_LISTED_PROPERTIES = 4;

/**
 * 项目列表页内视图的快照与摘要桥接：
 * - 记住富筛选（rich_filters）、排序 / 布局 / 是否显示归档（display_filters）、显示列（display_properties）
 * - 切回「全部项目」时只清筛选并收起筛选条，显示设置不动（与工作项 / 缺陷 / 需求页一致）
 */
export const useProjectListViews = (
  workspaceSlug: string | undefined,
  filter: TProjectRichFilter | undefined
) => {
  const { t } = useTranslation();
  const { currentWorkspaceDisplayFilters, currentWorkspaceDisplayProperties, viewMode, applyViewSnapshot } =
    useProjectFilter();

  // filter.expression 与 store displayFilters 均为 MobX observable；消费组件是 observer，不 memo 防止读到旧快照
  const currentViewSnapshot: TViewSnapshot | undefined =
    workspaceSlug && filter
      ? {
          rich_filters: projectFiltersAdapter.toExternal(filter.expression) as unknown as TInPageView["rich_filters"],
          display_filters: {
            order_by: currentWorkspaceDisplayFilters?.order_by ?? "-created_at",
            show_archived_projects: Boolean(currentWorkspaceDisplayFilters?.show_archived_projects),
            layout: viewMode,
          } as unknown as TInPageView["display_filters"],
          display_properties: { ...currentWorkspaceDisplayProperties } as unknown as TInPageView["display_properties"],
        }
      : undefined;

  const apply = useCallback(
    (snapshot: TViewSnapshot | null) => {
      if (!workspaceSlug) return;
      applyViewSnapshot(workspaceSlug, snapshot as unknown as TProjectViewSnapshotInput | null);
    },
    [applyViewSnapshot, workspaceSlug]
  );

  const getSummary = useCallback(
    (snapshot: TViewSnapshot): TViewSummaryRow[] => {
      const displayFilters = (snapshot.display_filters ?? {}) as Record<string, unknown>;
      const layout = displayFilters.layout === "card" ? "卡片" : "列表";
      const { key: orderKey } = parseOrderBy(displayFilters.order_by as never);
      const orderOption = PROJECT_ORDER_BY_OPTIONS.find((item) => item.key === orderKey);
      const orderLabel = orderOption ? t(orderOption.i18n_label) : orderKey;
      const showArchived = displayFilters.show_archived_projects ? " · 含已归档" : "";

      const displayProps = (snapshot.display_properties ?? {}) as Record<string, boolean>;
      const enabledLabels = PROJECT_DISPLAY_PROPERTIES.filter((item) => displayProps[item.key]).map((item) =>
        t(item.i18n_label)
      );
      const listed = enabledLabels.slice(0, MAX_LISTED_PROPERTIES).join("、");
      const propertiesText =
        enabledLabels.length === 0
          ? "仅固定列"
          : enabledLabels.length > MAX_LISTED_PROPERTIES
            ? `${listed} 等 ${enabledLabels.length} 列`
            : listed;

      return [
        getFilterSummaryRow(snapshot.rich_filters, getFilterPropertyLabels(filter)),
        { kind: "layout", label: "视图", text: `${layout} · 按${orderLabel}排序${showArchived}` },
        { kind: "properties", label: "显示列", text: propertiesText },
      ];
    },
    [filter, t]
  );

  return { currentViewSnapshot, applyViewSnapshot: apply, getProjectViewSummary: getSummary };
};
