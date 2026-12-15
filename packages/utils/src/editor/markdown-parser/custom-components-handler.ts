/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Handle } from "hast-util-to-mdast";
// local imports
import { createTextNode } from "./common";
import type { TCustomComponentsMetaData } from "./types";

type TArgs = {
  metaData: TCustomComponentsMetaData;
};

export const parseCustomComponents = (args: TArgs): Record<string, Handle> => {
  const { metaData } = args;

  const getFileAssetDetails = (id: string) => metaData.file_assets.find((asset) => asset.id === id);

  return {
    "image-component": (_state, node) => {
      const properties = node.properties || {};
      const src = String(properties.src);
      const fileAssetDetails = getFileAssetDetails(src);
      if (!src || !fileAssetDetails) return createTextNode("");
      return createTextNode(`![${fileAssetDetails.name}](${fileAssetDetails.url})`);
    },
    img: (_state, node) => {
      const properties = node.properties || {};
      const src = properties.src ? String(properties.src) : "";
      const alt = properties.alt ? String(properties.alt) : "";
      if (!src) return createTextNode("");
      return createTextNode(`![${alt || "Image"}](${src})`);
    },
    "file-attachment-component": (_state, node) => {
      const properties = node.properties || {};
      const rawAssetId = properties.assetId ?? properties["asset-id"] ?? properties.asset_id;
      const assetId = rawAssetId ? String(rawAssetId) : "";
      const fileAssetDetails = assetId ? getFileAssetDetails(assetId) : undefined;
      const rawName = properties.name ? String(properties.name).trim() : "";
      const fileName = rawName || fileAssetDetails?.name || "附件";
      if (fileAssetDetails?.url) {
        return createTextNode(`[文档附件: ${fileName}](${fileAssetDetails.url})`);
      }
      return createTextNode(`[文档附件] ${fileName}`);
    },
    "mention-component": (_state, node) => {
      const properties = node.properties || {};
      const mentionType = String(properties.entity_name || "");
      const entityId = String(properties.entity_identifier || "");

      if (mentionType === "user_mention") {
        const userDetails = metaData.user_mentions.find((user) => user.id === entityId);
        if (!userDetails) return createTextNode("");
        const url = userDetails.url || "";
        const tag = `@${userDetails.display_name || "成员"}`;
        return createTextNode(url ? `[${tag}](${url}) ` : `${tag} `);
      }

      const matched = metaData.entity_mentions?.find(
        (item) => item.id === entityId && item.entity_type === mentionType
      );
      const rawCode = String(properties.entity_code ?? properties.entityCode ?? "").trim();
      const rawTitle = String(properties.entity_title ?? properties.entityTitle ?? "").trim();
      const code = matched?.code || rawCode;
      const title = matched?.title || rawTitle;
      const label = [code, title].filter(Boolean).join(" ").trim();
      if (!label) return createTextNode("");
      if (matched?.url) {
        return createTextNode(`[${label}](${matched.url}) `);
      }
      return createTextNode(`\`${label}\` `);
    },
    "issue-embed-component": (_state, node) => {
      const properties = node.properties || {};
      const entityType = String(properties.entity_name || "issue");
      const entityId = String(properties.entity_identifier || "");
      const typeLabelMap: Record<string, string> = {
        issue: "工作项",
        requirement: "研发需求",
        customer_requirement: "客户需求",
        cycle: "迭代",
        release: "发布",
      };
      const matched = metaData.entity_mentions?.find(
        (item) => item.id === entityId && item.entity_type === entityType
      );
      const rawCode = String(properties.entity_code ?? properties.entityCode ?? "").trim();
      const rawTitle = String(properties.entity_title ?? properties.entityTitle ?? "").trim();
      const code = matched?.code || rawCode;
      const title = matched?.title || rawTitle || entityId;
      const typeLabel = typeLabelMap[entityType] || "关联项";
      const label = [code, title].filter(Boolean).join(" ").trim();
      if (matched?.url) {
        return createTextNode(`\n> [${typeLabel}] [${label}](${matched.url})\n`);
      }
      return createTextNode(`\n> [${typeLabel}] ${label}\n`);
    },
  };
};
