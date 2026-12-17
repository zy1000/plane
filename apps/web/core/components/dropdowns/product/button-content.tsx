import { Layers, Package } from "lucide-react";
import { ChevronDownIcon } from "@plane/propel/icons";
import { cn } from "@plane/utils";
import { ProductCompactName, ProductIdentifierBadge } from "@/components/products/product-display";

type ProductButtonContentProps = {
  dropdownArrow: boolean;
  dropdownArrowClassName: string;
  hideIcon: boolean;
  hideText: boolean;
  placeholder?: string;
  label: string | null;
  identifier?: string | null;
  shortName?: string | null;
  /** 第一个选中项是产品集：换成产品集图标 */
  isSet?: boolean;
  /** 多选时除第一个外还有几个，显示成「+N」 */
  extraCount?: number;
  /** 必填：显示占位时在后面加红星（星号不要拼进 placeholder 文字里，会跟着变灰） */
  required?: boolean;
};

export function ProductButtonContent(props: ProductButtonContentProps) {
  const {
    dropdownArrow,
    dropdownArrowClassName,
    hideIcon,
    hideText,
    placeholder,
    label,
    identifier,
    shortName,
    isSet = false,
    extraCount = 0,
    required = false,
  } = props;
  return (
    <>
      {!hideIcon &&
        // 选了值才上色（同产品集 / 产品列表的图标），没选时是灰色占位
        (label && isSet ? (
          <Layers className="h-3 w-3 flex-shrink-0 text-label-indigo-icon" />
        ) : (
          <Package className={cn("h-3 w-3 flex-shrink-0", label && "text-accent-primary")} />
        ))}
      {!hideText &&
        (label ? (
          <>
            <ProductIdentifierBadge identifier={identifier} tone="accent" size="xs" />
            <span className="flex min-w-0 flex-1 overflow-hidden text-left text-body-xs-medium leading-5">
              <ProductCompactName name={label} shortName={shortName} tailChars={8} />
            </span>
          </>
        ) : (
          <span className="min-w-0 flex-1 truncate text-left text-body-xs-medium leading-5">
            {placeholder}
            {required && <span className="ml-0.5 text-danger-primary">*</span>}
          </span>
        ))}
      {!hideText && extraCount > 0 && (
        <span className="flex-shrink-0 rounded-sm bg-accent-subtle px-1 text-caption-sm-medium leading-4 text-accent-primary">
          +{extraCount}
        </span>
      )}
      {dropdownArrow && (
        <ChevronDownIcon className={cn("h-2.5 w-2.5 flex-shrink-0", dropdownArrowClassName)} aria-hidden="true" />
      )}
    </>
  );
}
