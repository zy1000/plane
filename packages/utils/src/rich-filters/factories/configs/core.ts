/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { FILTER_EMPTY_OPTION_LABEL } from "@plane/constants";
import type { IFilterOption, TFilterValue, TSupportedOperators, TBaseFilterFieldConfig } from "@plane/types";
import { FILTER_FIELD_TYPE } from "@plane/types";
// local imports
import type { IFilterIconConfig } from "./shared";
import { createFilterFieldConfig } from "./shared";

// ------------ Selection filters ------------

/**
 * Options transformation interface for selection filters
 */
export interface TOptionTransforms<TItem, TValue extends TFilterValue = string, TIconData = undefined> {
  items: TItem[];
  getId: (item: TItem) => string;
  getLabel: (item: TItem) => string;
  getValue: (item: TItem) => TValue;
  getIconData?: (item: TItem) => TIconData;
  getChipLabel?: (item: TItem) => string | undefined;
  getSearchText?: (item: TItem) => string | undefined;
  getTooltipContent?: (item: TItem) => React.ReactNode | undefined;
  tooltipClassName?: string;
}

const mapTransformedOption = <
  TItem,
  TValue extends TFilterValue,
  TIconData extends string | number | boolean | object | undefined,
>(
  item: TItem,
  transforms: TOptionTransforms<TItem, TValue, TIconData>,
  iconConfig?: IFilterIconConfig<TIconData>
): IFilterOption<TValue> => {
  const chipLabel = transforms.getChipLabel?.(item);
  const searchText = transforms.getSearchText?.(item);
  const tooltipContent = transforms.getTooltipContent?.(item);
  return {
    id: transforms.getId(item),
    label: transforms.getLabel(item),
    value: transforms.getValue(item),
    icon: iconConfig?.getOptionIcon?.(transforms.getIconData?.(item) as TIconData),
    ...(chipLabel !== undefined ? { chipLabel } : {}),
    ...(searchText !== undefined ? { searchText } : {}),
    ...(tooltipContent !== undefined ? { tooltipContent } : {}),
    ...(transforms.tooltipClassName !== undefined ? { tooltipClassName: transforms.tooltipClassName } : {}),
  };
};

/**
 * Single-select filter configuration
 */
export type TSingleSelectConfig<TValue extends TFilterValue = string> = TBaseFilterFieldConfig & {
  defaultValue?: TValue;
};

/**
 * Helper to get the single select config
 * @param transforms - How to transform items into options
 * @param config - Single-select specific configuration
 * @param iconConfig - Icon configuration for options
 * @returns The single select config
 */
export const getSingleSelectConfig = <
  TItem,
  TValue extends TFilterValue = string,
  TIconData extends string | number | boolean | object | undefined = undefined,
>(
  transforms: TOptionTransforms<TItem, TValue, TIconData>,
  config: TSingleSelectConfig<TValue>,
  iconConfig?: IFilterIconConfig<TIconData>
) =>
  createFilterFieldConfig<typeof FILTER_FIELD_TYPE.SINGLE_SELECT, TValue>({
    type: FILTER_FIELD_TYPE.SINGLE_SELECT,
    ...config,
    getOptions: () => transforms.items.map((item) => mapTransformedOption(item, transforms, iconConfig)),
  });

/**
 * Optional empty-value option injected at the top of multi-select dropdowns
 */
export type TEmptySelectOptionConfig<TValue extends TFilterValue = string> = {
  value: TValue;
  label?: string;
  chipLabel?: string;
  icon?: React.ReactNode;
};

/**
 * Multi-select filter configuration
 */
export type TMultiSelectConfig<TValue extends TFilterValue = string> = TBaseFilterFieldConfig & {
  defaultValue?: TValue[];
  singleValueOperator: TSupportedOperators;
  emptyOption?: TEmptySelectOptionConfig<TValue>;
};

/**
 * Helper to get the multi select config
 * @param transforms - How to transform items into options
 * @param config - Multi-select specific configuration
 * @param iconConfig - Icon configuration for options
 * @returns The multi select config
 */
export const getMultiSelectConfig = <
  TItem,
  TValue extends TFilterValue = string,
  TIconData extends string | number | boolean | object | undefined = undefined,
>(
  transforms: TOptionTransforms<TItem, TValue, TIconData>,
  config: TMultiSelectConfig<TValue>,
  iconConfig?: IFilterIconConfig<TIconData>
) => {
  const { emptyOption, ...restConfig } = config;
  return createFilterFieldConfig<typeof FILTER_FIELD_TYPE.MULTI_SELECT, TValue>({
    type: FILTER_FIELD_TYPE.MULTI_SELECT,
    ...restConfig,
    operatorLabel: restConfig?.operatorLabel,
    getOptions: () => {
      const mapped: IFilterOption<TValue>[] = transforms.items.map((item) =>
        mapTransformedOption(item, transforms, iconConfig)
      );
      if (!emptyOption) return mapped;
      const alreadyExists = mapped.some((opt) => opt.value === emptyOption.value);
      if (alreadyExists) {
        return mapped.map((opt) =>
          opt.value === emptyOption.value
            ? {
                ...opt,
                isEmptyOption: true,
                dividerAfter: mapped.length > 1,
                chipLabel: emptyOption.chipLabel ?? opt.chipLabel,
              }
            : opt
        );
      }
      const emptyOpt: IFilterOption<TValue> = {
        id: String(emptyOption.value),
        label: emptyOption.label ?? FILTER_EMPTY_OPTION_LABEL,
        chipLabel: emptyOption.chipLabel,
        value: emptyOption.value,
        icon: emptyOption.icon,
        isEmptyOption: true,
        dividerAfter: mapped.length > 0,
      };
      return [emptyOpt, ...mapped];
    },
  });
};

// ------------ Text / Number filters ------------

/**
 * Text filter configuration
 */
export type TTextConfig = TBaseFilterFieldConfig & {
  placeholder?: string;
};

/**
 * Helper to get the text input config
 * @param config - Text-specific configuration
 * @returns The text input config
 */
export const getTextInputConfig = (config: TTextConfig) =>
  createFilterFieldConfig<typeof FILTER_FIELD_TYPE.TEXT, string>({
    type: FILTER_FIELD_TYPE.TEXT,
    ...config,
  } as any) as ReturnType<typeof createFilterFieldConfig>;

/**
 * Number filter configuration
 */
export type TNumberConfig = TBaseFilterFieldConfig & {
  placeholder?: string;
};

/**
 * Helper to get the number input config
 * @param config - Number-specific configuration
 * @returns The number input config
 */
export const getNumberInputConfig = (config: TNumberConfig) =>
  createFilterFieldConfig<typeof FILTER_FIELD_TYPE.NUMBER, string>({
    type: FILTER_FIELD_TYPE.NUMBER,
    ...config,
  } as any) as ReturnType<typeof createFilterFieldConfig>;

// ------------ Date filters ------------

/**
 * Date filter configuration
 */
export type TDateConfig = TBaseFilterFieldConfig & {
  min?: Date;
  max?: Date;
};

/**
 * Date range filter configuration
 */
export type TDateRangeConfig = TBaseFilterFieldConfig & {
  min?: Date;
  max?: Date;
};

/**
 * Helper to get the date picker config
 * @param config - Date-specific configuration
 * @returns The date picker config
 */
export const getDatePickerConfig = (config: TDateConfig) =>
  createFilterFieldConfig<typeof FILTER_FIELD_TYPE.DATE, Date>({
    type: FILTER_FIELD_TYPE.DATE,
    ...config,
  });

/**
 * Helper to get the date range picker config
 * @param config - Date range-specific configuration
 * @returns The date range picker config
 */
export const getDateRangePickerConfig = (config: TDateRangeConfig) =>
  createFilterFieldConfig<typeof FILTER_FIELD_TYPE.DATE_RANGE, Date>({
    type: FILTER_FIELD_TYPE.DATE_RANGE,
    ...config,
  });

// ------------ No-value (is_empty / is_not_empty) filters ------------

/**
 * Helper to get a valueless filter field config (hides value input in UI)
 */
export const getNoValueConfig = (config: TBaseFilterFieldConfig) =>
  createFilterFieldConfig<typeof FILTER_FIELD_TYPE.NO_VALUE, string>({
    type: FILTER_FIELD_TYPE.NO_VALUE,
    ...config,
  });
