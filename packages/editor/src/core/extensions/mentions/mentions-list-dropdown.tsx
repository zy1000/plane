/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { FloatingOverlay } from "@floating-ui/react";
import type { SuggestionProps } from "@tiptap/suggestion";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { debounce } from "lodash-es";
// plane utils
import { useOutsideClickDetector } from "@plane/hooks";
import { cn } from "@plane/utils";
// helpers
import { DROPDOWN_NAVIGATION_KEYS, getNextValidIndex } from "@/helpers/tippy";
// types
import type { TMentionHandler, TMentionSection, TMentionSuggestion } from "@/types";

export type MentionsListDropdownProps = SuggestionProps<TMentionSection, TMentionSuggestion> &
  Pick<TMentionHandler, "searchCallback"> & {
    onClose: () => void;
  };

const ALL_TAB_LIMIT_WHEN_EMPTY_QUERY = 3;

export const MentionsListDropdown = forwardRef(function MentionsListDropdown(props: MentionsListDropdownProps, ref) {
  const { command, query, searchCallback, onClose } = props;
  // states
  const [sections, setSections] = useState<TMentionSection[]>([]);
  const [activeTab, setActiveTab] = useState<string>("all");
  const [selectedIndex, setSelectedIndex] = useState({
    section: 0,
    item: 0,
  });
  const [isLoading, setIsLoading] = useState(false);
  // refs
  const dropdownContainer = useRef<HTMLDivElement>(null);

  const hasMultiSections = sections.length > 1;
  const effectiveActiveTab = useMemo(() => {
    if (!hasMultiSections || activeTab === "all") return "all";
    return sections.some((s) => s.key === activeTab) ? activeTab : "all";
  }, [activeTab, hasMultiSections, sections]);

  const visibleSections = useMemo<Array<TMentionSection & { totalCount: number }>>(() => {
    if (!hasMultiSections) {
      return sections
        .filter((s) => s.items.length > 0)
        .map((s) => ({ ...s, totalCount: s.items.length }));
    }
    if (effectiveActiveTab !== "all") {
      const target = sections.find((s) => s.key === effectiveActiveTab);
      if (!target || target.items.length === 0) return [];
      return [{ ...target, totalCount: target.items.length }];
    }
    const isBlankQuery = !(query || "").trim();
    return sections
      .filter((s) => s.items.length > 0)
      .map((s) => ({
        ...s,
        totalCount: s.items.length,
        items: isBlankQuery ? s.items.slice(0, ALL_TAB_LIMIT_WHEN_EMPTY_QUERY) : s.items,
      }));
  }, [effectiveActiveTab, hasMultiSections, query, sections]);

  const activeSectionMeta = useMemo(
    () => (effectiveActiveTab !== "all" ? sections.find((s) => s.key === effectiveActiveTab) : undefined),
    [effectiveActiveTab, sections]
  );

  const selectItem = useCallback(
    (sectionIndex: number, itemIndex: number) => {
      try {
        const item = visibleSections?.[sectionIndex]?.items?.[itemIndex];
        const transactionId = uuidv4();
        if (item) {
          command({
            ...item,
            id: transactionId,
          });
        }
      } catch (error) {
        console.error("Error selecting mention item:", error);
      }
    },
    [command, visibleSections]
  );

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (!DROPDOWN_NAVIGATION_KEYS.includes(event.key)) return false;

      if (event.key === "Enter") {
        selectItem(selectedIndex.section, selectedIndex.item);
        return true;
      }

      const newIndex = getNextValidIndex({
        event,
        sections: visibleSections,
        selectedIndex,
      });
      if (newIndex) {
        setSelectedIndex(newIndex);
      }

      return true;
    },
  }));

  // initialize the select index to 0 by default
  useEffect(() => {
    setSelectedIndex({
      section: 0,
      item: 0,
    });
  }, [visibleSections]);

  // 请求序号防竞态：防止更早发起的慢请求（如空词全量搜索）晚返回时覆盖新关键词结果
  const searchSeqRef = useRef(0);

  // debounced search callback
  const debouncedSearchCallback = useCallback(
    debounce(async (searchQuery: string, seq: number) => {
      try {
        const sectionsResponse = await searchCallback?.(searchQuery);
        if (seq !== searchSeqRef.current) return;
        if (sectionsResponse) {
          setSections(sectionsResponse);
        }
      } catch (error) {
        if (seq !== searchSeqRef.current) return;
        console.error("Failed to fetch suggestions:", error);
      } finally {
        if (seq === searchSeqRef.current) {
          setIsLoading(false);
        }
      }
    }, 250),
    [searchCallback]
  );

  // trigger debounced search when query changes
  useEffect(() => {
    if (query !== undefined && query !== null) {
      const seq = ++searchSeqRef.current;
      setIsLoading(true);
      void debouncedSearchCallback(query, seq);
    }
  }, [query, debouncedSearchCallback]);

  // cancel pending debounced calls on unmount
  useEffect(
    () => () => {
      searchSeqRef.current += 1;
      debouncedSearchCallback.cancel();
    },
    [debouncedSearchCallback]
  );

  // scroll to the dropdown item when navigating via keyboard
  useLayoutEffect(() => {
    const container = dropdownContainer?.current;
    if (!container) return;

    const item = container.querySelector(`#mention-item-${selectedIndex.section}-${selectedIndex.item}`) as HTMLElement;
    if (item) {
      const containerRect = container.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();

      const isItemInView = itemRect.top >= containerRect.top && itemRect.bottom <= containerRect.bottom;

      if (!isItemInView) {
        item.scrollIntoView({ block: "nearest" });
      }
    }
  }, [selectedIndex]);

  useOutsideClickDetector(dropdownContainer, onClose);

  return (
    <>
      {/* Backdrop */}
      <FloatingOverlay
        style={{
          zIndex: 99,
        }}
        lockScroll
      />
      <div
        ref={dropdownContainer}
        className={cn(
          "relative flex max-h-96 flex-col overflow-hidden rounded-lg border-[0.5px] border-strong bg-surface-1 shadow-raised-200",
          hasMultiSections ? "w-[22rem]" : "w-[18rem]"
        )}
        style={{
          zIndex: 100,
        }}
        onClick={(e) => {
          e.stopPropagation();
        }}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {hasMultiSections && (
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-subtle bg-layer-1/60 px-2 py-1.5">
            <button
              type="button"
              onClick={() => setActiveTab("all")}
              className={cn(
                "rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
                effectiveActiveTab === "all"
                  ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                  : "text-secondary hover:bg-layer-2 hover:text-primary"
              )}
            >
              全部
            </button>
            {sections.map((sec) => {
              const isTabActive = effectiveActiveTab === sec.key;
              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => setActiveTab(sec.key)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
                    isTabActive
                      ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                      : "text-secondary hover:bg-layer-2 hover:text-primary"
                  )}
                >
                  <span>{sec.shortTitle || sec.title || sec.key}</span>
                  {sec.items.length > 0 && (
                    <span className="text-[10px] opacity-70">{sec.items.length}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 space-y-2.5 overflow-y-auto px-2 py-2">
          {isLoading ? (
            <div className="py-4 text-center text-13 text-placeholder">搜索中...</div>
          ) : visibleSections.length ? (
            visibleSections.map((section, sectionIndex) => (
              <div key={section.key} className="space-y-1">
                {section.title && (
                  <div className="flex items-center justify-between px-1">
                    <h6 className="text-11 font-semibold text-tertiary">{section.title}</h6>
                    {effectiveActiveTab === "all" && section.totalCount > section.items.length && (
                      <button
                        type="button"
                        onClick={() => setActiveTab(section.key)}
                        className="text-[11px] text-accent-primary hover:underline"
                      >
                        更多（{section.totalCount}）
                      </button>
                    )}
                  </div>
                )}
                {section.items.map((item, itemIndex) => {
                  const isSelected = sectionIndex === selectedIndex.section && itemIndex === selectedIndex.item;

                  return (
                    <button
                      key={item.id}
                      id={`mention-item-${sectionIndex}-${itemIndex}`}
                      type="button"
                      className={cn(
                        "flex w-full items-center gap-2 truncate rounded-sm px-1.5 py-1.5 text-left text-12 text-secondary hover:bg-layer-1-hover",
                        {
                          "bg-layer-1-hover text-primary": isSelected,
                        }
                      )}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        selectItem(sectionIndex, itemIndex);
                      }}
                      onMouseEnter={() =>
                        setSelectedIndex({
                          section: sectionIndex,
                          item: itemIndex,
                        })
                      }
                    >
                      <span className="grid size-4.5 flex-shrink-0 place-items-center">{item.icon}</span>
                      {item.subTitle && (
                        <h5 className="flex-shrink-0 font-mono text-11 whitespace-nowrap text-tertiary">
                          {item.subTitle}
                        </h5>
                      )}
                      <p className="flex-grow truncate">{item.title}</p>
                    </button>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="py-5 text-center text-12.5 text-placeholder">
              {activeSectionMeta?.emptyText || "暂无匹配项"}
            </div>
          )}
        </div>
      </div>
    </>
  );
});

MentionsListDropdown.displayName = "MentionsListDropdown";
