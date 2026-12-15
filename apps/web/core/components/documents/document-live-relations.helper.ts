/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type {
  TPageRelatedEntityItem,
  TPageRelationEntityType,
  TPageRelationsResponse,
} from "@/services/page/page-relation.service";

export type TLiveInlineEntityRef = {
  entity_type: TPageRelationEntityType;
  entity_id: string;
  code: string;
  title: string;
};

const RELATION_ENTITY_TYPES = new Set<TPageRelationEntityType>([
  "issue",
  "requirement",
  "customer_requirement",
  "cycle",
  "release",
]);

const DEFAULT_TYPE_LABELS: Record<TPageRelationEntityType, string> = {
  issue: "工作项",
  requirement: "研发需求",
  customer_requirement: "客户需求",
  cycle: "迭代",
  release: "发布",
};

const isRelationEntityType = (value: unknown): value is TPageRelationEntityType =>
  typeof value === "string" && RELATION_ENTITY_TYPES.has(value as TPageRelationEntityType);

/**
 * 遍历 TipTap ProseMirror JSON，提取正文中当前全部内联引用的研发对象
 * （`@` 行内引用 `mention` 与 `/` 块级卡片 `issue-embed-component`），忽略 `@成员`（`user_mention`）。
 */
export const extractInlineEntitiesFromJSON = (doc: unknown): Map<string, TLiveInlineEntityRef> => {
  const result = new Map<string, TLiveInlineEntityRef>();
  if (!doc || typeof doc !== "object") return result;

  const stack: unknown[] = [doc];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    const rec = node as {
      type?: unknown;
      attrs?: Record<string, unknown>;
      content?: unknown[];
    };

    const nodeType = typeof rec.type === "string" ? rec.type : "";
    if ((nodeType === "mention" || nodeType === "issue-embed-component") && rec.attrs) {
      const rawEntityName =
        rec.attrs.entity_name ?? (nodeType === "issue-embed-component" ? "issue" : undefined);
      const rawEntityId = rec.attrs.entity_identifier;
      const entityId = typeof rawEntityId === "string" ? rawEntityId.trim() : "";

      if (entityId && isRelationEntityType(rawEntityName)) {
        const key = `${rawEntityName}:${entityId}`;
        if (!result.has(key)) {
          result.set(key, {
            entity_type: rawEntityName,
            entity_id: entityId,
            code: typeof rec.attrs.entity_code === "string" ? rec.attrs.entity_code : "",
            title: typeof rec.attrs.entity_title === "string" ? rec.attrs.entity_title : "",
          });
        }
      }
    }

    if (Array.isArray(rec.content)) {
      for (let i = rec.content.length - 1; i >= 0; i--) {
        stack.push(rec.content[i]);
      }
    }
  }

  return result;
};

/** 供变更判定使用的轻量签名，普通正文打字不会变化，避免无意义重渲染 */
export const buildLiveInlineSignature = (map: Map<string, TLiveInlineEntityRef>): string => {
  if (map.size === 0) return "";
  return Array.from(map.keys()).sort().join("|");
};

const GROUP_KEY_BY_TYPE: Record<
  TPageRelationEntityType,
  "issues" | "requirements" | "customer_requirements" | "cycles" | "releases"
> = {
  issue: "issues",
  requirement: "requirements",
  customer_requirement: "customer_requirements",
  cycle: "cycles",
  release: "releases",
};

/**
 * 将服务端已持久化的关联列表与编辑器当前实时内联引用融合：
 * - 正文删掉内联引用时：纯内联项立即移除，手动+内联项立即褪去「正文引用」标记；
 * - 正文新增内联引用时：借助已缓存的 optimistic/resolved 元数据立即展示在右侧栏；
 * - 待协同服务落库广播 `document_stored` 后，服务端 SWR 刷新会无缝接管最新权威字段。
 */
export const mergeServerAndLiveInlineRelations = (
  serverRelations: TPageRelationsResponse,
  liveInlineMap: Map<string, TLiveInlineEntityRef> | null,
  getEntityMeta: ((entityType: TPageRelationEntityType, entityId: string) => TPageRelatedEntityItem | undefined) | undefined,
  projectId: string
): TPageRelationsResponse => {
  if (liveInlineMap === null) return serverRelations;

  const perms = serverRelations.view_permissions;
  const groups: Record<
    "issues" | "requirements" | "customer_requirements" | "cycles" | "releases",
    TPageRelatedEntityItem[]
  > = {
    issues: [],
    requirements: [],
    customer_requirements: [],
    cycles: [],
    releases: [],
  };
  const seenKeys = new Set<string>();

  const reconcileGroup = (
    groupKey: "issues" | "requirements" | "customer_requirements" | "cycles" | "releases",
    items: TPageRelatedEntityItem[] | undefined
  ) => {
    for (const item of items ?? []) {
      const key = `${item.entity_type}:${item.entity_id}`;
      const inBody = liveInlineMap.has(key);
      if (!item.is_manual && !inBody) {
        continue;
      }
      seenKeys.add(key);
      const nextSource: "mention" | "manual" = inBody ? "mention" : "manual";
      groups[groupKey].push(
        item.has_inline_ref === inBody && item.source === nextSource
          ? item
          : { ...item, has_inline_ref: inBody, source: nextSource }
      );
    }
  };

  reconcileGroup("issues", serverRelations.issues);
  reconcileGroup("requirements", serverRelations.requirements);
  reconcileGroup("customer_requirements", serverRelations.customer_requirements);
  reconcileGroup("cycles", serverRelations.cycles);
  reconcileGroup("releases", serverRelations.releases);

  for (const [key, ref] of liveInlineMap.entries()) {
    if (seenKeys.has(key)) continue;
    if (perms && perms[ref.entity_type] === false) continue;

    const cached = getEntityMeta?.(ref.entity_type, ref.entity_id);
    const optimisticItem: TPageRelatedEntityItem = cached
      ? {
          ...cached,
          source: "mention",
          is_manual: false,
          has_inline_ref: true,
        }
      : {
          entity_type: ref.entity_type,
          entity_id: ref.entity_id,
          code: ref.code,
          title: ref.title || ref.code || DEFAULT_TYPE_LABELS[ref.entity_type],
          status_label: "",
          status_color: "",
          status_group: "",
          type_name: DEFAULT_TYPE_LABELS[ref.entity_type],
          assignee_name: "",
          assignee_ids: [],
          project_id: projectId,
          product_id: null,
          is_archived: false,
          source: "mention",
          is_manual: false,
          has_inline_ref: true,
        };

    groups[GROUP_KEY_BY_TYPE[ref.entity_type]].push(optimisticItem);
  }

  const total_count =
    groups.issues.length +
    groups.requirements.length +
    groups.customer_requirements.length +
    groups.cycles.length +
    groups.releases.length;

  return {
    ...serverRelations,
    issues: groups.issues,
    requirements: groups.requirements,
    customer_requirements: groups.customer_requirements,
    cycles: groups.cycles,
    releases: groups.releases,
    total_count,
  };
};
