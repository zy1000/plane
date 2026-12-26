import { useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { FolderKanban, PackageOpen } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { handleTableRowClick } from "@/helpers/table-interaction";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { Logo } from "@plane/propel/emoji-icon-picker";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type { TProductProject } from "@plane/types";
import { AlertModalCore, Breadcrumbs, CustomMenu, Header, Loader } from "@plane/ui";
import { cn, renderFormattedDate } from "@plane/utils";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { useProductProjects } from "@/hooks/store/use-product-projects";
import { useProject } from "@/hooks/store/use-project";
import { useProjectFilter } from "@/hooks/store/use-project-filter";
import { getCompletionRate, ProductProjectStatusBar } from "./product-project-status-bar";
import { ProductProjectsModal, type TProductProjectCandidate } from "./product-projects-modal";
import { useProductsContext } from "../context";
import { getProductProjectLinkManagePermissionKey, hasProductPermission } from "../permissions";

export const ProductProjectsPage = observer(function ProductProjectsPage() {
  const { t } = useTranslation();
  const { workspaceSlug, productId } = useParams();
  const navigate = useNavigate();
  const { products } = useProductsContext();
  const { joinedProjectIds, getProjectById, loader } = useProject();
  const { currentWorkspaceDisplayFilters } = useProjectFilter();
  const slug = workspaceSlug?.toString() ?? "";
  const product = products.find((item) => item.id === productId);
  const featureTitle = t("workspace_products.navigation.projects");
  const canManage = hasProductPermission(product, getProductProjectLinkManagePermissionKey(product));
  const { links, isLoading, isMutating, error, fetchProjects, updateProjects } = useProductProjects({
    workspaceSlug: slug || undefined,
    productId: productId?.toString(),
  });
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  // 产品概览空态的「关联项目」带 ?action=link 过来：有权限就直接打开弹窗，参数随即去掉
  const requestedAction = searchParams.get("action");
  useEffect(() => {
    if (requestedAction !== "link") return;
    if (canManage) setIsModalOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("action");
    setSearchParams(next, { replace: true });
  }, [requestedAction, canManage, searchParams, setSearchParams]);
  /** 行级解除关联的二次确认对象。确认框里展示项目名，避免解错行 */
  const [pendingUnlink, setPendingUnlink] = useState<TProductProject | null>(null);
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    {
      title: 300,
      rd_project_no: 192,
      requirement_count: 96,
      status_distribution: 224,
      completion: 96,
      linked_at: 160,
      actions: 48,
    },
    slug ? `product-projects-widths:v1:${slug}` : undefined
  );
  const titleLocked = hasWidth("title");
  const tableMinWidth =
    widthOf("title") +
    widthOf("rd_project_no") +
    widthOf("requirement_count") +
    widthOf("status_distribution") +
    widthOf("completion") +
    widthOf("linked_at") +
    (canManage ? widthOf("actions") : 0);

  const handleUnlinkConfirm = () => {
    if (!pendingUnlink) return;
    void (async () => {
      try {
        await updateProjects({ removed_projects: [pendingUnlink.project] });
        setPendingUnlink(null);
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("workspace_products.projects.toast_unlinked") });
      } catch (error) {
        const payload = error as { error?: string; code?: string } | null;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message:
            payload?.code === "PRODUCT_HAS_LINKED_REQUIREMENTS"
              ? t("workspace_products.projects.has_linked_requirements")
              : (payload?.error ?? t("error")),
        });
      }
    })();
  };

  const candidateProjects = useMemo<TProductProjectCandidate[]>(() => {
    const byId = new Map<string, TProductProjectCandidate>();
    for (const id of joinedProjectIds) {
      const item = getProjectById(id);
      if (!item || item.archived_at) continue;
      byId.set(item.id, {
        id: item.id,
        name: item.name,
        identifier: item.identifier,
        rd_project_no: item.rd_project_no,
        code: item.code,
        logo_props: item.logo_props,
        created_at: item.created_at,
      });
    }
    for (const link of links) {
      const detail = link.project_detail;
      if (!detail || byId.has(detail.id)) continue;
      const stored = getProjectById(detail.id);
      byId.set(detail.id, {
        id: detail.id,
        name: detail.name,
        identifier: detail.identifier,
        rd_project_no: detail.rd_project_no ?? stored?.rd_project_no,
        logo_props: detail.logo_props,
        created_at: stored?.created_at,
      });
    }
    // 与项目管理列表同一套排序：默认按创建时间倒序，跟着工作区 display filter 走
    const orderBy = currentWorkspaceDisplayFilters?.order_by?.toString() || "-created_at";
    const isDescending = orderBy.startsWith("-");
    const sortKey = (isDescending ? orderBy.slice(1) : orderBy).trim();
    const factor = isDescending ? -1 : 1;
    return [...byId.values()].sort((left, right) => {
      if (sortKey === "created_at") {
        return (
          factor *
          (new Date(left.created_at ?? 0).getTime() - new Date(right.created_at ?? 0).getTime())
        );
      }
      return factor * left.name.localeCompare(right.name);
    });
  }, [currentWorkspaceDisplayFilters?.order_by, getProjectById, joinedProjectIds, links]);

  return (
    <>
      <PageHead title={product ? `${featureTitle} - ${product.name}` : featureTitle} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={featureTitle}
                      icon={<FolderKanban className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                  isLast
                />
              </Breadcrumbs>
            </Header.LeftItem>
            {canManage && (
              <Header.RightItem>
                <Button variant="primary" size="lg" onClick={() => setIsModalOpen(true)}>
                  {t("workspace_products.projects.link")}
                </Button>
              </Header.RightItem>
            )}
          </Header>
        }
      />
      <ContentWrapper>
        <div className="h-full overflow-auto bg-surface-1">
          {isLoading ? (
            <div className="p-4">
              <Loader className="space-y-2">
                {Array.from({ length: 5 }, (_, index) => (
                  <Loader.Item key={index} height="44px" />
                ))}
              </Loader>
            </div>
          ) : error ? (
            <div className="grid h-full min-h-80 place-items-center px-6 py-16 text-center">
              <div className="max-w-md">
                <p className="text-13 font-medium text-primary">{t("workspace_products.projects.error_title")}</p>
                <p className="mt-1 text-12 text-secondary">{error}</p>
                <Button
                  className="mt-3"
                  variant="secondary"
                  onClick={() => void fetchProjects().catch(() => undefined)}
                >
                  {t("retry")}
                </Button>
              </div>
            </div>
          ) : !links.length ? (
            <div className="flex h-full min-h-80 items-center justify-center bg-surface-1 px-6 py-10">
              <div className="flex max-w-md flex-col items-center text-center">
                <div className="relative mb-5 grid size-20 place-items-center rounded-2xl border border-subtle bg-layer-1 shadow-xs">
                  <div className="absolute inset-2 rounded-xl border border-subtle bg-surface-1" />
                  <FolderKanban className="relative size-7 text-tertiary" strokeWidth={1.5} />
                  <PackageOpen className="absolute -right-1.5 -bottom-1.5 size-6 rounded-md border border-subtle bg-surface-1 p-1.5 text-placeholder" />
                </div>
                <h1 className="text-16 font-semibold text-primary">{t("workspace_products.projects.empty.title")}</h1>
                <p className="mt-2 text-13 leading-5 text-secondary">
                  {t("workspace_products.projects.empty.description")}
                </p>
                {canManage && (
                  <Button variant="primary" size="lg" className="mt-4" onClick={() => setIsModalOpen(true)}>
                    {t("workspace_products.projects.link")}
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <table
              className="w-full table-fixed border-collapse text-left"
              style={titleLocked ? { minWidth: tableMinWidth } : { minWidth: 920 }}
            >
              <colgroup>
                <col style={titleLocked ? { width: widthOf("title") } : undefined} />
                <col style={{ width: widthOf("rd_project_no") }} />
                <col style={{ width: widthOf("requirement_count") }} />
                <col style={{ width: widthOf("status_distribution") }} />
                <col style={{ width: widthOf("completion") }} />
                <col style={!canManage && titleLocked ? undefined : { width: widthOf("linked_at") }} />
                {canManage && <col style={titleLocked ? undefined : { width: widthOf("actions") }} />}
              </colgroup>
              <thead className="sticky top-0 z-[1] bg-layer-1">
                <tr className="border-b border-subtle text-11 font-medium text-secondary">
                  <th data-col-key="title" className="group/header relative px-5 py-2.5">
                    {t("workspace_products.projects.title")}
                    <ColumnResizeHandle minWidth={180} onResize={(w) => setWidth("title", w)} />
                  </th>
                  <th data-col-key="rd_project_no" className="group/header relative px-4 py-2.5">
                    {t("workspace_projects.fields.rd_project_no")}
                    <ColumnResizeHandle
                      minWidth={110}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("rd_project_no", w)}
                    />
                  </th>
                  <th data-col-key="requirement_count" className="group/header relative px-4 py-2.5">
                    {t("workspace_products.projects.requirement_count")}
                    <ColumnResizeHandle
                      minWidth={72}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("requirement_count", w)}
                    />
                  </th>
                  <th data-col-key="status_distribution" className="group/header relative px-4 py-2.5">
                    {t("workspace_products.projects.status_distribution")}
                    <ColumnResizeHandle
                      minWidth={140}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("status_distribution", w)}
                    />
                  </th>
                  <th data-col-key="completion" className="group/header relative px-4 py-2.5">
                    {t("workspace_products.projects.completion")}
                    <ColumnResizeHandle
                      minWidth={72}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("completion", w)}
                    />
                  </th>
                  <th
                    data-col-key="linked_at"
                    className={cn("px-4 py-2.5", canManage && "group/header relative")}
                  >
                    {t("workspace_products.projects.linked_at")}
                    {canManage && (
                      <ColumnResizeHandle
                        minWidth={100}
                        onResizeStart={lockPrecedingColumns}
                        onResize={(w) => setWidth("linked_at", w)}
                      />
                    )}
                  </th>
                  {canManage && (
                    <th className="px-4 py-2.5">
                      <span className="sr-only">{t("workspace_products.projects.unlink")}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {links.map((link) => {
                  const project = link.project_detail;
                  const projectReqHref = `/${slug}/projects/${link.project}/requirements`;
                  return (
                    <tr
                      key={link.id}
                      onClick={(event) =>
                        handleTableRowClick(event, () => navigate(projectReqHref), { href: projectReqHref })
                      }
                      className="group cursor-pointer border-b border-subtle hover:bg-layer-transparent-hover"
                    >
                      <td className="px-5 py-3">
                        {/* 整行点击落到项目需求页：从产品看过来，关心的是这个项目引了哪些需求 */}
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="grid size-4 shrink-0 place-items-center">
                            <Logo logo={project?.logo_props} size={14} />
                          </span>
                          <span className="truncate text-13 font-medium text-primary">
                            {project?.name ?? link.project}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-13 text-secondary">
                        <span className="block truncate" title={project?.rd_project_no ?? undefined}>
                          {project?.rd_project_no || "-"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-13 tabular-nums text-primary">
                        {link.requirement_count}
                      </td>
                      <td className="px-4 py-3">
                        <ProductProjectStatusBar
                          statusCounts={link.status_counts}
                          total={link.requirement_count}
                        />
                      </td>
                      <td className="px-4 py-3 text-13 tabular-nums text-secondary">
                        <Tooltip tooltipContent={t("workspace_products.projects.completion_hint")}>
                          <span>{getCompletionRate(link.status_counts, link.requirement_count)}%</span>
                        </Tooltip>
                      </td>
                      <td className="px-4 py-3 text-11 text-secondary">
                        {renderFormattedDate(link.created_at, "yyyy-MM-dd") ?? "-"}
                      </td>
                      {canManage && (
                        <td
                          data-row-click-ignore="true"
                          onClick={(event) => event.stopPropagation()}
                          className="cursor-default px-4 py-3"
                        >
                          <CustomMenu
                            placement="bottom-end"
                            closeOnSelect
                            ellipsis
                            ariaLabel={t("workspace_products.projects.unlink")}
                          >
                            <CustomMenu.MenuItem
                              onClick={() => setPendingUnlink(link)}
                              disabled={isMutating}
                              className="text-danger-primary"
                            >
                              {t("workspace_products.projects.unlink")}
                            </CustomMenu.MenuItem>
                          </CustomMenu>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </ContentWrapper>
      <AlertModalCore
        isOpen={pendingUnlink !== null}
        isSubmitting={isMutating}
        handleClose={() => setPendingUnlink(null)}
        handleSubmit={handleUnlinkConfirm}
        title={t("workspace_products.projects.unlink_confirm_title")}
        content={t("workspace_products.projects.unlink_confirm_description", {
          name: pendingUnlink?.project_detail?.name ?? pendingUnlink?.project ?? "",
        })}
        // AlertModalCore 的按钮默认是英文硬编码，本仓库其余调用点也都显式传
        primaryButtonText={{ default: t("workspace_products.projects.unlink"), loading: t("loading") }}
        secondaryButtonText={t("cancel")}
      />
      {canManage && (
        <ProductProjectsModal
          isOpen={isModalOpen}
          projects={candidateProjects}
          isProjectsLoading={loader === "init-loader"}
          links={links}
          currentCode={product?.code ?? ""}
          isProductSet={Boolean(product?.is_set)}
          isSubmitting={isMutating}
          handleClose={() => setIsModalOpen(false)}
          onSubmit={updateProjects}
        />
      )}
    </>
  );
});
