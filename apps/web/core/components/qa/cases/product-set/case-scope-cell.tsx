"use client";

import type { TProductSet } from "@plane/types";
import { cn } from "@plane/utils";
import { HoverEditableCell } from "@/components/common/hover-editable-cell";

/** 「使用范围」格里最多直接列出的开发编号个数，其余收成 +N */
const MAX_SCOPE_CHIPS = 3;
const CHIP = "inline-flex h-[22px] shrink-0 items-center rounded-md px-2 text-12 whitespace-nowrap tabular-nums";

/**
 * 产品集用例的「使用范围」格：引用它的产品的开发编号；勾满显示「全部产品」，一个没勾显示「未设置」。
 * onEdit 传了才允许编辑（悬停出编辑图标，点击图标打开使用范围弹窗）。
 */
export function CaseScopeCell(props: {
  scopeProductIds: string[] | undefined;
  members: TProductSet["products"];
  onEdit?: () => void;
}) {
  const { scopeProductIds, members, onEdit } = props;
  const scopeIds = new Set(scopeProductIds ?? []);
  const inScope = members.filter((member) => scopeIds.has(member.id));
  const hidden = inScope.length - MAX_SCOPE_CHIPS;

  const content =
    inScope.length === 0 ? (
      <span className="text-13 text-tertiary">未设置</span>
    ) : inScope.length === members.length ? (
      <span className={cn(CHIP, "bg-accent-subtle font-medium text-accent-primary")}>全部产品</span>
    ) : (
      <>
        {inScope.slice(0, MAX_SCOPE_CHIPS).map((member) => (
          <span key={member.id} title={member.name} className={cn(CHIP, "border border-subtle text-primary")}>
            {member.identifier}
          </span>
        ))}
        {hidden > 0 && <span className={cn(CHIP, "bg-layer-1 text-secondary")}>+{hidden}</span>}
      </>
    );

  if (!onEdit) return <span className="flex items-center gap-1.5 overflow-hidden">{content}</span>;
  return (
    <HoverEditableCell
      canEdit
      editLabel="设置使用范围"
      onTriggerClick={onEdit}
      className="-mx-page-x w-[calc(100%+2*var(--padding-page-x))] px-page-x"
    >
      <span className="flex items-center gap-1.5 overflow-hidden">{content}</span>
    </HoverEditableCell>
  );
}
