"use client";

import { Layers, Package } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "@plane/i18n";
import { Logo } from "@plane/propel/emoji-icon-picker";
import type { TIdentifierTextVariant, TIssueIdentifierSize, TLogoProps } from "@plane/types";
import { cn } from "@plane/utils";
import { IdentifierText } from "@/components/issues/issue-detail/identifier-text";
import { ProductCompactName, ProductInfoTooltip } from "./product-display";

type TProps = {
  identifier: string | null | undefined;
  name?: string | null;
  shortName?: string | null;
  isSet?: boolean;
  /** 产品的 logo 配置；没有（或老产品未设置）时回落到 Package / Layers 图标 */
  logoProps?: TLogoProps | null;
  /** 给了就整体变成链接，点进该产品的需求页 */
  href?: string;
  size?: TIssueIdentifierSize;
  variant?: TIdentifierTextVariant;
  enableClickToCopy?: boolean;
  /** 只要徽标，不要名字（窄列里用） */
  hideName?: boolean;
  /** 不要 Package / logo，只要文字 */
  hideIcon?: boolean;
  /** 不要产品编号，只要名称 */
  hideIdentifier?: boolean;
  /**
   * plain = 图标+文字（标签页、peek 头等内联场景）。
   * property = 工作项行右侧属性同款描边壳（迭代范围需求列表等）。
   */
  appearance?: "plain" | "property";
  className?: string;
};

export const ProductChip = (props: TProps) => {
  const {
    identifier,
    name,
    shortName,
    isSet = false,
    logoProps,
    href,
    size = "xs",
    variant = "secondary",
    enableClickToCopy = false,
    hideName = false,
    hideIcon = false,
    hideIdentifier = false,
    appearance = "plain",
    className,
  } = props;
  const { t } = useTranslation();

  if (!identifier && !name && !shortName) return null;

  const isProperty = appearance === "property";
  const Icon = isSet ? Layers : Package;

  const body = (
    <span
      className={cn(
        "inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden",
        isProperty &&
          "h-5 max-w-full whitespace-nowrap rounded-sm border-[0.5px] border-strong px-1.5 text-caption-md-medium text-secondary",
        className
      )}
    >
      {!hideIcon &&
        (logoProps?.in_use ? (
          <span className={cn("grid shrink-0 place-items-center", isProperty ? "size-3" : "size-3.5")}>
            <Logo logo={logoProps} size={isProperty ? 12 : 14} />
          </span>
        ) : (
          <Icon
            className={cn(
              "shrink-0",
              isSet ? "text-label-indigo-icon" : "text-accent-primary",
              isProperty ? "size-3" : "size-3.5"
            )}
          />
        ))}
      {!hideIdentifier &&
        identifier &&
        (href ? (
          <span className="shrink-0 whitespace-nowrap text-12 font-medium text-accent-primary">{identifier}</span>
        ) : (
          <span className="shrink-0">
            <IdentifierText
              identifier={identifier}
              size={size}
              variant={variant}
              enableClickToCopyIdentifier={enableClickToCopy}
              copyToastTitle={t("workspace_products.identifier_copied")}
            />
          </span>
        ))}
      {!hideName && (name || shortName) && (
        <span className={cn("flex min-w-0 flex-1 overflow-hidden", isProperty ? "text-caption-md-medium" : "text-13")}>
          <ProductCompactName name={name} shortName={shortName} tailChars={9} />
        </span>
      )}
    </span>
  );

  const wrapped = href ? (
    <Link
      to={href}
      data-row-click-ignore="true"
      onClick={(event) => event.stopPropagation()}
      className={cn(
        "inline-flex min-w-0 max-w-full items-center text-accent-primary hover:underline underline-offset-2 transition-colors",
        isProperty && "h-5"
      )}
    >
      {body}
    </Link>
  ) : (
    body
  );

  return (
    <ProductInfoTooltip
      products={{
        name,
        shortName,
        identifier,
        isSet,
        logoProps,
      }}
    >
      {wrapped}
    </ProductInfoTooltip>
  );
};
