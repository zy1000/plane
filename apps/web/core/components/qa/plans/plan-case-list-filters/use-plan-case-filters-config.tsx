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
import type { TPlanCaseFilterProperty } from "./types";

export type TPlanCaseFilterSelectOption = {
  id: string;
  label: string;
  value: string;
  /** 选项图标（如模块筛选里「未归类」的虚线文件夹），不传不显示 */
  icon?: ReactElement;
};

type TUsePlanCaseFiltersConfigProps = {
  casePriorityEnums: Record<string, string>;
  caseTypeEnums: Record<string, string>;
  moduleOptions: TPlanCaseFilterSelectOption[];
  planCaseResultEnums: Record<string, string>;
  planCaseReviewStatusEnums: Record<string, string>;
  projectId: string;
  repositoryOptions: TPlanCaseFilterSelectOption[];
  workspaceSlug: string;
};

const getMultiSelectOperatorConfigs = (
  options: TPlanCaseFilterSelectOption[],
  params: {
    allowNegative: boolean;
    allowedOperators: Set<TSupportedOperators>;
    isEnabled: boolean;
  },
  emptyOption?: TEmptySelectOptionConfig
) =>
  new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, params, (updatedParams) =>
      getMultiSelectConfig<TPlanCaseFilterSelectOption, string, ReactElement | undefined>(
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
      getMultiSelectConfig<TPlanCaseFilterSelectOption, string, ReactElement | undefined>(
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

export const usePlanCaseFiltersConfig = ({
  casePriorityEnums,
  caseTypeEnums,
  moduleOptions,
  planCaseResultEnums,
  planCaseReviewStatusEnums,
  projectId,
  repositoryOptions,
  workspaceSlug,
}: TUsePlanCaseFiltersConfigProps) => {
  const {
    getUserDetails,
    project: { getProjectMemberIds },
  } = useMember();
  const operatorConfigs = useFiltersOperatorConfigs({ workspaceSlug });

  // getProjectMemberIds / getUserDetails 都是引用不变的 MobX computedFn：
  // 必须在渲染期直接读取以建立 observer 依赖，再按实际解析出的成员键稳定化数组引用，
  // 避免项目成员或工作区通讯录晚于首帧返回时被 useMemo 永久锁死为空数组
  const memberIds = getProjectMemberIds(projectId, false) ?? [];
  const resolvedMembers = memberIds
    .map((memberId) => getUserDetails(memberId))
    .filter((member): member is IUserLite => Boolean(member));
  const membersKey = resolvedMembers
    .map((member) => `${member.id}:${member.display_name ?? ""}:${member.avatar_url ?? ""}`)
    .join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const members = useMemo(() => resolvedMembers, [membersKey]);

  const resultOptions = useMemo<TPlanCaseFilterSelectOption[]>(() => {
    return Object.entries(planCaseResultEnums || {}).map(([value]) => ({
      id: String(value),
      value: String(value),
      label: String(value),
    }));
  }, [planCaseResultEnums]);

  const reviewStatusOptions = useMemo<TPlanCaseFilterSelectOption[]>(() => {
    return Object.entries(planCaseReviewStatusEnums || {}).map(([value]) => ({
      id: String(value),
      value: String(value),
      label: String(value),
    }));
  }, [planCaseReviewStatusEnums]);

  const typeOptions = useMemo<TPlanCaseFilterSelectOption[]>(() => {
    return Object.entries(caseTypeEnums || {}).map(([value, label]) => ({
      id: String(value),
      value: String(value),
      label: String(label),
    }));
  }, [caseTypeEnums]);

  const priorityOptions = useMemo<TPlanCaseFilterSelectOption[]>(() => {
    return Object.entries(casePriorityEnums || {}).map(([value, label]) => ({
      id: String(value),
      value: String(value),
      label: String(label),
    }));
  }, [casePriorityEnums]);

  const resultFilterConfig = useMemo<TFilterConfig<TPlanCaseFilterProperty>>(
    () =>
      createFilterConfig<TPlanCaseFilterProperty>({
        id: "result",
        label: "执行结果",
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

  const reviewStatusFilterConfig = useMemo<TFilterConfig<TPlanCaseFilterProperty>>(
    () =>
      createFilterConfig<TPlanCaseFilterProperty>({
        id: "review_status",
        label: "复核状态",
        icon: StatePropertyIcon,
        isEnabled: reviewStatusOptions.length > 0,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(reviewStatusOptions, {
          isEnabled: reviewStatusOptions.length > 0,
          allowedOperators: operatorConfigs.allowedOperators,
          allowNegative: operatorConfigs.allowNegative,
        }),
      }),
    [operatorConfigs.allowNegative, operatorConfigs.allowedOperators, reviewStatusOptions]
  );

  const typeFilterConfig = useMemo<TFilterConfig<TPlanCaseFilterProperty>>(
    () =>
      createFilterConfig<TPlanCaseFilterProperty>({
        id: "type",
        label: "类型",
        icon: LayersIcon,
        isEnabled: typeOptions.length > 0,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(typeOptions, {
          isEnabled: typeOptions.length > 0,
          allowedOperators: operatorConfigs.allowedOperators,
          allowNegative: operatorConfigs.allowNegative,
        }),
      }),
    [operatorConfigs.allowNegative, operatorConfigs.allowedOperators, typeOptions]
  );

  const priorityFilterConfig = useMemo<TFilterConfig<TPlanCaseFilterProperty>>(
    () =>
      createFilterConfig<TPlanCaseFilterProperty>({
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

  const assigneeFilterConfig = useMemo<TFilterConfig<TPlanCaseFilterProperty>>(() => {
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
    return createFilterConfig<TPlanCaseFilterProperty>({
      id: "assignee",
      label: "执行人",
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

  const repositoryFilterConfig = useMemo<TFilterConfig<TPlanCaseFilterProperty>>(
    () =>
      createFilterConfig<TPlanCaseFilterProperty>({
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

  const moduleFilterConfig = useMemo<TFilterConfig<TPlanCaseFilterProperty>>(() => {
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
    return createFilterConfig<TPlanCaseFilterProperty>({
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

  const configs = useMemo(
    () => [
      resultFilterConfig,
      reviewStatusFilterConfig,
      typeFilterConfig,
      priorityFilterConfig,
      assigneeFilterConfig,
      repositoryFilterConfig,
      moduleFilterConfig,
    ],
    [
      resultFilterConfig,
      reviewStatusFilterConfig,
      typeFilterConfig,
      priorityFilterConfig,
      assigneeFilterConfig,
      repositoryFilterConfig,
      moduleFilterConfig,
    ]
  );

  return {
    areAllConfigsInitialized: true,
    configs,
  };
};
