"use client";

import React, { Fragment } from "react";
import { Layers, Package } from "lucide-react";
import { Logo } from "@plane/propel/emoji-icon-picker";
import type { TPlacement } from "@plane/propel/tooltip";
import { Tooltip } from "@plane/propel/tooltip";
import type { TLogoProps } from "@plane/types";
import { cn } from "@plane/utils";

export type TProductDisplayInfo = {
  id?: string;
  name?: string | null;
  shortName?: string | null;
  identifier?: string | null;
  isSet?: boolean;
  logoProps?: TLogoProps | null;
  /** 附加状态说明（如「无查看权限」） */
  note?: string | null;
};

/** 在连字符、斜杠、逗号、右括号与 & 后插入软断点 <wbr>，充分利用行宽自然折行且不劈开英文单词 */
const SOFT_BREAK_SPLIT_RE = /([-/,&)])/g;

export function renderSoftBreakSegment(text: string, keyPrefix = "sb"): React.ReactNode {
  if (!text) return null;
  const parts = text.split(SOFT_BREAK_SPLIT_RE);
  if (parts.length <= 1) return text;
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const chunk = parts[i] ?? "";
    const sep = parts[i + 1] ?? "";
    const combined = chunk + sep;
    if (!combined) continue;
    nodes.push(
      <Fragment key={`${keyPrefix}-${i}`}>
        {combined}
        {sep ? <wbr /> : null}
      </Fragment>
    );
  }
  return nodes;
}

/** 支持可选搜索高亮与多行软折行的文本渲染 */
export function ProductHighlightedText({
  text,
  query = "",
  softBreak = false,
}: {
  text: string;
  query?: string;
  softBreak?: boolean;
}) {
  const q = query.trim();
  const index = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (index < 0) {
    return <>{softBreak ? renderSoftBreakSegment(text) : text}</>;
  }
  const before = text.slice(0, index);
  const match = text.slice(index, index + q.length);
  const after = text.slice(index + q.length);
  return (
    <>
      {softBreak ? renderSoftBreakSegment(before, "b") : before}
      <span className="rounded-[2px] bg-accent-subtle px-0.5 font-semibold text-accent-primary">{match}</span>
      {softBreak ? renderSoftBreakSegment(after, "a") : after}
    </>
  );
}

/** 产品 / 产品集小图标（紧凑无外框留白，适用于窄胶囊、输入框与浮层） */
export function ProductInlineIcon({
  isSet = false,
  logoProps,
  size = 14,
  muted = false,
  className,
}: {
  isSet?: boolean;
  logoProps?: TLogoProps | null;
  size?: number;
  muted?: boolean;
  className?: string;
}) {
  if (logoProps?.in_use) {
    return (
      <span className={cn("grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
        <Logo logo={logoProps} size={size} />
      </span>
    );
  }
  const Icon = isSet ? Layers : Package;
  return (
    <Icon
      className={cn(
        "shrink-0",
        muted ? "text-placeholder" : isSet ? "text-label-indigo-icon" : "text-accent-primary",
        className
      )}
      style={{ width: size, height: size }}
    />
  );
}

/** 固定不压缩的开发编号徽标（KFxxxx） */
export function ProductIdentifierBadge({
  identifier,
  tone = "neutral",
  size = "xs",
  query = "",
  className,
}: {
  identifier?: string | null;
  tone?: "neutral" | "accent";
  size?: "xs" | "sm";
  query?: string;
  className?: string;
}) {
  if (!identifier) return null;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded border font-mono font-semibold tracking-tight",
        size === "xs" ? "h-[18px] px-1 text-11 leading-4" : "h-5 px-1.5 text-11 leading-4",
        tone === "accent"
          ? "border-accent-subtle bg-accent-subtle text-accent-primary"
          : "border-subtle-1 bg-layer-1 text-secondary",
        className
      )}
    >
      <ProductHighlightedText text={identifier} query={query} />
    </span>
  );
}

/**
 * 窄框单行高辨识产品名称：
 * - 有产品简称（shortName）时优先单行展示简称；
 * - 无产品简称时采用 CSS Flex 自适应首尾保留（前半截自动省略，末尾保留最后 tailChars 个关键规格字符，绝不出双省略号）。
 */
export function ProductCompactName({
  name,
  shortName,
  tailChars = 9,
  query = "",
  className,
}: {
  name?: string | null;
  shortName?: string | null;
  tailChars?: number;
  query?: string;
  className?: string;
}) {
  const cleanShort = shortName?.trim() || "";
  const cleanName = name?.trim() || "";
  const hasQuery = Boolean(query.trim());

  if (cleanShort) {
    return (
      <span className={cn("block min-w-0 truncate", className)}>
        <ProductHighlightedText text={cleanShort} query={query} />
      </span>
    );
  }

  if (!cleanName) return null;

  if (hasQuery || cleanName.length <= tailChars + 8) {
    return (
      <span className={cn("block min-w-0 truncate", className)}>
        <ProductHighlightedText text={cleanName} query={query} />
      </span>
    );
  }

  const head = cleanName.slice(0, cleanName.length - tailChars);
  const tail = cleanName.slice(cleanName.length - tailChars);

  return (
    <span className={cn("inline-flex min-w-0 max-w-full items-baseline overflow-hidden whitespace-nowrap", className)}>
      <span className="min-w-0 truncate">{head}</span>
      <span className="shrink-0 whitespace-nowrap">{tail}</span>
    </span>
  );
}

/**
 * 悬停完整产品信息卡片内容（全部采用 span 标签，兼容 Propel Tooltip 外层 <p> 包裹，避免 DOM 嵌套告警）。
 */
export function ProductTooltipContent({
  products,
}: {
  products: TProductDisplayInfo | TProductDisplayInfo[];
}) {
  const list = (Array.isArray(products) ? products : [products]).filter(
    (item) => Boolean(item?.name || item?.identifier || item?.shortName)
  );
  if (list.length === 0) return null;

  return (
    <span className="flex flex-col text-left whitespace-normal">
      {list.map((item, idx) => {
        const key = item.id || item.identifier || item.name || String(idx);
        return (
          <span
            key={key}
            className={cn("flex flex-col", idx > 0 && "mt-2 border-t border-subtle pt-2")}
          >
            {item.identifier ? (
              <span className="mb-1 flex items-center gap-1.5">
                <ProductInlineIcon isSet={Boolean(item.isSet)} logoProps={item.logoProps} size={13} />
                <ProductIdentifierBadge identifier={item.identifier} tone="accent" size="xs" />
              </span>
            ) : null}
            {item.name ? (
              <span className="block text-12 leading-relaxed font-medium text-primary break-words">
                {renderSoftBreakSegment(item.name, `tt-${idx}`)}
              </span>
            ) : null}
            {item.shortName ? (
              <span className="mt-1.5 flex items-center gap-2 border-t border-subtle pt-1.5 text-11">
                <span className="shrink-0 text-tertiary">产品简称</span>
                <span className="text-secondary break-words">{item.shortName}</span>
              </span>
            ) : null}
            {item.note ? (
              <span className="mt-1 block text-11 text-danger-primary">{item.note}</span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}

export const PRODUCT_TOOLTIP_CLASSNAME = "z-[1300] max-w-[26rem] px-3 py-2.5";

/** 统一包装的完整产品信息 Tooltip */
export function ProductInfoTooltip({
  products,
  children,
  position = "top",
  disabled = false,
  isMobile = false,
  className,
}: {
  products: TProductDisplayInfo | TProductDisplayInfo[];
  children: React.ReactElement;
  position?: TPlacement;
  disabled?: boolean;
  isMobile?: boolean;
  className?: string;
}) {
  const list = (Array.isArray(products) ? products : [products]).filter(
    (item) => Boolean(item?.name || item?.identifier || item?.shortName)
  );
  if (disabled || list.length === 0) return children;

  return (
    <Tooltip
      position={position}
      isMobile={isMobile}
      className={cn(PRODUCT_TOOLTIP_CLASSNAME, className)}
      tooltipContent={<ProductTooltipContent products={list} />}
    >
      {children}
    </Tooltip>
  );
}

/**
 * 宽幅下拉面板内的标准产品选项行：
 * - 支持产品集加粗与集内产品左竖线缩进；
 * - 左侧完整自然折行展示全名 + 内联产品简称柔和标签；
 * - 右侧固定不压缩的开发编号徽标。
 */
export function ProductOptionRow({
  name,
  shortName,
  identifier,
  isSet = false,
  kind,
  logoProps,
  query = "",
  selected = false,
  trailing,
  className,
}: {
  name: string;
  shortName?: string | null;
  identifier?: string | null;
  isSet?: boolean;
  kind?: "set" | "child" | "standalone";
  logoProps?: TLogoProps | null;
  query?: string;
  selected?: boolean;
  trailing?: React.ReactNode;
  className?: string;
}) {
  const effectiveIsSet = isSet || kind === "set";
  const isChild = kind === "child";

  return (
    <span
      className={cn(
        "flex w-full min-w-0 items-start justify-between gap-2.5 whitespace-normal",
        isChild && "ml-2 border-l border-subtle-1 pl-2.5",
        className
      )}
    >
      <span className="flex min-w-0 flex-1 items-start gap-2">
        <ProductInlineIcon isSet={effectiveIsSet} logoProps={logoProps} size={14} className="mt-[3px]" />
        <span
          className={cn(
            "min-w-0 flex-1 text-13 leading-[1.45] text-primary break-words",
            (effectiveIsSet || selected) && "font-semibold",
            selected && "text-accent-primary"
          )}
        >
          <ProductHighlightedText text={name} query={query} softBreak />
          {shortName ? (
            <>
              {" "}
              <span
                className={cn(
                  "inline-block rounded bg-layer-1 px-1.5 py-px align-baseline text-11 font-normal leading-4 text-secondary",
                  selected && "bg-surface-1"
                )}
              >
                <ProductHighlightedText text={shortName} query={query} />
              </span>
            </>
          ) : null}
        </span>
      </span>
      {(identifier || trailing) ? (
        <span className="flex shrink-0 items-center gap-1.5 pt-px">
          {trailing}
          <ProductIdentifierBadge identifier={identifier} size="xs" query={query} />
        </span>
      ) : null}
    </span>
  );
}
