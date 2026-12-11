import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { ViewsIcon } from "@plane/propel/icons";
import { EIssueLayoutTypes } from "@plane/types";
import { cn } from "@plane/utils";
import { IssueLayoutIcon } from "@/components/issues/issue-layouts/layout-icon";
import { ModeViewBadge } from "./mode-view";
import type { TInPageView } from "./types";

const LAYOUTS = new Set<string>(Object.values(EIssueLayoutTypes));

/** 页签胶囊：选中浅蓝底，未选中只在悬停时有底色（项目列表快捷筛选在用） */
export const getViewTabClassName = (isActive: boolean) =>
  cn(
    "flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-13 whitespace-nowrap transition-colors focus-visible:outline-none",
    isActive
      ? "bg-accent-subtle font-semibold text-accent-primary"
      : "font-medium text-secondary hover:bg-layer-transparent-hover hover:text-primary"
  );

/** 视图页签：贴在栏底线上，选中是深色字 + 主色下划线，未选中只有次要色文字 */
export const getViewUnderlineTabClassName = (isActive: boolean) =>
  cn(
    "relative flex h-12 shrink-0 items-center gap-1.5 px-2.5 text-14 whitespace-nowrap transition-colors focus-visible:outline-none",
    "after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-t-sm",
    isActive
      ? "font-semibold text-primary after:bg-accent-primary"
      : "font-medium text-secondary hover:text-primary hover:after:bg-layer-3"
  );

/**
 * 一页里并存几类数据时（需求页 / 产品页），视图前的图标改用它所属分类的图标 —— 由 ViewTabsRoot 提供，
 * 「更多」浮层、管理面板里的列表不用各自传一遍。
 */
export const ViewKindIconContext = createContext<((view: TInPageView) => ReactNode) | null>(null);

/** 视图前的图标取它记住的布局；没有布局的（需求 / 项目 / 产品列表）用列表图标；分了类的页面用分类图标 */
export const ViewLayoutIcon = ({ view, className }: { view: TInPageView; className?: string }) => {
  const kindIcon = useContext(ViewKindIconContext)?.(view);
  const layout = view.display_filters?.layout;
  if (kindIcon)
    return <span className={cn("grid size-3.5 shrink-0 place-items-center [&>svg]:size-3.5", className)}>{kindIcon}</span>;
  return (
    <IssueLayoutIcon
      layout={layout && LAYOUTS.has(layout) ? layout : EIssueLayoutTypes.LIST}
      size={14}
      strokeWidth={2}
      className={cn("size-3.5 shrink-0", className)}
    />
  );
};

type TViewTabContentProps = {
  label: string;
  count?: number;
  isDirty?: boolean;
  withChevron?: boolean;
  /** 研发模式视图：名字后面带模式小方块 */
  isModeView?: boolean;
  /** 分了类的页面：用分类图标顶替「视图」图标 */
  icon?: ReactNode;
};

/** 名字前统一放「视图」图标（不按布局区分），颜色跟文字走 */
export const ViewTabContent = ({
  label,
  count,
  isDirty = false,
  withChevron = false,
  isModeView = false,
  icon,
}: TViewTabContentProps) => (
  <>
    {icon ? (
      <span className="grid size-3.5 shrink-0 place-items-center [&>svg]:size-3.5">{icon}</span>
    ) : (
      <ViewsIcon className="size-3.5 shrink-0" />
    )}
    <span className="max-w-[180px] truncate">{label}</span>
    {count !== undefined && <span className="text-12 font-normal text-tertiary tabular-nums">{count}</span>}
    {isModeView && <ModeViewBadge />}
    {isDirty && <span className="size-[7px] shrink-0 rounded-full bg-warning-primary" aria-label="有未保存的更改" />}
    {withChevron && <ChevronDown className="-ml-0.5 size-3.5 shrink-0 text-tertiary" />}
  </>
);
