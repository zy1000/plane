import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, MoreHorizontal, X } from "lucide-react";
import type { TPage, TPageVersion } from "@plane/types";
import { cn } from "@plane/utils";
import { formatDocDateTimeCompact, getDocAvatarChar, getDocAvatarColor } from "./document-ui.helper";
import { buildHistoryDisplayEntries } from "./version-diff.helper";

type Props = {
  page: TPage;
  versions: TPageVersion[];
  isVersionsLoading: boolean;
  activePreviewVersionId: string | null;
  canEdit: boolean;
  canCreate: boolean;
  onClose: () => void;
  onSelectVersion: (versionId: string | null) => void;
  onOpenCreateNamedVersion: () => void;
  onOpenEditNamedVersion: (version: TPageVersion) => void;
  onRequestRestoreVersion: (version: TPageVersion) => void;
  onRequestCopyVersion: (version: TPageVersion) => void;
  onRequestUnmarkNamedVersion: (version: TPageVersion) => void;
};

export function DocumentHistoryPanel(props: Props) {
  const {
    page,
    versions,
    isVersionsLoading,
    activePreviewVersionId,
    canEdit,
    canCreate,
    onClose,
    onSelectVersion,
    onOpenCreateNamedVersion,
    onOpenEditNamedVersion,
    onRequestRestoreVersion,
    onRequestCopyVersion,
    onRequestUnmarkNamedVersion,
  } = props;

  const [filterMode, setFilterMode] = useState<"all" | "named">("all");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [openMenuVersionId, setOpenMenuVersionId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const canMutateVersion = Boolean(canEdit && !page.is_locked && !page.archived_at);

  useEffect(() => {
    setExpandedGroups({});
    setOpenMenuVersionId(null);
  }, [page.id]);

  useEffect(() => {
    if (!openMenuVersionId) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuVersionId(null);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [openMenuVersionId]);

  const namedCount = useMemo(() => versions.filter((v) => Boolean(v.is_named)).length, [versions]);
  const entries = useMemo(() => buildHistoryDisplayEntries(versions, filterMode), [versions, filterMode]);

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const renderVersionItem = (ver: TPageVersion) => {
    const isSelected = activePreviewVersionId === ver.id;
    const isNamed = Boolean(ver.is_named);
    const authorName = ver.owned_by_detail?.display_name || "项目成员";
    const authorColor = getDocAvatarColor(ver.owned_by || authorName);
    const timeLabel = formatDocDateTimeCompact(ver.last_saved_at);
    const isMenuOpen = openMenuVersionId === ver.id;
    const hasActionsMenu = canMutateVersion || canCreate;

    return (
      <div
        key={ver.id}
        role="button"
        tabIndex={0}
        onClick={() => onSelectVersion(ver.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectVersion(ver.id);
          }
        }}
        className={cn(
          "group relative mb-1 cursor-pointer rounded-lg px-3 py-2.5 text-left transition-colors",
          isSelected
            ? "bg-[#3370FF]/10 dark:bg-[#5B8CFF]/16"
            : "hover:bg-layer-1/70"
        )}
      >
        {isSelected && (
          <span className="absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-r bg-[#3370FF] dark:bg-[#5B8CFF]" />
        )}

        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-[13px] font-semibold leading-snug break-all text-primary">
              {isNamed ? ver.version_name : timeLabel}
            </span>
            {isNamed && (
              <span className="inline-flex h-4.5 shrink-0 items-center rounded bg-[#3370FF]/12 px-1.5 text-[10.5px] font-semibold text-[#3370FF] dark:bg-[#5B8CFF]/20 dark:text-[#7BA4FF]">
                命名
              </span>
            )}
          </div>

          {hasActionsMenu && (
            <div className="relative shrink-0" ref={isMenuOpen ? menuContainerRef : undefined}>
              <button
                type="button"
                aria-label="版本操作"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenuVersionId((cur) => (cur === ver.id ? null : ver.id));
                }}
                className="grid size-6 place-items-center rounded text-tertiary opacity-70 transition-all hover:bg-layer-1 hover:text-primary group-hover:opacity-100"
              >
                <MoreHorizontal className="size-3.5" />
              </button>

              {isMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-6.5 right-0 z-30 w-36 rounded-lg border border-subtle bg-surface-1 p-1.5 shadow-raised-200"
                >
                  {canMutateVersion && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuVersionId(null);
                        onOpenEditNamedVersion(ver);
                      }}
                      className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[12.5px] text-primary hover:bg-layer-1"
                    >
                      {isNamed ? "编辑版本信息" : "标记为命名版本"}
                    </button>
                  )}
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuVersionId(null);
                        onRequestCopyVersion(ver);
                      }}
                      className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[12.5px] text-primary hover:bg-layer-1"
                    >
                      另存为副本
                    </button>
                  )}
                  {canMutateVersion && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuVersionId(null);
                        onRequestRestoreVersion(ver);
                      }}
                      className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[12.5px] text-primary hover:bg-layer-1"
                    >
                      还原此版本
                    </button>
                  )}
                  {canMutateVersion && isNamed && (
                    <>
                      <div className="my-1 h-px bg-subtle" />
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuVersionId(null);
                          onRequestUnmarkNamedVersion(ver);
                        }}
                        className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[12.5px] text-danger-primary hover:bg-danger-subtle"
                      >
                        取消命名版本
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {isNamed && ver.version_note && (
          <div className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-secondary">{ver.version_note}</div>
        )}

        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-tertiary">
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <span
              style={{ backgroundColor: authorColor }}
              className="grid size-4 shrink-0 place-items-center rounded-full text-[9px] font-semibold text-white"
            >
              {getDocAvatarChar(authorName)}
            </span>
            <span className="truncate">
              {authorName}
              {isNamed ? ` · ${timeLabel}` : " 自动保存"}
            </span>
          </span>
          {typeof ver.word_count === "number" && ver.word_count > 0 && (
            <span className="shrink-0 whitespace-nowrap">{ver.word_count} 字</span>
          )}
        </div>
      </div>
    );
  };

  const isCurrentSelected = !activePreviewVersionId;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 飞书侧栏顶头：标题 + 创建版本文字链 + 关闭钮 */}
      <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-subtle pr-3 pl-4.5">
        <span className="text-[14.5px] font-semibold text-primary">历史记录</span>
        <div className="flex items-center gap-2">
          {canMutateVersion && (
            <button
              type="button"
              onClick={onOpenCreateNamedVersion}
              className="px-1.5 text-[12.5px] font-medium text-[#3370FF] hover:underline dark:text-[#5B8CFF]"
            >
              创建版本
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="关闭历史记录"
            className="grid size-7 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {/* 系统定稿分段开关：全部记录 / 命名版本 */}
      <div className="shrink-0 border-b border-subtle px-4 py-3">
        <div className="flex gap-0.5 rounded-lg bg-layer-3 p-0.5" role="tablist" aria-label="版本记录筛选">
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === "all"}
            onClick={() => setFilterMode("all")}
            className={`text-[12px] ${cn(
              "h-6.5 flex-1 rounded-md whitespace-nowrap transition-all",
              filterMode === "all"
                ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                : "text-secondary hover:text-primary"
            )}`}
          >
            全部记录
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === "named"}
            onClick={() => setFilterMode("named")}
            className={`text-[12px] ${cn(
              "h-6.5 flex-1 rounded-md whitespace-nowrap transition-all",
              filterMode === "named"
                ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                : "text-secondary hover:text-primary"
            )}`}
          >
            命名版本（{namedCount}）
          </button>
        </div>
      </div>

      {/* 飞书轻盈清单时间轴 */}
      <div className="vertical-scrollbar scrollbar-sm flex-1 overflow-y-auto px-3 py-2.5">
        {isVersionsLoading ? (
          <div className="py-10 text-center text-[12.5px] text-tertiary">正在加载版本历史...</div>
        ) : (
          <div>
            {/* 顶部固定「当前版本」 */}
            <button
              type="button"
              onClick={() => onSelectVersion(null)}
              className={cn(
                "relative mb-1.5 w-full rounded-lg px-3 py-2.5 text-left transition-colors",
                isCurrentSelected ? "bg-[#3370FF]/10 dark:bg-[#5B8CFF]/16" : "hover:bg-layer-1/70"
              )}
            >
              {isCurrentSelected && (
                <span className="absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-r bg-[#3370FF] dark:bg-[#5B8CFF]" />
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary">
                  <span className="size-1.5 rounded-full bg-success-primary" />
                  <span>当前版本</span>
                </span>
                <span className="text-[11px] text-tertiary">实时协同</span>
              </div>
              <div className="mt-1 text-[11.5px] text-tertiary">
                {page.updated_at ? `最近修改于 ${formatDocDateTimeCompact(page.updated_at)}` : "当前最新协同内容"}
              </div>
            </button>

            {/* 历史条目与自动记录折叠组 */}
            {entries.length === 0 ? (
              <div className="py-8 text-center text-[12.5px] text-placeholder">
                {filterMode === "named"
                  ? "暂无命名版本，可点击右上角「创建版本」记录重要里程碑"
                  : "暂无历史快照记录"}
              </div>
            ) : (
              entries.map((entry) => {
                if (entry.kind === "single") {
                  return renderVersionItem(entry.version);
                }
                const expanded = Boolean(expandedGroups[entry.groupKey]);
                const newestTime = formatDocDateTimeCompact(entry.items[0]?.last_saved_at);
                const oldestTime = formatDocDateTimeCompact(entry.items[entry.items.length - 1]?.last_saved_at);
                const groupSummary =
                  entry.items.length > 0 && newestTime !== "—" && oldestTime !== "—" && newestTime !== oldestTime
                    ? `${entry.items.length} 条自动保存记录（${oldestTime} ~ ${newestTime}）`
                    : `${entry.items.length} 条自动保存记录`;
                return (
                  <div key={entry.groupKey} className="my-1">
                    <button
                      type="button"
                      onClick={() => toggleGroup(entry.groupKey)}
                      className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-2 text-left text-[12px] text-tertiary transition-colors hover:bg-layer-1/70 hover:text-primary"
                    >
                      <ChevronRight
                        className={cn("size-3.5 shrink-0 transition-transform duration-150", expanded && "rotate-90")}
                      />
                      <span className="truncate" title={groupSummary}>
                        {groupSummary}
                      </span>
                    </button>
                    {expanded && <div className="mt-0.5 pl-2">{entry.items.map((v) => renderVersionItem(v))}</div>}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
