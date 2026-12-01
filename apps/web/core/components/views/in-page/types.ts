import type { ReactNode } from "react";
import type { EViewAccess, IProjectView, TViewScope } from "@plane/types";

/** 一个视图记住的内容；需求页把列显隐塞进 display_properties */
export type TViewSnapshot = {
  rich_filters: IProjectView["rich_filters"];
  display_filters?: IProjectView["display_filters"];
  display_properties?: IProjectView["display_properties"];
};

export type TViewSnapshotKey = keyof TViewSnapshot;

export type TSaveViewInput = {
  name: string;
  access: EViewAccess;
  isDefault: boolean;
  /** 「谁能看到」选了「研发模式全部项目」 */
  shareToMode?: boolean;
};

export type TViewSummaryRow = {
  /** 决定行首图标；scope = 这个视图看的是哪一类数据（需求页的研发需求 / 客户需求） */
  kind: "filters" | "layout" | "properties" | "scope";
  label: string;
  text: string;
  /** 筛选行：用到的属性名 */
  chips?: string[];
};

/** 一页里并存的一类数据（需求页：研发需求 / 客户需求）。每类在页签栏里有一个固定页签，视图各属一类 */
export type TViewKind = {
  key: string;
  /** 固定页签的名字 */
  label: string;
  /** 这一类的图标：固定页签和属于这一类的视图前面都用它 */
  icon?: ReactNode;
};

export type TViewKindsParams = {
  /** 全部分类，顺序即固定页签的顺序。第一类沿用原来「全部」页签的存储值，老数据不用迁 */
  kinds: TViewKind[];
  /** 这个页面实例显示的是哪一类 */
  current: string;
  /** 视图属于哪一类（一般从它记住的显示设置里读） */
  kindOf: (view: IProjectView) => string;
  /**
   * 用户点了另一类的页签：页面换成那一类的内容。要应用哪个页签已经记下了，
   * 换上来的那个页面实例里的页签栏会接着把它应用上去。
   */
  onSwitch: (kind: string) => void;
  /** 地址里明确指定了分类（深链 / 刷新）：进页时不让默认视图、上次停留的页签把人带去另一类 */
  locked?: boolean;
};

export type TViewTabsParams = {
  workspaceSlug: string;
  projectId: string;
  scope: TViewScope;
  /** 页面当前的筛选 / 显示状态，用来判断「有没有未保存的更改」和保存 */
  current: TViewSnapshot | undefined;
  /** 把视图应用到页面；null = 回到「全部」（清空筛选，显示设置不动） */
  apply: (snapshot: TViewSnapshot | null) => void;
  /** 参与「是否已修改」比较的部分，默认三部分都比 */
  compareKeys?: TViewSnapshotKey[];
  /** 进页时是否把记住的页签应用到页面（筛选不持久化的页面要开） */
  applyOnMount?: boolean;
  /** 页面是否已经可以接受 apply（筛选实例已就绪） */
  ready?: boolean;
  /** 一页里并存几类数据时传：页签栏出每类一个固定页签，取代单个「全部」页签 */
  kinds?: TViewKindsParams;
  /** 这一类的视图不能存到研发模式（筛选里带本项目自己的东西，别的项目用不了） */
  disableShareToMode?: boolean;
};
