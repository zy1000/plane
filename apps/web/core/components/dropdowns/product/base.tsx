import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import type { TProductOption } from "@plane/types";
import { ComboDropDown } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  PRODUCT_TOOLTIP_CLASSNAME,
  ProductInfoTooltip,
  ProductTooltipContent,
  type TProductDisplayInfo,
} from "@/components/products/product-display";
import { useDropdown } from "@/hooks/use-dropdown";
import { usePlatformOS } from "@/hooks/use-platform-os";
import { DropdownButton } from "../buttons";
import { BUTTON_VARIANTS_WITHOUT_TEXT } from "../constants";
import type { TDropdownProps } from "../types";
import { ProductButtonContent } from "./button-content";
import { ProductOptions } from "./product-options";

export type TProductDropdownValueProps =
  | {
      multiple?: false;
      onChange: (val: string | null) => void;
      value: string | null;
    }
  | {
      /** 缺陷：可关联多个产品 */
      multiple: true;
      onChange: (val: string[]) => void;
      value: string[];
    };

export type TProductDropdownBaseProps = TDropdownProps &
  TProductDropdownValueProps & {
    button?: ReactNode;
    dropdownArrow?: boolean;
    dropdownArrowClassName?: string;
    getProductById: (productId: string) => TProductOption | null;
    productIds?: string[];
    onClose?: () => void;
    onDropdownOpen?: () => void;
    renderByDefault?: boolean;
    /** 行上随行带出的名字（多选时是第一个的名字）：候选还没拉时也能回显 */
    valueName?: string | null;
    /** 单选时不出「无产品」项（必填场景） */
    hideNoneOption?: boolean;
    /** 必填：占位后面显示红星 */
    required?: boolean;
  };

/** 工作项 / 迭代 / 发布「产品」下拉（缺陷多选、其余单选），结构照 dropdowns/release/base.tsx。 */
export const ProductDropdownBase = observer(function ProductDropdownBase(props: TProductDropdownBaseProps) {
  const {
    button,
    buttonClassName,
    buttonContainerClassName,
    buttonVariant,
    className = "",
    disabled = false,
    dropdownArrow = false,
    dropdownArrowClassName = "",
    getProductById,
    hideIcon = false,
    hideNoneOption = false,
    multiple,
    productIds,
    onChange,
    onClose,
    onDropdownOpen,
    placeholder = "",
    placement,
    renderByDefault = true,
    required = false,
    showTooltip,
    tabIndex,
    value,
    valueName,
  } = props;

  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [referenceElement, setReferenceElement] = useState<HTMLButtonElement | null>(null);
  const { isMobile } = usePlatformOS();

  const { handleClose, handleKeyDown, handleOnClick } = useDropdown({
    dropdownRef,
    inputRef,
    isOpen,
    onClose,
    setIsOpen,
  });

  const dropdownOnChange = (val: string | null | string[]) => {
    if (multiple) {
      // 「无产品」项只在单选里有；多选下点到 null 忽略
      (onChange as (v: string[]) => void)(((val as (string | null)[]) ?? []).filter((v): v is string => !!v));
      return;
    }
    (onChange as (v: string | null) => void)(val as string | null);
    handleClose();
  };

  useEffect(() => {
    if (isOpen && inputRef.current && !isMobile) {
      inputRef.current.focus();
    }
  }, [isOpen, isMobile]);

  const selectedIds = multiple ? ((value as string[] | null) ?? []) : value ? [value as string] : [];
  const selectedProducts: TProductDisplayInfo[] = selectedIds
    .map((productId, index): TProductDisplayInfo | null => {
      const prod = getProductById(productId);
      const fallbackName = index === 0 ? valueName : null;
      const name = prod?.name ?? fallbackName ?? "";
      if (!prod && !name) return null;
      return {
        id: productId,
        name,
        shortName: prod?.short_name ?? null,
        identifier: prod?.identifier ?? null,
        isSet: Boolean(prod?.is_set),
        logoProps: prod?.logo_props ?? null,
      };
    })
    .filter((item): item is TProductDisplayInfo => item !== null);

  const firstSelected = selectedProducts[0] ?? null;
  const extraCount = Math.max(selectedIds.length - 1, 0);
  const effectiveShowTooltip = (showTooltip ?? true) && selectedProducts.length > 0 && !isOpen;

  const comboButton = (
    <>
      {button ? (
        <ProductInfoTooltip products={selectedProducts} disabled={!effectiveShowTooltip} isMobile={isMobile}>
          <button
            ref={setReferenceElement}
            type="button"
            className={cn("clickable block h-full w-full outline-none hover:bg-layer-1", buttonContainerClassName)}
            onClick={handleOnClick}
            disabled={disabled}
            tabIndex={tabIndex}
          >
            {button}
          </button>
        </ProductInfoTooltip>
      ) : (
        <button
          ref={setReferenceElement}
          type="button"
          className={cn(
            "clickable block h-full max-w-full outline-none hover:bg-layer-1",
            {
              "cursor-not-allowed text-secondary": disabled,
              "cursor-pointer": !disabled,
            },
            buttonContainerClassName
          )}
          onClick={handleOnClick}
          disabled={disabled}
          tabIndex={tabIndex}
        >
          <DropdownButton
            className={buttonClassName}
            isActive={isOpen}
            tooltipHeading=""
            tooltipClassName={PRODUCT_TOOLTIP_CLASSNAME}
            tooltipContent={selectedProducts.length > 0 ? <ProductTooltipContent products={selectedProducts} /> : null}
            showTooltip={effectiveShowTooltip}
            variant={buttonVariant}
            renderToolTipByDefault={renderByDefault}
          >
            <ProductButtonContent
              dropdownArrow={dropdownArrow}
              dropdownArrowClassName={dropdownArrowClassName}
              hideIcon={hideIcon}
              hideText={BUTTON_VARIANTS_WITHOUT_TEXT.includes(buttonVariant)}
              placeholder={placeholder}
              label={firstSelected?.name ?? null}
              identifier={firstSelected?.identifier ?? null}
              shortName={firstSelected?.shortName ?? null}
              isSet={Boolean(firstSelected?.isSet)}
              extraCount={extraCount}
              required={required}
            />
          </DropdownButton>
        </button>
      )}
    </>
  );

  return (
    <ComboDropDown
      as="div"
      ref={dropdownRef}
      className={cn("h-full", className)}
      onKeyDown={handleKeyDown}
      button={comboButton}
      renderByDefault={renderByDefault}
      value={value}
      onChange={dropdownOnChange}
      disabled={disabled}
      multiple={multiple}
    >
      {isOpen && (
        <ProductOptions
          isOpen={isOpen}
          placement={placement}
          referenceElement={referenceElement}
          getProductById={getProductById}
          productIds={productIds}
          onDropdownOpen={onDropdownOpen}
          multiple={multiple}
          hideNoneOption={hideNoneOption}
        />
      )}
    </ComboDropDown>
  );
});
