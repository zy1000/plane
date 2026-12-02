"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronsUpDown, Layers, Package, Search } from "lucide-react";
import { Popover } from "@plane/propel/popover";
import { cn } from "@plane/utils";
import { useProjectProducts } from "@/hooks/store/use-project-products";
import { sortLinksByProductSetTree, type TScopeProductGroup } from "./project-case-scope";

type Props = {
  workspaceSlug: string;
  projectId: string;
  groups: TScopeProductGroup[];
  productId: string | null;
  onSelect: (productId: string) => void;
};

const matches = (text: string | undefined, query: string) => (text ?? "").toLowerCase().includes(query);

const IdentifierChip = ({ value }: { value: string }) =>
  value ? <span className="shrink-0 rounded bg-layer-1 px-1.5 py-px text-11 font-medium text-secondary">{value}</span> : null;

/**
 * 项目里看产品评审时，左栏顶部的产品切换器（用例页的左栏是 project-case-scope-tree）。
 * 只有一个产品时不出下拉。
 */
const CaseScopeSwitcher = ({ workspaceSlug, projectId, groups, productId, onSelect }: Props) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");

  const currentGroup = groups.find((group) => group.productId === productId);
  const isStatic = groups.length <= 1;

  const visibleGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((group) => matches(group.productName, q) || matches(group.productIdentifier, q));
  }, [groups, query]);

  // groups 已按产品集父子排好；产品集也在列表里时，它的集内产品缩进挂在下面
  const shownSetIds = new Set(visibleGroups.filter((group) => group.productIsSet).map((group) => group.productId));
  const isChildGroup = (group: TScopeProductGroup) => Boolean(group.productSetId && shownSetIds.has(group.productSetId));

  const pick = (nextProductId: string) => {
    setIsOpen(false);
    setQuery("");
    onSelect(nextProductId);
  };

  const triggerBody = (
    <>
      {currentGroup?.productIsSet ? (
        <span className="flex size-[30px] shrink-0 items-center justify-center rounded-[7px] text-label-indigo-icon">
          <Layers className="size-[17px]" strokeWidth={1.75} />
        </span>
      ) : (
        <span className="flex size-[30px] shrink-0 items-center justify-center rounded-[7px] text-accent-primary">
          <Package className="size-[17px]" strokeWidth={1.75} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-13 leading-[18px] font-semibold text-primary">
          {currentGroup?.productName ?? "选择产品"}
        </span>
      </span>
    </>
  );

  const triggerClass = "flex h-11 w-full items-center gap-2.5 rounded-lg border bg-surface-1 px-2.5 text-left transition-colors";

  if (isStatic) {
    return <div className={cn(triggerClass, "border-subtle")}>{triggerBody}</div>;
  }

  return (
    <Popover
      open={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open);
        if (!open) setQuery("");
      }}
    >
      <Popover.Button
        aria-label="切换产品"
        className={cn(triggerClass, isOpen ? "border-accent-strong" : "border-subtle hover:border-strong")}
      >
        {triggerBody}
        <ChevronsUpDown className={cn("size-3.5 shrink-0", isOpen ? "text-accent-primary" : "text-tertiary")} />
      </Popover.Button>
      <Popover.Panel
        placement="bottom-start"
        sideOffset={6}
        positionerClassName="z-30"
        className="flex w-[328px] flex-col overflow-hidden rounded-[10px] border border-subtle bg-surface-1 shadow-overlay-200 outline-none"
      >
        <label className="flex h-10 shrink-0 items-center gap-2 border-b border-subtle px-3 text-tertiary">
          <Search className="size-4 shrink-0" strokeWidth={1.75} />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索产品"
            className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
          />
        </label>

        <div className="vertical-scrollbar scrollbar-sm max-h-[320px] overflow-y-auto py-1.5">
          {visibleGroups.length === 0 && <div className="px-3 py-3 text-13 text-tertiary">没有匹配项</div>}

          {visibleGroups.map((group) => {
            const selected = group.productId === productId;
            const isChild = isChildGroup(group);
            return (
              <button
                key={group.productId}
                type="button"
                onClick={() => pick(group.productId)}
                className={cn(
                  "mx-1.5 flex h-9 w-[calc(100%-12px)] items-center gap-2.5 rounded-md px-2 text-left text-13 text-primary",
                  selected ? "bg-accent-subtle font-medium" : "hover:bg-layer-transparent-hover"
                )}
              >
                <span
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2.5 self-stretch",
                    isChild && "ml-1.5 border-l border-subtle-1 pl-2.5"
                  )}
                >
                  {group.productIsSet ? (
                    <Layers className="size-4 shrink-0 text-label-indigo-icon" strokeWidth={1.75} />
                  ) : (
                    <Package
                      className={cn("size-4 shrink-0", selected ? "text-accent-primary" : "text-tertiary")}
                      strokeWidth={1.75}
                    />
                  )}
                  <span className={cn("min-w-0 flex-1 truncate", group.productIsSet && "font-medium")}>
                    {group.productName}
                  </span>
                </span>
                <IdentifierChip value={group.productIdentifier} />
                <Check className={cn("size-4 shrink-0 text-accent-primary", !selected && "invisible")} />
              </button>
            );
          })}
        </div>

        <div className="flex h-[42px] shrink-0 items-center border-t border-subtle bg-layer-1 px-3.5">
          <Link
            href={`/${workspaceSlug}/projects/${projectId}/products`}
            className="text-13 font-medium text-accent-primary hover:underline"
          >
            关联产品
          </Link>
        </div>
      </Popover.Panel>
    </Popover>
  );
};

type TProductSwitcherProps = {
  workspaceSlug: string;
  projectId: string;
  productId: string;
  onSelect: (productId: string) => void;
};

/** 只在项目已关联的产品之间切换（用例评审页：评审挂在产品下，没有用例库这一层） */
export const ProjectProductSwitcher = ({ workspaceSlug, projectId, productId, onSelect }: TProductSwitcherProps) => {
  const { links } = useProjectProducts({ workspaceSlug, projectId });
  const groups = useMemo<TScopeProductGroup[]>(
    () =>
      sortLinksByProductSetTree(links).map((link) => ({
        productId: link.product,
        productName: link.product_name,
        productIdentifier: link.product_identifier ?? "",
        productIsSet: link.product_is_set,
        productSetId: link.product_set_id,
        repositories: [],
        failed: false,
      })),
    [links]
  );

  return (
    <CaseScopeSwitcher
      workspaceSlug={workspaceSlug}
      projectId={projectId}
      groups={groups}
      productId={productId}
      onSelect={onSelect}
    />
  );
};
