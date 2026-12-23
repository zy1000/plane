import { useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { IUserLite, TCreateRiskPayload, TRisk, TRiskDetail, TUpdateRiskPayload } from "@plane/types";
import { ERiskStatus } from "@plane/types";
import { Loader } from "@plane/ui";
import { cn, renderFormattedPayloadDate } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { PageSearchInput } from "@/components/pages/list/search-input";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { FiltersToggle } from "@/components/rich-filters/filters-toggle";
import { PLAIN_TABLE, PLAIN_TH } from "@/components/review-tailorings/plain-table";
import { useRisks } from "@/hooks/store/use-risks";
import { useUser } from "@/hooks/store/user";
import { usePagedRecordNavigation } from "@/hooks/use-detail-record-navigation";
import { RiskService } from "@/services/risk.service";
import { RISK_I18N } from "./constants";
import { DeleteRiskModal } from "./delete-risk-modal";
import { RiskDrawer } from "./detail/risk-drawer";
import { RiskEmptyState, RiskNoMatch } from "./empty-state";
import { translateRiskError } from "./errors";
import { riskMatchesConditions } from "./filters/match-risk";
import { useRiskFilter } from "./filters/use-risk-filter";
import { useRiskFiltersConfig } from "./filters/use-risk-filters-config";
import { RISKS_HEADER_ACTIONS_ID } from "./header-slots";
import { useRiskPermissions } from "./permissions";
import { RiskFormModal } from "./risk-form-modal";
import { RiskRow } from "./risk-row";

const service = new RiskService();

type TFormState = { mode: "create" } | { mode: "edit"; risk: TRiskDetail } | null;

/** 名称列默认吃掉剩余宽度；手动拖宽后切换为像素宽并记在本地 */
const COLUMNS: { key: string; width?: number; minWidth?: number; className?: string; labelKey?: string }[] = [
  { key: "code", width: 128, minWidth: 80, className: "pl-6", labelKey: "code" },
  { key: "name", minWidth: 180, labelKey: "name" },
  { key: "status", width: 124, minWidth: 80, labelKey: "status" },
  { key: "category", width: 104, minWidth: 72, labelKey: "category" },
  { key: "level", width: 88, minWidth: 64, labelKey: "level" },
  { key: "owner", width: 136, minWidth: 88, labelKey: "owner" },
  { key: "proposer", width: 136, minWidth: 88, labelKey: "proposer" },
  { key: "proposed_date", width: 112, minWidth: 88, labelKey: "proposed_date" },
  { key: "planned_handle_date", width: 128, minWidth: 96, labelKey: "planned_handle_date" },
  { key: "actions", width: 56, minWidth: 48 },
];

const DEFAULT_RISK_WIDTHS: Record<string, number> = {
  code: 128,
  name: 280,
  status: 124,
  category: 104,
  level: 88,
  owner: 136,
  proposer: 136,
  proposed_date: 112,
  planned_handle_date: 128,
  actions: 56,
};

/**
 * 风险列表：一张普通表格，一行一条风险。搜索 / 筛选 / 新建 portal 进页头右侧的挂点，
 * 状态全留在这里；点行开详情抽屉，行尾 ⋯ 是编辑 / 删除。
 *
 * 列表一次全量拉，搜索（编号 / 名称）与富筛选都在前端匹配，按创建时间倒序。
 */
export const RiskList = observer(function RiskList({
  workspaceSlug,
  workspaceId,
  projectId,
}: {
  workspaceSlug: string;
  workspaceId: string;
  projectId: string;
}) {
  const { t } = useTranslation();
  const { data: currentUser } = useUser();
  const { canCreate, canEdit, canDelete } = useRiskPermissions(workspaceSlug, projectId);
  const { risks, isLoading, isMutating, error, refresh, createRisk, updateRisk, deleteRisk, applyRisk } = useRisks(
    workspaceSlug,
    projectId
  );

  const [search, setSearch] = useState("");
  const [form, setForm] = useState<TFormState>(null);
  const [toDelete, setToDelete] = useState<TRisk | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [openRiskId, setOpenRiskId] = useState<string | null>(null);
  const [actionsHost, setActionsHost] = useState<HTMLElement | null>(null);
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    DEFAULT_RISK_WIDTHS,
    `risks-column-widths:v1:${workspaceSlug}`
  );
  const nameLocked = hasWidth("name");
  const tableMinWidth = COLUMNS.reduce((sum, col) => sum + widthOf(col.key), 0);

  // 挂点在同一次提交里由页头渲染出来，layout effect 时 DOM 已就绪
  useLayoutEffect(() => {
    setActionsHost(document.getElementById(RISKS_HEADER_ACTIONS_ID));
  }, []);

  const filterConfigs = useRiskFiltersConfig({
    workspaceSlug,
    projectId,
    currentUser: currentUser as IUserLite | undefined,
  });
  const filter = useRiskFilter({ configs: filterConfigs, projectId });
  const conditions = filter.allConditionsForDisplay;

  const today = renderFormattedPayloadDate(new Date()) ?? "";
  const keyword = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      risks
        .filter(
          (risk) =>
            (!keyword || (risk.code ?? "").toLowerCase().includes(keyword) || risk.name.toLowerCase().includes(keyword)) &&
            riskMatchesConditions(risk, conditions, currentUser?.id)
        )
        .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [risks, keyword, conditions, currentUser?.id]
  );
  const trackingCount = risks.filter((risk) => risk.status === ERiskStatus.TRACKING).length;
  const convertedCount = risks.filter((risk) => risk.status === ERiskStatus.CONVERTED).length;

  const riskNavItems = useMemo(
    () =>
      visible.map((risk) => ({
        id: risk.id,
        identifier: risk.code ?? undefined,
        title: risk.name,
      })),
    [visible]
  );

  const drawerNav = usePagedRecordNavigation({
    items: riskNavItems,
    activeId: openRiskId,
    onSelect: (item) => setOpenRiskId(item.id),
  });

  const toastFailure = (requestError: unknown) =>
    setToast({
      type: TOAST_TYPE.ERROR,
      title: t(`${RISK_I18N}.form.failed`),
      message: translateRiskError(t, requestError),
    });

  // 成功才在这里弹 toast；失败让弹窗自己接住显示在页脚
  const handleCreate = async (payload: TCreateRiskPayload) => {
    const created = await createRisk(payload);
    setToast({ type: TOAST_TYPE.SUCCESS, title: t(`${RISK_I18N}.form.create_success`) });
    return created;
  };

  const handleUpdate = async (riskId: string, payload: TUpdateRiskPayload) => {
    const updated = await updateRisk(riskId, payload);
    setToast({ type: TOAST_TYPE.SUCCESS, title: t(`${RISK_I18N}.form.update_success`) });
    return updated;
  };

  /** 列表行只有摘要，编辑要先把三段富文本拉回来 */
  const handleOpenEdit = (risk: TRisk) => {
    service
      .retrieve(workspaceSlug, projectId, risk.id)
      .then((detail) => setForm({ mode: "edit", risk: detail }))
      .catch(toastFailure);
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setIsDeleting(true);
    try {
      await deleteRisk(toDelete.id);
      if (openRiskId === toDelete.id) setOpenRiskId(null);
      setToDelete(null);
      setToast({ type: TOAST_TYPE.SUCCESS, title: t(`${RISK_I18N}.form.delete_success`) });
    } catch (requestError) {
      toastFailure(requestError);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleClearAll = () => {
    setSearch("");
    void filter.clearFilters();
  };

  const headerActions = (
    <>
      <PageSearchInput searchQuery={search} updateSearchQuery={setSearch} placeholder={t(`${RISK_I18N}.header.search`)} />
      <FiltersToggle filter={filter} enableQuickAddFilter={false} />
      {canCreate && (
        <Button variant="primary" size="lg" onClick={() => setForm({ mode: "create" })}>
          {t(`${RISK_I18N}.header.create`)}
        </Button>
      )}
    </>
  );

  const renderBody = () => {
    if (isLoading) {
      return (
        <Loader className="space-y-3 p-6">
          <Loader.Item height="32px" />
          <Loader.Item height="180px" />
        </Loader>
      );
    }
    if (risks.length === 0) {
      return <RiskEmptyState canCreate={canCreate} onCreate={() => setForm({ mode: "create" })} />;
    }
    if (visible.length === 0) {
      return <RiskNoMatch onClear={handleClearAll} />;
    }
    return (
      <table className={cn(PLAIN_TABLE, "table-fixed")} style={{ minWidth: Math.max(1180, tableMinWidth) }}>
        <colgroup>
          {COLUMNS.map((column) => {
            if (column.key === "name" && !nameLocked) return <col key={column.key} />;
            if (column.key === "actions" && nameLocked) return <col key={column.key} />;
            return <col key={column.key} style={{ width: widthOf(column.key) }} />;
          })}
        </colgroup>
        <thead>
          <tr>
            {COLUMNS.map((column) => {
              const resizable = column.key !== "actions";
              return (
                <th
                  key={column.key}
                  data-col-key={column.key}
                  className={cn(PLAIN_TH, "sticky top-0 z-[2]", resizable && "group/header", column.className)}
                >
                  {column.labelKey ? t(`${RISK_I18N}.table.${column.labelKey}`) : null}
                  {resizable && (
                    <ColumnResizeHandle
                      minWidth={column.minWidth ?? 68}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth(column.key, w)}
                    />
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {visible.map((risk) => (
            <RiskRow
              key={risk.id}
              risk={risk}
              today={today}
              canEdit={canEdit}
              canDelete={canDelete}
              isActive={openRiskId === risk.id}
              onOpen={() => setOpenRiskId(risk.id)}
              onEdit={() => handleOpenEdit(risk)}
              onDelete={() => setToDelete(risk)}
            />
          ))}
        </tbody>
      </table>
    );
  };

  return (
    <div className="flex h-full flex-col">
      {actionsHost && createPortal(headerActions, actionsHost)}

      <FiltersRow
        filter={filter}
        summary={t(`${RISK_I18N}.summary.filtered`, { shown: visible.length, total: risks.length })}
      />

      {error && <p className="px-6 py-3 text-12 text-danger-primary">{error}</p>}

      <div className="min-h-0 flex-1 overflow-auto">{renderBody()}</div>

      {risks.length > 0 && (
        <div className="flex shrink-0 items-center gap-2 border-t border-subtle px-6 py-2.5 text-12 text-tertiary tabular-nums">
          <span>{t(`${RISK_I18N}.summary.total`, { count: risks.length })}</span>
          <span aria-hidden="true">·</span>
          <span>{t(`${RISK_I18N}.summary.tracking`, { count: trackingCount })}</span>
          <span aria-hidden="true">·</span>
          <span>{t(`${RISK_I18N}.summary.converted`, { count: convertedCount })}</span>
        </div>
      )}

      <RiskFormModal
        isOpen={Boolean(form)}
        form={form}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isSubmitting={isMutating}
        onClose={() => setForm(null)}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
      />

      <DeleteRiskModal
        isOpen={Boolean(toDelete)}
        risk={toDelete}
        isSubmitting={isDeleting}
        onClose={() => setToDelete(null)}
        onConfirm={handleDelete}
      />

      <RiskDrawer
        workspaceSlug={workspaceSlug}
        workspaceId={workspaceId}
        projectId={projectId}
        riskId={openRiskId}
        canEdit={canEdit}
        currentUserId={currentUser?.id}
        onClose={() => setOpenRiskId(null)}
        onUpdated={applyRisk}
        onDeleted={() => {
          setOpenRiskId(null);
          void refresh();
        }}
        recordNavigation={drawerNav}
      />
    </div>
  );
});
