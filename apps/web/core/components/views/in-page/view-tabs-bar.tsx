import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Check, ChevronDown, Copy, Plus, SlidersHorizontal, Star } from "lucide-react";
import { Button } from "@plane/propel/button";
import { CustomMenu, Tooltip } from "@plane/ui";
import { cn } from "@plane/utils";
import { isModeView } from "./mode-view";
import { ModeViewUpdateButton } from "./mode-view-update-button";
import { MoreViewsPopover } from "./more-views-popover";
import type { TInPageView, TViewSummaryRow } from "./types";
import { DEFAULT_VIEW_ALL } from "./use-view-tab-preferences";
import {
  VIEW_MENU_ITEM_CLASS,
  VIEW_MENU_OPTIONS_CLASS,
  ViewActionsMenu,
  ViewMenuSeparator,
} from "./view-actions-menu";
import { getViewUnderlineTabClassName, ViewTabContent } from "./view-tab-parts";

/** 页签栏最前面的固定页签。没分类的页面只有「全部」一个；分了类的页面每类一个 */
export type TViewBuiltinTab = {
  /** 偏好里「默认视图」记的值（"all" / kind:<key>） */
  tabId: string;
  label: string;
  count?: number;
  icon?: ReactNode;
  isActive: boolean;
  /** 仅作切换目录的固定页签（如产品集），选中时不弹出「设为默认 / 管理视图」菜单 */
  disableMenu?: boolean;
  onSelect: () => void;
};

type TViewTabsBarProps = {
  allLabel: string;
  allCount?: number;
  /** 分了类的页面传：取代单个「全部」页签 */
  builtins?: TViewBuiltinTab[];
  /** 分了类的页面传：视图前用它所属分类的图标 */
  getViewIcon?: (view: TInPageView) => ReactNode;
  views: TInPageView[];
  hiddenViews: TInPageView[];
  activeViewId: string | null;
  activeView: TInPageView | null;
  isDirty: boolean;
  defaultViewId: string | null;
  canCreate: boolean;
  canPublish?: boolean;
  canSaveActive: boolean;
  shareLabel?: string;
  publicHint?: string;
  canEditView: (view: TInPageView) => boolean;
  canDeleteView: (view: TInPageView) => boolean;
  isViewInBar: (view: TInPageView) => boolean;
  getOwnerName: (userId: string) => string;
  onSelect: (viewId: string | null) => void;
  onCreate: () => void;
  onSaveActive: () => void;
  onDiscard: () => void;
  onRename: (view: TInPageView) => void;
  onDuplicate: (view: TInPageView) => void;
  onToggleAccess: (view: TInPageView) => void;
  onSetDefault: (viewId: string | null) => void;
  onToggleInBar: (view: TInPageView, inBar: boolean) => void;
  onDelete: (view: TInPageView) => void;
  onManage: () => void;
  /** 研发模式视图 */
  modeName: string;
  modeFollowingCount?: number;
  /** 当前研发模式视图改过的部分 */
  modeChanges: TViewSummaryRow[];
  canUpdateModeView: (view: TInPageView) => boolean;
  onUpdateModeView: () => Promise<void> | void;
  onSaveAsProjectView: (view: TInPageView) => void;
  /** 项目「视图」功能关着：只剩固定页签，固定页签不再点开「设为默认 / 管理视图」菜单 */
  viewsDisabled?: boolean;
  /** 栏最右侧的页面自有控件（如需求页的类型切换），排在「保存 / 放弃」之后 */
  trailing?: ReactNode;
};

/** 右侧「更多 / 新建」要占的宽度，量页签时先扣掉 */
const RESERVED_WIDTH = 150;
/** 页签之间的 gap-1 */
const TAB_GAP = 4;


type TSaveSplitButtonProps = {
  viewName: string;
  canCreate: boolean;
  onSave: () => void;
  onSaveAs: () => void;
};

/** 「保存视图 ▾」：主按钮存回当前视图，▾ 里还有另存为 */
const SaveSplitButton = ({ viewName, canCreate, onSave, onSaveAs }: TSaveSplitButtonProps) => (
  <div className="flex h-8 shrink-0 overflow-hidden rounded-md">
    <button
      type="button"
      onClick={onSave}
      className={cn(
        "bg-accent-primary px-4 text-13 font-semibold whitespace-nowrap text-on-color hover:bg-accent-primary-hover",
        !canCreate && "rounded-md"
      )}
    >
      保存视图
    </button>
    {canCreate && (
      <CustomMenu
        placement="bottom-end"
        customButton={<ChevronDown className="size-3.5" />}
        customButtonClassName="grid h-8 w-7.5 place-items-center border-l border-accent-subtle bg-accent-primary text-on-color hover:bg-accent-primary-hover"
        ariaLabel="更多保存方式"
        optionsClassName={VIEW_MENU_OPTIONS_CLASS}
        maxHeight="lg"
        closeOnSelect
      >
        <CustomMenu.MenuItem className={VIEW_MENU_ITEM_CLASS} onClick={onSave}>
          <Check className="size-4 shrink-0 text-tertiary" />
          <span className="truncate">保存到「{viewName}」</span>
        </CustomMenu.MenuItem>
        <CustomMenu.MenuItem className={VIEW_MENU_ITEM_CLASS} onClick={onSaveAs}>
          <Copy className="size-4 shrink-0 text-tertiary" />
          另存为新视图…
        </CustomMenu.MenuItem>
      </CustomMenu>
    )}
  </div>
);

export const ViewTabsBar = (props: TViewTabsBarProps) => {
  const {
    allLabel,
    allCount,
    builtins,
    getViewIcon,
    views,
    hiddenViews,
    activeViewId,
    activeView,
    isDirty,
    defaultViewId,
    canCreate,
    canPublish,
    canSaveActive,
    shareLabel,
    publicHint,
    canEditView,
    canDeleteView,
    isViewInBar,
    getOwnerName,
    onSelect,
    onCreate,
    onSaveActive,
    onDiscard,
    onRename,
    onDuplicate,
    onToggleAccess,
    onSetDefault,
    onToggleInBar,
    onDelete,
    onManage,
    modeName,
    modeFollowingCount,
    modeChanges,
    canUpdateModeView,
    onUpdateModeView,
    onSaveAsProjectView,
    viewsDisabled = false,
    trailing,
  } = props;
  // refs
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  // state
  const [visibleCount, setVisibleCount] = useState(views.length);
  // derived values
  const isAllActive = activeViewId === null;
  /** 固定页签：分了类的页面每类一个，否则就是「全部」 */
  const builtinTabs: TViewBuiltinTab[] = builtins ?? [
    { tabId: DEFAULT_VIEW_ALL, label: allLabel, count: allCount, isActive: isAllActive, onSelect: () => onSelect(null) },
  ];
  const builtinCount = builtinTabs.length;
  const builtinKey = builtinTabs.map((tab) => `${tab.tabId}:${tab.label}:${tab.count ?? ""}:${tab.isActive}`).join("|");
  const activeBarIndex = views.findIndex((view) => view.id === activeViewId);
  /** 当前视图收在「更多」里（不在页签栏的名单上），量宽行要多量它一份 */
  const activeOutsideBar = activeView && activeBarIndex === -1 ? activeView : null;

  // 量一遍全部页签的宽度，放不下的收进「更多」；当前视图不在露出的那段里时，在栏尾给它留一个临时页签的位置
  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;
    const compute = () => {
      const widths = Array.from(measure.children).map((element) => (element as HTMLElement).offsetWidth);
      const barWidths = widths.slice(builtinCount, builtinCount + views.length);
      const fit = (available: number) => {
        let used = 0;
        let count = 0;
        for (const width of barWidths) {
          if (used + width + TAB_GAP > available) break;
          used += width + TAB_GAP;
          count += 1;
        }
        return count;
      };
      const builtinWidth = widths.slice(0, builtinCount).reduce((sum, width) => sum + width + TAB_GAP, 0);
      // 多个固定页签时后面还有一条分隔线
      const base = container.clientWidth - builtinWidth - (builtinCount > 1 ? 9 : 0) - RESERVED_WIDTH;
      let count = fit(base);
      if (activeViewId && (activeBarIndex === -1 || activeBarIndex >= count)) {
        const activeWidth =
          (activeBarIndex === -1 ? (widths[builtinCount + views.length] ?? 0) : barWidths[activeBarIndex]) + TAB_GAP;
        count = fit(base - activeWidth);
      }
      setVisibleCount(count);
    };
    compute();
    const observer = new ResizeObserver(() => compute());
    observer.observe(container);
    return () => observer.disconnect();
  }, [views, builtinKey, builtinCount, activeViewId, activeBarIndex, activeOutsideBar, isDirty]);

  const { stripViews, extraView, overflowViews } = useMemo(() => {
    const strip = views.slice(0, visibleCount);
    const isActiveInStrip = strip.some((view) => view.id === activeViewId);
    return {
      stripViews: strip,
      // 从「更多」里选中的视图临时挂在栏尾，切走就收回去，栏里其他页签不动
      extraView: !isActiveInStrip && activeView ? activeView : null,
      overflowViews: views.slice(visibleCount).filter((view) => view.id !== activeViewId),
    };
  }, [views, visibleCount, activeViewId, activeView]);

  const moreViews = useMemo(
    () => [...overflowViews, ...hiddenViews.filter((view) => view.id !== activeViewId)],
    [overflowViews, hiddenViews, activeViewId]
  );

  /** 当前页签（没改动时）点开就是它的菜单 */
  const renderViewTab = (view: TInPageView) => {
    const isActive = view.id === activeViewId;
    if (isActive && !isDirty)
      return (
        <ViewActionsMenu
          key={view.id}
          view={view}
          ownerName={getOwnerName(view.owned_by)}
          isDefault={defaultViewId === view.id}
          isInBar={isViewInBar(view)}
          canEdit={canEditView(view)}
          canDelete={canDeleteView(view)}
          canCreate={canCreate}
          canPublish={canPublish}
          shareLabel={shareLabel}
          className="shrink-0"
          customButton={
            <ViewTabContent label={view.name} isModeView={isModeView(view)} icon={getViewIcon?.(view)} withChevron />
          }
          customButtonClassName={getViewUnderlineTabClassName(true)}
          onRename={onRename}
          onDuplicate={onDuplicate}
          onToggleAccess={onToggleAccess}
          onSetDefault={onSetDefault}
          onToggleInBar={onToggleInBar}
          onDelete={onDelete}
          onManage={onManage}
          modeName={modeName}
          onSaveAsProjectView={onSaveAsProjectView}
        />
      );
    return (
      <button
        key={view.id}
        type="button"
        onClick={() => onSelect(view.id)}
        className={getViewUnderlineTabClassName(isActive)}
      >
        <ViewTabContent
          label={view.name}
          isModeView={isModeView(view)}
          icon={getViewIcon?.(view)}
          isDirty={isActive && isDirty}
        />
      </button>
    );
  };

  /** 固定页签：当前的（没改动时）点开是小菜单，其余点了切过去 */
  const renderBuiltinTab = (tab: TViewBuiltinTab) => {
    const isDefault = defaultViewId === tab.tabId;
    if (tab.isActive && !isDirty && !viewsDisabled && !tab.disableMenu)
      return (
        <CustomMenu
          key={tab.tabId}
          className="shrink-0"
          customButton={<ViewTabContent label={tab.label} count={tab.count} icon={tab.icon} withChevron />}
          customButtonClassName={getViewUnderlineTabClassName(true)}
          placement="bottom-start"
          optionsClassName={VIEW_MENU_OPTIONS_CLASS}
          maxHeight="lg"
          closeOnSelect
        >
          <div className="px-2.5 pt-1.5 pb-2 text-14 font-semibold text-primary">{tab.label}</div>
          <ViewMenuSeparator />
          <CustomMenu.MenuItem className={VIEW_MENU_ITEM_CLASS} onClick={() => onSetDefault(isDefault ? null : tab.tabId)}>
            <Star className={cn("size-4 shrink-0", isDefault ? "fill-current text-warning-primary" : "text-tertiary")} />
            <span className="flex-1">{isDefault ? "我的默认视图" : "设为我的默认视图"}</span>
            {isDefault && <Check className="size-4 shrink-0 text-accent-primary" />}
          </CustomMenu.MenuItem>
          <CustomMenu.MenuItem className={VIEW_MENU_ITEM_CLASS} onClick={onManage}>
            <SlidersHorizontal className="size-4 shrink-0 text-tertiary" />
            管理全部视图…
          </CustomMenu.MenuItem>
        </CustomMenu>
      );
    return (
      <button
        key={tab.tabId}
        type="button"
        // 视图功能关着或无菜单固定页签时当前固定页签只是个标题，点它不清筛选
        onClick={(viewsDisabled || tab.disableMenu) && tab.isActive ? undefined : tab.onSelect}
        className={getViewUnderlineTabClassName(tab.isActive)}
      >
        <ViewTabContent label={tab.label} count={tab.count} icon={tab.icon} isDirty={tab.isActive && isDirty} />
      </button>
    );
  };

  /** 量宽行里的副本：样式与真页签一致（当前页签带 ▾ 或改动点） */
  const renderGhost = (key: string, label: string, isActive: boolean, isMode = false, count?: number, noMenu = false) => (
    <span key={key} className={getViewUnderlineTabClassName(isActive)}>
      <ViewTabContent
        label={label}
        count={count}
        isModeView={isMode}
        isDirty={isActive && isDirty}
        withChevron={isActive && !isDirty && !noMenu}
      />
    </span>
  );

  return (
    // 底线用 inset 阴影而不是 border：页签下划线要正好压在这条线上
    <div
      data-view-tabs
      className="relative flex h-12 shrink-0 items-center gap-2 bg-surface-1 pr-4 pl-2.5 shadow-[inset_0_-1px_0_var(--border-subtle)]"
    >
      {/* 隐藏的量宽行 */}
      <div
        ref={measureRef}
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 flex h-0 items-center gap-1 overflow-hidden opacity-0"
      >
        {builtinTabs.map((tab) =>
          renderGhost(`builtin-${tab.tabId}`, tab.label, tab.isActive, false, tab.count, tab.disableMenu)
        )}
        {views.map((view) => renderGhost(view.id, view.name, view.id === activeViewId, isModeView(view)))}
        {activeOutsideBar && renderGhost("extra", activeOutsideBar.name, true, isModeView(activeOutsideBar))}
      </div>

      <div ref={containerRef} data-view-tabs-strip className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
        {builtinTabs.map(renderBuiltinTab)}
        {/* 多个固定页签时，和后面的自建视图之间隔一条线 */}
        {builtinCount > 1 && stripViews.length > 0 && <span className="mx-1 h-4 w-px shrink-0 bg-layer-3" />}
        {stripViews.map(renderViewTab)}
        {extraView && (
          <>
            <span className="mx-1 h-4 w-px shrink-0 bg-layer-3" />
            {renderViewTab(extraView)}
          </>
        )}
        {moreViews.length > 0 && (
          <MoreViewsPopover
            views={moreViews}
            canCreate={canCreate}
            publicHint={publicHint}
            isViewInBar={isViewInBar}
            getOwnerName={getOwnerName}
            onSelect={onSelect}
            onToggleInBar={onToggleInBar}
            onManage={onManage}
            onCreate={onCreate}
          />
        )}
        {canCreate && (
          <Tooltip tooltipContent="新建视图">
            <button
              type="button"
              onClick={onCreate}
              className="ml-1 grid size-7 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
              aria-label="新建视图"
            >
              <Plus className="size-4" />
            </button>
          </Tooltip>
        )}
      </div>

      {isDirty && (
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden text-13 whitespace-nowrap text-warning-primary xl:inline">未保存的更改</span>
          <Button variant="ghost" size="lg" onClick={onDiscard}>
            放弃
          </Button>
          {activeView && isModeView(activeView) ? (
            // 研发模式视图：成员只能另存；研发模式维护人还能把改动更新到研发模式
            <>
              {canCreate && (
                <Button
                  variant={canUpdateModeView(activeView) ? "secondary" : "primary"}
                  size="lg"
                  onClick={onCreate}
                >
                  另存为新视图
                </Button>
              )}
              {canUpdateModeView(activeView) && (
                <ModeViewUpdateButton
                  viewName={activeView.name}
                  modeName={modeName}
                  followingCount={modeFollowingCount}
                  changes={modeChanges}
                  onConfirm={onUpdateModeView}
                />
              )}
            </>
          ) : activeView && canSaveActive ? (
            <SaveSplitButton
              viewName={activeView.name}
              canCreate={canCreate}
              onSave={onSaveActive}
              onSaveAs={onCreate}
            />
          ) : (
            canCreate && (
              <Button variant="primary" size="lg" onClick={onCreate}>
                {activeView ? "另存为新视图" : "存为新视图"}
              </Button>
            )
          )}
        </div>
      )}

      {trailing && <div className="flex shrink-0 items-center gap-2">{trailing}</div>}
    </div>
  );
};
