import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TAddReviewTailoringAxesPayload,
  TReviewTailoringItem,
  TReviewTailoringProduct,
  TReviewTailoringRow,
  TSubmitReviewTailoringPayload,
} from "@plane/types";
import { COLLECTION_OPERATOR, LOGICAL_OPERATOR } from "@plane/types";
import { AlertModalCore, Breadcrumbs, Loader } from "@plane/ui";
import { cn, copyUrlToClipboard } from "@plane/utils";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { reviewTailoringDetailPath, reviewTailoringsPath } from "@/components/reviews/routes";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { getParentCutIds, useReviewTailoringDetail } from "@/hooks/store/use-review-tailoring-detail";
import { useReviewTailoringFeed } from "@/hooks/store/use-review-tailoring-feed";
import { getTailoringError } from "@/hooks/store/use-review-tailorings";
import { useUser } from "@/hooks/store/user";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useAppRouter } from "@/hooks/use-app-router";
import { EditTailoringModal } from "../edit-tailoring-modal";
import { useReviewTailoringPermissions } from "../permissions";
import { AddAxesModal } from "./add-axes-modal";
import { ReviewTailoringApprovalModal } from "./approval-modal";
import { BulkReasonModal } from "./bulk-reason-modal";
import { DetailHeaderActions } from "./detail-header-actions";
import { DetailInfoRow } from "./detail-info-row";
import type { TDetailTab } from "./detail-tab-bar";
import { DetailTabBar, TabBarFilterButton, TabBarSearch, TabBarSelect } from "./detail-tab-bar";
import {
  REVIEW_TAILORING_DETAIL_ACTIONS_SLOT_ID,
  REVIEW_TAILORING_DETAIL_TITLE_SLOT_ID,
  useHeaderSlot,
} from "./header-slots";
import { MoveStageModal } from "./move-stage-modal";
import { buildDetailMatcher, filterMatrixGroups } from "./rich-filters/match-detail";
import { DETAIL_REASON_MISSING } from "./rich-filters/types";
import { useDetailFilter } from "./rich-filters/use-detail-filter";
import { SaveFooter } from "./save-footer";
import { SkippedMovesBanner } from "./skipped-moves-banner";
import { SubmitApprovalModal } from "./submit-approval-modal";
import { TailoringActivityTable } from "./tailoring-activity-table";
import { TailoringBulkBar } from "./tailoring-bulk-bar";
import { TailoringComments } from "./tailoring-comments";
import { buildItemRows, TailoringItemsTable } from "./tailoring-items-table";
import { TailoringMatrix } from "./tailoring-matrix";
import {
  buildMatrixGroups,
  getCellLockReason,
  getMoveBlockReason,
  getTailoringStats,
  rowKeyOf,
} from "./tailoring-matrix-model";
import type { TTimelineFilter } from "./tailoring-timeline-model";
import { countTimeline } from "./tailoring-timeline-model";
import { useCellSelection } from "./use-cell-selection";
import { useMatrixScroll } from "./use-matrix-scroll";

const I18N = "review_tailoring";

const EMPTY_ROWS: TReviewTailoringRow[] = [];
const EMPTY_PRODUCTS: TReviewTailoringProduct[] = [];

/** 轴为空时的引导：一句标题、一句说明、一个按钮。横轴纵轴共用 */
const AxisEmptyState = ({
  title,
  description,
  action,
  onAction,
}: {
  title: string;
  description: string;
  action?: string;
  onAction: () => void;
}) => (
  <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
    <p className="text-14 font-medium text-primary">{title}</p>
    <p className="max-w-sm text-13 text-tertiary">{description}</p>
    {action && (
      <Button variant="primary" size="xl" className="mt-2" onClick={onAction}>
        {action}
      </Button>
    )}
  </div>
);

/** 待确认移除的行或列，连带它会带走多少格、多少条原因 */
type TRemoveTarget = {
  /** reviews = 底部操作条一次移除勾中的几行 */
  kind: "review" | "product" | "reviews";
  ids: string[];
  name: string;
  cells: number;
  reasons: number;
  /** 这个评审节点横跨几个模式阶段。>1 时要额外说明「几个阶段的行都会移除」 */
  stages: number;
};

/**
 * 裁剪表详情：顶栏（面包屑里的表名 + 编辑 / ⋯ / 主按钮）→ 一行属性 → Tab → 表格 →
 *（勾了行）浮在底部的批量操作条 →（有改动）底部的保存行。
 *
 * 矩阵与明细读的是**同一份本地格子**，在哪边改都算同一批未保存改动 —— 两处各存一份
 * 会立刻出现「明细里填了原因，矩阵还标着缺原因」。
 */
export const ReviewTailoringDetailRoot = observer(function ReviewTailoringDetailRoot({
  workspaceSlug,
  projectId,
  tailoringId,
}: {
  workspaceSlug: string;
  projectId: string;
  tailoringId: string;
}) {
  const { t } = useTranslation();
  const router = useAppRouter();
  const { data: currentUser } = useUser();
  const { getWorkspaceBySlug } = useWorkspace();
  const { canManage } = useReviewTailoringPermissions(workspaceSlug, projectId);
  const store = useReviewTailoringDetail(workspaceSlug, projectId, tailoringId);
  const feed = useReviewTailoringFeed(workspaceSlug, projectId, tailoringId);
  const titleHost = useHeaderSlot(REVIEW_TAILORING_DETAIL_TITLE_SLOT_ID);
  const actionsHost = useHeaderSlot(REVIEW_TAILORING_DETAIL_ACTIONS_SLOT_ID);

  const [tab, setTab] = useState<TDetailTab>("matrix");
  const [isSubmitOpen, setIsSubmitOpen] = useState(false);
  const [isApprovalOpen, setIsApprovalOpen] = useState(false);
  const [isAddAxesOpen, setIsAddAxesOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  /** 勾了几行之后点「填写原因」开的那只弹窗 */
  const [isBulkReasonOpen, setIsBulkReasonOpen] = useState(false);
  const [toRemove, setToRemove] = useState<TRemoveTarget | null>(null);
  const [isCancelRevisionOpen, setIsCancelRevisionOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  /** 矩阵与明细共用的搜索词（编号 / 名称），与筛选行的条件叠加 */
  const [search, setSearch] = useState("");
  /** 变更历史的筛选：全部 / 状态 / 修改，挂在 Tab 条右上角 */
  const [timelineFilter, setTimelineFilter] = useState<TTimelineFilter>("all");
  /** 「移到阶段」弹窗要挪的格子，以及选区里被排除（汇总评审 / 已评审）的格数 */
  const [moveTarget, setMoveTarget] = useState<{ cells: TReviewTailoringItem[]; excluded: number } | null>(null);

  const { detail, items, isLoading, isMutating, isEditable, dirtyIds, error, errorCode } = store;
  const stats = useMemo(() => getTailoringStats(items), [items]);
  const allGroups = useMemo(() => buildMatrixGroups(detail?.rows ?? [], items), [detail?.rows, items]);
  /** 筛选行：阶段 / 类型 / 产品 / 结果 / 裁剪原因 / 评审状态，多选、多条件取交集，矩阵与明细共用 */
  const detailFilter = useDetailFilter({
    workspaceSlug,
    tailoringId,
    rows: detail?.rows ?? EMPTY_ROWS,
    items,
    products: detail?.products ?? EMPTY_PRODUCTS,
  });
  const conditions = detailFilter.allConditionsForDisplay;
  const matcher = useMemo(() => buildDetailMatcher(conditions, search), [conditions, search]);
  /** 明细 Tab 当前筛选下的行：表格、表头全选、底部操作条的「选择全部」算的都是它 */
  const itemRows = useMemo(
    () => buildItemRows(items, detail?.products ?? EMPTY_PRODUCTS, matcher),
    [items, detail?.products, matcher]
  );
  const selection = useCellSelection();
  /** 条件或搜索词一变，看得见的格子就变了：留着看不见的选中容易误改 */
  const filterKey = `${JSON.stringify(conditions.map((condition) => [condition.property, condition.operator, condition.value]))}:${search}`;
  const clearSelection = selection.clear;
  useEffect(() => {
    clearSelection();
  }, [filterKey, clearSelection]);
  /** 矩阵的横向滚动：首列投影、右缘渐隐、产品列翻页器共用 */
  const scroll = useMatrixScroll(`${tab}:${detail?.products.length ?? 0}:${allGroups.length}:${filterKey}`);

  const translateError = (requestError: unknown) => {
    const { message, code } = getTailoringError(requestError);
    return code ? t(`${I18N}.errors.${code}`, { defaultValue: message }) : message;
  };

  /** 所有动作共用一套 toast：成功一句、失败把领域错误码翻成中文 */
  const run = async (action: () => Promise<unknown>, successKey: string) => {
    try {
      await action();
      setToast({ type: TOAST_TYPE.SUCCESS, title: t(`${I18N}.toast.${successKey}`) });
      // 每个动作都会写一条活动，历史那一栏要跟着刷
      void feed.fetchFeed().catch(() => undefined);
      return true;
    } catch (requestError) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t(`${I18N}.toast.failed`),
        message: translateError(requestError),
      });
      return false;
    }
  };

  if (error && !detail) {
    if (errorCode === "FORBIDDEN") {
      return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
    }
    return (
      <div className="grid h-full place-items-center px-6 text-center">
        <div>
          <p className="text-14 font-medium text-primary">{t(`${I18N}.toast.failed`)}</p>
          <p className="mt-1 text-12 text-tertiary">{error}</p>
        </div>
      </div>
    );
  }

  if (isLoading || !detail) {
    return (
      <Loader className="space-y-3 p-6">
        <Loader.Item height="72px" />
        <Loader.Item height="40px" />
        <Loader.Item height="320px" />
      </Loader>
    );
  }

  /** 编辑权 = 有 manage 且表处在可编辑状态 */
  const editable = canManage && isEditable;
  /** 产品条件收列，其余条件筛行 */
  const visibleProducts = matcher.isActive
    ? detail.products.filter((product) => matcher.matchProduct(product.id))
    : detail.products;
  const groups = filterMatrixGroups(
    allGroups,
    matcher,
    visibleProducts.map((product) => product.id)
  );
  const hasMatrix = detail.rows.length > 0 && detail.products.length > 0;
  /** 选中的格子以当前数据为准：行列被移除后，残留的 id 自然不算 */
  const selectedCells =
    editable && (tab === "matrix" || tab === "items")
      ? items.filter((item) => selection.selectedIds.has(item.id))
      : [];
  /** 选中的行里真正能写原因的那批：保留项不留原因，自动跳过 */
  const selectedCut = selectedCells.filter((cell) => !cell.selected);
  /** 矩阵里勾的是行：选中的格子落在几行上 */
  const selectedRowCount = new Set(selectedCells.map((cell) => rowKeyOf(cell.stage_id, cell.template_id))).size;
  const selectedLabel =
    tab === "items"
      ? t(`${I18N}.items.selected_count`, { count: selectedCells.length })
      : t(`${I18N}.matrix.selected_rows`, { count: selectedRowCount });

  const handleToggle = (itemId: string, selected: boolean) => {
    const item = items.find((entry) => entry.id === itemId);
    if (!item) return;
    const lock = getCellLockReason(item, selected, store.parentCutIds);
    if (lock) {
      setToast({ type: TOAST_TYPE.ERROR, title: t(`${I18N}.matrix.${lock}`) });
      return;
    }
    store.setCell(itemId, { selected });
  };

  /**
   * 批量保留 / 裁剪选中的格子：已经是目标值的、锁住的格子跳过。
   * 应用完**不清选中** —— 裁剪之后通常紧接着对同一批「填写原因」，清掉就得重新勾一遍。
   */
  const handleSetCells = (cells: TReviewTailoringItem[], selected: boolean) => {
    // 「所属评审被裁」按改完之后算：评审和它的活动一起保留时，活动不该被当成锁住的跳过
    const targets = new Set(cells.map((cell) => cell.id));
    const parentCutAfter = getParentCutIds(
      items.map((item) => (targets.has(item.id) ? { ...item, selected } : item))
    );
    store.setCells(
      cells.filter((cell) => cell.selected !== selected && !getCellLockReason(cell, selected, parentCutAfter)).map((cell) => cell.id),
      selected
    );
  };

  /** 打开「移到阶段」：汇总评审与已评审的格子先排除，一格都挪不了就直接提示 */
  const openMove = (cells: TReviewTailoringItem[]) => {
    const movable = cells.filter((cell) => !getMoveBlockReason(cell));
    if (movable.length === 0) {
      setToast({ type: TOAST_TYPE.ERROR, title: t(`${I18N}.move_stage.nothing_movable`) });
      return;
    }
    setMoveTarget({ cells: movable, excluded: cells.length - movable.length });
  };
  /** 只挪一种活动、且它还挂在父评审下时，弹窗写「挪过去后脱离 X」 */
  const moveParentTitle = (() => {
    const templates = new Set(moveTarget?.cells.map((cell) => cell.template_id));
    const first = moveTarget?.cells[0];
    if (templates.size !== 1 || !first?.parent_template_id || first.origin_stage_id) return undefined;
    // 行名带着各自阶段的名字，父评审要在同一个阶段里找
    return detail.rows.find(
      (row) => row.template_id === first.parent_template_id && row.stage_id === first.stage_id
    )?.title;
  })();
  /** 选区里有评审活动才出「移到阶段」 */
  const canMoveSelection = selectedCells.some((cell) => getMoveBlockReason(cell) !== "move_not_activity");

  /** 换 Tab：看得见的那批变了就清掉选中 */
  const changeTab = (next: TDetailTab) => {
    setTab(next);
    selection.clear();
  };

  /** 移除前先数清楚会带走什么；生成过评审的行列服务端会拦，这里提前说 */
  const requestRemove = (
    target: { kind: "review" | "product"; id: string; name: string },
    predicate: (item: TReviewTailoringItem) => boolean
  ) => {
    const cells = items.filter(predicate);
    if (cells.some((cell) => cell.stage_review_id)) {
      setToast({ type: TOAST_TYPE.ERROR, title: t(`${I18N}.actions.remove_axis_in_use`, { name: target.name }) });
      return;
    }
    setToRemove({
      kind: target.kind,
      ids: [target.id],
      name: target.name,
      cells: cells.length,
      reasons: cells.filter((cell) => !cell.selected && cell.reason.trim()).length,
      // 纵轴是按节点加的，移除也按节点走：这个评审在几个阶段有行，就一起走几行
      stages: new Set((detail?.rows ?? []).filter((row) => row.template_id === target.id).map((row) => row.stage_id)).size,
    });
  };

  /**
   * 底部操作条的「移除」：纵轴按节点存，移除也按节点走 —— 勾中的行属于哪些节点，就移除哪些节点
   * （同一个节点在别的阶段的行会一起走）。只勾了一个节点时走单行那套确认文案。
   */
  const requestRemoveSelected = () => {
    const templateIds = [...new Set(selectedCells.map((cell) => cell.template_id))];
    if (templateIds.length === 0) return;
    if (templateIds.length === 1) {
      const [templateId] = templateIds;
      const [first] = selectedCells;
      // 行名带着各自阶段的名字，取勾中的那一行的
      const name =
        detail.rows.find((row) => row.template_id === templateId && row.stage_id === first.stage_id)?.title ??
        first.title;
      requestRemove({ kind: "review", id: templateId, name }, (item) => item.template_id === templateId);
      return;
    }
    const targets = new Set(templateIds);
    const cells = items.filter((item) => targets.has(item.template_id));
    if (cells.some((cell) => cell.stage_review_id)) {
      setToast({ type: TOAST_TYPE.ERROR, title: t(`${I18N}.actions.remove_rows_in_use`) });
      return;
    }
    setToRemove({
      kind: "reviews",
      ids: templateIds,
      name: "",
      cells: cells.length,
      reasons: cells.filter((cell) => !cell.selected && cell.reason.trim()).length,
      stages: 0,
    });
  };

  // copyUrlToClipboard 自己补域名，这里传不带前导斜杠的路径
  const detailPath = reviewTailoringDetailPath(workspaceSlug, projectId, tailoringId).slice(1);

  const tabs: { key: TDetailTab; label: string; count?: number }[] = [
    { key: "matrix", label: t(`${I18N}.matrix.title`) },
    { key: "items", label: t(`${I18N}.items.title`), count: items.length },
    { key: "activity", label: t(`${I18N}.activity.title`), count: feed.activities.length },
    { key: "comments", label: t(`${I18N}.comments.title`), count: feed.comments.length },
  ];

  /** 矩阵与明细共用的搜索 + 筛选入口 */
  const filterTools = (
    <>
      <TabBarSearch
        value={search}
        placeholder={t(`${I18N}.detail.search_placeholder`)}
        clearLabel={t("common.clear")}
        onChange={setSearch}
      />
      <TabBarFilterButton filter={detailFilter} label={t(`${I18N}.detail.filter_button`)} />
    </>
  );
  const isFilterableTab = (tab === "matrix" && hasMatrix) || (tab === "items" && items.length > 0);

  const itemsTools = tab === "items" && items.length > 0 && filterTools;

  /** 筛选行右侧的统计：矩阵数行（收了列再带上产品数），明细数条 */
  const shownRowCount = groups.reduce((total, group) => total + group.rows.length, 0);
  const totalRowCount = allGroups.reduce((total, group) => total + group.rows.length, 0);
  const filterSummary =
    tab === "items"
      ? t(`${I18N}.detail.filter_summary_items`, { shown: itemRows.length, total: items.length })
      : [
          t(`${I18N}.detail.filter_summary_rows`, { shown: shownRowCount, total: totalRowCount }),
          visibleProducts.length !== detail.products.length
            ? t(`${I18N}.detail.filter_summary_products`, {
                shown: visibleProducts.length,
                total: detail.products.length,
              })
            : "",
        ]
          .filter(Boolean)
          .join(" · ");

  const timelineCounts = countTimeline(feed.activities);
  const activityTools = tab === "activity" && feed.activities.length > 0 && (
    <TabBarSelect
      label={t(`${I18N}.activity.col_type`)}
      value={timelineFilter}
      options={[
        { key: "all" as const, label: t(`${I18N}.activity.filter_all`), count: timelineCounts.all },
        { key: "status" as const, label: t(`${I18N}.activity.filter_status`), count: timelineCounts.status },
        { key: "edits" as const, label: t(`${I18N}.activity.filter_edits`), count: timelineCounts.edits },
      ]}
      onChange={setTimelineFilter}
    />
  );

  const matrixTools = tab === "matrix" && (hasMatrix || editable) && (
    <>
      {hasMatrix && filterTools}
      {editable && (
        <Button variant="secondary" size="lg" onClick={() => setIsAddAxesOpen(true)}>
          {t("add")}
        </Button>
      )}
    </>
  );

  return (
    <div className="flex h-full flex-col">
      {titleHost &&
        createPortal(
          <>
            <Breadcrumbs.Separator />
            <Breadcrumbs.ItemWrapper type="text" isLast label={detail.title}>
              <Breadcrumbs.Label className="max-w-[320px]">{detail.title}</Breadcrumbs.Label>
            </Breadcrumbs.ItemWrapper>
          </>,
          titleHost
        )}
      {actionsHost &&
        createPortal(
          <DetailHeaderActions
            detail={detail}
            canManage={canManage}
            isMutating={isMutating}
            currentUserId={currentUser?.id}
            onEdit={() => setIsEditOpen(true)}
            onOpenApproval={() => setIsApprovalOpen(true)}
            onSubmit={() => setIsSubmitOpen(true)}
            onRevise={() => void run(() => store.revise(), "revising")}
            onCancelRevision={() => setIsCancelRevisionOpen(true)}
            onCopyLink={() =>
              void copyUrlToClipboard(detailPath).then(() =>
                setToast({ type: TOAST_TYPE.SUCCESS, title: t(`${I18N}.list.link_copied`) })
              )
            }
            onDelete={() => setIsDeleteOpen(true)}
          />,
          actionsHost
        )}

      <div className="shrink-0">
        <DetailInfoRow detail={detail} stats={stats} />
        <SkippedMovesBanner
          tailoringId={detail.id}
          revision={detail.revision}
          skipped={detail.last_skipped_moves ?? []}
          products={detail.products}
        />
      </div>

      <DetailTabBar tabs={tabs} active={tab} onChange={changeTab} tools={matrixTools || itemsTools || activityTools || undefined} />
      {isFilterableTab && <FiltersRow filter={detailFilter} summary={filterSummary} />}

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroll.ref}
          // 全局默认把滚动条藏了，这两个类才让它画出来 —— 产品多的时候横向滚动条是唯一的出路
          className={cn(
            "horizontal-scrollbar vertical-scrollbar scrollbar-lg h-full overflow-auto",
            // 批量操作条浮在底部，给最后几行留出不被它盖住的位置
            selectedCells.length > 0 && "pb-16"
          )}
        >
          {tab === "matrix" &&
            // 两个轴各自的空态：谁空先引导谁，纵轴优先 —— 没有评审的表连一行都画不出来
            (detail.rows.length === 0 ? (
              <AxisEmptyState
                title={t(`${I18N}.matrix.empty_reviews_title`)}
                description={t(`${I18N}.matrix.empty_reviews_description`)}
                action={editable ? t(`${I18N}.detail.add_axes`) : undefined}
                onAction={() => setIsAddAxesOpen(true)}
              />
            ) : detail.products.length === 0 ? (
              <AxisEmptyState
                title={t(`${I18N}.matrix.empty_products_title`)}
                description={t(`${I18N}.matrix.empty_products_description`)}
                action={editable ? t(`${I18N}.detail.add_axes`) : undefined}
                onAction={() => setIsAddAxesOpen(true)}
              />
            ) : (
              <TailoringMatrix
                groups={groups}
                allGroups={allGroups}
                items={items}
                products={visibleProducts}
                editable={editable}
                dirtyIds={dirtyIds}
                parentCutIds={store.parentCutIds}
                isScrolled={scroll.isScrolled}
                emptyMessage={groups.length === 0 ? t(`${I18N}.detail.filtered_empty`) : undefined}
                onToggle={handleToggle}
                selection={selection}
                onReasonChange={(itemId, reason) => store.setCell(itemId, { reason })}
                onMoveCells={openMove}
                onRemoveReview={(row) =>
                  requestRemove(
                    { kind: "review", id: row.templateId, name: row.title },
                    (item) => item.template_id === row.templateId
                  )
                }
                onRemoveProduct={(product: TReviewTailoringProduct) =>
                  requestRemove({ kind: "product", id: product.id, name: product.name }, (item) => item.product_id === product.id)
                }
                onSetColumn={handleSetCells}
              />
            ))}

          {/* 明细表和矩阵一样满宽铺开：外面不再套一层内边距，左右上都不留空档 */}
          {tab === "items" && (
            <TailoringItemsTable
              rows={itemRows}
              products={detail.products}
              editable={editable}
              dirtyIds={dirtyIds}
              parentCutIds={store.parentCutIds}
              selection={selection}
              onToggle={handleToggle}
              onReasonChange={(itemId, reason) => store.setCell(itemId, { reason })}
            />
          )}

          {tab === "activity" && (
            <TailoringActivityTable activities={feed.activities} products={detail.products} filter={timelineFilter} />
          )}

          {tab === "comments" && (
            <div className="px-6 pb-6">
              <TailoringComments
                comments={feed.comments}
                workspaceSlug={workspaceSlug}
                workspaceId={getWorkspaceBySlug(workspaceSlug)?.id ?? ""}
                projectId={projectId}
                isMutating={feed.isMutating}
                onCreate={feed.createComment}
                onDelete={feed.deleteComment}
              />
            </div>
          )}
        </div>

        {selectedCells.length > 0 && (
          <TailoringBulkBar
            count={selectedCells.length}
            selectedLabel={selectedLabel}
            cutCount={selectedCut.length}
            selectAllLabel={
              tab === "items" && selectedCells.length < itemRows.length
                ? t(`${I18N}.items.select_all_count`, { count: itemRows.length })
                : undefined
            }
            onSelectAll={() => selection.toggle(itemRows)}
            onClear={selection.clear}
            onKeep={() => handleSetCells(selectedCells, true)}
            onCut={() => handleSetCells(selectedCells, false)}
            onReason={() => setIsBulkReasonOpen(true)}
            onMove={canMoveSelection ? () => openMove(selectedCells) : undefined}
            onRemove={tab === "matrix" ? requestRemoveSelected : undefined}
          />
        )}
      </div>

      {editable && (
        <SaveFooter
          count={dirtyIds.size}
          isMutating={isMutating}
          onDiscard={store.resetCells}
          onSave={() => void run(() => store.saveCells(), "cells_saved")}
        />
      )}

      <EditTailoringModal
        isOpen={isEditOpen}
        target={detail}
        isSubmitting={isMutating}
        onClose={() => setIsEditOpen(false)}
        onSubmit={async (payload) => {
          const ok = await run(() => store.updateHeader(payload), "updated");
          if (ok) setIsEditOpen(false);
        }}
      />

      <SubmitApprovalModal
        isOpen={isSubmitOpen}
        isSubmitting={isMutating}
        projectId={projectId}
        title={detail.title}
        stats={stats}
        onClose={() => setIsSubmitOpen(false)}
        onFixMissing={() => {
          setIsSubmitOpen(false);
          setTab("matrix");
          // 待补原因可能散在别的阶段、别的产品：先放开所有条件，只留「裁剪原因 = 待补」
          setSearch("");
          if (detailFilter.canClearFilters) void detailFilter.clearFilters();
          detailFilter.addCondition(
            LOGICAL_OPERATOR.AND,
            { property: "reason", operator: COLLECTION_OPERATOR.IN, value: [DETAIL_REASON_MISSING] },
            false
          );
          detailFilter.toggleVisibility(true);
        }}
        onSubmit={async (payload: TSubmitReviewTailoringPayload) => {
          const ok = await run(() => store.submit(payload), "submitted");
          if (ok) setIsSubmitOpen(false);
        }}
      />

      <ReviewTailoringApprovalModal
        isOpen={isApprovalOpen}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        store={store}
        onClose={() => setIsApprovalOpen(false)}
        onDone={() => {
          setIsApprovalOpen(false);
          // 每个签批动作都会写一条活动，历史那一栏要跟着刷
          void feed.fetchFeed().catch(() => undefined);
        }}
      />

      <MoveStageModal
        isOpen={Boolean(moveTarget)}
        cells={moveTarget?.cells ?? []}
        excludedCount={moveTarget?.excluded ?? 0}
        items={items}
        stages={detail.mode_stages}
        products={detail.products}
        parentTitle={moveParentTitle}
        onClose={() => setMoveTarget(null)}
        onConfirm={(stage) => {
          store.moveCells(
            (moveTarget?.cells ?? []).map((cell) => cell.id),
            stage
          );
          selection.clear();
        }}
      />

      <BulkReasonModal
        isOpen={isBulkReasonOpen}
        selectedLabel={selectedLabel}
        selectedCount={selectedCells.length}
        cutCount={selectedCut.length}
        overwriteCount={selectedCut.filter((cell) => cell.reason.trim()).length}
        onApply={(reason) => {
          // 不清选中：填完原因可能还要对同一批接着改（换原因、移到阶段等）
          store.setReasonForMany(
            selectedCut.map((cell) => cell.id),
            reason
          );
        }}
        onClose={() => setIsBulkReasonOpen(false)}
      />

      {editable && isAddAxesOpen && (
        <AddAxesModal
          isOpen={isAddAxesOpen}
          isSubmitting={isMutating}
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          tailoringId={detail.id}
          tailoringKind={detail.tailoring_kind}
          existingRows={detail.rows}
          existingProducts={detail.products}
          onClose={() => setIsAddAxesOpen(false)}
          onSubmit={async (payload: TAddReviewTailoringAxesPayload) => {
            const ok = await run(() => store.addAxes(payload), "axes_added");
            if (ok) setIsAddAxesOpen(false);
          }}
        />
      )}

      <AlertModalCore
        isOpen={Boolean(toRemove)}
        handleClose={() => setToRemove(null)}
        handleSubmit={async () => {
          if (!toRemove) return;
          const ok = await run(async () => {
            // 每次移除的响应都是完整详情，逐个发、逐个替换本地状态
            for (const id of toRemove.ids) {
              await (toRemove.kind === "product" ? store.removeProduct(id) : store.removeReview(id));
            }
          }, "axis_removed");
          if (ok) {
            setToRemove(null);
            selection.clear();
          }
        }}
        isSubmitting={isMutating}
        title={
          toRemove?.kind === "reviews"
            ? t(`${I18N}.actions.remove_rows_title`, { count: toRemove.ids.length })
            : t(
                toRemove?.kind === "product"
                  ? `${I18N}.actions.remove_column_title`
                  : `${I18N}.actions.remove_row_title`,
                { name: toRemove?.name ?? "" }
              )
        }
        content={[
          t(`${I18N}.actions.remove_axis_detail`, {
            cells: toRemove?.cells ?? 0,
            reasons: toRemove?.reasons ?? 0,
          }),
          // 同一个评审在 o-1、o-2 下各有一行时，别让人以为只移除点中的那一行
          toRemove?.kind === "review" && (toRemove?.stages ?? 0) > 1
            ? t(`${I18N}.actions.remove_row_multi_stage`, { stages: toRemove?.stages ?? 0 })
            : "",
        ]
          .filter(Boolean)
          .join(" ")}
        primaryButtonText={{ loading: t("removing"), default: t("remove") }}
        secondaryButtonText={t("cancel")}
      />

      <AlertModalCore
        isOpen={isCancelRevisionOpen}
        handleClose={() => setIsCancelRevisionOpen(false)}
        handleSubmit={async () => {
          const ok = await run(() => store.cancelRevision(), "revision_cancelled");
          if (ok) setIsCancelRevisionOpen(false);
        }}
        isSubmitting={isMutating}
        title={t(`${I18N}.actions.cancel_revision_title`)}
        content={t(`${I18N}.actions.cancel_revision_content`)}
        primaryButtonText={{
          loading: t(`${I18N}.actions.cancel_revision_confirm`),
          default: t(`${I18N}.actions.cancel_revision_confirm`),
        }}
        secondaryButtonText={t("cancel")}
      />

      <AlertModalCore
        isOpen={isDeleteOpen}
        handleClose={() => setIsDeleteOpen(false)}
        handleSubmit={async () => {
          const ok = await run(() => store.deleteTailoring(), "deleted");
          if (!ok) return;
          setIsDeleteOpen(false);
          router.push(reviewTailoringsPath(workspaceSlug, projectId));
        }}
        isSubmitting={isMutating}
        title={t(`${I18N}.actions.delete_title`)}
        content={t(`${I18N}.actions.delete_content`)}
        primaryButtonText={{ loading: t("deleting"), default: t("delete") }}
        secondaryButtonText={t("cancel")}
      />
    </div>
  );
});
