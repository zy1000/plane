/**
 * 将导入的 Markdown (.md) 文本转换为干净语义化的 HTML，供后端 nh3 净化与 Y.Doc 初始化。
 */

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseInlineMarkdown(line: string): string {
  let out = escapeHtml(line);
  // 图片 ![alt](url)
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2" />');
  // 链接 [text](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  // 行内代码 `code`
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  // 加粗 **text**
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  // 删除线 ~~text~~
  out = out.replace(/~~([^~]+)~~/g, "<s>$1</s>");
  // 斜体 *text*
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
  return out;
}

export function convertMarkdownToDocumentHtml(markdown: string): {
  extractedTitle: string | null;
  html: string;
} {
  const normalized = (markdown || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return { extractedTitle: null, html: "<p></p>" };
  }

  const lines = normalized.split("\n");
  let extractedTitle: string | null = null;
  let startIdx = 0;

  // 若首行为一级标题 `# xxx`，自动提取为文档标题，避免正文中重复出现大标题
  const firstHeadingMatch = lines[0]?.match(/^#\s+(.+)$/);
  if (firstHeadingMatch) {
    extractedTitle = firstHeadingMatch[1].trim();
    startIdx = 1;
  }

  const blocks: string[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 围栏代码块 ```lang
    const fenceMatch = line.match(/^```(\w+)?\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "plaintext";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        codeLines.push(escapeHtml(lines[i]));
        i += 1;
      }
      i += 1; // skip closing fence
      blocks.push(`<pre><code class="language-${escapeHtml(lang)}">${codeLines.join("\n")}</code></pre>`);
      continue;
    }

    // 水平分割线
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push("<hr />");
      i += 1;
      continue;
    }

    // 标题 # ~ ######
    const hMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const lv = Math.min(6, hMatch[1].length);
      blocks.push(`<h${lv}>${parseInlineMarkdown(hMatch[2].trim())}</h${lv}>`);
      i += 1;
      continue;
    }

    // GFM 表格
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => parseInlineMarkdown(c.trim()));

      const headerCells = parseCells(line);
      i += 2; // skip header & separator
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        bodyRows.push(parseCells(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headerCells.map((c) => `<th><p>${c}</p></th>`).join("")}</tr></thead>`;
      const tbody = bodyRows.length
        ? `<tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td><p>${c}</p></td>`).join("")}</tr>`).join("")}</tbody>`
        : "";
      blocks.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // 引用块 >
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(parseInlineMarkdown(lines[i].replace(/^>\s?/, "")));
        i += 1;
      }
      blocks.push(`<blockquote><p>${quoteLines.join("<br />")}</p></blockquote>`);
      continue;
    }

    // 任务清单 - [ ] / - [x]
    if (/^\s*[-*]\s+\[([ xX])\]\s+/.test(line)) {
      const taskItems: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+\[([ xX])\]\s+/.test(lines[i])) {
        const m = lines[i].match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/)!;
        const checked = m[1].toLowerCase() === "x";
        taskItems.push(
          `<li data-type="taskItem" data-checked="${checked}"><label><input type="checkbox" ${
            checked ? 'checked="checked"' : ""
          } /></label><div><p>${parseInlineMarkdown(m[2])}</p></div></li>`
        );
        i += 1;
      }
      blocks.push(`<ul data-type="taskList">${taskItems.join("")}</ul>`);
      continue;
    }

    // 无序列表
    if (/^\s*[-*+]\s+/.test(line)) {
      const ulItems: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        ulItems.push(`<li><p>${parseInlineMarkdown(lines[i].replace(/^\s*[-*+]\s+/, ""))}</p></li>`);
        i += 1;
      }
      blocks.push(`<ul>${ulItems.join("")}</ul>`);
      continue;
    }

    // 有序列表
    if (/^\s*\d+\.\s+/.test(line)) {
      const olItems: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        olItems.push(`<li><p>${parseInlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, ""))}</p></li>`);
        i += 1;
      }
      blocks.push(`<ol>${olItems.join("")}</ol>`);
      continue;
    }

    // 普通段落
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s+|```|>\s?|(-{3,}|\*{3,}|_{3,})\s*$|\s*[-*+]\s+|\s*\d+\.\s+)/.test(lines[i])
    ) {
      paraLines.push(parseInlineMarkdown(lines[i]));
      i += 1;
    }
    if (paraLines.length) {
      blocks.push(`<p>${paraLines.join("<br />")}</p>`);
    } else {
      i += 1;
    }
  }

  return {
    extractedTitle,
    html: blocks.length ? blocks.join("") : "<p></p>",
  };
}

export function formatDocFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}
