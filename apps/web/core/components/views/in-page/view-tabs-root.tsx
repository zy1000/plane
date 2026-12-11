import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
import type { TViewScope } from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { useMember } from "@/hooks/store/use-member";
import { ManageViewsModal } from "./manage-views-modal";
import { getProjectLocalFilterLabels } from "./mode-view";
import { SaveViewModal } from "./save-view-modal";
import type { TInPageView, TSaveViewInput, TViewSnapshot, TViewSnapshotKey, TViewSummaryRow, TViewTabsParams } from "./types";
import { builtinTabId, useViewTabs } from "./use-view-tabs";
import { ViewKindIconContext } from "./view-tab-parts";
import { ViewTabsBar } from "./view-tabs-bar";
import type { TViewBuiltinTab } from "./view-tabs-bar";

type TViewTabsRootProps = TViewTabsParams & {
  /** 系统页签的名字，如「全部工作项」「全部项目」 */
  allLabel: string;
  /** 系统页签右侧的灰字计数 */
  allCount?: number;
  /** 当前分类下隐藏新建视图「+」（如产品集页签不建产品视图） */
  disableCreate?: boolean;
  /** 「存为新视图」弹窗里的摘要行 */
  getSummary?: (snapshot: TViewSnapshot) => TViewSummaryRow[];
  /** 页签栏最右侧的页面自有控件 */
  trailing?: ReactNode;
};

type TSaveModalState = { mode: "create"; initialName?: string } | { mode: "edit"; view: TInPageView } | null;

/** 「存到研发模式」提示里的页面名 */
const PAGE_LABELS: Record<TViewScope, string> = {
  issues: "工作项页",
  defects: "缺陷页",
  requirements: "需求页",
  projects: "项目列表",
  products: "产品列表",
};

const NAME_PLACEHOLDERS: Partial<Record<TViewScope, string>> = {
  projects: "例如：进行中项目",
  products: "例如：在研主线产品",
};

/** 视图记住的三部分各对应摘要里的哪一行 */
const SUMMARY_KIND_OF_PART: Record<TViewSnapshotKey, TViewSummaryRow["kind"]> = {
  rich_filters: "filters",
  display_filters: "layout",
  display_properties: "properties",
};

/**
 * 页内视图页签：页签栏 + 保存 / 编辑弹窗 + 管理面板 + 删除确认。
 * 页面只负责提供当前状态（current）和如何应用一个视图（apply）。
 */
export const ViewTabsRoot = observer(function ViewTabsRoot(props: TViewTabsRootProps) {
  const { allLabel, allCount, disableCreate = false, getSummary, trailing, ...params } = props;
  // store hooks
  const { getUserDetails } = useMember();
  const tabs = useViewTabs(params);
  // state
  const [saveModal, setSaveModal] = useState<TSaveModalState>(null);
  const [isManageOpen, setIsManageOpen] = useState(false);
  const [viewToDelete, setViewToDelete] = useState<TInPageView | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const getOwnerName = useCallback(
    (userId: string) => getUserDetails(userId)?.display_name ?? "",
    [getUserDetails]
  );

  // 不 memo：current 里是 MobX 对象，按 key 改时引用不变
  const summary = params.current && getSummary ? getSummary(params.current) : undefined;
  const changedKinds = new Set(tabs.changedParts.map((part) => SUMMARY_KIND_OF_PART[part]));
  const modeChanges = summary?.filter((row) => changedKinds.has(row.kind)) ?? [];
  const blockedFilterLabels = getProjectLocalFilterLabels(params.current?.rich_filters);

  const handleSaveSubmit = async (input: TSaveViewInput) => {
    if (!saveModal) return;
    if (saveModal.mode === "create") await tabs.createViewFromCurrent(input);
    else await tabs.updateViewMeta(saveModal.view, input);
  };

  const handleDelete = async () => {
    if (!viewToDelete) return;
    setIsDeleting(true);
    try {
      await tabs.removeView(viewToDelete);
      setViewToDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  // 分了类的页面：每类一个固定页签，视图前用所属分类的图标
  const kinds = params.kinds;
  const builtins: TViewBuiltinTab[] | undefined = kinds?.kinds.map((kind) => ({
    tabId: builtinTabId(kinds.kinds, kind.key),
    label: kind.label,
    count: kind.count,
    icon: kind.icon,
    disableMenu: kind.disableMenu,
    isActive: tabs.activeViewId === null && kind.key === kinds.current,
    onSelect: () => tabs.selectKind(kind.key),
  }));
  const getViewIcon = kinds
    ? (view: TInPageView) => kinds.kinds.find((kind) => kind.key === kinds.kindOf(view))?.icon
    : null;
  /** 管理面板里那一行「系统页签」的名字 */
  const builtinLabel = kinds ? kinds.kinds.filter((kind) => !kind.disableMenu).map((kind) => kind.label).join("、") || allLabel : allLabel;
  const canShareToMode = tabs.canShareToMode && !params.disableShareToMode;
  const canCreate = tabs.canCreate && !disableCreate;

  const publicScopeLabel = tabs.isWorkspaceLevel ? "工作区所有成员" : "项目所有成员";
  const shareLabel = tabs.isWorkspaceLevel ? "共享给工作区成员" : "共享给项目成员";
  const publicHint = tabs.isWorkspaceLevel ? "工作区成员可见" : "项目成员可见";
  const deletePublicNotice = tabs.isWorkspaceLevel
    ? "工作区里其他人的页签栏也会少掉它。"
    : "项目里其他人的页签栏也会少掉它。";

  const openCreate = () => setSaveModal({ mode: "create" });
  const openEdit = (view: TInPageView) => setSaveModal({ mode: "edit", view });
  /** 研发模式视图「另存为本项目视图」：先切到它，再按它现在的设置新建一个本项目视图 */
  const openSaveAsProjectView = (view: TInPageView) => {
    if (tabs.activeViewId !== view.id) tabs.selectView(view.id);
    setIsManageOpen(false);
    setSaveModal({ mode: "create", initialName: view.name });
  };

  return (
    <ViewKindIconContext.Provider value={getViewIcon}>
      <ViewTabsBar
        allLabel={allLabel}
        allCount={allCount}
        builtins={builtins}
        getViewIcon={getViewIcon ?? undefined}
        views={tabs.visibleViews}
        hiddenViews={tabs.hiddenViews}
        activeViewId={tabs.activeViewId}
        activeView={tabs.activeView}
        isDirty={tabs.isDirty}
        defaultViewId={tabs.defaultViewId}
        canCreate={canCreate}
        canPublish={tabs.canPublish}
        canSaveActive={!!tabs.activeView && tabs.canEditView(tabs.activeView)}
        shareLabel={shareLabel}
        publicHint={publicHint}
        canEditView={tabs.canEditView}
        canDeleteView={tabs.canDeleteView}
        isViewInBar={tabs.isViewInBar}
        getOwnerName={getOwnerName}
        onSelect={tabs.selectView}
        onCreate={openCreate}
        onSaveActive={() => void tabs.saveActiveView()}
        onDiscard={tabs.discardChanges}
        onRename={openEdit}
        onDuplicate={(view) => void tabs.duplicateView(view)}
        onToggleAccess={(view) => void tabs.toggleViewAccess(view)}
        onSetDefault={(viewId) => void tabs.setDefaultViewId(viewId)}
        onToggleInBar={(view, inBar) => void tabs.setViewInBar(view, inBar)}
        onDelete={setViewToDelete}
        onManage={() => setIsManageOpen(true)}
        modeName={tabs.mode.modeName}
        modeFollowingCount={tabs.mode.followingCount}
        modeChanges={modeChanges}
        canUpdateModeView={tabs.canUpdateModeView}
        onUpdateModeView={tabs.saveActiveView}
        onSaveAsProjectView={openSaveAsProjectView}
        viewsDisabled={tabs.isViewsFeatureOff}
        trailing={trailing}
      />

      <SaveViewModal
        isOpen={!!saveModal}
        mode={saveModal?.mode ?? "create"}
        initialName={saveModal?.mode === "edit" ? saveModal.view.name : (saveModal?.initialName ?? "")}
        initialAccess={saveModal?.mode === "edit" ? saveModal.view.access : undefined}
        initialIsDefault={saveModal?.mode === "edit" ? tabs.defaultViewId === saveModal.view.id : false}
        summary={summary}
        canPublish={tabs.canPublish}
        publicScopeLabel={publicScopeLabel}
        namePlaceholder={NAME_PLACEHOLDERS[params.scope]}
        modeOption={
          canShareToMode
            ? {
                name: tabs.mode.modeName,
                followingCount: tabs.mode.followingCount,
                pageLabel: PAGE_LABELS[params.scope],
              }
            : undefined
        }
        blockedFilterLabels={blockedFilterLabels}
        onClose={() => setSaveModal(null)}
        onSubmit={handleSaveSubmit}
      />

      <ManageViewsModal
        isOpen={isManageOpen}
        allLabel={builtinLabel}
        views={tabs.views}
        defaultViewId={tabs.defaultViewId}
        canCreate={canCreate}
        canPublish={tabs.canPublish}
        shareLabel={shareLabel}
        canEditView={tabs.canEditView}
        canDeleteView={tabs.canDeleteView}
        isViewInBar={tabs.isViewInBar}
        getOwnerName={getOwnerName}
        onClose={() => setIsManageOpen(false)}
        onReorder={(viewIds) => void tabs.setOrder(viewIds)}
        onToggleInBar={(view, inBar) => void tabs.setViewInBar(view, inBar)}
        onSetDefault={(viewId) => void tabs.setDefaultViewId(viewId)}
        onRename={openEdit}
        onDuplicate={(view) => void tabs.duplicateView(view)}
        onToggleAccess={(view) => void tabs.toggleViewAccess(view)}
        onDelete={setViewToDelete}
        onCreate={() => {
          setIsManageOpen(false);
          openCreate();
        }}
        modeName={tabs.mode.modeName}
        onSaveAsProjectView={openSaveAsProjectView}
      />

      <AlertModalCore
        isOpen={!!viewToDelete}
        handleClose={() => setViewToDelete(null)}
        handleSubmit={() => void handleDelete()}
        isSubmitting={isDeleting}
        title="删除视图"
        content={
          <>
            确定删除视图「<span className="font-semibold text-primary">{viewToDelete?.name}</span>」？
            {viewToDelete?.access === 1 ? deletePublicNotice : ""}
          </>
        }
        primaryButtonText={{ loading: "删除中", default: "删除" }}
        secondaryButtonText="取消"
      />
    </ViewKindIconContext.Provider>
  );
});
