/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import useSWR, { mutate as globalMutate } from "swr";
import type {
  TEntityLinkedPageItem,
  TPageRelationEntityType,
} from "@/services/page/page-relation.service";
import { pageRelationService } from "@/services/page/page-relation.service";
import { documentRelationsKey, entityPagesKey } from "@/hooks/documents/use-document-relations";

type TArgs = {
  entityType: TPageRelationEntityType;
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  entityId: string | undefined;
  enabled?: boolean;
};

/**
 * 4 类研发实体详情页共用的「关联文档」局部 SWR Hook。
 * - 项目未启用文档或无文档查看权限时后端返回 200 空列表（docs_enabled / can_view_docs 标识），绝不 403；
 * - 每次关联 / 解除同步刷新本端并使受影响文档右侧抽屉缓存失效。
 */
export const useEntityPages = ({ entityType, workspaceSlug, projectId, entityId, enabled = true }: TArgs) => {
  const ready = Boolean(enabled && workspaceSlug && projectId && entityId);
  const swrKey = ready ? entityPagesKey(entityType, workspaceSlug!, projectId!, entityId!) : null;

  const { data, isLoading, mutate } = useSWR(
    swrKey,
    () => pageRelationService.listPagesForEntity(entityType, workspaceSlug!, projectId!, entityId!),
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
    }
  );

  const pages: TEntityLinkedPageItem[] = useMemo(() => data?.results ?? [], [data]);
  const docsEnabled = data?.docs_enabled ?? true;
  const canViewDocs = data?.can_view_docs ?? false;

  const linkPages = useCallback(
    async (pageIds: string[]) => {
      if (!ready || pageIds.length === 0) return;
      const updated = await pageRelationService.linkPagesToEntity(
        entityType,
        workspaceSlug!,
        projectId!,
        entityId!,
        pageIds
      );
      await mutate(updated, { revalidate: false });
      pageIds.forEach((pageId) => {
        void globalMutate(documentRelationsKey(workspaceSlug!, projectId!, pageId));
      });
    },
    [entityId, entityType, mutate, projectId, ready, workspaceSlug]
  );

  const unlinkPage = useCallback(
    async (pageId: string) => {
      if (!ready) return;
      const updated = await pageRelationService.unlinkPageFromEntity(
        entityType,
        workspaceSlug!,
        projectId!,
        entityId!,
        pageId
      );
      await mutate(updated, { revalidate: false });
      void globalMutate(documentRelationsKey(workspaceSlug!, projectId!, pageId));
    },
    [entityId, entityType, mutate, projectId, ready, workspaceSlug]
  );

  return {
    pages,
    docsEnabled,
    canViewDocs,
    isLoading,
    linkPages,
    unlinkPage,
    refresh: () => (ready ? mutate() : Promise.resolve(undefined)),
  };
};
