/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import type { ReactElement } from "react";
import { FILTER_EMPTY_VALUE, FILTER_UNASSIGNED_OPTION_LABEL } from "@plane/constants";
import { LayersIcon, MembersPropertyIcon, PriorityPropertyIcon, StatePropertyIcon } from "@plane/propel/icons";
import type { IUserLite, TFilterConfig, TSupportedOperators } from "@plane/types";
import {
  COLLECTION_OPERATOR,
  EQUALITY_OPERATOR,
  EXTENDED_COLLECTION_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import {
  createFilterConfig,
  createOperatorConfigEntry,
  getFileURL,
  getMemberMultiSelectConfig,
  getMultiSelectConfig,
  type TEmptySelectOptionConfig,
} from "@plane/utils";
import { UNASSIGNED_MODULE_KEY } from "@/components/qa/module-tree";
import { useMember } from "@/hooks/store/use-member";
import { useFiltersOperatorConfigs } from "@/plane-web/hooks/rich-filters/use-filters-operator-configs";
import type { TReviewCaseFilterProperty } from "./types";

type TReviewEnums = Record<string, Record<string, { color: string; label: string }>>;

export type TReviewCaseFilterSelectOption = {
  id: string;
  label: string;
  value: string;
  /** 选项图标（如模块筛选里「未归类」的虚线文件夹），不传不显示 */
  icon?: ReactElement;
};

type TUseReviewCaseFiltersConfigProps = {
  assigneeIds: string[];
  casePriorityEnums: Record<string, string>;
  moduleOptions: TReviewCaseFilterSelectOption[];
  repositoryOptions: TReviewCaseFilterSelectOption[];
  reviewEnums: TReviewEnums;
  workspaceSlug: string;
};

const getMultiSelectOperatorConfigs = (
  options: TReviewCaseFilterSelectOption[],
  params: {
    allowNegative: boolean;
    allowedOperators: Set<TSupportedOperators>;
    isEnabled: boolean;
  },
  emptyOption?: TEmptySelectOptionConfig
) =>
  new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, params, (updatedParams) =>
      getMultiSelectConfig<TReviewCaseFilterSelectOption, string, ReactElement | undefined>(
        {
          items: options,
          getId: (option) => option.id,
          getLabel: (option) => option.label,
          getValue: (option) => option.value,
          getIconData: (option) => option.icon,
        },
        {
          singleValueOperator: EQUALITY_OPERATOR.EXACT,
          emptyOption,
          ...updatedParams,
        },
        { getOptionIcon: (icon) => icon }
      )
    ),
    createOperatorConfigEntry(EXTENDED_COLLECTION_OPERATOR.NOT_IN, params, (updatedParams) =>
      getMultiSelectConfig<TReviewCaseFilterSelectOption, string, ReactElement | undefined>(
        {
          items: options,
          getId: (option) => option.id,
          getLabel: (option) => option.label,
          getValue: (option) => option.value,
          getIconData: (option) => option.icon,
        },
        {
          singleValueOperator: EXTENDED_EQUALITY_OPERATOR.NOT_EXACT,
          emptyOption,
          ...updatedParams,
        },
        { getOptionIcon: (icon) => icon }
      )
    ),
  ]);

export const useReviewCaseFiltersConfig = ({
  assigneeIds,
  casePriorityEnums,
  moduleOptions,
  repositoryOptions,
  reviewEnums,
  workspaceSlug,
}: TUseReviewCaseFiltersConfigProps) => {
  const { getUserDetails } = useMember();
  const operatorConfigs = useFiltersOperatorConfigs({ workspaceSlug });

  const members = useMemo(
    () =>
      Array.from(new Set(assigneeIds.map((assigneeId) => String(assigneeId)).filter(Boolean)))
        .map((memberId) => getUserDetails(memberId))
        .filter((member) => member) as IUserLite[],
    [assigneeIds, getUserDetails]
  );

  const resultOptions = useMemo<TReviewCaseFilterSelectOption[]>(() => {
    const resultMap = reviewEnums?.CaseReviewThrough_Result ?? {};
    return Object.entries(resultMap).map(([value, meta]) => ({
      id: value,
      value,
      label: meta?.label || value,
    }));
  }, [reviewEnums]);

  const priorityOptions = useMemo<TReviewCaseFilterSelectOption[]>(() => {
    return Object.entries(casePriorityEnums || {}).map(([value, label]) => ({
      id: String(value),
      value: String(value),
      label: String(label),
    }));
  }, [casePriorityEnums]);

  const resultFilterConfig = useMemo<TFilterConfig<TReviewCaseFilterProperty>>(
    () =>
      createFilterConfig<TReviewCaseFilterProperty>({
        id: "result",
        label: "评审结果",
        icon: StatePropertyIcon,
        isEnabled: resultOptions.length > 0,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(resultOptions, {
          isEnabled: resultOptions.length > 0,
          allowedOperators: operatorConfigs.allowedOperators,
          allowNegative: operatorConfigs.allowNegative,
        }),
      }),
    [operatorConfigs.allowNegative, operatorConfigs.allowedOperators, resultOptions]
  );

  const priorityFilterConfig = useMemo<TFilterConfig<TReviewCaseFilterProperty>>(
    () =>
      createFilterConfig<TReviewCaseFilterProperty>({
        id: "priority",
        label: "优先级",
        icon: PriorityPropertyIcon,
        isEnabled: priorityOptions.length > 0,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(priorityOptions, {
          isEnabled: priorityOptions.length > 0,
          allowedOperators: operatorConfigs.allowedOperators,
          allowNegative: operatorConfigs.allowNegative,
        }),
      }),
    [operatorConfigs.allowNegative, operatorConfigs.allowedOperators, priorityOptions]
  );

  const assigneeFilterConfig = useMemo<TFilterConfig<TReviewCaseFilterProperty>>(() => {
    const memberParams = {
      isEnabled: true,
      members,
      filterIcon: MembersPropertyIcon,
      getOptionIcon: (memberDetails: IUserLite) => (
        <Avatar
          name={memberDetails.display_name}
          src={getFileURL(memberDetails.avatar_url)}
          showTooltip={false}
          size="sm"
        />
      ),
      ...operatorConfigs,
    };
    const emptyOption: TEmptySelectOptionConfig = {
      value: FILTER_EMPTY_VALUE,
      label: FILTER_UNASSIGNED_OPTION_LABEL,
    };
    return createFilterConfig<TReviewCaseFilterProperty>({
      id: "assignee",
      label: "评审人",
      icon: MembersPropertyIcon,
      isEnabled: true,
      supportedOperatorConfigsMap: new Map([
        createOperatorConfigEntry(COLLECTION_OPERATOR.IN, memberParams, (updatedParams) =>
          getMemberMultiSelectConfig(updatedParams, EQUALITY_OPERATOR.EXACT, emptyOption)
        ),
        createOperatorConfigEntry(EXTENDED_COLLECTION_OPERATOR.NOT_IN, memberParams, (updatedParams) =>
          getMemberMultiSelectConfig(updatedParams, EXTENDED_EQUALITY_OPERATOR.NOT_EXACT, emptyOption)
        ),
      ]),
    });
  }, [members, operatorConfigs]);

  const repositoryFilterConfig = useMemo<TFilterConfig<TReviewCaseFilterProperty>>(
    () =>
      createFilterConfig<TReviewCaseFilterProperty>({
        id: "repository",
        label: "用例库",
        icon: LayersIcon,
        isEnabled: repositoryOptions.length > 0,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(repositoryOptions, {
          isEnabled: repositoryOptions.length > 0,
          allowedOperators: operatorConfigs.allowedOperators,
          allowNegative: operatorConfigs.allowNegative,
        }),
      }),
    [operatorConfigs.allowNegative, operatorConfigs.allowedOperators, repositoryOptions]
  );

  const moduleFilterConfig = useMemo<TFilterConfig<TReviewCaseFilterProperty>>(() => {
    const unassignedOption = moduleOptions.find((option) => option.value === UNASSIGNED_MODULE_KEY);
    const regularModuleOptions = unassignedOption
      ? moduleOptions.filter((option) => option.value !== UNASSIGNED_MODULE_KEY)
      : moduleOptions;
    const emptyOption: TEmptySelectOptionConfig | undefined = unassignedOption
      ? {
          value: unassignedOption.value,
          label: unassignedOption.label,
          icon: unassignedOption.icon,
        }
      : undefined;
    return createFilterConfig<TReviewCaseFilterProperty>({
      id: "module",
      label: "模块",
      icon: LayersIcon,
      isEnabled: moduleOptions.length > 0,
      supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(
        regularModuleOptions,
        {
          isEnabled: moduleOptions.length > 0,
          allowedOperators: operatorConfigs.allowedOperators,
          allowNegative: operatorConfigs.allowNegative,
        },
        emptyOption
      ),
    });
  }, [moduleOptions, operatorConfigs.allowNegative, operatorConfigs.allowedOperators]);

  return {
    areAllConfigsInitialized: true,
    configs: [resultFilterConfig, priorityFilterConfig, assigneeFilterConfig, repositoryFilterConfig, moduleFilterConfig],
  };
};
