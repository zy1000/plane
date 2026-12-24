/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React from "react";
import { FILTER_EMPTY_VALUE } from "@plane/constants";
import { Avatar } from "@plane/ui";
import {
  EQUALITY_OPERATOR,
  COLLECTION_OPERATOR,
  COMPARISON_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
  EXTENDED_COLLECTION_OPERATOR,
  EXTENDED_COMPARISON_OPERATOR,
  NULL_OPERATOR,
  CORE_OPERATORS,
  EXTENDED_OPERATORS,
} from "@plane/types";
import type { IUserLite, TFilterConfig, TWorkItemFilterProperty, TSupportedOperators, TOperatorConfigMap } from "@plane/types";
import {
  createFilterConfig,
  createOperatorConfigEntry,
  getMultiSelectConfig,
  getNoValueConfig,
  getDatePickerConfig,
  getDateRangePickerConfig,
  getTextInputConfig,
  getNumberInputConfig,
  getFileURL,
} from "@plane/utils";
import type { TIssueType, TTypeExtraField } from "@/services/project/project-issue-type.service";
import {
  FIELD_TYPE_ICON,
  getSelectOptions,
} from "@/components/issues/extra-fields/extra-field-control";
import { IssueTypeFilterIcon } from "./issue-type-filter-icon";

// All operators available for custom properties (core + extended)
const CUSTOM_PROPERTY_ALLOWED_OPERATORS = new Set<TSupportedOperators>([
  ...Object.values(CORE_OPERATORS),
  ...Object.values(EXTENDED_OPERATORS),
]);

const BASE_CUSTOM_PARAMS = {
  isEnabled: true,
  allowedOperators: CUSTOM_PROPERTY_ALLOWED_OPERATORS,
};

// ── per-type operator map factories ─────────────────────────────────────────

function getTextOperatorEntries(field: TTypeExtraField): TOperatorConfigMap {
  const placeholder = `筛选 ${field.name}...`;
  return new Map([
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.CONTAINS, BASE_CUSTOM_PARAMS, (p) =>
      getTextInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS, BASE_CUSTOM_PARAMS, (p) =>
      getTextInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EQUALITY_OPERATOR.EXACT, BASE_CUSTOM_PARAMS, (p) =>
      getTextInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.NOT_EXACT, BASE_CUSTOM_PARAMS, (p) =>
      getTextInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(NULL_OPERATOR.IS_EMPTY, BASE_CUSTOM_PARAMS, (p) =>
      getNoValueConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(NULL_OPERATOR.IS_NOT_EMPTY, BASE_CUSTOM_PARAMS, (p) =>
      getNoValueConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
  ]);
}

function getNumberOperatorEntries(field: TTypeExtraField): TOperatorConfigMap {
  const placeholder = `筛选 ${field.name}...`;
  return new Map([
    createOperatorConfigEntry(EQUALITY_OPERATOR.EXACT, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.NOT_EXACT, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.LT, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_LT, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.LTE, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_LTE, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.GT, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_GT, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.GTE, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_GTE, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(COMPARISON_OPERATOR.RANGE, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_RANGE, BASE_CUSTOM_PARAMS, (p) =>
      getNumberInputConfig({ isOperatorEnabled: p.isOperatorEnabled, placeholder })
    ),
    createOperatorConfigEntry(NULL_OPERATOR.IS_EMPTY, BASE_CUSTOM_PARAMS, (p) =>
      getNoValueConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(NULL_OPERATOR.IS_NOT_EMPTY, BASE_CUSTOM_PARAMS, (p) =>
      getNoValueConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
  ]);
}

function getDateOperatorEntries(): TOperatorConfigMap {
  return new Map([
    createOperatorConfigEntry(EQUALITY_OPERATOR.EXACT, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.NOT_EXACT, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.LT, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_LT, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.LTE, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_LTE, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.GT, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_GT, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.GTE, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_GTE, BASE_CUSTOM_PARAMS, (p) =>
      getDatePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(COMPARISON_OPERATOR.RANGE, BASE_CUSTOM_PARAMS, (p) =>
      getDateRangePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.NOT_RANGE, BASE_CUSTOM_PARAMS, (p) =>
      getDateRangePickerConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(NULL_OPERATOR.IS_EMPTY, BASE_CUSTOM_PARAMS, (p) =>
      getNoValueConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
    createOperatorConfigEntry(NULL_OPERATOR.IS_NOT_EMPTY, BASE_CUSTOM_PARAMS, (p) =>
      getNoValueConfig({ isOperatorEnabled: p.isOperatorEnabled })
    ),
  ]);
}

function getBooleanOperatorEntries(
  booleanOptions: { id: string; label: string; value: string }[]
): TOperatorConfigMap {
  return new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, BASE_CUSTOM_PARAMS, (p) =>
      getMultiSelectConfig<{ id: string; label: string; value: string }, string, undefined>(
        { items: booleanOptions, getId: (o) => o.id, getLabel: (o) => o.label, getValue: (o) => o.value },
        {
          singleValueOperator: EQUALITY_OPERATOR.EXACT,
          emptyOption: { value: FILTER_EMPTY_VALUE },
          isOperatorEnabled: p.isOperatorEnabled,
        }
      )
    ),
    createOperatorConfigEntry(EXTENDED_COLLECTION_OPERATOR.NOT_IN, BASE_CUSTOM_PARAMS, (p) =>
      getMultiSelectConfig<{ id: string; label: string; value: string }, string, undefined>(
        { items: booleanOptions, getId: (o) => o.id, getLabel: (o) => o.label, getValue: (o) => o.value },
        {
          singleValueOperator: EXTENDED_EQUALITY_OPERATOR.NOT_EXACT,
          emptyOption: { value: FILTER_EMPTY_VALUE },
          isOperatorEnabled: p.isOperatorEnabled,
        }
      )
    ),
  ]);
}

function getSelectOperatorEntries(
  items: { key: string; label: string }[]
): TOperatorConfigMap {
  return new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, BASE_CUSTOM_PARAMS, (p) =>
      getMultiSelectConfig<{ key: string; label: string }, string, undefined>(
        { items, getId: (o) => o.key, getLabel: (o) => o.label, getValue: (o) => o.key },
        {
          singleValueOperator: EQUALITY_OPERATOR.EXACT,
          emptyOption: { value: FILTER_EMPTY_VALUE },
          isOperatorEnabled: p.isOperatorEnabled,
        }
      )
    ),
    createOperatorConfigEntry(EXTENDED_COLLECTION_OPERATOR.NOT_IN, BASE_CUSTOM_PARAMS, (p) =>
      getMultiSelectConfig<{ key: string; label: string }, string, undefined>(
        { items, getId: (o) => o.key, getLabel: (o) => o.label, getValue: (o) => o.key },
        {
          singleValueOperator: EXTENDED_EQUALITY_OPERATOR.NOT_EXACT,
          emptyOption: { value: FILTER_EMPTY_VALUE },
          isOperatorEnabled: p.isOperatorEnabled,
        }
      )
    ),
  ]);
}

function getUserOperatorEntries(members: IUserLite[]): TOperatorConfigMap {
  return new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, BASE_CUSTOM_PARAMS, (p) =>
      getMultiSelectConfig<IUserLite, string, IUserLite>(
        { items: members, getId: (m) => m.id, getLabel: (m) => m.display_name, getValue: (m) => m.id, getIconData: (m) => m },
        {
          singleValueOperator: EQUALITY_OPERATOR.EXACT,
          emptyOption: { value: FILTER_EMPTY_VALUE },
          isOperatorEnabled: p.isOperatorEnabled,
        },
        {
          getOptionIcon: (m) =>
            React.createElement(Avatar, { name: m.display_name, src: getFileURL(m.avatar_url), showTooltip: false, size: "sm" }),
        }
      )
    ),
    createOperatorConfigEntry(EXTENDED_COLLECTION_OPERATOR.NOT_IN, BASE_CUSTOM_PARAMS, (p) =>
      getMultiSelectConfig<IUserLite, string, IUserLite>(
        { items: members, getId: (m) => m.id, getLabel: (m) => m.display_name, getValue: (m) => m.id, getIconData: (m) => m },
        {
          singleValueOperator: EXTENDED_EQUALITY_OPERATOR.NOT_EXACT,
          emptyOption: { value: FILTER_EMPTY_VALUE },
          isOperatorEnabled: p.isOperatorEnabled,
        },
        {
          getOptionIcon: (m) =>
            React.createElement(Avatar, { name: m.display_name, src: getFileURL(m.avatar_url), showTooltip: false, size: "sm" }),
        }
      )
    ),
  ]);
}

// ── main export ─────────────────────────────────────────────────────────────

/**
 * Builds TFilterConfig entries for all active custom property fields in a project.
 * Each field gets a unique key of the form `customproperty_<field.id>`.
 * Returns an empty array if inputs are empty or any field's issue type cannot be resolved.
 */
export const buildCustomPropertyConfigs = (
  extraFields: TTypeExtraField[],
  issueTypes: TIssueType[],
  members: IUserLite[]
): TFilterConfig<TWorkItemFilterProperty>[] => {
  const issueTypeMap = new Map(issueTypes.map((t) => [t.id, t]));

  return extraFields
    .map((field): TFilterConfig<TWorkItemFilterProperty> | null => {
      const issueType = issueTypeMap.get(field.issue_type_id);
      if (!issueType) return null;

      const propertyId = `customproperty_${field.id}` as TWorkItemFilterProperty;
      const label = `${field.name}（${issueType.name}）`;
      const iconProps = issueType.logo_props?.icon;
      const propertyIcon = FIELD_TYPE_ICON[field.field_type] ?? FIELD_TYPE_ICON.text;
      const rightContent = React.createElement(IssueTypeFilterIcon, {
        name: iconProps?.name,
        color: iconProps?.color,
      });

      if (field.field_type === "text") {
        return createFilterConfig<TWorkItemFilterProperty>({
          id: propertyId,
          label,
          icon: propertyIcon,
          rightContent,
          isEnabled: true,
          supportedOperatorConfigsMap: getTextOperatorEntries(field),
        });
      }

      if (field.field_type === "number") {
        return createFilterConfig<TWorkItemFilterProperty>({
          id: propertyId,
          label,
          icon: propertyIcon,
          rightContent,
          isEnabled: true,
          supportedOperatorConfigsMap: getNumberOperatorEntries(field),
        });
      }

      if (field.field_type === "date") {
        return createFilterConfig<TWorkItemFilterProperty>({
          id: propertyId,
          label,
          icon: propertyIcon,
          rightContent,
          isEnabled: true,
          supportedOperatorConfigsMap: getDateOperatorEntries(),
        });
      }

      if (field.field_type === "boolean") {
        const booleanOptions = [
          { id: "true", label: "是", value: "true" },
          { id: "false", label: "否", value: "false" },
        ];
        return createFilterConfig<TWorkItemFilterProperty>({
          id: propertyId,
          label,
          icon: propertyIcon,
          rightContent,
          isEnabled: true,
          supportedOperatorConfigsMap: getBooleanOperatorEntries(booleanOptions),
        });
      }

      if (field.field_type === "select") {
        const selectOptions = getSelectOptions(field as any);

        return createFilterConfig<TWorkItemFilterProperty>({
          id: propertyId,
          label,
          icon: propertyIcon,
          rightContent,
          isEnabled: true,
          supportedOperatorConfigsMap: getSelectOperatorEntries(selectOptions),
        });
      }

      if (field.field_type === "user") {
        return createFilterConfig<TWorkItemFilterProperty>({
          id: propertyId,
          label,
          icon: propertyIcon,
          rightContent,
          isEnabled: true,
          supportedOperatorConfigsMap: getUserOperatorEntries(members),
        });
      }

      // 富文本（rich_text）的值是 HTML，后端不支持按它筛选，不出筛选属性
      return null;
    })
    .filter((c): c is TFilterConfig<TWorkItemFilterProperty> => c !== null);
};
