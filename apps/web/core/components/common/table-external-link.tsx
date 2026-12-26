import type { MouseEvent, ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@plane/utils";

/** 表格内跨页外链统一视觉样式（主题链接色 + 悬停下划线，宽度包裹内容以便空白处冒泡整行详情） */
export const TABLE_EXTERNAL_LINK_CLASS =
  "inline-flex max-w-full items-center gap-1 text-left font-normal text-accent-primary hover:underline underline-offset-2 cursor-pointer transition-colors";

export type TableExternalLinkProps = {
  href?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  children: ReactNode;
  className?: string;
  title?: string;
  openInNewTab?: boolean;
};

export function TableExternalLink({
  href,
  onClick,
  children,
  className,
  title,
  openInNewTab = false,
}: TableExternalLinkProps) {
  const handleClick = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    onClick?.(event);
  };

  if (href) {
    return (
      <Link
        to={href}
        target={openInNewTab ? "_blank" : undefined}
        rel={openInNewTab ? "noopener noreferrer" : undefined}
        title={title}
        data-row-click-ignore="true"
        onClick={handleClick}
        className={cn(TABLE_EXTERNAL_LINK_CLASS, className)}
      >
        {children}
      </Link>
    );
  }

  return (
    <button
      type="button"
      title={title}
      data-row-click-ignore="true"
      onClick={handleClick}
      className={cn(TABLE_EXTERNAL_LINK_CLASS, className)}
    >
      {children}
    </button>
  );
}
