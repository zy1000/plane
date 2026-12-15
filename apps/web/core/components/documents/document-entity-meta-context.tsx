/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { customerRequirementDetailPath } from "@/components/customer-requirements/constants";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import type {
  TPageRelatedEntityItem,
  TPageRelationEntityType,
} from "@/services/page/page-relation.service";
import { pageRelationService } from "@/services/page/page-relation.service";

type TContextValue = {
  workspaceSlug: string;
  projectId: string;
  getEntityMeta: (entityType: TPageRelationEntityType, entityId: string) => TPageRelatedEntityItem | undefined;
  requestResolve: (entityType: TPageRelationEntityType, entityId: string) => void;
  registerOptimisticMeta: (item: TPageRelatedEntityItem) => void;
  openEntity: (entityType: TPageRelationEntityType, entityId: string, meta?: TPageRelatedEntityItem) => void;
};

const DocumentEntityMetaContext = createContext<TContextValue | null>(null);

export const getEntityDetailHref = (
  workspaceSlug: string,
  projectId: string,
  entityType: TPageRelationEntityType,
  entityId: string,
  meta?: Partial<TPageRelatedEntityItem>
): string => {
  if (entityType === "issue") {
    return `/${workspaceSlug}/projects/${projectId}/issues/${entityId}`;
  }
  if (entityType === "requirement") {
    if (meta?.product_id) {
      return `/${workspaceSlug}/products/${meta.product_id}/requirements/${entityId}`;
    }
    return `/${workspaceSlug}/projects/${projectId}/requirements?peek=${entityId}`;
  }
  if (entityType === "customer_requirement") {
    return customerRequirementDetailPath(workspaceSlug, projectId, entityId);
  }
  if (entityType === "release") {
    return `/${workspaceSlug}/projects/${projectId}/releases/${entityId}/overview`;
  }
  return `/${workspaceSlug}/projects/${projectId}/cycles/${entityId}`;
};

type TProviderProps = {
  workspaceSlug: string;
  projectId: string;
  entityMetaMap: Map<string, TPageRelatedEntityItem>;
  children: React.ReactNode;
};

export function DocumentEntityMetaProvider(props: TProviderProps) {
  const { workspaceSlug, projectId, entityMetaMap, children } = props;
  const navigate = useNavigate();
  const { setPeekIssue } = useIssueDetail();

  const [extraMap, setExtraMap] = useState<Map<string, TPageRelatedEntityItem>>(() => new Map());
  const requestedKeysRef = useRef<Set<string>>(new Set());
  const pendingQueueRef = useRef<Map<string, { entity_type: TPageRelationEntityType; entity_id: string }>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setExtraMap(new Map());
    requestedKeysRef.current.clear();
    pendingQueueRef.current.clear();
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, [workspaceSlug, projectId]);

  const flushResolve = useCallback(() => {
    timerRef.current = null;
    if (pendingQueueRef.current.size === 0) return;
    const batch = Array.from(pendingQueueRef.current.values());
    pendingQueueRef.current.clear();

    pageRelationService
      .resolveEntities(workspaceSlug, projectId, batch)
      .then((res) => {
        if (!res?.results?.length) return;
        setExtraMap((prev) => {
          const next = new Map(prev);
          res.results.forEach((item) => {
            next.set(`${item.entity_type}:${item.entity_id}`, item);
          });
          return next;
        });
      })
      .catch(() => {
        // 兜底水合静默失败，降级显示节点自带快照文案
      });
  }, [projectId, workspaceSlug]);

  const requestResolve = useCallback(
    (entityType: TPageRelationEntityType, entityId: string) => {
      if (!entityId) return;
      const key = `${entityType}:${entityId}`;
      if (entityMetaMap.has(key) || extraMap.has(key) || requestedKeysRef.current.has(key)) return;
      requestedKeysRef.current.add(key);
      pendingQueueRef.current.set(key, { entity_type: entityType, entity_id: entityId });
      if (!timerRef.current) {
        timerRef.current = setTimeout(flushResolve, 80);
      }
    },
    [entityMetaMap, extraMap, flushResolve]
  );

  const registerOptimisticMeta = useCallback((item: TPageRelatedEntityItem) => {
    const key = `${item.entity_type}:${item.entity_id}`;
    setExtraMap((prev) => {
      const next = new Map(prev);
      next.set(key, item);
      return next;
    });
  }, []);

  const getEntityMeta = useCallback(
    (entityType: TPageRelationEntityType, entityId: string) => {
      const key = `${entityType}:${entityId}`;
      return entityMetaMap.get(key) ?? extraMap.get(key);
    },
    [entityMetaMap, extraMap]
  );

  const openEntity = useCallback(
    (entityType: TPageRelationEntityType, entityId: string, meta?: TPageRelatedEntityItem) => {
      if (!entityId) return;
      if (entityType === "issue") {
        setPeekIssue({
          workspaceSlug,
          projectId: meta?.project_id || projectId,
          issueId: entityId,
        });
        return;
      }
      const href = getEntityDetailHref(workspaceSlug, projectId, entityType, entityId, meta);
      navigate(href);
    },
    [navigate, projectId, setPeekIssue, workspaceSlug]
  );

  const value = useMemo<TContextValue>(
    () => ({
      workspaceSlug,
      projectId,
      getEntityMeta,
      requestResolve,
      registerOptimisticMeta,
      openEntity,
    }),
    [getEntityMeta, openEntity, projectId, registerOptimisticMeta, requestResolve, workspaceSlug]
  );

  return <DocumentEntityMetaContext.Provider value={value}>{children}</DocumentEntityMetaContext.Provider>;
}

export const useDocumentEntityMeta = () => useContext(DocumentEntityMetaContext);
