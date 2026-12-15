import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronRight,
  Clock,
  CornerDownLeft,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Lock,
  Pencil,
  Star,
  X,
} from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Tooltip } from "@plane/propel/tooltip";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { cn } from "@plane/utils";
import { buildAncestorChain } from "@/hooks/documents";
import type { TTranslateFn } from "./page-errors";

export type TAddressTabKey = "all" | "recent" | "public" | "private" | "starred";

type TPathEntry = {
  key: string;
  kind: "root" | "tab" | "folder" | "doc";
  label: string;
  displayPath: string;
  /** 不含分区的简短路径（如 123/这是一级文档） */
  shortPath: string;
  /** 含分区的完整路径（如 公开文档/123/这是一级文档） */
  fullPath: string;
  node?: TPage;
  childCount: number;
  tabTarget?: TAddressTabKey;
};

function getNodeTitle(node: TPage, t: TTranslateFn): string {
  return node.name?.trim() || (node.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"));
}

function normalizePathInput(raw: string): string {
  return raw
    .trim()
    .replace(/[\\>›／]+/g, "/")
    .replace(/\s*\/\s*/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
}

function stripLeadingRootPrefix(normalized: string, allRootLabel: string): string {
  const rootNorm = allRootLabel.toLowerCase();
  if (normalized === rootNorm) return "";
  if (normalized.startsWith(`${rootNorm}/`)) return normalized.slice(rootNorm.length + 1);
  return normalized;
}

type Props = {
  nodes: TPage[];
  activeContainer: TPage | null;
  containerPathChain: TPage[];
  activeTab: TAddressTabKey;
  searchQuery: string;
  currentSummaryText: string;
  directChildCountMap: Map<string, number>;
  canGoUp: boolean;
  addressDropKey: string | null;
  onGoUp: () => void;
  onSelectFolder: (folderId: string | null) => void;
  onSelectDocument: (pageId: string) => void;
  onSelectTab: (tab: TAddressTabKey) => void;
  onAddressDragOver: (e: React.DragEvent, targetParentId: string | null, key: string) => void;
  onAddressDragLeave: (key: string) => void;
  onAddressDrop: (e: React.DragEvent, targetParentId: string | null) => void;
};

/** Windows 资源管理器风格可编辑文件路径地址栏（面包屑直跳 + 拖放移入 + 原地编辑路径联想直达） */
export function DocumentAddressBar(props: Props) {
  const {
    nodes,
    activeContainer,
    containerPathChain,
    activeTab,
    searchQuery,
    currentSummaryText,
    directChildCountMap,
    canGoUp,
    addressDropKey,
    onGoUp,
    onSelectFolder,
    onSelectDocument,
    onSelectTab,
    onAddressDragOver,
    onAddressDragLeave,
    onAddressDrop,
  } = props;
  const { t } = useTranslation();

  const allLabel = t("project_page.sections.all");
  const publicLabel = t("project_page.sections.public");
  const privateLabel = t("project_page.sections.private");
  const recentLabel = t("project_page.sections.recent");
  const starredLabel = t("project_page.sections.starred");
  const tabLabels: Record<TAddressTabKey, string> = {
    all: "全部",
    recent: recentLabel,
    public: publicLabel,
    private: privateLabel,
    starred: starredLabel,
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [pathError, setPathError] = useState<string | null>(null);

  const currentEditablePath = useMemo(() => {
    if (containerPathChain.length > 0) {
      const section = (containerPathChain[0].access ?? 0) === EPageAccess.PRIVATE ? privateLabel : publicLabel;
      return [section, ...containerPathChain.map((n) => getNodeTitle(n, t))].join("/");
    }
    if (activeTab === "public") return publicLabel;
    if (activeTab === "private") return privateLabel;
    if (activeTab === "recent") return `${allLabel}/${recentLabel}`;
    if (activeTab === "starred") return `${allLabel}/${starredLabel}`;
    return allLabel;
  }, [containerPathChain, activeTab, allLabel, publicLabel, privateLabel, recentLabel, starredLabel, t]);

  // 预构建全项目路径索引表（支持按完整路径、简短路径或名称精准直达）
  const pathEntries = useMemo<TPathEntry[]>(() => {
    const list: TPathEntry[] = [
      {
        key: "root:all",
        kind: "root",
        label: allLabel,
        displayPath: allLabel,
        shortPath: "",
        fullPath: allLabel,
        childCount: 0,
        tabTarget: "all",
      },
      {
        key: "tab:public",
        kind: "tab",
        label: publicLabel,
        displayPath: publicLabel,
        shortPath: publicLabel,
        fullPath: publicLabel,
        childCount: 0,
        tabTarget: "public",
      },
      {
        key: "tab:private",
        kind: "tab",
        label: privateLabel,
        displayPath: privateLabel,
        shortPath: privateLabel,
        fullPath: privateLabel,
        childCount: 0,
        tabTarget: "private",
      },
      {
        key: "tab:recent",
        kind: "tab",
        label: recentLabel,
        displayPath: `${allLabel} / ${recentLabel}`,
        shortPath: recentLabel,
        fullPath: `${allLabel}/${recentLabel}`,
        childCount: 0,
        tabTarget: "recent",
      },
      {
        key: "tab:starred",
        kind: "tab",
        label: starredLabel,
        displayPath: `${allLabel} / ${starredLabel}`,
        shortPath: starredLabel,
        fullPath: `${allLabel}/${starredLabel}`,
        childCount: 0,
        tabTarget: "starred",
      },
    ];

    nodes.forEach((node) => {
      if (!node.id) return;
      const section = (node.access ?? 0) === EPageAccess.PRIVATE ? privateLabel : publicLabel;
      const ancestors = buildAncestorChain(nodes, node).map((n) => getNodeTitle(n, t));
      const title = getNodeTitle(node, t);
      const shortSegments = [...ancestors, title];
      const fullSegments = [section, ...shortSegments];
      list.push({
        key: node.id,
        kind: node.is_folder ? "folder" : "doc",
        label: title,
        displayPath: fullSegments.join(" / "),
        shortPath: shortSegments.join("/"),
        fullPath: fullSegments.join("/"),
        node,
        childCount: directChildCountMap.get(node.id) ?? 0,
      });
    });

    return list;
  }, [nodes, directChildCountMap, allLabel, publicLabel, privateLabel, recentLabel, starredLabel, t]);

  // 实时路径联想列表
  const suggestions = useMemo<TPathEntry[]>(() => {
    if (!isEditing) return [];
    const norm = stripLeadingRootPrefix(normalizePathInput(inputValue), allLabel);

    if (!norm) {
      // 清空输入时优先展示根目录与文件夹入口
      return pathEntries.filter((e) => e.kind !== "doc" || e.childCount > 0).slice(0, 8);
    }

    const scored: { entry: TPathEntry; score: number }[] = [];
    for (const entry of pathEntries) {
      const fullNorm = normalizePathInput(entry.fullPath);
      const shortNorm = normalizePathInput(entry.shortPath);
      const labelNorm = entry.label.toLowerCase();

      let score = 0;
      if (fullNorm === norm || shortNorm === norm) {
        score = 100;
      } else if (labelNorm === norm) {
        score = 90;
      } else if (fullNorm.startsWith(norm) || shortNorm.startsWith(norm)) {
        score = 75;
      } else if (labelNorm.startsWith(norm)) {
        score = 65;
      } else if (fullNorm.includes(norm) || shortNorm.includes(norm)) {
        score = 45;
      } else {
        continue;
      }

      // 文件夹与有子文档的目录微加权
      if (entry.kind === "folder") score += 6;
      else if (entry.kind === "root" || entry.kind === "tab") score += 4;
      else if (entry.childCount > 0) score += 2;

      scored.push({ entry, score });
    }

    scored.sort((a, b) => b.score - a.score || a.entry.fullPath.length - b.entry.fullPath.length);
    return scored.slice(0, 8).map((s) => s.entry);
  }, [isEditing, inputValue, pathEntries, allLabel]);

  const [hasNavigatedSuggestions, setHasNavigatedSuggestions] = useState(false);

  useEffect(() => {
    setActiveIndex(0);
    setHasNavigatedSuggestions(false);
  }, [inputValue, isEditing]);

  // 点击外部退出编辑态
  useEffect(() => {
    if (!isEditing) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsEditing(false);
        setPathError(null);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [isEditing]);

  const enterEditMode = () => {
    setInputValue(currentEditablePath);
    setPathError(null);
    setIsEditing(true);
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
  };

  const exitEditMode = () => {
    setIsEditing(false);
    setPathError(null);
  };

  const navigateToEntry = (entry: TPathEntry) => {
    exitEditMode();
    if (entry.kind === "root") {
      onSelectFolder(null);
      onSelectTab("all");
      return;
    }
    if (entry.kind === "tab" && entry.tabTarget) {
      onSelectFolder(null);
      onSelectTab(entry.tabTarget);
      return;
    }
    if (entry.node?.id) {
      if (entry.node.is_folder || entry.childCount > 0) {
        onSelectFolder(entry.node.id);
      } else {
        onSelectDocument(entry.node.id);
      }
    }
  };

  const handleSubmitPath = () => {
    const rawTrimmed = inputValue.trim();
    const norm = stripLeadingRootPrefix(normalizePathInput(rawTrimmed), allLabel);

    // 空路径或「/」「全部文档」直达根目录
    if (!norm) {
      exitEditMode();
      onSelectFolder(null);
      onSelectTab("all");
      return;
    }

    // 用户通过方向键明确选中下拉项时，优先尊重高亮项（避免同名文档/目录永远跳到第 1 项）
    if (hasNavigatedSuggestions && suggestions.length > 0 && suggestions[activeIndex]) {
      navigateToEntry(suggestions[activeIndex]);
      return;
    }

    // 1. 优先精确匹配完整路径或简短路径
    const exactPathMatch = pathEntries.find((e) => {
      const fullNorm = normalizePathInput(e.fullPath);
      const shortNorm = normalizePathInput(e.shortPath);
      return fullNorm === norm || (shortNorm !== "" && shortNorm === norm);
    });
    if (exactPathMatch) {
      navigateToEntry(exactPathMatch);
      return;
    }

    // 2. 其次若存在下拉高亮项且用户已浏览选择，或精确匹配节点名
    const exactLabelMatch = pathEntries.find((e) => e.label.toLowerCase() === norm);
    if (exactLabelMatch) {
      navigateToEntry(exactLabelMatch);
      return;
    }

    if (suggestions.length > 0 && suggestions[activeIndex]) {
      navigateToEntry(suggestions[activeIndex]);
      return;
    }

    setPathError(`未找到路径「${rawTrimmed}」`);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      exitEditMode();
      return;
    }
    if (e.key === "ArrowDown") {
      if (suggestions.length > 0) {
        e.preventDefault();
        setHasNavigatedSuggestions(true);
        setActiveIndex((idx) => (idx + 1) % suggestions.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      if (suggestions.length > 0) {
        e.preventDefault();
        setHasNavigatedSuggestions(true);
        setActiveIndex((idx) => (idx - 1 + suggestions.length) % suggestions.length);
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      handleSubmitPath();
    }
  };

  return (
    <div className="flex shrink-0 items-center gap-2 px-7 pb-3">
      <Tooltip tooltipContent="返回上一级" position="bottom" openDelay={120}>
        <button
          type="button"
          disabled={!canGoUp}
          onClick={onGoUp}
          aria-label="返回上一级"
          className="grid size-8.5 shrink-0 place-items-center rounded-lg border border-subtle bg-surface-1 text-secondary transition-colors hover:bg-layer-1 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ArrowUp className="size-4" />
        </button>
      </Tooltip>

      <div ref={containerRef} className="relative min-w-0 flex-1">
        {isEditing ? (
          /* 编辑态：可输入路径 + 回车直达 + 联想下拉 */
          <div
            className={cn(
              "flex h-8.5 w-full items-center gap-1.5 rounded-lg border bg-surface-1 px-2.5 transition-all",
              pathError
                ? "border-danger-strong ring-2 ring-danger-subtle"
                : "border-[#3370FF] ring-2 ring-[#3370FF]/12 dark:border-[#5B8CFF]"
            )}
          >
            <FolderOpen className="size-4 shrink-0 text-[#F5A623]" />
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value);
                if (pathError) setPathError(null);
              }}
              onKeyDown={handleKeyDown}
              placeholder={t("project_page.placeholders.address_bar")}
              aria-label="编辑文件路径"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-primary outline-none placeholder:text-placeholder"
            />
            <Tooltip tooltipContent="前往该路径（Enter）" position="bottom" openDelay={120}>
              <button
                type="button"
                onClick={handleSubmitPath}
                aria-label="前往该路径"
                className="grid size-6 shrink-0 place-items-center rounded-md text-[#3370FF] transition-colors hover:bg-[#3370FF]/10 dark:text-[#7BA4FF]"
              >
                <CornerDownLeft className="size-3.5" />
              </button>
            </Tooltip>
            <Tooltip tooltipContent="取消编辑（Esc）" position="bottom" openDelay={120}>
              <button
                type="button"
                onClick={exitEditMode}
                aria-label="取消编辑路径"
                className="grid size-6 shrink-0 place-items-center rounded-md text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
              >
                <X className="size-3.5" />
              </button>
            </Tooltip>
          </div>
        ) : (
          /* 浏览态：点击路径段跳转 / 拖放到路径段移入 / 点击空白处或编辑按钮原地编辑路径 */
          <nav
            aria-label="文件路径"
            onClick={(e) => {
              if (e.target === e.currentTarget) enterEditMode();
            }}
            className="group/bar flex h-8.5 min-w-0 cursor-text items-center gap-1 rounded-lg border border-subtle bg-[#F7F8FA] px-2.5 transition-colors hover:border-strong dark:bg-surface-2/70"
          >
            <FolderOpen className="mr-1 size-4 shrink-0 text-[#F5A623]" />

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectFolder(null);
                if (activeTab !== "all") onSelectTab("all");
              }}
              onDragOver={(e) => onAddressDragOver(e, null, "root")}
              onDragLeave={() => onAddressDragLeave("root")}
              onDrop={(e) => onAddressDrop(e, null)}
              className={`text-[13px] ${cn(
                "shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 transition-all",
                !activeContainer && activeTab === "all"
                  ? "font-medium text-primary"
                  : "text-secondary hover:bg-surface-1 hover:text-primary",
                addressDropKey === "root" &&
                  "bg-[#3370FF]/12 font-medium text-[#3370FF] outline-1 outline-dashed outline-[#3370FF]"
              )}`}
            >
              {allLabel}
            </button>

            {!activeContainer && activeTab !== "all" && (
              <>
                <ChevronRight className="size-3.5 shrink-0 text-placeholder" />
                <span className="truncate px-1 text-[13px] font-medium text-primary">{tabLabels[activeTab]}</span>
              </>
            )}

            {containerPathChain.map((node, idx) => {
              const isLast = idx === containerPathChain.length - 1;
              const nid = node.id ?? "";
              const label = getNodeTitle(node, t);
              return (
                <span key={nid || idx} className="flex min-w-0 items-center gap-1">
                  <ChevronRight className="size-3.5 shrink-0 text-placeholder" />
                  {isLast ? (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        enterEditMode();
                      }}
                      className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[13px] font-medium text-primary"
                      title={`${label}（点击编辑路径）`}
                    >
                      {!node.is_folder && <FileText className="size-3.5 shrink-0 text-[#3370FF] dark:text-[#5B8CFF]" />}
                      <span className="truncate">{label}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (nid) onSelectFolder(nid);
                      }}
                      onDragOver={(e) => nid && onAddressDragOver(e, nid, nid)}
                      onDragLeave={() => nid && onAddressDragLeave(nid)}
                      onDrop={(e) => nid && onAddressDrop(e, nid)}
                      title={label}
                      className={`text-[13px] ${cn(
                        "max-w-[180px] cursor-pointer truncate rounded-md px-1.5 py-0.5 text-secondary transition-all hover:bg-surface-1 hover:text-primary",
                        addressDropKey === nid &&
                          "bg-[#3370FF]/12 font-medium text-[#3370FF] outline-1 outline-dashed outline-[#3370FF]"
                      )}`}
                    >
                      {label}
                    </button>
                  )}
                </span>
              );
            })}

            {searchQuery.trim() && (
              <>
                <ChevronRight className="size-3.5 shrink-0 text-placeholder" />
                <span className="truncate px-1 text-[12.5px] text-tertiary">搜索「{searchQuery.trim()}」</span>
              </>
            )}

            <div
              onClick={enterEditMode}
              title="点击编辑路径"
              className="h-full min-w-6 flex-1 cursor-text"
            />

            <span className="hidden shrink-0 pr-1 text-[12px] text-tertiary sm:inline">{currentSummaryText}</span>

            <Tooltip tooltipContent="编辑路径快速跳转" position="bottom" openDelay={120}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  enterEditMode();
                }}
                aria-label="编辑路径"
                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-tertiary transition-colors hover:bg-surface-1 hover:text-[#3370FF]"
              >
                <Pencil className="size-3.5" />
              </button>
            </Tooltip>
          </nav>
        )}

        {/* 编辑态实时路径联想与错误提示浮层 */}
        {isEditing && (
          <div className="absolute top-full right-0 left-0 z-40 mt-1.5 overflow-hidden rounded-xl border border-[#DCE0E8] bg-surface-1 shadow-[0_12px_32px_rgba(15,23,42,0.12),0_2px_8px_rgba(15,23,42,0.06)] dark:border-strong">
            {pathError && (
              <div className="border-b border-danger-subtle bg-danger-subtle/35 px-3.5 py-2 text-[12.5px] text-danger-primary">
                {pathError}
              </div>
            )}

            {suggestions.length === 0 ? (
              <div className="px-4 py-5 text-center text-[12.5px] text-tertiary">
                {t("project_page.states.address_no_match")}
              </div>
            ) : (
              <div className="max-h-[260px] overflow-y-auto p-1.5">
                {suggestions.map((entry, idx) => {
                  const isActive = idx === activeIndex;
                  const actionHint =
                    entry.kind === "doc"
                      ? entry.childCount > 0
                        ? t("project_page.labels.sub_count", { count: entry.childCount })
                        : t("project_page.actions.open")
                      : "进入目录";

                  return (
                    <button
                      key={entry.key}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        navigateToEntry(entry);
                      }}
                      className={`text-left text-[13px] ${cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
                        isActive
                          ? "bg-[#3370FF]/10 text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                          : "text-primary hover:bg-layer-1"
                      )}`}
                    >
                      <span className="inline-flex size-4 shrink-0 items-center justify-center">
                        {entry.kind === "root" && <Globe className="size-4 text-[#3370FF] dark:text-[#5B8CFF]" />}
                        {entry.kind === "tab" &&
                          (entry.tabTarget === "private" ? (
                            <Lock className="size-3.5 text-secondary" />
                          ) : entry.tabTarget === "recent" ? (
                            <Clock className="size-3.5 text-secondary" />
                          ) : entry.tabTarget === "starred" ? (
                            <Star className="size-3.5 text-[#F5A623]" />
                          ) : (
                            <Globe className="size-4 text-[#3370FF] dark:text-[#5B8CFF]" />
                          ))}
                        {entry.kind === "folder" && <Folder className="size-4 fill-current text-[#F5A623]" />}
                        {entry.kind === "doc" && <FileText className="size-3.5 text-[#3370FF] dark:text-[#5B8CFF]" />}
                      </span>

                      <span className="max-w-[180px] shrink-0 truncate font-medium">{entry.label}</span>

                      <span className="min-w-0 flex-1 truncate text-[12px] text-tertiary">{entry.displayPath}</span>

                      <span
                        className={`text-[11px] ${cn(
                          "shrink-0 rounded px-1.5 py-0.5",
                          isActive
                            ? "bg-[#3370FF]/12 text-[#3370FF] dark:bg-[#5B8CFF]/20 dark:text-[#7BA4FF]"
                            : "bg-layer-2 text-tertiary"
                        )}`}
                      >
                        {actionHint}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
