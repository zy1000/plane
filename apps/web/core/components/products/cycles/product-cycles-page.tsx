import { useMemo } from "react";
import { observer } from "mobx-react";
import { Circle, Search } from "lucide-react";
import { useParams } from "react-router";
import { CYCLE_STATUS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { CycleIcon } from "@plane/propel/icons";
import { Breadcrumbs, CustomSelect, Header, Loader } from "@plane/ui";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { ReleaseGroupSidebar, type TReleaseSidebarGroup } from "@/components/releases/list/release-group-sidebar";
import { useProductCycles } from "@/hooks/store/use-product-cycles";
import { useProductsContext } from "../context";
import { ProductCycleRow } from "./product-cycle-row";
import { useProductCycleFilters } from "./use-product-cycle-filters";

/** 产品「迭代」页签：关联了本产品的迭代，跨项目只读。结构与「发布」页签一致。 */
export const ProductCyclesPage = observer(function ProductCyclesPage() {
  const { t } = useTranslation();
  const { workspaceSlug, productId } = useParams();
  const { products } = useProductsContext();
  const slug = workspaceSlug?.toString() ?? "";
  const product = products.find((item) => item.id === productId);
  const featureTitle = t("workspace_products.navigation.cycles");
  const { data, isLoading, error, fetchCycles } = useProductCycles({
    workspaceSlug: slug || undefined,
    productId: productId?.toString(),
  });
  const {
    statusFilter,
    setStatusFilter,
    projectFilter,
    setProjectFilter,
    searchQuery,
    setSearchQuery,
    projectOptions,
    statusCounts,
    filteredCycles,
  } = useProductCycleFilters(data.cycles);
  const hasCycleList = !isLoading && !error && data.cycles.length > 0;
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    { title: 280, project: 220, status: 100, owner: 130, date_range: 200, test_handoff_date: 120 },
    slug ? `product-cycles-widths:v1:${slug}` : undefined
  );
  const titleLocked = hasWidth("title");
  const tableMinWidth =
    widthOf("title") +
    widthOf("project") +
    widthOf("status") +
    widthOf("owner") +
    widthOf("date_range") +
    widthOf("test_handoff_date");

  const selectedProjectName = projectFilter
    ? (projectOptions.find((option) => option.id === projectFilter)?.name ?? projectFilter)
    : t("workspace_products.cycles.filter_all_projects");

  const statusGroups = useMemo<TReleaseSidebarGroup[]>(
    () => [
      {
        id: "all",
        name: t("workspace_products.cycles.filter_all"),
        count: statusCounts.all ?? 0,
        icon: <Circle className="size-4 text-tertiary" strokeWidth={2} />,
      },
      ...CYCLE_STATUS.map((status) => ({
        id: status.value,
        name: t(status.i18n_title),
        count: statusCounts[status.value] ?? 0,
        icon: <Circle className="size-4" strokeWidth={2} style={{ color: status.color }} />,
      })),
    ],
    [statusCounts, t]
  );

  const filterControls = (
    <div className="flex flex-wrap items-center justify-end gap-3">
      <CustomSelect
        value={projectFilter}
        onChange={(value: string | null) => setProjectFilter(value)}
        buttonClassName="h-8 !border-subtle bg-surface-1 py-0"
        label={<span className="text-12 text-primary">{selectedProjectName}</span>}
      >
        <CustomSelect.Option value={null}>{t("workspace_products.cycles.filter_all_projects")}</CustomSelect.Option>
        {projectOptions.map((option) => (
          <CustomSelect.Option key={option.id} value={option.id}>
            {option.name}
          </CustomSelect.Option>
        ))}
      </CustomSelect>
      <label className="relative block w-40 sm:w-52">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-placeholder" />
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={t("workspace_products.cycles.search_placeholder")}
          className="focus:border-accent-primary h-8 w-full rounded-md border border-subtle bg-surface-1 pr-2 pl-8 text-12 text-primary outline-none placeholder:text-placeholder"
        />
      </label>
    </div>
  );

  const renderEmpty = (title: string, description?: string) => (
    <div className="grid h-full min-h-80 place-items-center bg-surface-1 px-6 py-16 text-center">
      <div className="max-w-md">
        <p className="text-13 font-medium text-primary">{title}</p>
        {description && <p className="mt-1 text-12 leading-5 text-secondary">{description}</p>}
      </div>
    </div>
  );

  return (
    <>
      <PageHead title={product ? `${featureTitle} - ${product.name}` : featureTitle} />
      <AppHeader
        rowClassName={hasCycleList ? "h-auto min-h-11 py-1.5" : undefined}
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink label={featureTitle} icon={<CycleIcon className="size-4 text-tertiary" />} isLast />
                  }
                  isLast
                />
              </Breadcrumbs>
            </Header.LeftItem>
            {hasCycleList && <Header.RightItem className="max-w-full shrink-0">{filterControls}</Header.RightItem>}
          </Header>
        }
      />
      <ContentWrapper className="overflow-hidden">
        {isLoading ? (
          <div className="h-full overflow-auto bg-surface-1 p-4">
            <Loader className="space-y-2">
              {Array.from({ length: 5 }, (_, index) => (
                <Loader.Item key={index} height="44px" />
              ))}
            </Loader>
          </div>
        ) : error ? (
          <div className="grid h-full min-h-80 place-items-center bg-surface-1 px-6 py-16 text-center">
            <div className="max-w-md">
              <p className="text-13 font-medium text-primary">{t("workspace_products.cycles.error_title")}</p>
              <p className="mt-1 text-12 text-secondary">{error}</p>
              <Button className="mt-3" variant="secondary" onClick={() => void fetchCycles().catch(() => undefined)}>
                {t("retry")}
              </Button>
            </div>
          </div>
        ) : data.linked_project_count === 0 && !data.cycles.length ? (
          renderEmpty(
            t("workspace_products.cycles.empty.no_projects.title"),
            t("workspace_products.cycles.empty.no_projects.description")
          )
        ) : !data.cycles.length ? (
          renderEmpty(
            t("workspace_products.cycles.empty.no_cycles.title"),
            t("workspace_products.cycles.empty.no_cycles.description")
          )
        ) : (
          <div className="relative flex size-full overflow-hidden bg-surface-2">
            <ReleaseGroupSidebar
              groups={statusGroups}
              groupBy="status"
              selectedGroupId={statusFilter}
              onSelectGroup={(groupId) => setStatusFilter(groupId as typeof statusFilter)}
            />
            <div className="vertical-scrollbar scrollbar-lg h-full min-w-0 flex-1 overflow-auto bg-surface-1">
              {!filteredCycles.length ? (
                <div className="grid h-full min-h-80 place-items-center px-6 py-16 text-center">
                  <p className="text-12 text-secondary">{t("workspace_products.cycles.empty.no_match")}</p>
                </div>
              ) : (
                <table
                  className="w-full table-fixed border-collapse text-left"
                  style={titleLocked ? { minWidth: tableMinWidth } : { minWidth: 860 }}
                >
                  <colgroup>
                    <col style={titleLocked ? { width: widthOf("title") } : undefined} />
                    <col style={hasWidth("project") ? { width: widthOf("project") } : { width: "22%" }} />
                    <col style={{ width: widthOf("status") }} />
                    <col style={{ width: widthOf("owner") }} />
                    <col style={{ width: widthOf("date_range") }} />
                    <col style={titleLocked ? undefined : { width: widthOf("test_handoff_date") }} />
                  </colgroup>
                  <thead className="sticky top-0 z-[1] bg-layer-1">
                    <tr className="border-b border-subtle text-11 font-medium text-secondary">
                      <th data-col-key="title" className="group/header relative px-5 py-2.5">
                        {t("workspace_products.cycles.title")}
                        <ColumnResizeHandle minWidth={180} onResize={(w) => setWidth("title", w)} />
                      </th>
                      <th data-col-key="project" className="group/header relative px-4 py-2.5">
                        {t("workspace_products.cycles.project")}
                        <ColumnResizeHandle
                          minWidth={120}
                          onResizeStart={lockPrecedingColumns}
                          onResize={(w) => setWidth("project", w)}
                        />
                      </th>
                      <th data-col-key="status" className="group/header relative px-4 py-2.5">
                        {t("workspace_products.cycles.status")}
                        <ColumnResizeHandle
                          minWidth={76}
                          onResizeStart={lockPrecedingColumns}
                          onResize={(w) => setWidth("status", w)}
                        />
                      </th>
                      <th data-col-key="owner" className="group/header relative px-4 py-2.5">
                        {t("workspace_products.cycles.owner")}
                        <ColumnResizeHandle
                          minWidth={88}
                          onResizeStart={lockPrecedingColumns}
                          onResize={(w) => setWidth("owner", w)}
                        />
                      </th>
                      <th data-col-key="date_range" className="group/header relative px-4 py-2.5">
                        {t("workspace_products.cycles.date_range")}
                        <ColumnResizeHandle
                          minWidth={120}
                          onResizeStart={lockPrecedingColumns}
                          onResize={(w) => setWidth("date_range", w)}
                        />
                      </th>
                      <th className="px-4 py-2.5">{t("workspace_products.cycles.test_handoff_date")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCycles.map((cycle) => (
                      <ProductCycleRow key={cycle.id} cycle={cycle} workspaceSlug={slug} />
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </ContentWrapper>
    </>
  );
});
