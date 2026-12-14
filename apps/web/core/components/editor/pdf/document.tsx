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

// 支持中英文混合按字符优雅折行，防止长中文段落超出 PDF 页宽
Font.registerHyphenationCallback((word) => Array.from(word));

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
