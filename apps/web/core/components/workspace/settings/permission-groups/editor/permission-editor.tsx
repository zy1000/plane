/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { TPermissionCatalogGroup, TPermissionCatalogModule, TPermissionScope } from "@plane/constants";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Checkbox } from "@plane/ui";
import { cn } from "@plane/utils";
import { PermissionGroupSearch } from "../ui";
import {
  SCOPE_LABELS,
  getActionKeys,
  getActionsInGroups,
  getGroupKeys,
  getModuleKeys,
  getScopeGroups,
  getScopeKeys,
} from "./catalog";
import { PermissionRail, useGroupScrollSpy } from "./permission-rail";
import type { TRailItem } from "./permission-rail";
import { BulkActionMenu, CopyFromMenu } from "./toolbar-menus";
import type { TCopySource } from "./toolbar-menus";
import { TypeLimitPopover } from "./type-limit-popover";
import type { TTypeLimitOption } from "./type-limit-popover";
import { usePermissionEditor } from "./use-permission-editor";
import type { TPermissionEditorValue } from "./use-permission-editor";

type Props = {
  /** 按顺序显示的段：工作区权限组 ["project", "workspace"]，项目权限组只有 ["project"] */
  scopes: TPermissionScope[];
  value: TPermissionEditorValue;
  onChange: (next: TPermissionEditorValue) => void;
  /** 类型限定弹层的候选类型（接口 type_options） */
  typeOptions: TTypeLimitOption[];
  /** 类型清单来源的说法：工作区组 / 模板「类型库」，项目自定义组「本项目」 */
  typeSourceLabel?: string;
  readOnly?: boolean;
  /** 工具栏下方的提示（只读原因、项目权限为空等） */
  notice?: ReactNode;
  copySources?: TCopySource[];
  /** 读来源组的权限内容；不传就不显示「复制自…」 */
  loadCopySource?: (sourceId: string) => Promise<TPermissionEditorValue>;
};

const SEGMENT_TRACK = "inline-flex shrink-0 items-center gap-0.5 rounded-[9px] bg-layer-3 p-0.5";
const SEGMENT_ACTIVE = "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle";
const SEGMENT_IDLE = "font-medium text-secondary hover:text-primary";

const groupId = (group: TPermissionCatalogGroup) => `${group.scope}:${group.label}`;

const filterEditorGroups = (
  groups: TPermissionCatalogGroup[],
  keySet: Set<string>,
  query: string,
  onlyChecked: boolean
): TPermissionCatalogGroup[] => {
  const keyword = query.trim().toLowerCase();
  return groups
    .map((group) => {
      const groupHit = Boolean(keyword) && group.label.toLowerCase().includes(keyword);
      const modules = group.modules
        .map((module) => {
          const moduleHit =
            !keyword ||
            groupHit ||
            module.label.toLowerCase().includes(keyword) ||
            module.actions.some((action) => action.label.toLowerCase().includes(keyword));
          if (!moduleHit) return null;
          const actions = onlyChecked ? module.actions.filter((action) => keySet.has(action.key)) : module.actions;
          if (actions.length === 0) return null;
          return { ...module, actions };
        })
        .filter((item): item is TPermissionCatalogModule => item !== null);
      return { ...group, modules };
    })
    .filter((group) => group.modules.length > 0);
};

/**
 * 权限组编辑器：顶部吸顶控制栏（多段时分段 Tab 切换 + 全部/仅已勾选 + 搜索 + 复制自… + 批量勾选），
 * 下方左侧粘性分组导航 + 右侧卡片流；工作项 / 缺陷的新建、编辑、删除可按类型限定。
 * 目录全部来自 PERMISSION_CATALOG，工作区组、标准模板组、项目自定义组共用。
 */
export function PermissionGroupEditor(props: Props) {
  const {
    scopes,
    value,
    onChange,
    typeOptions,
    typeSourceLabel = "类型库",
    readOnly = false,
    notice,
    copySources = [],
    loadCopySource,
  } = props;
  const [activeScope, setActiveScope] = useState<TPermissionScope>(() => scopes[0] ?? "project");
  const [onlyChecked, setOnlyChecked] = useState(false);
  const [query, setQuery] = useState("");
  const [isCopying, setIsCopying] = useState(false);
  const { keySet, stateOf, toggleKeys, setKeys, setTypeExclusions, replaceKeys } = usePermissionEditor(
    value,
    onChange
  );

  const effectiveScope: TPermissionScope = scopes.includes(activeScope) ? activeScope : (scopes[0] ?? "project");
  const isMultiScope = scopes.length > 1;

  const currentScopeGroups = useMemo(() => getScopeGroups(effectiveScope), [effectiveScope]);
  const visibleGroups = useMemo(
    () => filterEditorGroups(currentScopeGroups, keySet, query, onlyChecked),
    [currentScopeGroups, keySet, query, onlyChecked]
  );
  const visibleKeys = useMemo(() => visibleGroups.flatMap(getGroupKeys), [visibleGroups]);
  const allScopeKeys = useMemo(() => scopes.flatMap(getScopeKeys), [scopes]);
  const originalKeysByLabel = useMemo(
    () => new Map(currentScopeGroups.map((group) => [group.label, getGroupKeys(group)])),
    [currentScopeGroups]
  );

  const bulkItems = useMemo(
    () =>
      getActionsInGroups(visibleGroups).map((action) => {
        const keys = getActionKeys(visibleGroups, action.action);
        return {
          action: action.action,
          label: action.label,
          total: keys.length,
          checked: keys.filter((key) => keySet.has(key)).length,
        };
      }),
    [visibleGroups, keySet]
  );
  const optionsByModule = useMemo(() => {
    const map: Record<string, TTypeLimitOption[]> = {};
    for (const option of typeOptions) (map[option.module] ??= []).push(option);
    return map;
  }, [typeOptions]);

  const countOf = (keys: string[]) => ({ checked: keys.filter((key) => keySet.has(key)).length, total: keys.length });

  const railItems = useMemo<TRailItem[]>(
    () =>
      visibleGroups.map((group) => {
        const origKeys = originalKeysByLabel.get(group.label) ?? getGroupKeys(group);
        return { id: groupId(group), label: group.label, ...countOf(origKeys) };
      }),
    // countOf 只读 keySet
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleGroups, originalKeysByLabel, keySet]
  );
  const visibleGroupIds = useMemo(() => visibleGroups.map(groupId), [visibleGroups]);
  const { activeId, register, scrollTo } = useGroupScrollSpy(visibleGroupIds);

  const handleCopy = async (source: TCopySource) => {
    if (!loadCopySource) return;
    setIsCopying(true);
    try {
      const content = await loadCopySource(source.id);
      replaceKeys(allScopeKeys, content);
      setToast({ type: TOAST_TYPE.SUCCESS, title: `已复制「${source.name}」的权限`, message: "保存后生效" });
    } catch {
      setToast({ type: TOAST_TYPE.ERROR, title: "复制失败", message: "读取来源权限组失败，请重试" });
    } finally {
      setIsCopying(false);
    }
  };

  const renderAction = (module: TPermissionCatalogModule, action: TPermissionCatalogModule["actions"][number]) => {
    const checked = keySet.has(action.key);
    const options = optionsByModule[module.key] ?? [];
    return (
      <div
        key={action.key}
        className={cn(
          "inline-flex h-8 items-center gap-2 rounded-lg border pr-3 pl-2.5 text-14 whitespace-nowrap transition-colors",
          checked
            ? "border-accent-subtle bg-accent-subtle font-medium text-primary"
            : "border-transparent bg-layer-1 text-secondary",
          !readOnly && !checked && "hover:border-subtle hover:bg-surface-1 hover:text-primary"
        )}
      >
        <label className={cn("inline-flex items-center gap-2", !readOnly && "cursor-pointer")}>
          <Checkbox
            checked={checked}
            disabled={readOnly}
            onChange={() => setKeys(checked ? [] : [action.key], checked ? [action.key] : [])}
          />
          {action.label}
        </label>
        {action.type_limitable && checked && options.length > 0 && (
          <TypeLimitPopover
            actionLabel={action.label}
            moduleKey={module.key}
            options={options}
            excluded={value.type_limits?.[action.key] ?? []}
            sourceLabel={typeSourceLabel}
            disabled={readOnly}
            onChange={(excluded) => setTypeExclusions(action.key, excluded)}
          />
        )}
      </div>
    );
  };

  const renderModule = (module: TPermissionCatalogModule) => {
    const moduleState = stateOf(getModuleKeys(module));
    return (
      <div
        key={module.key}
        className="grid grid-cols-[136px_minmax(0,1fr)] items-start gap-x-4 border-b border-subtle px-5 py-3 last:border-b-0"
      >
        <label
          className={cn(
            "flex h-8 items-center gap-2.5 text-14 font-medium whitespace-nowrap text-primary",
            !readOnly && "cursor-pointer"
          )}
        >
          <Checkbox
            checked={moduleState === "all"}
            indeterminate={moduleState === "some"}
            disabled={readOnly}
            onChange={() => toggleKeys(getModuleKeys(module))}
          />
          <span className="truncate">{module.label}</span>
        </label>
        <div className="flex flex-wrap gap-2">{module.actions.map((action) => renderAction(module, action))}</div>
      </div>
    );
  };

  const renderGroup = (group: TPermissionCatalogGroup) => {
    const keys = getGroupKeys(group);
    const groupState = stateOf(keys);
    const { checked, total } = countOf(keys);
    const id = groupId(group);
    return (
      <section
        key={id}
        ref={register(id)}
        data-group-id={id}
        className="scroll-mt-[76px] rounded-xl border border-subtle bg-surface-1"
      >
        <label
          className={cn(
            "flex h-12 items-center gap-2.5 rounded-t-xl border-b border-subtle bg-layer-1 px-5",
            !readOnly && "cursor-pointer hover:bg-layer-1-hover"
          )}
        >
          <Checkbox
            checked={groupState === "all"}
            indeterminate={groupState === "some"}
            disabled={readOnly}
            onChange={() => toggleKeys(keys)}
          />
          <span className="text-14 font-semibold text-primary">{group.label}</span>
          <span className="text-13 text-tertiary tabular-nums">
            {checked} / {total}
          </span>
        </label>
        {group.modules.map(renderModule)}
      </section>
    );
  };

  const singleScopeCount = countOf(getScopeKeys(effectiveScope));

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-20 -mt-1 flex flex-wrap items-center justify-between gap-3 border-b border-subtle bg-surface-1/95 py-3 backdrop-blur-sm">
        {isMultiScope ? (
          <div className={SEGMENT_TRACK} role="tablist" aria-label="权限作用域">
            {scopes.map((scope) => {
              const isActive = scope === effectiveScope;
              const { checked, total } = countOf(getScopeKeys(scope));
              return (
                <button
                  key={scope}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveScope(scope)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3.5 text-14 whitespace-nowrap transition-colors",
                    isActive ? SEGMENT_ACTIVE : SEGMENT_IDLE
                  )}
                >
                  <span>{SCOPE_LABELS[scope]}</span>
                  <span className={cn("text-12 tabular-nums", isActive ? "text-accent-primary/80" : "text-tertiary")}>
                    {checked} / {total}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex items-baseline gap-2">
            <h2 className="text-[15px] font-semibold text-primary">{SCOPE_LABELS[effectiveScope]}</h2>
            <span className="text-13 text-tertiary tabular-nums">
              {singleScopeCount.checked} / {singleScopeCount.total}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className={SEGMENT_TRACK} role="tablist" aria-label="权限显示范围">
            <button
              type="button"
              role="tab"
              aria-selected={!onlyChecked}
              onClick={() => setOnlyChecked(false)}
              className={cn(
                "inline-flex h-8 items-center rounded-[7px] px-3 text-13 whitespace-nowrap transition-colors",
                !onlyChecked ? SEGMENT_ACTIVE : SEGMENT_IDLE
              )}
            >
              全部
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={onlyChecked}
              onClick={() => setOnlyChecked(true)}
              className={cn(
                "inline-flex h-8 items-center rounded-[7px] px-3 text-13 whitespace-nowrap transition-colors",
                onlyChecked ? SEGMENT_ACTIVE : SEGMENT_IDLE
              )}
            >
              仅已勾选
            </button>
          </div>

          <PermissionGroupSearch value={query} onChange={setQuery} placeholder="搜索模块或动作" className="w-52" />

          {!readOnly && (
            <>
              {loadCopySource && <CopyFromMenu sources={copySources} isLoading={isCopying} onSelect={handleCopy} />}
              <BulkActionMenu
                items={bulkItems}
                onToggle={(action) => toggleKeys(getActionKeys(visibleGroups, action))}
                onSelectAll={() => setKeys(visibleKeys, [])}
                onClearAll={() => setKeys([], visibleKeys)}
              />
            </>
          )}
        </div>
      </div>

      {notice}

      {visibleGroups.length === 0 ? (
        <p className="rounded-xl border border-subtle bg-surface-1 py-12 text-center text-14 text-placeholder">
          {onlyChecked && !query.trim() ? "当前范围下未勾选任何权限" : "没有匹配的模块或动作"}
        </p>
      ) : (
        <div className="grid grid-cols-1 items-start gap-x-7 gap-y-4 md:grid-cols-[188px_minmax(0,1fr)]">
          <PermissionRail items={railItems} activeId={activeId} onSelect={scrollTo} countLabel="已勾选" />
          <div className="flex min-w-0 flex-col gap-3.5">{visibleGroups.map(renderGroup)}</div>
        </div>
      )}
    </div>
  );
}
