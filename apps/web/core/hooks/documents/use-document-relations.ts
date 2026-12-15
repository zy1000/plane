/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import useSWR, { mutate as globalMutate } from "swr";
import type {
  TPageRelatedEntityItem,
  TPageRelationEntityType,
  TPageRelationsResponse,
} from "@/services/page/page-relation.service";
import { pageRelationService } from "@/services/page/page-relation.service";

export const documentRelationsKey = (workspaceSlug: string, projectId: string, pageId: string) =>
  `page-relations-${workspaceSlug}-${projectId}-${pageId}`;

export const entityPagesKey = (
  entityType: TPageRelationEntityType,
  workspaceSlug: string,
  projectId: string,
  entityId: string
) => `entity-pages-${entityType}-${workspaceSlug}-${projectId}-${entityId}`;

const EMPTY_RELATIONS: TPageRelationsResponse = {
  issues: [],
  requirements: [],
  customer_requirements: [],
  cycles: [],
  releases: [],
  total_count: 0,
  view_permissions: {
    issue: false,
    requirement: false,
    customer_requirement: false,
    cycle: false,
    release: false,
  },
};

export const useDocumentRelations = (
  workspaceSlug: string | undefined,
  projectId: string | undefined,
  pageId: string | undefined,
  enabled = true
) => {
  const ready = Boolean(enabled && workspaceSlug && projectId && pageId);
  const swrKey = ready ? documentRelationsKey(workspaceSlug!, projectId!, pageId!) : null;

  const { data, isLoading, mutate } = useSWR(
    swrKey,
    () => pageRelationService.listForPage(workspaceSlug!, projectId!, pageId!),
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
    }
  );

  const relations = data ?? EMPTY_RELATIONS;

  const entityMetaMap = useMemo(() => {
    const map = new Map<string, TPageRelatedEntityItem>();
    const all = [
      ...relations.issues,
      ...relations.requirements,
      ...relations.customer_requirements,
      ...relations.cycles,
      ...(relations.releases ?? []),
    ];
    for (const item of all) {
      map.set(`${item.entity_type}:${item.entity_id}`, item);
    }
    return map;
  }, [relations]);

  const addManualLinks = useCallback(
    async (entityType: TPageRelationEntityType, entityIds: string[]) => {
      if (!ready || entityIds.length === 0) return;
      const updated = await pageRelationService.addForPage(workspaceSlug!, projectId!, pageId!, {
        entity_type: entityType,
        entity_ids: entityIds,
      });
      await mutate(updated, { revalidate: false });
      entityIds.forEach((entityId) => {
        void globalMutate(entityPagesKey(entityType, workspaceSlug!, projectId!, entityId));
      });
    },
    [mutate, pageId, projectId, ready, workspaceSlug]
  );

  const removeManualLink = useCallback(
    async (entityType: TPageRelationEntityType, entityId: string) => {
      if (!ready) return;
      const updated = await pageRelationService.removeForPage(
        workspaceSlug!,
        projectId!,
        pageId!,
        entityType,
        entityId
      );
      await mutate(updated, { revalidate: false });
      void globalMutate(entityPagesKey(entityType, workspaceSlug!, projectId!, entityId));
    },
    [mutate, pageId, projectId, ready, workspaceSlug]
  );

  const refresh = useCallback(async () => {
    if (!ready) return;
    await mutate();
  }, [mutate, ready]);

  return {
    relations,
    entityMetaMap,
    totalCount: relations.total_count,
    viewPermissions: relations.view_permissions,
    isLoading,
    addManualLinks,
    removeManualLink,
    refresh,
  };
};
