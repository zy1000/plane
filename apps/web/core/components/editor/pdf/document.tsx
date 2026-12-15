/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { PageProps } from "@react-pdf/renderer";
import { Document, Font, Page } from "@react-pdf/renderer";
import { Html } from "react-pdf-html";
// assets
import wqyZenHeiFontUrl from "@/app/assets/fonts/wqy-zenhei/wqy-zenhei-pdf.ttf?url";
// constants
import { EDITOR_PDF_DOCUMENT_STYLESHEET } from "@/constants/editor";

Font.register({
  family: "WQYZenHei",
  fonts: [
    { src: wqyZenHeiFontUrl, fontWeight: "thin" },
    { src: wqyZenHeiFontUrl, fontWeight: "thin", fontStyle: "italic" },
    { src: wqyZenHeiFontUrl, fontWeight: "ultralight" },
    { src: wqyZenHeiFontUrl, fontWeight: "ultralight", fontStyle: "italic" },
    { src: wqyZenHeiFontUrl, fontWeight: "light" },
    { src: wqyZenHeiFontUrl, fontWeight: "light", fontStyle: "italic" },
    { src: wqyZenHeiFontUrl, fontWeight: "normal" },
    { src: wqyZenHeiFontUrl, fontWeight: "normal", fontStyle: "italic" },
    { src: wqyZenHeiFontUrl, fontWeight: "medium" },
    { src: wqyZenHeiFontUrl, fontWeight: "medium", fontStyle: "italic" },
    { src: wqyZenHeiFontUrl, fontWeight: "semibold" },
    { src: wqyZenHeiFontUrl, fontWeight: "semibold", fontStyle: "italic" },
    { src: wqyZenHeiFontUrl, fontWeight: "bold" },
    { src: wqyZenHeiFontUrl, fontWeight: "bold", fontStyle: "italic" },
    { src: wqyZenHeiFontUrl, fontWeight: "ultrabold" },
    { src: wqyZenHeiFontUrl, fontWeight: "ultrabold", fontStyle: "italic" },
    { src: wqyZenHeiFontUrl, fontWeight: "heavy" },
    { src: wqyZenHeiFontUrl, fontWeight: "heavy", fontStyle: "italic" },
  ],
});

// 仅对中日韩字符按单字折行，保持英文单词与代码标识符完整（仅对超长无空格串按 24 字符切分防溢出）
const CJK_CHAR_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/;
Font.registerHyphenationCallback((word) => {
  if (!word) return [word];
  const segments: string[] = [];
  let latinBuf = "";
  const flushLatin = () => {
    if (!latinBuf) return;
    if (latinBuf.length > 24) {
      for (let i = 0; i < latinBuf.length; i += 24) {
        segments.push(latinBuf.slice(i, i + 24));
      }
    } else {
      segments.push(latinBuf);
    }
    latinBuf = "";
  };
  for (const ch of Array.from(word)) {
    if (CJK_CHAR_RE.test(ch)) {
      flushLatin();
      segments.push(ch);
    } else {
      latinBuf += ch;
    }
  }
  flushLatin();
  return segments.length > 0 ? segments : [word];
});

type Props = {
  content: string;
  pageFormat: PageProps["size"];
};

export function PDFDocument(props: Props) {
  const { content, pageFormat } = props;

  return (
    <Document>
      <Page
        size={pageFormat}
        style={{
          backgroundColor: "#ffffff",
          padding: 56,
          fontFamily: "WQYZenHei",
        }}
      >
        <Html stylesheet={EDITOR_PDF_DOCUMENT_STYLESHEET}>{content}</Html>
      </Page>
    </Document>
  );
}
