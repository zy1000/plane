import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, FileText, Folder, Globe, Lock, Search, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { cn } from "@plane/utils";
import type { TDocumentTreeNode } from "@/hooks/documents";
import { buildAncestorChain } from "@/hooks/documents";
import type { TTranslateFn } from "../page-errors";

export type TDocumentLocationMeta = {
  kind: "root-public" | "root-private" | "folder" | "doc";
  sectionLabel: string;
  ancestors: string[];
  targetLabel: string;
  isRoot: boolean;
  isFolder: boolean;
};

function buildScopedTree(
  items: TPage[],
  access: EPageAccess,
  foldersOnly: boolean,
  excludeIds?: Set<string>
): TDocumentTreeNode[] {
  const scoped = items.filter(
    (item): item is TPage & { id: string } =>
      Boolean(item.id) &&
      !excludeIds?.has(item.id!) &&
      (item.access ?? 0) === access &&
      (!foldersOnly || Boolean(item.is_folder))
  );
  const byId = new Map<string, TDocumentTreeNode>();
  scoped.forEach((item) => {
    byId.set(item.id, { ...item, children: [] });
  });

  const roots: TDocumentTreeNode[] = [];
  scoped.forEach((item) => {
    const node = byId.get(item.id)!;
    const parentId = item.parent ? String(item.parent) : null;
    if (parentId && byId.has(parentId)) {
      byId.get(parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  });

  const sortRecursive = (list: TDocumentTreeNode[]) => {
    list.sort((a, b) => {
      if (Boolean(a.is_folder) !== Boolean(b.is_folder)) return a.is_folder ? -1 : 1;
      return (a.sort_order ?? 65535) - (b.sort_order ?? 65535);
    });
    list.forEach((n) => sortRecursive(n.children));
  };
  sortRecursive(roots);
  return roots;
}

function getNodeLabel(node: TPage, t: TTranslateFn): string {
  return node.name?.trim() || (node.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"));
}

function filterTreeByQuery(nodes: TDocumentTreeNode[], query: string, t: TTranslateFn): TDocumentTreeNode[] {
  if (!query) return nodes;
  const result: TDocumentTreeNode[] = [];
  for (const node of nodes) {
    const matchedChildren = filterTreeByQuery(node.children, query, t);
    const selfMatched = getNodeLabel(node, t).toLowerCase().includes(query);
    if (selfMatched || matchedChildren.length > 0) {
      result.push({
        ...node,
        children: matchedChildren,
      });
    }
  }
  return result;
}

export function resolveDocumentLocationMeta(
  nodes: TPage[],
  value: string,
  t: TTranslateFn
): TDocumentLocationMeta {
  const publicLabel = t("project_page.sections.public");
  const privateLabel = t("project_page.sections.private");
  if (value === "root:public") {
    return {
      kind: "root-public",
      sectionLabel: publicLabel,
      ancestors: [],
      targetLabel: publicLabel,
      isRoot: true,
      isFolder: false,
    };
  }
  if (value === "root:private") {
    return {
      kind: "root-private",
      sectionLabel: privateLabel,
      ancestors: [],
      targetLabel: privateLabel,
      isRoot: true,
      isFolder: false,
    };
  }
  const target = nodes.find((n) => n.id === value);
  if (!target) {
    return {
      kind: "root-public",
      sectionLabel: publicLabel,
      ancestors: [],
      targetLabel: publicLabel,
      isRoot: true,
      isFolder: false,
    };
  }
  const isPrivate = (target.access ?? 0) === EPageAccess.PRIVATE;
  const sectionLabel = isPrivate ? privateLabel : publicLabel;
  const chain = buildAncestorChain(nodes, target).map((n) => getNodeLabel(n, t));
  return {
    kind: target.is_folder ? "folder" : "doc",
    sectionLabel,
    ancestors: [sectionLabel, ...chain],
    targetLabel: getNodeLabel(target, t),
    isRoot: false,
    isFolder: Boolean(target.is_folder),
  };
}

export function DocumentLocationIcon(props: { kind: TDocumentLocationMeta["kind"]; className?: string }) {
  const { kind, className } = props;
  if (kind === "root-public") {
    return <Globe className={cn("size-4 shrink-0 text-[#3370FF] dark:text-[#5B8CFF]", className)} />;
  }
  if (kind === "root-private") {
    return <Lock className={cn("size-3.5 shrink-0 text-secondary", className)} />;
  }
  if (kind === "folder") {
    return <Folder className={cn("size-4 shrink-0 fill-current text-[#F5A623]", className)} />;
  }
  return <FileText className={cn("size-3.5 shrink-0 text-[#3370FF] dark:text-[#5B8CFF]", className)} />;
}

type TreePanelProps = {
  value: string;
  nodes: TPage[];
  foldersOnly?: boolean;
  restrictAccess?: EPageAccess;
  excludeIds?: Set<string>;
  disabled?: boolean;
  autoFocusSearch?: boolean;
  searchBarClassName?: string;
  listClassName?: string;
  onSelect: (nextValue: string) => void;
};

/** 飞书知识库风格：可内嵌的树形目录位置选择面板（支持公开/私有双分区、层级引导线、折叠展开与实时搜索） */
export function DocumentLocationTree(props: TreePanelProps) {
  const {
    value,
    nodes,
    foldersOnly = false,
    restrictAccess,
    excludeIds,
    disabled = false,
    autoFocusSearch = false,
    searchBarClassName,
    listClassName,
    onSelect,
  } = props;
  const { t } = useTranslation();

  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});

  const publicTree = useMemo(
    () => buildScopedTree(nodes, EPageAccess.PUBLIC, foldersOnly, excludeIds),
    [nodes, foldersOnly, excludeIds]
  );
  const privateTree = useMemo(
    () => buildScopedTree(nodes, EPageAccess.PRIVATE, foldersOnly, excludeIds),
    [nodes, foldersOnly, excludeIds]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredPublicTree = useMemo(
    () => filterTreeByQuery(publicTree, normalizedQuery, t),
    [publicTree, normalizedQuery, t]
  );
  const filteredPrivateTree = useMemo(
    () => filterTreeByQuery(privateTree, normalizedQuery, t),
    [privateTree, normalizedQuery, t]
  );

  // 自动展开当前选中节点的所有祖先
  useEffect(() => {
    if (!value || value === "root:public" || value === "root:private") return;
    const target = nodes.find((n) => n.id === value);
    if (!target) return;
    const chain = buildAncestorChain(nodes, target);
    if (chain.length === 0) return;
    setExpandedMap((prev) => {
      const next = { ...prev };
      chain.forEach((anc) => {
        if (anc.id) next[anc.id] = true;
      });
      return next;
    });
  }, [value, nodes]);

  useEffect(() => {
    if (!autoFocusSearch) return;
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [autoFocusSearch]);

  const isNodeExpanded = (node: TDocumentTreeNode) => {
    if (normalizedQuery) return true;
    if (node.id in expandedMap) return expandedMap[node.id];
    return Boolean(node.is_folder);
  };

  const toggleExpand = (nodeId: string, current: boolean) => {
    setExpandedMap((prev) => ({ ...prev, [nodeId]: !current }));
  };

  const showPublicSection = restrictAccess === undefined || restrictAccess === EPageAccess.PUBLIC;
  const showPrivateSection = restrictAccess === undefined || restrictAccess === EPageAccess.PRIVATE;
  const showPublicRoot =
    showPublicSection &&
    (!normalizedQuery || t("project_page.sections.public_root_search").toLowerCase().includes(normalizedQuery));
  const showPrivateRoot =
    showPrivateSection &&
    (!normalizedQuery || t("project_page.sections.private_root_search").toLowerCase().includes(normalizedQuery));
  const hasPublicMatches = showPublicSection && (showPublicRoot || filteredPublicTree.length > 0);
  const hasPrivateMatches = showPrivateSection && (showPrivateRoot || filteredPrivateTree.length > 0);
  const hasAnyMatches = hasPublicMatches || hasPrivateMatches;

  const renderTreeNodes = (list: TDocumentTreeNode[], depth: number) =>
    list.map((node) => {
      const hasChildren = node.children.length > 0;
      const expanded = isNodeExpanded(node);
      const isSelected = value === node.id;
      const label = getNodeLabel(node, t);

      return (
        <div key={node.id}>
          <div
            role="option"
            aria-selected={isSelected}
            onClick={() => {
              if (!disabled) onSelect(node.id);
            }}
            style={{ paddingLeft: `${8 + depth * 16}px` }}
            className={`text-[13px] ${cn(
              "group flex h-8 cursor-pointer items-center gap-1.5 rounded-lg pr-2.5 transition-colors select-none",
              disabled && "pointer-events-none opacity-60",
              isSelected
                ? "bg-[#3370FF]/10 font-medium text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                : "text-primary hover:bg-layer-1/90"
            )}`}
          >
            {hasChildren ? (
              <button
                type="button"
                disabled={disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpand(node.id, expanded);
                }}
                aria-label={expanded ? "收起子目录" : "展开子目录"}
                className="grid size-4.5 shrink-0 place-items-center rounded text-tertiary transition-colors hover:bg-layer-2 hover:text-primary"
              >
                <ChevronRight
                  className={cn("size-3.5 transition-transform duration-150", expanded && "rotate-90")}
                />
              </button>
            ) : (
              <span className="inline-block size-4.5 shrink-0" />
            )}

            <span
              className={cn(
                "inline-flex size-4 shrink-0 items-center justify-center",
                node.is_folder
                  ? "text-[#F5A623]"
                  : isSelected
                    ? "text-[#3370FF] dark:text-[#7BA4FF]"
                    : "text-[#3370FF]/85 dark:text-[#5B8CFF]"
              )}
            >
              {node.is_folder ? <Folder className="size-4 fill-current" /> : <FileText className="size-3.5" />}
            </span>

            <span className="min-w-0 flex-1 truncate" title={label}>
              {label}
            </span>

            {isSelected && <Check className="size-3.5 shrink-0 text-[#3370FF] dark:text-[#7BA4FF]" />}
          </div>

          {hasChildren && expanded && (
            <div className="relative">
              <span
                aria-hidden="true"
                style={{ left: `${17 + depth * 16}px` }}
                className="pointer-events-none absolute top-0.5 bottom-1.5 w-px bg-[#E5E6EB] dark:bg-subtle"
              />
              {renderTreeNodes(node.children, depth + 1)}
            </div>
          )}
        </div>
      );
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 顶部检索栏 */}
      <div className={cn("flex items-center gap-2 border-b border-subtle px-3 py-2", searchBarClassName)}>
        <Search className="size-3.5 shrink-0 text-tertiary" />
        <input
          ref={searchInputRef}
          type="text"
          disabled={disabled}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={foldersOnly ? "搜索文件夹..." : t("project_page.placeholders.search_folder_or_note")}
          className="w-full bg-transparent text-[12.5px] text-primary outline-none placeholder:text-placeholder"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            aria-label="清空搜索"
            className="grid size-4.5 shrink-0 place-items-center rounded text-tertiary hover:bg-layer-1 hover:text-primary"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      {/* 树形列表主体 */}
      <div
        role="listbox"
        data-modal-wheel-scroll
        className={cn("vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto p-1.5", listClassName)}
      >
        {!hasAnyMatches ? (
          <div className="py-8 text-center text-[12.5px] text-tertiary">未找到匹配的目录位置</div>
        ) : (
          <>
            {hasPublicMatches && (
              <div>
                {showPublicRoot && (
                  <div
                    role="option"
                    aria-selected={value === "root:public"}
                    onClick={() => {
                      if (!disabled) onSelect("root:public");
                    }}
                    className={`text-[13px] ${cn(
                      "flex h-8.5 cursor-pointer items-center gap-2 rounded-lg px-2.5 transition-colors select-none",
                      disabled && "pointer-events-none opacity-60",
                      value === "root:public"
                        ? "bg-[#3370FF]/10 font-medium text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                        : "font-medium text-primary hover:bg-layer-1/90"
                    )}`}
                  >
                    <Globe className="size-4 shrink-0 text-[#3370FF] dark:text-[#5B8CFF]" />
                    <span className="truncate">{t("project_page.sections.public")}</span>
                    <span
                      className={`text-[11px] leading-none font-normal ${cn(
                        "rounded px-1.5 py-0.5",
                        value === "root:public"
                          ? "bg-[#3370FF]/12 text-[#3370FF] dark:bg-[#5B8CFF]/20 dark:text-[#7BA4FF]"
                          : "bg-layer-2 text-tertiary"
                      )}`}
                    >
                      根目录
                    </span>
                    <span className="flex-1" />
                    {value === "root:public" && (
                      <Check className="size-3.5 shrink-0 text-[#3370FF] dark:text-[#7BA4FF]" />
                    )}
                  </div>
                )}
                {filteredPublicTree.length > 0 && <div className="mt-0.5">{renderTreeNodes(filteredPublicTree, 1)}</div>}
              </div>
            )}

            {hasPublicMatches && hasPrivateMatches && <div className="my-2 h-px bg-subtle" />}

            {hasPrivateMatches && (
              <div>
                {showPrivateRoot && (
                  <div
                    role="option"
                    aria-selected={value === "root:private"}
                    onClick={() => {
                      if (!disabled) onSelect("root:private");
                    }}
                    className={`text-[13px] ${cn(
                      "flex h-8.5 cursor-pointer items-center gap-2 rounded-lg px-2.5 transition-colors select-none",
                      disabled && "pointer-events-none opacity-60",
                      value === "root:private"
                        ? "bg-[#3370FF]/10 font-medium text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                        : "font-medium text-primary hover:bg-layer-1/90"
                    )}`}
                  >
                    <Lock className="size-3.5 shrink-0 text-secondary" />
                    <span className="truncate">{t("project_page.sections.private")}</span>
                    <span
                      className={`text-[11px] leading-none font-normal ${cn(
                        "rounded px-1.5 py-0.5",
                        value === "root:private"
                          ? "bg-[#3370FF]/12 text-[#3370FF] dark:bg-[#5B8CFF]/20 dark:text-[#7BA4FF]"
                          : "bg-layer-2 text-tertiary"
                      )}`}
                    >
                      根目录
                    </span>
                    <span className="flex-1" />
                    {value === "root:private" && (
                      <Check className="size-3.5 shrink-0 text-[#3370FF] dark:text-[#7BA4FF]" />
                    )}
                  </div>
                )}
                {filteredPrivateTree.length > 0 && (
                  <div className="mt-0.5">{renderTreeNodes(filteredPrivateTree, 1)}</div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

type PickerProps = {
  id?: string;
  value: string;
  nodes: TPage[];
  foldersOnly?: boolean;
  disabled?: boolean;
  onChange: (nextValue: string) => void;
};

/** 飞书知识库风格：下拉式树形目录位置选择器（含路径面包屑触发框，适用于单栏弹窗表单） */
export function DocumentLocationPicker(props: PickerProps) {
  const { id, value, nodes, foldersOnly = false, disabled = false, onChange } = props;
  const { t } = useTranslation();

  const containerRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  const selectedMeta = useMemo(() => resolveDocumentLocationMeta(nodes, value, t), [nodes, value, t]);

  // 点击外部或按 Escape 收起下拉面板（不误关外层弹窗）
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen]);

  const fullPathTooltip = selectedMeta.isRoot
    ? `${selectedMeta.targetLabel}（根目录）`
    : [...selectedMeta.ancestors, selectedMeta.targetLabel].join(" / ");

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        title={fullPathTooltip}
        onClick={() => setIsOpen((o) => !o)}
        className={`text-[13.5px] ${cn(
          "flex min-h-10 w-full items-center gap-2 rounded-lg border bg-surface-1 px-3 py-2 text-left transition-all outline-none disabled:cursor-not-allowed disabled:opacity-60",
          isOpen
            ? "border-[#3370FF] ring-2 ring-[#3370FF]/12 dark:border-[#5B8CFF] dark:ring-[#5B8CFF]/18"
            : "border-subtle-1 hover:border-strong"
        )}`}
      >
        <span className="inline-flex size-4 shrink-0 items-center justify-center">
          <DocumentLocationIcon kind={selectedMeta.kind} />
        </span>

        <div className="flex min-w-0 flex-1 items-center overflow-hidden">
          {selectedMeta.isRoot ? (
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium text-primary">{selectedMeta.targetLabel}</span>
              <span className="shrink-0 rounded bg-layer-2 px-1.5 py-0.5 text-[11px] leading-none font-normal text-tertiary">
                根目录
              </span>
            </div>
          ) : (
            <div className="flex min-w-0 items-center overflow-hidden">
              {selectedMeta.ancestors.map((seg, idx) => (
                <Fragment key={`${seg}-${idx}`}>
                  <span className="max-w-[120px] shrink-0 truncate text-[13px] text-tertiary">{seg}</span>
                  <span className="mx-1.5 shrink-0 text-[12px] text-placeholder">/</span>
                </Fragment>
              ))}
              <span className="min-w-0 truncate font-medium text-primary">{selectedMeta.targetLabel}</span>
            </div>
          )}
        </div>

        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-tertiary transition-transform duration-150",
            isOpen && "rotate-180 text-[#3370FF] dark:text-[#5B8CFF]"
          )}
        />
      </button>

      {isOpen && (
        <div className="absolute top-full right-0 left-0 z-50 mt-1.5 flex max-h-[316px] flex-col overflow-hidden rounded-xl border border-[#DCE0E8] bg-surface-1 shadow-[0_10px_28px_rgba(15,23,42,0.12),0_2px_8px_rgba(15,23,42,0.06)] dark:border-strong">
          <DocumentLocationTree
            value={value}
            nodes={nodes}
            foldersOnly={foldersOnly}
            disabled={disabled}
            autoFocusSearch
            onSelect={(nextVal) => {
              onChange(nextVal);
              setIsOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
