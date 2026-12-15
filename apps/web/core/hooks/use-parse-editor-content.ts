/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useRef } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
// plane types
import type { TSearchEntities } from "@plane/types";
// helpers
import { getBase64Image, getEditorAssetSrc } from "@plane/utils";
import type { TCustomComponentsMetaData } from "@plane/utils";
// hooks
import { useMember } from "@/hooks/store/use-member";
// plane web hooks
import { useAdditionalEditorMention } from "@/plane-web/hooks/use-additional-editor-mention";

type TArgs = {
  projectId?: string;
  workspaceSlug: string;
};

export const useParseEditorContent = (args: TArgs) => {
  const { projectId, workspaceSlug } = args;
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  // store hooks
  const { getUserDetails } = useMember();
  // parse additional content
  const { parseAdditionalEditorContent } = useAdditionalEditorMention({
    enableAdvancedMentions: true,
  });

  /**
   * @description function to replace all the custom components from the html component to make it pdf compatible
   * @param props
   * @returns {Promise<string>}
   */
  const replaceCustomComponentsFromHTMLContent = useCallback(
    async (props: { htmlContent: string; noAssets?: boolean }): Promise<string> => {
      const { htmlContent, noAssets = false } = props;
      // create a DOM parser
      const parser = new DOMParser();
      // parse the HTML string into a DOM document
      const doc = parser.parseFromString(htmlContent, "text/html");
      // replace all mention-component elements
      const mentionComponents = doc.querySelectorAll("mention-component");
      mentionComponents.forEach((component) => {
        const span = doc.createElement("span");
        span.setAttribute("data-node-type", "mention-block");
        const id = component.getAttribute("entity_identifier") || "";
        const entityType = (component.getAttribute("entity_name") || "user_mention") as TSearchEntities;
        const snapshotCode = component.getAttribute("entity_code") || "";
        const snapshotTitle = component.getAttribute("entity_title") || "";
        if (entityType === "user_mention") {
          const userDetails = getUserDetails(id);
          const displayName = userDetails?.display_name || snapshotTitle || "成员";
          span.textContent = `@${displayName}`;
        } else {
          const mentionDetails = parseAdditionalEditorContent({
            id,
            entityType,
          });
          const label =
            mentionDetails?.textContent ||
            [snapshotCode, snapshotTitle].filter(Boolean).join(" ").trim() ||
            id;
          span.textContent = label;
        }
        component.replaceWith(span);
      });
      // handle code inside pre elements（保留代码缩进与制表符，避免 HTML 折叠连续空格）
      const preElements = doc.querySelectorAll("pre");
      preElements.forEach((preElement) => {
        const codeElement = preElement.querySelector("code");
        if (codeElement) {
          const div = doc.createElement("div");
          div.setAttribute("data-node-type", "code-block");
          div.setAttribute("class", "courier");
          const rawCode = codeElement.textContent || "";
          const escapedCode = rawCode
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/\t/g, "    ")
            .split("\n")
            .map((line) => line.replace(/ {2,}/g, (spaces) => "&nbsp;".repeat(spaces.length)).replace(/^ /, "&nbsp;"))
            .join("<br>");
          div.innerHTML = escapedCode;
          preElement.replaceWith(div);
        }
      });
      // handle inline code elements (not inside pre tags)
      const inlineCodeElements = doc.querySelectorAll("code");
      inlineCodeElements.forEach((codeElement) => {
        // check if the code element is inside a pre element
        if (!codeElement.closest("pre")) {
          // create a span element with the required attributes for inline code blocks
          const span = doc.createElement("span");
          span.setAttribute("data-node-type", "inline-code-block");
          span.setAttribute("class", "courier-bold");
          // transfer the code content
          span.textContent = codeElement.textContent || "";
          // replace the standalone code element with the new span
          codeElement.replaceWith(span);
        }
      });
      const resolveFullAssetUrl = (rawSrc: string): string => {
        if (!rawSrc) return "";
        if (rawSrc.startsWith("http://") || rawSrc.startsWith("https://") || rawSrc.startsWith("data:")) {
          return rawSrc;
        }
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        if (rawSrc.startsWith("/")) {
          return `${origin}${rawSrc}`;
        }
        const editorPath =
          getEditorAssetSrc({
            assetId: rawSrc,
            projectId,
            workspaceSlug,
          }) || "";
        if (!editorPath) return "";
        return editorPath.startsWith("http") ? editorPath : `${origin}${editorPath}`;
      };

      // handle callout-component elements
      const calloutComponents = doc.querySelectorAll('div[data-block-type="callout-component"], callout-component');
      calloutComponents.forEach((component) => {
        const wrapper = doc.createElement("div");
        wrapper.setAttribute("data-node-type", "callout-block");
        const bgAttr = component.getAttribute("data-background");
        if (bgAttr && /^#[0-9a-fA-F]{3,8}$|^rgba?\(/.test(bgAttr.trim())) {
          wrapper.style.backgroundColor = bgAttr.trim();
        }
        wrapper.innerHTML = component.innerHTML;
        component.replaceWith(wrapper);
      });
      // transfer table cell background attribute to inline style for react-pdf-html
      const tableCells = doc.querySelectorAll("td[background], th[background]");
      tableCells.forEach((cell) => {
        const bg = cell.getAttribute("background")?.trim();
        if (bg && bg !== "null") {
          (cell as HTMLElement).style.backgroundColor = bg;
        }
      });
      // handle file-attachment-component elements
      const attachmentComponents = doc.querySelectorAll("file-attachment-component");
      attachmentComponents.forEach((component) => {
        const fileName = component.getAttribute("name") || "附件";
        const div = doc.createElement("div");
        div.setAttribute("data-node-type", "attachment-block");
        div.textContent = `${tRef.current("project_page.attachment_tag")} ${fileName}`;
        component.replaceWith(div);
      });

      // handle image-component elements
      const imageComponents = doc.querySelectorAll("image-component");
      if (noAssets) {
        // if no assets is enabled, remove the image component elements
        imageComponents.forEach((component) => component.remove());
        // remove default img elements
        const imageElements = doc.querySelectorAll("img");
        imageElements.forEach((img) => img.remove());
      } else {
        // if no assets is not enabled, replace the image component elements with img elements
        imageComponents.forEach((component) => {
          const src = component.getAttribute("src") ?? "";
          const height = component.getAttribute("height") ?? "";
          const width = component.getAttribute("width") ?? "";
          const resolvedUrl = resolveFullAssetUrl(src);
          if (!resolvedUrl) {
            component.remove();
            return;
          }
          const img = doc.createElement("img");
          img.src = resolvedUrl;
          if (height) img.style.height = height;
          if (width) img.style.width = width;
          component.replaceWith(img);
        });
      }
      // convert all images to base64
      const imgElements = doc.querySelectorAll("img");
      await Promise.all(
        Array.from(imgElements).map(async (img) => {
          const src = img.getAttribute("src");
          if (src) {
            const fullUrl = resolveFullAssetUrl(src);
            if (!fullUrl) {
              img.remove();
              return;
            }
            try {
              const base64Image = await getBase64Image(fullUrl);
              img.src = base64Image;
            } catch (error) {
              console.error("Failed to convert image to base64:", error);
              img.remove();
            }
          }
        })
      );
      // replace all checkbox elements
      const checkboxComponents = doc.querySelectorAll("input[type='checkbox']");
      checkboxComponents.forEach((component) => {
        // get the checked status from the element
        const checked = component.getAttribute("checked");
        // create a div element to replace the input element
        const div = doc.createElement("div");
        div.classList.value = "input-checkbox";
        // add the checked class if the checkbox is checked
        if (checked === "checked" || checked === "true") div.classList.add("checked");
        // replace the input element with the div element
        component.replaceWith(div);
      });
      // replace issue-embed-component elements with readable summary blocks for PDF export
      const embedTypeLabels: Record<string, string> = {
        issue: "工作项",
        requirement: "研发需求",
        customer_requirement: "客户需求",
        cycle: "迭代",
        release: "发布",
      };
      const issueEmbedComponents = doc.querySelectorAll("issue-embed-component");
      issueEmbedComponents.forEach((component) => {
        const entityType = component.getAttribute("entity_name") || "issue";
        const code = component.getAttribute("entity_code") || "";
        const title = component.getAttribute("entity_title") || component.getAttribute("entity_identifier") || "";
        const typeLabel = embedTypeLabels[entityType] || "关联项";
        const div = doc.createElement("div");
        div.setAttribute("data-node-type", "entity-embed-block");
        div.textContent = `[${typeLabel}] ${[code, title].filter(Boolean).join(" ").trim()}`;
        component.replaceWith(div);
      });
      // serialize the document back into a string
      let serializedDoc = doc.body.innerHTML;
      // remove null colors from table elements
      serializedDoc = serializedDoc.replace(/background-color: null/g, "").replace(/color: null/g, "");
      return serializedDoc;
    },
    [getUserDetails, parseAdditionalEditorContent, projectId, workspaceSlug]
  );

  /**
   * @description function to replace all the custom components from the markdown content
   * @param props
   * @returns {string}
   */
  const replaceCustomComponentsFromMarkdownContent = useCallback(
    (props: { markdownContent: string; noAssets?: boolean }): string => {
      const { markdownContent, noAssets = false } = props;
      let parsedMarkdownContent = markdownContent;
      // replace any unparsed mention-component tags (attribute order independent)
      const mentionTagRegex = /<mention-component([^>]*)><\/mention-component>/g;
      const originUrl = typeof window !== "undefined" && (window.location.origin ?? "");
      const readAttr = (attrs: string, name: string): string => {
        const match = attrs.match(new RegExp(`${name}="([^"]*)"`));
        return match ? match[1] : "";
      };
      parsedMarkdownContent = parsedMarkdownContent.replace(mentionTagRegex, (_match, rawAttrs) => {
        const id = readAttr(rawAttrs, "entity_identifier");
        const entityType = (readAttr(rawAttrs, "entity_name") || "user_mention") as TSearchEntities;
        const snapshotCode = readAttr(rawAttrs, "entity_code");
        const snapshotTitle = readAttr(rawAttrs, "entity_title");
        if (!id || !entityType) return "";
        if (entityType === "user_mention") {
          const userDetails = getUserDetails(id);
          const displayName = userDetails?.display_name || snapshotTitle;
          if (!displayName) return "";
          return `[@${displayName}](${originUrl}/${workspaceSlug}/profile/${id})`;
        }
        const mentionDetails = parseAdditionalEditorContent({ id, entityType });
        if (mentionDetails) {
          return `[${mentionDetails.textContent}](${originUrl}/${mentionDetails.redirectionPath})`;
        }
        const label = [snapshotCode, snapshotTitle].filter(Boolean).join(" ").trim();
        return label ? `\`${label}\`` : "";
      });
      const resolveMarkdownAssetUrl = (rawSrc: string): string => {
        if (!rawSrc) return "";
        if (rawSrc.startsWith("http://") || rawSrc.startsWith("https://") || rawSrc.startsWith("data:")) {
          return rawSrc;
        }
        const origin = originUrl || "";
        if (rawSrc.startsWith("/")) return `${origin}${rawSrc}`;
        const path =
          getEditorAssetSrc({
            assetId: rawSrc,
            projectId,
            workspaceSlug,
          }) || rawSrc;
        return path.startsWith("http") ? path : `${origin}${path}`;
      };

      // replace file-attachment-component tags if present
      const fileAttachmentRegex =
        /<file-attachment-component[^>]*name="([^"]*)"[^>]*>[\s\S]*?<\/file-attachment-component>/g;
      parsedMarkdownContent = parsedMarkdownContent.replace(
        fileAttachmentRegex,
        (_m, fileName) => `\n> ${tRef.current("project_page.attachment_tag")} ${fileName || "附件"}\n`
      );

      // non-greedy regex to avoid swallowing content between multiple images
      const imageComponentRegex = /<image-component[^>]*src="([^"]+)"[^>]*>[\s\S]*?<\/image-component>/g;
      const imgTagRegex = /<img[^>]*src="([^"]+)"[^>]*\/?>/g;
      const markdownImageRegex = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

      if (noAssets) {
        parsedMarkdownContent = parsedMarkdownContent
          .replace(imageComponentRegex, "")
          .replace(imgTagRegex, "")
          .replace(markdownImageRegex, "");
      } else {
        parsedMarkdownContent = parsedMarkdownContent
          .replace(imageComponentRegex, (_match, src) => `![图片](${resolveMarkdownAssetUrl(src)})`)
          .replace(markdownImageRegex, (_match, alt, src) => `![${alt || "图片"}](${resolveMarkdownAssetUrl(src)})`);
      }
      // replace any unparsed issue-embed-component tags with readable quote blocks
      const embedTypeLabels: Record<string, string> = {
        issue: "工作项",
        requirement: "研发需求",
        customer_requirement: "客户需求",
        cycle: "迭代",
        release: "发布",
      };
      const issueEmbedRegex = /<issue-embed-component([^>]*)>[\s\S]*?<\/issue-embed-component>/g;
      parsedMarkdownContent = parsedMarkdownContent.replace(issueEmbedRegex, (_match, rawAttrs) => {
        const entityType = readAttr(rawAttrs, "entity_name") || "issue";
        const code = readAttr(rawAttrs, "entity_code");
        const title = readAttr(rawAttrs, "entity_title") || readAttr(rawAttrs, "entity_identifier");
        const typeLabel = embedTypeLabels[entityType] || "关联项";
        const label = [code, title].filter(Boolean).join(" ").trim();
        return label ? `\n> [${typeLabel}] ${label}\n` : "";
      });
      return parsedMarkdownContent;
    },
    [getUserDetails, parseAdditionalEditorContent, projectId, workspaceSlug]
  );

  const getEditorMetaData = useCallback(
    (htmlContent: string): TCustomComponentsMetaData => {
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlContent, "text/html");
      const filesMetaData: TCustomComponentsMetaData["file_assets"] = [];
      // process image components
      const imageComponents = doc.querySelectorAll("image-component");
      imageComponents.forEach((element) => {
        const src = element.getAttribute("src");
        if (src) {
          const assetSrc = src.startsWith("http")
            ? src
            : getEditorAssetSrc({
                assetId: src,
                projectId,
                workspaceSlug,
              });
          if (assetSrc) {
            filesMetaData.push({
              id: src,
              name: src,
              url: assetSrc,
            });
          }
        }
      });
      // process file attachment components
      const attachmentComponents = doc.querySelectorAll("file-attachment-component");
      const originUrl = typeof window !== "undefined" ? (window.location.origin ?? "") : "";
      attachmentComponents.forEach((element) => {
        const assetId = element.getAttribute("asset-id") || element.getAttribute("asset_id");
        const name = element.getAttribute("name")?.trim() || "附件";
        if (assetId) {
          const assetSrc = getEditorAssetSrc({
            assetId,
            projectId,
            workspaceSlug,
          });
          if (assetSrc) {
            const fullUrl = assetSrc.startsWith("http") ? assetSrc : `${originUrl}${assetSrc}`;
            filesMetaData.push({
              id: assetId,
              name,
              url: fullUrl,
            });
          }
        }
      });
      // process user & entity mentions
      const userMentions: TCustomComponentsMetaData["user_mentions"] = [];
      const entityMentions: NonNullable<TCustomComponentsMetaData["entity_mentions"]> = [];
      const mentionComponents = doc.querySelectorAll("mention-component");
      mentionComponents.forEach((element) => {
        const id = element.getAttribute("entity_identifier");
        const entityName = element.getAttribute("entity_name") || "user_mention";
        if (!id) return;
        if (entityName === "user_mention") {
          const userDetails = getUserDetails(id);
          const path = `${workspaceSlug}/profile/${id}`;
          const url = `${originUrl}/${path}`;
          if (userDetails) {
            userMentions.push({
              id,
              display_name: userDetails.display_name,
              url,
            });
          }
        } else {
          const code = element.getAttribute("entity_code") || "";
          const title = element.getAttribute("entity_title") || "";
          let url = "";
          if (entityName === "issue" && projectId) {
            url = `${originUrl}/${workspaceSlug}/projects/${projectId}/issues/${id}`;
          } else if (entityName === "customer_requirement" && projectId) {
            url = `${originUrl}/${workspaceSlug}/projects/${projectId}/requirements/customer/${id}`;
          } else if (entityName === "cycle" && projectId) {
            url = `${originUrl}/${workspaceSlug}/projects/${projectId}/cycles/${id}`;
          } else if (entityName === "release" && projectId) {
            url = `${originUrl}/${workspaceSlug}/projects/${projectId}/releases/${id}/overview`;
          } else if (entityName === "requirement" && projectId) {
            url = `${originUrl}/${workspaceSlug}/projects/${projectId}/requirements?peek=${id}`;
          }
          entityMentions.push({
            id,
            entity_type: entityName,
            code,
            title,
            url,
          });
        }
      });

      const embedComponents = doc.querySelectorAll("issue-embed-component");
      embedComponents.forEach((element) => {
        const id = element.getAttribute("entity_identifier");
        const entityName = element.getAttribute("entity_name") || "issue";
        if (!id) return;
        const code = element.getAttribute("entity_code") || "";
        const title = element.getAttribute("entity_title") || "";
        let url = "";
        if (entityName === "issue" && projectId) {
          url = `${originUrl}/${workspaceSlug}/projects/${projectId}/issues/${id}`;
        } else if (entityName === "customer_requirement" && projectId) {
          url = `${originUrl}/${workspaceSlug}/projects/${projectId}/requirements/customer/${id}`;
        } else if (entityName === "cycle" && projectId) {
          url = `${originUrl}/${workspaceSlug}/projects/${projectId}/cycles/${id}`;
        } else if (entityName === "release" && projectId) {
          url = `${originUrl}/${workspaceSlug}/projects/${projectId}/releases/${id}/overview`;
        } else if (entityName === "requirement" && projectId) {
          url = `${originUrl}/${workspaceSlug}/projects/${projectId}/requirements?peek=${id}`;
        }
        entityMentions.push({
          id,
          entity_type: entityName,
          code,
          title,
          url,
        });
      });

      return {
        file_assets: filesMetaData,
        user_mentions: userMentions,
        entity_mentions: entityMentions,
      };
    },
    [getUserDetails, projectId, workspaceSlug]
  );

  return {
    replaceCustomComponentsFromHTMLContent,
    replaceCustomComponentsFromMarkdownContent,
    getEditorMetaData,
  };
};
