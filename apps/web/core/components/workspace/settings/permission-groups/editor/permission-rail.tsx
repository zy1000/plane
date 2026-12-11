/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { cn } from "@plane/utils";

export type TRailItem = {
  id: string;
  label: string;
  checked: number;
  total: number;
};

/** 卡片 DOM 节点按分组 id 登记；滚动时取吸顶控制栏下方最靠上的那张作为当前项 */
export const useGroupScrollSpy = (ids: string[]) => {
  const nodes = useRef(new Map<string, HTMLElement>());
  const [activeId, setActiveId] = useState<string | null>(ids[0] ?? null);
  const idsKey = ids.join("|");

  useEffect(() => {
    setActiveId((prev) => (prev && ids.includes(prev) ? prev : (ids[0] ?? null)));
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.groupId;
          if (!id) continue;
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        const first = ids.find((id) => visible.has(id));
        if (first) setActiveId(first);
      },
      // 避开吸顶工具栏，只看视口上半部分
      { rootMargin: "-76px 0px -60% 0px" }
    );
    nodes.current.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
    // ids 用拼接串比较，避免每次渲染新数组都重建观察器
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  const register = (id: string) => (node: HTMLElement | null) => {
    if (node) nodes.current.set(id, node);
    else nodes.current.delete(id);
  };

  const scrollTo = (id: string) => {
    setActiveId(id);
    nodes.current.get(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const resolvedActiveId = activeId && ids.includes(activeId) ? activeId : (ids[0] ?? null);
  return { activeId: resolvedActiveId, register, scrollTo };
};

/** 权限清单左侧粘性分组导航（权限组编辑器与「我的权限」共用）：列当前作用域分组与计数，点一下滚到对应卡片 */
export function PermissionRail(props: {
  items: TRailItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  countLabel?: string;
}) {
  const { items, activeId, onSelect, countLabel = "已勾选" } = props;
  return (
    <nav className="sticky top-[72px] hidden flex-col gap-0.5 self-start md:flex" aria-label="权限分组">
      <div className="flex items-center justify-between px-2.5 pt-1 pb-2 text-12 font-semibold text-tertiary">
        <span>权限分组</span>
        <span>{countLabel}</span>
      </div>
      {items.map((item) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            className={cn(
              "flex h-9 items-center justify-between rounded-lg px-2.5 text-14 transition-colors",
              isActive
                ? "bg-accent-subtle font-semibold text-accent-primary"
                : item.checked === 0
                  ? "text-placeholder hover:bg-layer-1-hover hover:text-primary"
                  : "text-secondary hover:bg-layer-1-hover hover:text-primary"
            )}
            onClick={() => onSelect(item.id)}
          >
            <span className="truncate">{item.label}</span>
            <span className={cn("text-12 tabular-nums", isActive ? "text-accent-primary" : "text-placeholder")}>
              {item.checked}/{item.total}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
