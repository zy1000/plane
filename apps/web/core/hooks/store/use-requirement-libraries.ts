import { useCallback, useEffect, useRef, useState } from "react";
import type {
  TCreateRequirementLibraryPayload,
  TRequirementLibrary,
  TUpdateRequirementLibraryPayload,
} from "@plane/types";
import { RequirementService } from "@/services/requirement.service";

const requirementService = new RequirementService();

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const payload = error as { error?: string; detail?: string };
    return payload.error ?? payload.detail ?? "Unable to load requirement libraries.";
  }
  return "Unable to load requirement libraries.";
};

export const useRequirementLibraries = (workspaceSlug: string | undefined) => {
  const [libraries, setLibraries] = useState<TRequirementLibrary[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug));
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 拖动排序先改本地再请求，失败时用它回滚
  const librariesRef = useRef(libraries);
  librariesRef.current = libraries;

  const upsertLibrary = useCallback((library: TRequirementLibrary) => {
    setLibraries((current) => {
      const index = current.findIndex((item) => item.id === library.id);
      // 新建的库后端排在最后（sort_order 取当前最大 + 步长），本地也追加到末尾
      if (index === -1) return [...current, library];
      return current.map((item) => (item.id === library.id ? library : item));
    });
  }, []);

  const fetchLibraries = useCallback(async () => {
    if (!workspaceSlug) return [];
    setIsLoading(true);
    setError(null);
    try {
      const response = await requirementService.listLibraries(workspaceSlug);
      setLibraries(response);
      return response;
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      throw requestError;
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug]);

  useEffect(() => {
    void fetchLibraries().catch(() => undefined);
  }, [fetchLibraries]);

  const createLibrary = useCallback(
    async (payload: TCreateRequirementLibraryPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await requirementService.createLibrary(workspaceSlug, payload);
        upsertLibrary(response);
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [upsertLibrary, workspaceSlug]
  );

  const updateLibrary = useCallback(
    async (libraryId: string, payload: TUpdateRequirementLibraryPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await requirementService.updateLibrary(workspaceSlug, libraryId, payload);
        upsertLibrary(response);
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [upsertLibrary, workspaceSlug]
  );

  const deleteLibrary = useCallback(
    async (libraryId: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        await requirementService.deleteLibrary(workspaceSlug, libraryId);
        setLibraries((current) => current.filter((item) => item.id !== libraryId));
      } finally {
        setIsMutating(false);
      }
    },
    [workspaceSlug]
  );

  /**
   * 批量删除。后端没有批量接口，这里并发调单个删除。
   * 用 allSettled 而不是 all：部分失败时已成功的那些也要从本地列表里摘掉，
   * 再把第一个失败抛出去让调用方提示。
   */
  const deleteLibraries = useCallback(
    async (libraryIds: string[]) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      if (libraryIds.length === 0) return;
      setIsMutating(true);
      try {
        const results = await Promise.allSettled(
          libraryIds.map((libraryId) => requirementService.deleteLibrary(workspaceSlug, libraryId))
        );
        const deletedLibraryIds = new Set(
          results.flatMap((result, index) => (result.status === "fulfilled" ? [libraryIds[index]] : []))
        );
        setLibraries((current) => current.filter((item) => !deletedLibraryIds.has(item.id)));
        const failedResult = results.find((result) => result.status === "rejected");
        if (failedResult?.status === "rejected") throw failedResult.reason;
      } finally {
        setIsMutating(false);
      }
    },
    [workspaceSlug]
  );

  /**
   * 拖动排序，松手即存：orderedIds 是全部库或当前看到的那几个库的新顺序。
   * 先在本地换好（与后端同一口径 —— 这几个库在全量列表里占的位置不变，位置上的库换成新顺序），
   * 再请求；失败回滚到拖动前并把错误抛给调用方提示。
   */
  const reorderLibraries = useCallback(
    async (orderedIds: string[]) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      const snapshot = librariesRef.current;
      const byId = new Map(snapshot.map((library) => [library.id, library]));
      const requested = new Set(orderedIds);
      let cursor = 0;
      setLibraries(
        snapshot.map((library) => {
          if (!requested.has(library.id)) return library;
          const next = byId.get(orderedIds[cursor]);
          cursor += 1;
          return next ?? library;
        })
      );
      try {
        await requirementService.reorderLibraries(workspaceSlug, orderedIds);
      } catch (requestError) {
        setLibraries(snapshot);
        throw requestError;
      }
    },
    [workspaceSlug]
  );

  /** 删了分组模块（含子树）后，挂在上面的库后端已回到未归类，本地同步一下 */
  const detachModules = useCallback((moduleIds: Set<string>) => {
    setLibraries((current) =>
      current.map((library) =>
        library.module_id && moduleIds.has(library.module_id) ? { ...library, module_id: null } : library
      )
    );
  }, []);

  return {
    libraries,
    isLoading,
    isMutating,
    error,
    fetchLibraries,
    createLibrary,
    updateLibrary,
    deleteLibrary,
    deleteLibraries,
    reorderLibraries,
    detachModules,
    upsertLibrary,
  };
};
