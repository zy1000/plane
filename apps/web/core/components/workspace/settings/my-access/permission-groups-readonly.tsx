/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { TPermissionCatalogGroup, TPermissionScope } from "@plane/constants";
import type { TMyAccessGrant } from "@plane/types";
import { cn } from "@plane/utils";
import { getGroupKeys, getScopeGroups } from "../permission-groups/editor/catalog";
import { PermissionRail, useGroupScrollSpy } from "../permission-groups/editor/permission-rail";
import type { TRailItem } from "../permission-groups/editor/permission-rail";
import { PermissionChip } from "./chips";
import { describeSources, getGrantTag } from "./helpers";

type Props = {
  scope: TPermissionScope;
  /** 实际生效的 key；没出现的按未授予画 */
  grants: TMyAccessGrant[];
  /** 按分组名 / 模块名 / 动作名搜索过滤 */
  query?: string;
  /** 仅显示已授予权限 */
  onlyGranted?: boolean;
  /** 选了具体项目后：只来自模板 / 本项目组的 chip 加「标准权限组」「本项目」小标 */
  showGrantTags?: boolean;
};

const groupId = (group: TPermissionCatalogGroup) => `${group.scope}:${group.label}`;

const filterReadonlyGroups = (
  groups: TPermissionCatalogGroup[],
  grantMap: Map<string, TMyAccessGrant>,
  query: string,
  onlyGranted: boolean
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
          const actions = onlyGranted ? module.actions.filter((action) => grantMap.has(action.key)) : module.actions;
          if (actions.length === 0) return null;
          return { ...module, actions };
        })
        .filter((item): item is TPermissionCatalogGroup["modules"][number] => item !== null);
      return { ...group, modules };
    })
    .filter((group) => group.modules.length > 0);
};

/**
 * 只读版目录双栏视图（视觉同权限组编辑器）：左侧粘性分组导航，右侧可折叠分组卡片。
 * 默认有已授予项的分组展开、全 0 的收起；搜索或开启「仅已授予」时命中分组自动展开。
 */
export function PermissionGroupsReadonly({
  scope,
  grants,
  query = "",
  onlyGranted = false,
  showGrantTags = false,
}: Props) {
  const allGroups = useMemo(() => getScopeGroups(scope), [scope]);
  const grantMap = useMemo(() => new Map(grants.map((grant) => [grant.key, grant])), [grants]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const isFiltering = Boolean(query.trim()) || onlyGranted;
  const visibleGroups = useMemo(
    () => filterReadonlyGroups(allGroups, grantMap, query, onlyGranted),
    [allGroups, grantMap, query, onlyGranted]
  );
  const originalKeysByLabel = useMemo(
    () => new Map(allGroups.map((group) => [group.label, getGroupKeys(group)])),
    [allGroups]
  );

  const groupIds = useMemo(() => visibleGroups.map(groupId), [visibleGroups]);
  const { activeId, register, scrollTo } = useGroupScrollSpy(groupIds);
  const railItems = useMemo<TRailItem[]>(
    () =>
      visibleGroups.map((group) => {
        const origKeys = originalKeysByLabel.get(group.label) ?? getGroupKeys(group);
        return {
          id: groupId(group),
          label: group.label,
          checked: origKeys.filter((key) => grantMap.has(key)).length,
          total: origKeys.length,
        };
      }),
    [visibleGroups, originalKeysByLabel, grantMap]
  );

  if (visibleGroups.length === 0) {
    return (
      <div className="rounded-xl border border-subtle bg-surface-1 px-5 py-12 text-center text-14 text-placeholder">
        {onlyGranted && !query.trim() ? "当前范围下未授予任何权限" : "没有匹配的权限"}
      </div>
    );
  }

  const handleSelectRail = (id: string) => {
    if (!isFiltering) {
      setExpanded((prev) => (prev[id] === true ? prev : { ...prev, [id]: true }));
    }
    scrollTo(id);
  };

  return (
    <div className="grid grid-cols-1 items-start gap-x-7 gap-y-4 md:grid-cols-[188px_minmax(0,1fr)]">
      <PermissionRail items={railItems} activeId={activeId} onSelect={handleSelectRail} countLabel="已授予" />

      <div className="flex min-w-0 flex-col gap-3.5">
        {visibleGroups.map((group) => {
          const id = groupId(group);
          const keys = getGroupKeys(group);
          const granted = keys.filter((key) => grantMap.has(key)).length;
          const isOpen = isFiltering ? true : (expanded[id] ?? granted > 0);
          return (
            <section
              key={id}
              ref={register(id)}
              data-group-id={id}
              className="scroll-mt-[76px] rounded-xl border border-subtle bg-surface-1"
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => {
                  if (isFiltering) return;
                  setExpanded((prev) => ({ ...prev, [id]: !isOpen }));
                }}
                className={cn(
                  "flex h-12 w-full items-center gap-2.5 rounded-t-xl bg-layer-1 px-5 text-left transition-colors",
                  !isFiltering && "hover:bg-layer-1-hover",
                  isOpen ? "border-b border-subtle" : "rounded-b-xl"
                )}
              >
                <span className="text-14 font-semibold text-primary">{group.label}</span>
                <span className="text-13 text-tertiary tabular-nums">
                  {granted} / {keys.length}
                </span>
                {!isFiltering && (
                  <ChevronDown
                    className={cn(
                      "ml-auto size-4 shrink-0 text-tertiary transition-transform duration-200",
                      isOpen && "rotate-180"
                    )}
                  />
                )}
              </button>
              {isOpen &&
                group.modules.map((module) => (
                  <div
                    key={module.key}
                    className="grid grid-cols-[128px_minmax(0,1fr)] items-start gap-x-4 border-b border-subtle px-5 py-3 last:border-b-0"
                  >
                    <span className="flex h-8 items-center truncate text-14 font-medium text-primary">
                      {module.label}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {module.actions.map((action) => {
                        const grant = grantMap.get(action.key);
                        return (
                          <PermissionChip
                            key={action.key}
                            label={action.label}
                            granted={Boolean(grant)}
                            tooltip={grant ? describeSources(grant.sources) : undefined}
                            tag={grant && showGrantTags ? getGrantTag(grant.sources) : null}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
