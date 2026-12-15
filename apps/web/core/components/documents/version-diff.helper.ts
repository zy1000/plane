import { diffArrays, diffLines } from "diff";
import type { TPageVersion } from "@plane/types";

export type TDocumentDiffResult = {
  html: string;
  addedCount: number;
  removedCount: number;
  hasChanges: boolean;
};

export type THistoryDisplayEntry =
  | { kind: "single"; version: TPageVersion }
  | { kind: "auto-group"; groupKey: string; items: TPageVersion[] };

/**
 * 飞书同款双轨历史列表聚合：
 * - 手动「命名版本」始终作为独立里程碑展示；
 * - 两个命名版本之间连续出现 >= 2 条自动记录时，折叠为一个可展开分组；
 * - 「仅看命名版本」模式下直接平铺所有命名版本。
 */
export function buildHistoryDisplayEntries(
  versions: TPageVersion[],
  filterMode: "all" | "named"
): THistoryDisplayEntry[] {
  if (filterMode === "named") {
    return versions.filter((v) => Boolean(v.is_named)).map((v) => ({ kind: "single", version: v }));
  }

  const entries: THistoryDisplayEntry[] = [];
  let autoBuffer: TPageVersion[] = [];

  const flushAuto = () => {
    if (autoBuffer.length === 0) return;
    if (autoBuffer.length >= 2) {
      entries.push({
        kind: "auto-group",
        groupKey: autoBuffer.map((v) => v.id).join("|"),
        items: [...autoBuffer],
      });
    } else {
      entries.push({ kind: "single", version: autoBuffer[0] });
    }
    autoBuffer = [];
  };

  for (const ver of versions) {
    if (ver.is_named) {
      flushAuto();
      entries.push({ kind: "single", version: ver });
    } else {
      autoBuffer.push(ver);
    }
  }
  flushAuto();

  return entries;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * 面向中英混排文档的分词器：
 * 连续英文/数字/版本号（如 600ms、0x1F、v2.4）作为整体词元，中文单字与标点分别切分。
 */
function tokenizeText(text: string): string[] {
  if (!text) return [];
  return text.match(/[A-Za-z0-9_.\-/]+|\s+|[\u4e00-\u9fff]|[^\s]/g) ?? [text];
}

function renderInlineTextDiff(
  prevText: string,
  currText: string
): { html: string; added: number; removed: number } {
  const parts = diffArrays(tokenizeText(prevText), tokenizeText(currText));
  let html = "";
  let added = 0;
  let removed = 0;

  for (const part of parts) {
    const chunk = part.value.join("");
    if (!chunk) continue;
    const escaped = escapeHtml(chunk);
    if (part.added) {
      if (chunk.trim()) added += 1;
      html += `<ins class="doc-diff-ins">${escaped}</ins>`;
    } else if (part.removed) {
      if (chunk.trim()) removed += 1;
      html += `<del class="doc-diff-del">${escaped}</del>`;
    } else {
      html += escaped;
    }
  }
  return { html, added, removed };
}

type TParsedBlock = {
  tag: string;
  key: string;
  text: string;
  element: Element;
};

const ENTITY_TYPE_LABELS: Record<string, string> = {
  issue: "工作项",
  requirement: "研发需求",
  customer_requirement: "客户需求",
  cycle: "迭代",
  release: "发布",
};

function formatMentionElementText(el: Element): string {
  const entityType = el.getAttribute("entity_name") || "user_mention";
  const code = el.getAttribute("entity_code") || "";
  const title = el.getAttribute("entity_title") || "";
  const id = el.getAttribute("entity_identifier") || "";
  if (entityType === "user_mention") {
    return `@${title || "成员"}`;
  }
  const summary = [code, title].filter(Boolean).join(" ").trim() || id;
  return `[${ENTITY_TYPE_LABELS[entityType] || "关联"}:${summary}]`;
}

function extractReadableText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("mention-component").forEach((m) => {
    m.replaceWith(formatMentionElementText(m));
  });
  return clone.textContent || "";
}

function normalizeBlockKey(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag === "file-attachment-component") {
    return `att:${el.getAttribute("asset-id") || el.getAttribute("asset_id") || el.getAttribute("name") || ""}`;
  }
  if (tag === "issue-embed-component") {
    return `embed:${el.getAttribute("entity_name") || "issue"}:${el.getAttribute("entity_identifier") || ""}`;
  }
  if (tag === "image-component" || tag === "img") {
    return `img:${el.getAttribute("src") || el.getAttribute("id") || ""}`;
  }
  const text = extractReadableText(el).replace(/\s+/g, " ").trim();
  return `${tag}:${text}`;
}

function parseTopLevelBlocks(rawHtml: string): TParsedBlock[] {
  if (typeof window === "undefined" || typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(rawHtml || "<p></p>", "text/html");
  const blocks: TParsedBlock[] = [];

  Array.from(doc.body.children).forEach((el) => {
    const tag = el.tagName.toLowerCase();
    const readableText = extractReadableText(el);
    // 跳过完全空白的占位段落（保留含图片、附件、引用芯片、嵌入卡片的段落）
    if (
      tag === "p" &&
      !readableText.trim() &&
      !el.querySelector("img, image-component, file-attachment-component, mention-component, issue-embed-component")
    ) {
      return;
    }
    blocks.push({
      tag,
      key: normalizeBlockKey(el),
      text: readableText,
      element: el,
    });
  });
  return blocks;
}

function renderSafeBlockHtml(el: Element, extraClass?: string): string {
  const tag = el.tagName.toLowerCase();

  if (tag === "file-attachment-component") {
    const name = escapeHtml(el.getAttribute("name") || "附件");
    return `<div class="doc-diff-embed ${extraClass ?? ""}">附件：${name}</div>`;
  }
  if (tag === "issue-embed-component") {
    const entityType = el.getAttribute("entity_name") || "issue";
    const typeLabel = ENTITY_TYPE_LABELS[entityType] || "关联项";
    const code = el.getAttribute("entity_code") || "";
    const title = el.getAttribute("entity_title") || el.getAttribute("entity_identifier") || "";
    const summary = escapeHtml([code, title].filter(Boolean).join(" ").trim());
    return `<div class="doc-diff-embed ${extraClass ?? ""}">[${typeLabel}卡片] ${summary}</div>`;
  }
  if (tag === "image-component" || tag === "img") {
    return `<div class="doc-diff-embed ${extraClass ?? ""}">[图片内容]</div>`;
  }
  if (tag === "pre") {
    const code = escapeHtml(el.textContent || "");
    const cls = extraClass === "doc-diff-block-ins"
      ? "doc-diff-code-ins"
      : extraClass === "doc-diff-block-del"
        ? "doc-diff-code-del"
        : "";
    return `<pre class="doc-diff-pre"><code>${cls ? `<span class="${cls}">${code}</span>` : code}</code></pre>`;
  }
  if (tag === "hr") {
    return `<hr class="${extraClass ?? ""}" />`;
  }
  if (tag === "table") {
    const rows = Array.from(el.querySelectorAll("tr"));
    const rowCls =
      extraClass === "doc-diff-block-ins"
        ? "doc-diff-row-ins"
        : extraClass === "doc-diff-block-del"
          ? "doc-diff-row-del"
          : "";
    const trHtml = rows
      .map((tr) => {
        const cells = Array.from(tr.children)
          .map((cell) => {
            const cTag = cell.tagName.toLowerCase() === "th" ? "th" : "td";
            const colspan = cell.getAttribute("colspan") ? ` colspan="${escapeHtml(cell.getAttribute("colspan")!)}"` : "";
            const rowspan = cell.getAttribute("rowspan") ? ` rowspan="${escapeHtml(cell.getAttribute("rowspan")!)}"` : "";
            return `<${cTag}${colspan}${rowspan}>${escapeHtml(extractReadableText(cell))}</${cTag}>`;
          })
          .join("");
        return `<tr class="${rowCls}">${cells}</tr>`;
      })
      .join("");
    return `<div class="doc-diff-table-wrap"><table class="doc-diff-table"><tbody>${trHtml}</tbody></table></div>`;
  }
  if (tag === "ul" || tag === "ol") {
    const items = Array.from(el.children)
      .filter((c) => c.tagName.toLowerCase() === "li")
      .map((li) => `<li class="${extraClass ?? ""}">${escapeHtml(extractReadableText(li))}</li>`)
      .join("");
    return `<${tag} class="doc-diff-list">${items}</${tag}>`;
  }

  const allowedTag = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "blockquote", "div"].includes(tag) ? tag : "p";
  const isCallout =
    tag === "callout-component" ||
    el.getAttribute("data-block-type") === "callout-component" ||
    el.hasAttribute("data-callout");
  const cls = [isCallout ? "doc-diff-callout" : "", extraClass ?? ""].filter(Boolean).join(" ");
  return `<${allowedTag}${cls ? ` class="${cls}"` : ""}>${escapeHtml(extractReadableText(el))}</${allowedTag}>`;
}

function renderCodeDiff(prevText: string, currText: string): { html: string; added: number; removed: number } {
  const parts = diffLines(prevText, currText);
  let added = 0;
  let removed = 0;
  const linesHtml = parts
    .map((part) => {
      const escaped = escapeHtml(part.value);
      if (part.added) {
        if (part.value.trim()) added += 1;
        return `<span class="doc-diff-code-ins">${escaped}</span>`;
      }
      if (part.removed) {
        if (part.value.trim()) removed += 1;
        return `<span class="doc-diff-code-del">${escaped}</span>`;
      }
      return `<span>${escaped}</span>`;
    })
    .join("");
  return { html: `<pre class="doc-diff-pre"><code>${linesHtml}</code></pre>`, added, removed };
}

function renderListDiff(prevEl: Element, currEl: Element): { html: string; added: number; removed: number } {
  const tag = currEl.tagName.toLowerCase() === "ol" ? "ol" : "ul";
  const prevItems = Array.from(prevEl.children)
    .filter((c) => c.tagName.toLowerCase() === "li")
    .map((li) => extractReadableText(li).trim());
  const currItems = Array.from(currEl.children)
    .filter((c) => c.tagName.toLowerCase() === "li")
    .map((li) => extractReadableText(li).trim());

  const parts = diffArrays(prevItems, currItems);
  let added = 0;
  let removed = 0;
  const out: string[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const next = parts[i + 1];
    // 相邻等长删除与新增配对做行内细粒度差异
    if (part.removed && next?.added && part.value.length === next.value.length) {
      for (let j = 0; j < part.value.length; j += 1) {
        const inline = renderInlineTextDiff(part.value[j], next.value[j]);
        added += inline.added;
        removed += inline.removed;
        out.push(`<li>${inline.html}</li>`);
      }
      i += 1;
      continue;
    }
    for (const item of part.value) {
      if (part.added) {
        added += 1;
        out.push(`<li class="doc-diff-block-ins">${escapeHtml(item)}</li>`);
      } else if (part.removed) {
        removed += 1;
        out.push(`<li class="doc-diff-block-del">${escapeHtml(item)}</li>`);
      } else {
        out.push(`<li>${escapeHtml(item)}</li>`);
      }
    }
  }
  return { html: `<${tag} class="doc-diff-list">${out.join("")}</${tag}>`, added, removed };
}

function renderTableDiff(prevEl: Element, currEl: Element): { html: string; added: number; removed: number } {
  const prevRows = Array.from(prevEl.querySelectorAll("tr"));
  const currRows = Array.from(currEl.querySelectorAll("tr"));
  const rowKeysPrev = prevRows.map((tr) =>
    Array.from(tr.children)
      .map((c) => extractReadableText(c).trim())
      .join(" | ")
  );
  const rowKeysCurr = currRows.map((tr) =>
    Array.from(tr.children)
      .map((c) => extractReadableText(c).trim())
      .join(" | ")
  );

  const parts = diffArrays(rowKeysPrev, rowKeysCurr);
  let prevIdx = 0;
  let currIdx = 0;
  let added = 0;
  let removed = 0;
  const trList: string[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const next = parts[i + 1];

    // 同列数改动行逐单元格高亮
    if (part.removed && next?.added && part.value.length === next.value.length) {
      for (let j = 0; j < part.value.length; j += 1) {
        const pRow = prevRows[prevIdx + j];
        const cRow = currRows[currIdx + j];
        const pCells = Array.from(pRow.children);
        const cCells = Array.from(cRow.children);
        if (pCells.length === cCells.length) {
          const cellsHtml = cCells
            .map((cell, ci) => {
              const cTag = cell.tagName.toLowerCase() === "th" ? "th" : "td";
              const colspan = cell.getAttribute("colspan") ? ` colspan="${escapeHtml(cell.getAttribute("colspan")!)}"` : "";
              const rowspan = cell.getAttribute("rowspan") ? ` rowspan="${escapeHtml(cell.getAttribute("rowspan")!)}"` : "";
              const inline = renderInlineTextDiff(
                pCells[ci] ? extractReadableText(pCells[ci]) : "",
                extractReadableText(cell)
              );
              added += inline.added;
              removed += inline.removed;
              return `<${cTag}${colspan}${rowspan}>${inline.html}</${cTag}>`;
            })
            .join("");
          trList.push(`<tr>${cellsHtml}</tr>`);
        } else {
          removed += 1;
          added += 1;
          trList.push(
            `<tr class="doc-diff-row-del">${pCells
              .map((c) => `<td>${escapeHtml(extractReadableText(c))}</td>`)
              .join("")}</tr>`
          );
          trList.push(
            `<tr class="doc-diff-row-ins">${cCells
              .map((c) => `<td>${escapeHtml(extractReadableText(c))}</td>`)
              .join("")}</tr>`
          );
        }
      }
      prevIdx += part.value.length;
      currIdx += next.value.length;
      i += 1;
      continue;
    }

    if (part.removed) {
      for (let j = 0; j < part.value.length; j += 1) {
        const pRow = prevRows[prevIdx++];
        removed += 1;
        trList.push(
          `<tr class="doc-diff-row-del">${Array.from(pRow.children)
            .map((c) => `<${c.tagName.toLowerCase() === "th" ? "th" : "td"}>${escapeHtml(extractReadableText(c))}</${c.tagName.toLowerCase() === "th" ? "th" : "td"}>`)
            .join("")}</tr>`
        );
      }
    } else if (part.added) {
      for (let j = 0; j < part.value.length; j += 1) {
        const cRow = currRows[currIdx++];
        added += 1;
        trList.push(
          `<tr class="doc-diff-row-ins">${Array.from(cRow.children)
            .map((c) => `<${c.tagName.toLowerCase() === "th" ? "th" : "td"}>${escapeHtml(extractReadableText(c))}</${c.tagName.toLowerCase() === "th" ? "th" : "td"}>`)
            .join("")}</tr>`
        );
      }
    } else {
      for (let j = 0; j < part.value.length; j += 1) {
        const cRow = currRows[currIdx++];
        prevIdx += 1;
        trList.push(
          `<tr>${Array.from(cRow.children)
            .map((c) => {
              const cTag = c.tagName.toLowerCase() === "th" ? "th" : "td";
              const colspan = c.getAttribute("colspan") ? ` colspan="${escapeHtml(c.getAttribute("colspan")!)}"` : "";
              const rowspan = c.getAttribute("rowspan") ? ` rowspan="${escapeHtml(c.getAttribute("rowspan")!)}"` : "";
              return `<${cTag}${colspan}${rowspan}>${escapeHtml(extractReadableText(c))}</${cTag}>`;
            })
            .join("")}</tr>`
        );
      }
    }
  }

  return {
    html: `<div class="doc-diff-table-wrap"><table class="doc-diff-table"><tbody>${trList.join("")}</tbody></table></div>`,
    added,
    removed,
  };
}

/**
 * 计算两份文档 HTML 快照之间的结构化红删绿增 Diff 视图
 */
export function computeDocumentHtmlDiff(
  prevHtml: string | null | undefined,
  currHtml: string | null | undefined,
  emptyLabel = ""
): TDocumentDiffResult {
  const prevBlocks = parseTopLevelBlocks(prevHtml || "");
  const currBlocks = parseTopLevelBlocks(currHtml || "");

  if (prevBlocks.length === 0 && currBlocks.length === 0) {
    return { html: emptyLabel ? `<p>${emptyLabel}</p>` : "<p></p>", addedCount: 0, removedCount: 0, hasChanges: false };
  }

  const prevKeys = prevBlocks.map((b) => b.key);
  const currKeys = currBlocks.map((b) => b.key);
  const parts = diffArrays(prevKeys, currKeys);

  let prevIdx = 0;
  let currIdx = 0;
  let addedCount = 0;
  let removedCount = 0;
  const output: string[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const next = parts[i + 1];

    // 将紧邻的删除块与新增块尽量按同标签一一配对，执行细粒度行内/表格/列表/代码差异对比
    if (part.removed && next?.added) {
      const pairLen = Math.min(part.value.length, next.value.length);
      for (let j = 0; j < pairLen; j += 1) {
        const pb = prevBlocks[prevIdx + j];
        const cb = currBlocks[currIdx + j];

        if (pb.tag === "pre" && cb.tag === "pre") {
          const res = renderCodeDiff(pb.text, cb.text);
          addedCount += res.added;
          removedCount += res.removed;
          output.push(res.html);
        } else if (pb.tag === "table" && cb.tag === "table") {
          const res = renderTableDiff(pb.element, cb.element);
          addedCount += res.added;
          removedCount += res.removed;
          output.push(res.html);
        } else if ((pb.tag === "ul" || pb.tag === "ol") && (cb.tag === "ul" || cb.tag === "ol")) {
          const res = renderListDiff(pb.element, cb.element);
          addedCount += res.added;
          removedCount += res.removed;
          output.push(res.html);
        } else if (
          pb.tag === cb.tag &&
          ["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "callout-component", "div"].includes(cb.tag)
        ) {
          const inline = renderInlineTextDiff(pb.text, cb.text);
          addedCount += inline.added;
          removedCount += inline.removed;
          const outTag = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "blockquote"].includes(cb.tag) ? cb.tag : "p";
          const isCallout =
            cb.tag === "callout-component" ||
            cb.element.getAttribute("data-block-type") === "callout-component" ||
            cb.element.hasAttribute("data-callout");
          output.push(`<${outTag}${isCallout ? ' class="doc-diff-callout"' : ""}>${inline.html}</${outTag}>`);
        } else {
          removedCount += 1;
          addedCount += 1;
          output.push(renderSafeBlockHtml(pb.element, "doc-diff-block-del"));
          output.push(renderSafeBlockHtml(cb.element, "doc-diff-block-ins"));
        }
      }

      for (let j = pairLen; j < part.value.length; j += 1) {
        removedCount += 1;
        output.push(renderSafeBlockHtml(prevBlocks[prevIdx + j].element, "doc-diff-block-del"));
      }
      for (let j = pairLen; j < next.value.length; j += 1) {
        addedCount += 1;
        output.push(renderSafeBlockHtml(currBlocks[currIdx + j].element, "doc-diff-block-ins"));
      }

      prevIdx += part.value.length;
      currIdx += next.value.length;
      i += 1;
      continue;
    }

    if (part.removed) {
      for (let j = 0; j < part.value.length; j += 1) {
        removedCount += 1;
        output.push(renderSafeBlockHtml(prevBlocks[prevIdx++].element, "doc-diff-block-del"));
      }
    } else if (part.added) {
      for (let j = 0; j < part.value.length; j += 1) {
        addedCount += 1;
        output.push(renderSafeBlockHtml(currBlocks[currIdx++].element, "doc-diff-block-ins"));
      }
    } else {
      for (let j = 0; j < part.value.length; j += 1) {
        prevIdx += 1;
        output.push(renderSafeBlockHtml(currBlocks[currIdx++].element));
      }
    }
  }

  return {
    html: output.join(""),
    addedCount,
    removedCount,
    hasChanges: addedCount > 0 || removedCount > 0,
  };
}
