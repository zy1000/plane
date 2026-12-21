/**
 * 项目需求页（/:ws/projects/:pid/requirements）的外壳：研发需求、客户需求两类内容二选一。
 *
 * 分类不是一个单独的开关，而是落在视图页签里 —— 两类各有一个固定页签，自建视图各属一类；
 * 点哪个页签就显示哪一类。两类的筛选、列、左栏、操作都不一样，所以是两个页面组件整块替换，
 * 各自渲染页签栏（同一份视图清单），换分类时要应用哪个页签由页签栏自己交接。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams, useSearchParams } from "react-router";
import {
  PROJECT_CUSTOMER_REQUIREMENT_VIEW_PERMISSION_KEY,
  PROJECT_REQUIREMENT_LINK_VIEW_PERMISSION_KEY,
} from "@plane/constants";
import { CustomerRequirementsPage } from "@/components/customer-requirements";
import { ProjectRequirementClarificationsPage } from "@/components/requirement-clarifications";
import type { TViewKindsParams } from "@/components/views/in-page";
import { useUserPermissions } from "@/hooks/store/user";
import { ProjectRequirementsPage } from "./project-requirements-page";
import {
  REQUIREMENT_KIND_PARAM,
  REQUIREMENT_VIEW_KINDS,
  getRequirementViewKind,
  type TRequirementKind,
} from "./requirement-view-kinds";

const getStorageKey = (projectId: string) => `plane:requirements-kind:${projectId}`;

const readStoredKind = (projectId: string | undefined): TRequirementKind => {
  if (!projectId || typeof window === "undefined") return "dev";
  try {
    const stored = window.localStorage.getItem(getStorageKey(projectId));
    if (stored === "customer") return "customer";
    if (stored === "clarification") return "clarification";
    return "dev";
  } catch {
    return "dev";
  }
};

const writeStoredKind = (projectId: string | undefined, kind: TRequirementKind) => {
  if (!projectId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getStorageKey(projectId), kind);
  } catch {
    // 写不进去只影响下次进页先显示哪一类
  }
};

export const ProjectRequirementsRoot = observer(function ProjectRequirementsRoot() {
  const { workspaceSlug, projectId } = useParams();
  const slug = workspaceSlug?.toString() ?? "";
  const project = projectId?.toString();
  const [searchParams, setSearchParams] = useSearchParams();
  const { allowProjectPermissionKeys, workspaceUserInfo } = useUserPermissions();

  const canViewDev = allowProjectPermissionKeys([PROJECT_REQUIREMENT_LINK_VIEW_PERMISSION_KEY], slug, project ?? "");
  const canViewCustomer = allowProjectPermissionKeys(
    [PROJECT_CUSTOMER_REQUIREMENT_VIEW_PERMISSION_KEY],
    slug,
    project ?? ""
  );

  /** 地址上写的是哪一类：带 ?kind=customer / ?kind=clarification；无研发需求查看权但有客户需求查看权则默认落客户需求 */
  const hasExplicitKind = searchParams.has(REQUIREMENT_KIND_PARAM);
  const rawUrlKind = searchParams.get(REQUIREMENT_KIND_PARAM);
  const urlKind: TRequirementKind =
    rawUrlKind === "customer"
      ? "customer"
      : rawUrlKind === "clarification"
        ? "clarification"
        : !hasExplicitKind && workspaceUserInfo && !canViewDev && canViewCustomer
          ? "customer"
          : "dev";

  /**
   * 带着参数进来（深链 / 刷新）就以地址为准：不让默认视图把人带去另一类。
   * ?view= 例外 —— 它本来就是「打开这个视图」，视图属于哪一类就去哪一类。
   */
  const [hasInitialParams] = useState(() => Array.from(searchParams.keys()).some((key) => key !== "view"));
  /**
   * 没带参数进来、上次停在客户需求或需求澄清：先按上次的分类显示，同时把分类补到地址上。
   * 地址补好之前靠它撑着；补好后清掉，之后显示哪一类只看地址。
   */
  const [bootKind, setBootKind] = useState<TRequirementKind | null>(() => {
    if (hasInitialParams) return null;
    const stored = readStoredKind(project);
    return stored === "customer" || stored === "clarification" ? stored : null;
  });
  /**
   * 显示哪一类只认地址：在客户需求页点了一个研发需求的链接、浏览器前进后退，页面都跟着走。
   * 用户点页签换分类也是先改地址（handleSwitch），再由这里跟过去。
   */
  const kind: TRequirementKind = bootKind ?? urlKind;

  useEffect(() => {
    if (!bootKind) return;
    if (urlKind === bootKind) {
      setBootKind(null);
      return;
    }
    const next = new URLSearchParams(searchParams);
    next.set(REQUIREMENT_KIND_PARAM, bootKind);
    setSearchParams(next, { replace: true });
  }, [bootKind, searchParams, setSearchParams, urlKind]);

  // 记住上次停在哪一类：下次不带参数进来先显示它
  useEffect(() => writeStoredKind(project, kind), [kind, project]);

  /**
   * 进页之后换过分类（不管是点页签还是外面导航来的）：换上来的页签栏不再让默认视图把人带走。
   * 点页签换分类时要停的页签是页签栏自己交接的，优先级本来就最高，锁不锁对它没影响。
   */
  const initialKindRef = useRef(kind);
  const [hasSwitched, setHasSwitched] = useState(false);
  useEffect(() => {
    if (kind !== initialKindRef.current) setHasSwitched(true);
  }, [kind]);
  const isKindLocked = hasInitialParams || hasSwitched || kind !== initialKindRef.current;

  const handleSwitch = useCallback(
    (next: string) => {
      // 另一类的筛选、抽屉、模块参数都不通用，换分类时一并清掉
      setBootKind(null);
      setSearchParams(
        next === "customer" || next === "clarification" ? { [REQUIREMENT_KIND_PARAM]: next } : {},
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const allowedKinds = useMemo(() => {
    const filtered = REQUIREMENT_VIEW_KINDS.filter((item) =>
      item.key === "customer" ? canViewCustomer : canViewDev
    );
    return filtered.length > 0 ? filtered : REQUIREMENT_VIEW_KINDS;
  }, [canViewCustomer, canViewDev]);

  const viewKinds = useMemo<TViewKindsParams>(
    () => ({
      kinds: allowedKinds,
      current: kind,
      kindOf: getRequirementViewKind,
      onSwitch: handleSwitch,
      locked: isKindLocked,
    }),
    [allowedKinds, handleSwitch, isKindLocked, kind]
  );

  if (kind === "customer") return <CustomerRequirementsPage viewKinds={viewKinds} />;
  if (kind === "clarification") return <ProjectRequirementClarificationsPage viewKinds={viewKinds} />;
  return <ProjectRequirementsPage viewKinds={viewKinds} />;
});
