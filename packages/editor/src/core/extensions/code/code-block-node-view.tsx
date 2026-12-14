/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/core";
import { NodeViewWrapper, NodeViewContent } from "@tiptap/react";
import { useEffect, useState } from "react";
import { cn, copyTextToClipboard } from "@plane/utils";
import type { TCodeBlockAttributes } from "./types";
import { ECodeBlockAttributeNames } from "./types";

const CODE_LANGUAGES = [
  { value: "plaintext", label: "纯文本" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "python", label: "Python" },
  { value: "javascript", label: "JavaScript" },
  { value: "typescript", label: "TypeScript" },
  { value: "java", label: "Java" },
  { value: "go", label: "Go" },
  { value: "rust", label: "Rust" },
  { value: "sql", label: "SQL" },
  { value: "bash", label: "Shell / Bash" },
  { value: "json", label: "JSON" },
  { value: "yaml", label: "YAML" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "markdown", label: "Markdown" },
];

type Props = {
  node: ProseMirrorNode;
  updateAttributes?: (attrs: Record<string, any>) => void;
  editor?: Editor;
};

export function CodeBlockComponent({ node, updateAttributes, editor }: Props) {
  const [copied, setCopied] = useState(false);
  const [, setEditableTick] = useState(0);
  const attrs = node.attrs as TCodeBlockAttributes & { language?: string };
  const currentLang = attrs.language || "plaintext";
  const isEditable = editor?.isEditable ?? true;

  useEffect(() => {
    if (!editor) return;
    const onTr = ({ transaction }: { transaction: any }) => {
      if (transaction?.getMeta?.("editableChange") !== undefined) {
        setEditableTick((n) => n + 1);
      }
    };
    editor.on("transaction", onTr);
    return () => {
      editor.off("transaction", onTr);
    };
  }, [editor]);

  const copyToClipboard = async (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await copyTextToClipboard(node.textContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <NodeViewWrapper
      key={attrs[ECodeBlockAttributeNames.ID]}
      className="code-block group/code relative my-3 overflow-hidden rounded-lg border border-subtle bg-layer-2"
    >
      <div
        contentEditable={false}
        className="flex h-8 select-none items-center justify-between border-b border-subtle bg-layer-3/60 px-3"
      >
        {isEditable && updateAttributes ? (
          <select
            aria-label="代码语言"
            value={currentLang}
            onChange={(e) => {
              if (!editor?.isEditable) return;
              updateAttributes({ language: e.target.value });
            }}
            className="h-6 rounded border border-subtle bg-surface-1 px-1.5 text-12 text-secondary outline-none focus:border-accent-strong"
          >
            {CODE_LANGUAGES.map((lang) => (
              <option key={lang.value} value={lang.value}>
                {lang.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-12 font-medium text-tertiary">
            {CODE_LANGUAGES.find((l) => l.value === currentLang)?.label || currentLang}
          </span>
        )}

        <button
          type="button"
          onClick={(e) => void copyToClipboard(e)}
          className={cn(
            "text-12 font-medium transition-colors",
            copied ? "text-success-primary" : "text-accent-primary hover:underline"
          )}
        >
          {copied ? "已复制" : "复制代码"}
        </button>
      </div>

      <pre className="!my-0 !rounded-none bg-surface-2 p-3.5 text-primary">
        <NodeViewContent as="code" className="whitespace-pre-wrap" />
      </pre>
    </NodeViewWrapper>
  );
}
