import { parseMarkdownToTipTapHtml } from "@plane/editor";

/**
 * 将导入的 Markdown (.md) 文本转换为与文档编辑器完全兼容的语义化 HTML，供后端 nh3 净化与 Y.Doc 初始化。
 */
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
  let bodyMarkdown = normalized;

  // 若首行为一级标题 `# xxx`，自动提取为文档标题，避免正文中重复出现大标题
  const firstHeadingMatch = lines[0]?.match(/^#\s+(.+)$/);
  if (firstHeadingMatch) {
    extractedTitle = firstHeadingMatch[1].trim();
    bodyMarkdown = lines.slice(1).join("\n").trim();
  }

  if (!bodyMarkdown) {
    return { extractedTitle, html: "<p></p>" };
  }

  try {
    const html = parseMarkdownToTipTapHtml(bodyMarkdown);
    return {
      extractedTitle,
      html: html && html.trim() ? html : "<p></p>",
    };
  } catch {
    const escaped = bodyMarkdown
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .split(/\n{2,}/)
      .map((para) => `<p>${para.replace(/\n/g, "<br />")}</p>`)
      .join("");
    return {
      extractedTitle,
      html: escaped || "<p></p>",
    };
  }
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
