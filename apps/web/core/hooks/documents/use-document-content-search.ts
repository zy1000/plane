import { useEffect, useRef, useState } from "react";
import { ProjectPageService } from "@/services/page/project-page.service";
import type { TProjectPageSearchMatch } from "@/services/page/project-page.service";

const pageService = new ProjectPageService();

/**
 * 项目文档正文全文检索 Hook：防抖调用后端 /pages/search/，返回按文档 ID 索引的命中摘要。
 */
export function useDocumentContentSearch(
  workspaceSlug: string | undefined,
  projectId: string | undefined,
  query: string
): {
  matchMap: Record<string, TProjectPageSearchMatch>;
  isSearching: boolean;
} {
  const [matchMap, setMatchMap] = useState<Record<string, TProjectPageSearchMatch>>({});
  const [isSearching, setIsSearching] = useState(false);
  const reqIdRef = useRef(0);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !workspaceSlug || !projectId) {
      reqIdRef.current += 1;
      setMatchMap({});
      setIsSearching(false);
      return;
    }

    const reqId = ++reqIdRef.current;
    setIsSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const rows = await pageService.searchPages(workspaceSlug, projectId, trimmed);
        if (reqIdRef.current !== reqId) return;
        const nextMap: Record<string, TProjectPageSearchMatch> = {};
        for (const row of rows) {
          if (row.id) nextMap[row.id] = row;
        }
        setMatchMap(nextMap);
      } catch {
        if (reqIdRef.current === reqId) {
          setMatchMap({});
        }
      } finally {
        if (reqIdRef.current === reqId) {
          setIsSearching(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
    };
  }, [workspaceSlug, projectId, query]);

  return { matchMap, isSearching };
}
