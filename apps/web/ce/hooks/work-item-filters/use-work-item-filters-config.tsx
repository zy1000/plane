/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { AtSign, Boxes, Briefcase, Layers, Package, Rocket } from "lucide-react";
// plane imports
import { Logo } from "@plane/propel/emoji-icon-picker";
import {
  CalendarLayoutIcon,
  CycleGroupIcon,
  CycleIcon,
  ModuleIcon,
  StatePropertyIcon,
  PriorityIcon,
  SearchIcon,
  StateGroupIcon,
  MembersPropertyIcon,
  LabelPropertyIcon,
  StartDatePropertyIcon,
  LayersIcon,
  DueDatePropertyIcon,
  UserCirclePropertyIcon,
  PriorityPropertyIcon,
} from "@plane/propel/icons";
import type {
  ICycle,
  IState,
  IUserLite,
  TFilterConfig,
  IIssueLabel,
  IModule,
  IProject,
  IRelease,
  TFlatProductModule,
  TProductOption,
  TProjectStage,
  TWorkItemFilterProperty,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import {
  getAssigneeFilterConfig,
  getCreatedAtFilterConfig,
  getCreatedByFilterConfig,
  getCycleFilterConfig,
  getFileURL,
  getIssueTypeFilterConfig,
  getLabelFilterConfig,
  getMentionFilterConfig,
  getModuleFilterConfig,
  getNameFilterConfig,
  getPriorityFilterConfig,
  getProjectFilterConfig,
  getReleaseFilterConfig,
  getProductFilterConfig,
  getProductModuleFilterConfig,
  getStageFilterConfig,
  getStartDateFilterConfig,
  getStateFilterConfig,
  getStateGroupFilterConfig,
  getSubscriberFilterConfig,
  getTargetDateFilterConfig,
  getUpdatedAtFilterConfig,
  isLoaderReady,
  isProjectFeatureEnabled,
} from "@plane/utils";
import * as LucideIcons from "lucide-react";
// components
import { PRODUCT_TOOLTIP_CLASSNAME, ProductTooltipContent } from "@/components/products/product-display";
// store hooks
import { useCycle } from "@/hooks/store/use-cycle";
import { useLabel } from "@/hooks/store/use-label";
import { useMember } from "@/hooks/store/use-member";
import { useModule } from "@/hooks/store/use-module";
import { useProject } from "@/hooks/store/use-project";
import { useProjectState } from "@/hooks/store/use-project-state";
import { useProjectIssueTypes } from "@/hooks/store/use-project-issue-types";
import { useProjectTypeExtraFields } from "@/hooks/store/use-project-type-extra-fields";
import { useRelease } from "@/hooks/store/use-release";
import { useProjectProduct } from "@/hooks/store/use-project-product";
import { useProjectStage } from "@/hooks/store/use-project-stage";
import { useTypedPageIssueTypeIds } from "@/hooks/use-issue-layout-store";
// plane web imports
import { useFiltersOperatorConfigs } from "@/plane-web/hooks/rich-filters/use-filters-operator-configs";
// utils
import { buildCustomPropertyConfigs } from "@/utils/work-item-filters/build-custom-property-configs";

export type TWorkItemFiltersEntityProps = {
  workspaceSlug: string;
  cycleIds?: string[];
  labelIds?: string[];
  memberIds?: string[];
  moduleIds?: string[];
  projectId?: string;
  projectIds?: string[];
  releaseIds?: string[];
  stateIds?: string[];
};

export type TUseWorkItemFiltersConfigProps = {
  allowedFilters: TWorkItemFilterProperty[];
} & TWorkItemFiltersEntityProps;

export type TWorkItemFiltersConfig = {
  areAllConfigsInitialized: boolean;
  configs: TFilterConfig<TWorkItemFilterProperty>[];
  configMap: {
    [key in TWorkItemFilterProperty]?: TFilterConfig<TWorkItemFilterProperty>;
  };
  isFilterEnabled: (key: TWorkItemFilterProperty) => boolean;
  members: IUserLite[];
};

export const useWorkItemFiltersConfig = (props: TUseWorkItemFiltersConfigProps): TWorkItemFiltersConfig => {
  const {
    allowedFilters,
    cycleIds,
    labelIds,
    memberIds,
    moduleIds,
    projectId,
    projectIds,
    releaseIds,
    stateIds,
    workspaceSlug,
  } = props;
  // store hooks
  const { loader: projectLoader, getProjectById } = useProject();
  const { getCycleById } = useCycle();
  const { getLabelById } = useLabel();
  const { getModuleById } = useModule();
  const { getStateById } = useProjectState();
  const { getReleaseById } = useRelease();
  const { getProjectProductIds, getProductById, getProjectProductModuleIds, getProductModuleById } =
    useProjectProduct();
  const { getProjectStageIds, getProjectStageOptions } = useProjectStage();
  const { getUserDetails } = useMember();
  const { issueTypes: workItemTypes } = useProjectIssueTypes(workspaceSlug, projectId);
  // 缺陷等按类别固定口径的页面会提供本页类型 ID，类型筛选只列这些；工作项页没提供则列全部
  const typedPageIssueTypeIds = useTypedPageIssueTypeIds();
  // 停用的类型留在筛选里（查已有工作项用），名字后标出来
  const typeFilterOptions = useMemo(() => {
    const scopedTypes =
      !workItemTypes || !typedPageIssueTypeIds
        ? workItemTypes
        : workItemTypes.filter((issueType) => typedPageIssueTypeIds.includes(issueType.id));
    return scopedTypes?.map((issueType) =>
      issueType.is_active === false ? { ...issueType, name: `${issueType.name}（已停用）` } : issueType
    );
  }, [workItemTypes, typedPageIssueTypeIds]);
  const { fields: projectExtraFields } = useProjectTypeExtraFields(workspaceSlug, projectId);
  // derived values
  const operatorConfigs = useFiltersOperatorConfigs({ workspaceSlug });
  const filtersToShow = useMemo(() => new Set(allowedFilters), [allowedFilters]);
  // 功能开关在渲染时直接读项目（observer 跟踪），不缓存项目对象：项目信息刷新后开关要跟着变
  const project = getProjectById(projectId);
  const isCycleFeatureEnabled = isProjectFeatureEnabled(project, "cycle_view");
  const isModuleFeatureEnabled = isProjectFeatureEnabled(project, "module_view");
  // 没有项目上下文（工作区级）时照旧给「发布」条件
  const isReleaseFeatureEnabled = !project || isProjectFeatureEnabled(project, "release_view");
  const members: IUserLite[] | undefined = useMemo(
    () =>
      memberIds
        ? (memberIds.map((memberId) => getUserDetails(memberId)).filter((member) => member) as IUserLite[])
        : undefined,
    [memberIds, getUserDetails]
  );
  const workItemStates: IState[] | undefined = useMemo(() => {
    if (!stateIds) return undefined;
    const all = stateIds.map((stateId) => getStateById(stateId)).filter(Boolean) as IState[];
    // Deduplicate by state name so same-named states from different issue types show as one option
    const seen = new Map<string, IState>();
    for (const s of all) {
      if (!seen.has(s.name)) seen.set(s.name, s);
    }
    return Array.from(seen.values());
  }, [stateIds, getStateById]);
  const workItemLabels: IIssueLabel[] | undefined = useMemo(
    () =>
      labelIds
        ? (labelIds.map((labelId) => getLabelById(labelId)).filter((label) => label) as IIssueLabel[])
        : undefined,
    [labelIds, getLabelById]
  );
  const cycles = useMemo(
    () => (cycleIds ? (cycleIds.map((cycleId) => getCycleById(cycleId)).filter((cycle) => cycle) as ICycle[]) : []),
    [cycleIds, getCycleById]
  );
  const modules = useMemo(
    () =>
      moduleIds ? (moduleIds.map((moduleId) => getModuleById(moduleId)).filter((module) => module) as IModule[]) : [],
    [moduleIds, getModuleById]
  );
  const projects = useMemo(
    () =>
      projectIds
        ? (projectIds.map((projectId) => getProjectById(projectId)).filter((project) => project) as IProject[])
        : [],
    [projectIds, getProjectById]
  );
  const releases: IRelease[] | undefined = useMemo(
    () =>
      releaseIds
        ? (releaseIds.map((releaseId) => getReleaseById(releaseId)).filter((release) => release) as IRelease[])
        : undefined,
    [releaseIds, getReleaseById]
  );
  // 产品 / 产品模块候选来自 projectProduct store（project-wrapper 预热；未拉到前视为未就绪）
  const productIds = projectId ? getProjectProductIds(projectId) : null;
  const products: TProductOption[] | undefined = useMemo(
    () =>
      productIds
        ? (productIds.map((productId) => getProductById(productId)).filter((product) => product) as TProductOption[])
        : undefined,
    [productIds, getProductById]
  );
  const productModuleIds = projectId ? getProjectProductModuleIds(projectId) : [];
  const productModules: TFlatProductModule[] | undefined = useMemo(
    () =>
      productIds
        ? (productModuleIds
            .map((moduleId) => getProductModuleById(moduleId))
            .filter((module) => module) as TFlatProductModule[])
        : undefined,
    [productIds, productModuleIds, getProductModuleById]
  );
  // 阶段候选来自 projectStage store（project-wrapper 预热；未拉到前视为未就绪），树先序带深度
  const stageIds = projectId ? getProjectStageIds(projectId) : null;
  const stages: { stage: TProjectStage; depth: number }[] | undefined =
    stageIds && projectId ? getProjectStageOptions(projectId) : undefined;
  // projectExtraFields === null means still loading (no cached data); [] means loaded and empty
  const areAllConfigsInitialized = useMemo(
    () => isLoaderReady(projectLoader) && projectExtraFields !== null,
    [projectLoader, projectExtraFields]
  );

  /**
   * Checks if a filter is enabled based on the filters to show.
   * @param key - The filter key.
   * @param level - The level of the filter.
   * @returns True if the filter is enabled, false otherwise.
   */
  const isFilterEnabled = useCallback((key: TWorkItemFilterProperty) => filtersToShow.has(key), [filtersToShow]);

  // name filter config
  const nameFilterConfig = useMemo(
    () =>
      getNameFilterConfig<TWorkItemFilterProperty>("name")({
        isEnabled: isFilterEnabled("name"),
        filterIcon: SearchIcon,
        ...operatorConfigs,
      }),
    [isFilterEnabled, operatorConfigs]
  );

  // state group filter config
  const stateGroupFilterConfig = useMemo(
    () =>
      getStateGroupFilterConfig<TWorkItemFilterProperty>("state_group")({
        isEnabled: isFilterEnabled("state_group"),
        filterIcon: StatePropertyIcon,
        getOptionIcon: (stateGroupKey) => <StateGroupIcon stateGroup={stateGroupKey} />,
        ...operatorConfigs,
      }),
    [isFilterEnabled, operatorConfigs]
  );

  // state filter config
  const stateFilterConfig = useMemo(
    () =>
      getStateFilterConfig<TWorkItemFilterProperty>("state_id")({
        isEnabled: isFilterEnabled("state_id") && workItemStates !== undefined,
        filterIcon: StatePropertyIcon,
        getOptionIcon: (state) => <StateGroupIcon stateGroup={state.group} color={state.color} />,
        states: workItemStates ?? [],
        ...operatorConfigs,
      }),
    [isFilterEnabled, workItemStates, operatorConfigs]
  );

  // label filter config
  const labelFilterConfig = useMemo(
    () =>
      getLabelFilterConfig<TWorkItemFilterProperty>("label_id")({
        isEnabled: isFilterEnabled("label_id") && workItemLabels !== undefined,
        filterIcon: LabelPropertyIcon,
        labels: workItemLabels ?? [],
        getOptionIcon: (color) => (
          <span className="flex size-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: color }} />
        ),
        ...operatorConfigs,
      }),
    [isFilterEnabled, workItemLabels, operatorConfigs]
  );

  // cycle filter config
  const cycleFilterConfig = useMemo(
    () =>
      getCycleFilterConfig<TWorkItemFilterProperty>("cycle_id")({
        isEnabled: isFilterEnabled("cycle_id") && isCycleFeatureEnabled && cycles !== undefined,
        filterIcon: CycleIcon,
        getOptionIcon: (cycleGroup) => <CycleGroupIcon cycleGroup={cycleGroup} className="h-3.5 w-3.5 flex-shrink-0" />,
        cycles: cycles ?? [],
        ...operatorConfigs,
      }),
    [isFilterEnabled, isCycleFeatureEnabled, cycles, operatorConfigs]
  );

  // module filter config
  const moduleFilterConfig = useMemo(
    () =>
      getModuleFilterConfig<TWorkItemFilterProperty>("module_id")({
        isEnabled: isFilterEnabled("module_id") && isModuleFeatureEnabled && modules !== undefined,
        filterIcon: ModuleIcon,
        getOptionIcon: () => <ModuleIcon className="h-3 w-3 flex-shrink-0" />,
        modules: modules ?? [],
        ...operatorConfigs,
      }),
    [isFilterEnabled, isModuleFeatureEnabled, modules, operatorConfigs]
  );

  // release filter config
  const releaseFilterConfig = useMemo(
    () =>
      getReleaseFilterConfig<TWorkItemFilterProperty>("release_id")({
        // 项目关了「发布」就不给这个条件
        isEnabled: isFilterEnabled("release_id") && isReleaseFeatureEnabled && releases !== undefined,
        filterIcon: Rocket,
        releases: releases ?? [],
        ...operatorConfigs,
      }),
    [isFilterEnabled, isReleaseFeatureEnabled, releases, operatorConfigs]
  );

  // product filter config（候选 = 项目关联产品池）
  const productFilterConfig = useMemo(
    () =>
      getProductFilterConfig<TWorkItemFilterProperty>("product_id")({
        isEnabled: isFilterEnabled("product_id") && products !== undefined,
        filterIcon: Package,
        products: products ?? [],
        // 产品集用叠层图标；本项目也关联了它的集内产品缩进挂在它下面（候选已按父子排好）
        getOptionIcon: (product) =>
          product.is_set ? (
            <Layers className="h-3.5 w-3.5 flex-shrink-0 text-label-indigo-icon" />
          ) : product.product_set_id && products?.some((item) => item.id === product.product_set_id) ? (
            <span className="flex border-l border-subtle-1 pl-2">
              <Package className="h-3.5 w-3.5 flex-shrink-0" />
            </span>
          ) : (
            <Package className="h-3.5 w-3.5 flex-shrink-0" />
          ),
        getOptionTooltip: (product) => (
          <ProductTooltipContent
            products={{
              id: product.id,
              name: product.name,
              shortName: product.short_name,
              identifier: product.identifier,
              isSet: product.is_set,
              logoProps: product.logo_props,
            }}
          />
        ),
        optionTooltipClassName: PRODUCT_TOOLTIP_CLASSNAME,
        ...operatorConfigs,
      }),
    [isFilterEnabled, products, operatorConfigs]
  );

  // product module filter config（候选 = 项目所有关联产品的模块，按路径显示）
  const productModuleFilterConfig = useMemo(
    () =>
      getProductModuleFilterConfig<TWorkItemFilterProperty>("product_module_id")({
        isEnabled: isFilterEnabled("product_module_id") && productModules !== undefined,
        filterIcon: Boxes,
        modules: productModules ?? [],
        ...operatorConfigs,
      }),
    [isFilterEnabled, productModules, operatorConfigs]
  );

  // stage filter config（候选 = 项目阶段，父子都可选）
  const stageFilterConfig = useMemo(
    () =>
      getStageFilterConfig<TWorkItemFilterProperty>("stage_id")({
        isEnabled: isFilterEnabled("stage_id") && stages !== undefined,
        filterIcon: Layers,
        stages: stages ?? [],
        ...operatorConfigs,
      }),
    [isFilterEnabled, stages, operatorConfigs]
  );

  // assignee filter config
  const assigneeFilterConfig = useMemo(
    () =>
      getAssigneeFilterConfig<TWorkItemFilterProperty>("assignee_id")({
        isEnabled: isFilterEnabled("assignee_id") && members !== undefined,
        filterIcon: MembersPropertyIcon,
        members: members ?? [],
        getOptionIcon: (memberDetails) => (
          <Avatar
            name={memberDetails.display_name}
            src={getFileURL(memberDetails.avatar_url)}
            showTooltip={false}
            size="sm"
          />
        ),
        ...operatorConfigs,
      }),
    [isFilterEnabled, members, operatorConfigs]
  );

  // mention filter config
  const mentionFilterConfig = useMemo(
    () =>
      getMentionFilterConfig<TWorkItemFilterProperty>("mention_id")({
        isEnabled: isFilterEnabled("mention_id") && members !== undefined,
        filterIcon: AtSign,
        members: members ?? [],
        getOptionIcon: (memberDetails) => (
          <Avatar
            name={memberDetails.display_name}
            src={getFileURL(memberDetails.avatar_url)}
            showTooltip={false}
            size="sm"
          />
        ),
        ...operatorConfigs,
      }),
    [isFilterEnabled, members, operatorConfigs]
  );

  // created by filter config
  const createdByFilterConfig = useMemo(
    () =>
      getCreatedByFilterConfig<TWorkItemFilterProperty>("created_by_id")({
        isEnabled: isFilterEnabled("created_by_id") && members !== undefined,
        filterIcon: UserCirclePropertyIcon,
        members: members ?? [],
        getOptionIcon: (memberDetails) => (
          <Avatar
            name={memberDetails.display_name}
            src={getFileURL(memberDetails.avatar_url)}
            showTooltip={false}
            size="sm"
          />
        ),
        ...operatorConfigs,
      }),
    [isFilterEnabled, members, operatorConfigs]
  );

  // subscriber filter config
  const subscriberFilterConfig = useMemo(
    () =>
      getSubscriberFilterConfig<TWorkItemFilterProperty>("subscriber_id")({
        isEnabled: isFilterEnabled("subscriber_id") && members !== undefined,
        filterIcon: MembersPropertyIcon,
        members: members ?? [],
        getOptionIcon: (memberDetails) => (
          <Avatar
            name={memberDetails.display_name}
            src={getFileURL(memberDetails.avatar_url)}
            showTooltip={false}
            size="sm"
          />
        ),
        ...operatorConfigs,
      }),
    [isFilterEnabled, members, operatorConfigs]
  );

  // priority filter config
  const priorityFilterConfig = useMemo(
    () =>
      getPriorityFilterConfig<TWorkItemFilterProperty>("priority")({
        isEnabled: isFilterEnabled("priority"),
        filterIcon: PriorityPropertyIcon,
        getOptionIcon: (priority) => <PriorityIcon priority={priority} />,
        ...operatorConfigs,
      }),
    [isFilterEnabled, operatorConfigs]
  );

  // start date filter config
  const startDateFilterConfig = useMemo(
    () =>
      getStartDateFilterConfig<TWorkItemFilterProperty>("start_date")({
        isEnabled: true,
        filterIcon: StartDatePropertyIcon,
        ...operatorConfigs,
      }),
    [operatorConfigs]
  );

  // target date filter config
  const targetDateFilterConfig = useMemo(
    () =>
      getTargetDateFilterConfig<TWorkItemFilterProperty>("target_date")({
        isEnabled: true,
        filterIcon: DueDatePropertyIcon,
        ...operatorConfigs,
      }),
    [operatorConfigs]
  );

  // created at filter config
  const createdAtFilterConfig = useMemo(
    () =>
      getCreatedAtFilterConfig<TWorkItemFilterProperty>("created_at")({
        isEnabled: true,
        filterIcon: CalendarLayoutIcon,
        ...operatorConfigs,
      }),
    [operatorConfigs]
  );

  // updated at filter config
  const updatedAtFilterConfig = useMemo(
    () =>
      getUpdatedAtFilterConfig<TWorkItemFilterProperty>("updated_at")({
        isEnabled: true,
        filterIcon: CalendarLayoutIcon,
        ...operatorConfigs,
      }),
    [operatorConfigs]
  );

  // project filter config
  const projectFilterConfig = useMemo(
    () =>
      getProjectFilterConfig<TWorkItemFilterProperty>("project_id")({
        isEnabled: isFilterEnabled("project_id") && projects !== undefined,
        filterIcon: Briefcase,
        projects: projects,
        getOptionIcon: (project) => <Logo logo={project.logo_props} size={12} />,
        ...operatorConfigs,
      }),
    [isFilterEnabled, projects, operatorConfigs]
  );
  // issue type filter config
  const issueTypeFilterConfig = useMemo(
    () =>
      getIssueTypeFilterConfig("type_id" as any)({
        isEnabled: isFilterEnabled("type_id") && workItemTypes !== undefined,
        filterIcon: LayersIcon,
        getOptionIcon: (issueType: any) => {
          // 如果有图标配置，使用具体的图标
          if (issueType?.logo_props?.icon) {
            const { name, color } = issueType.logo_props.icon;
            const IconComp = (LucideIcons as any)[name] as React.FC<any> | undefined;
            return (
              <span
                className="inline-flex items-center justify-center rounded-sm"
                style={{
                  color: color || "currentColor",
                  width: "16px",
                  height: "16px",
                }}
                aria-label={`Issue type: ${issueType.name}`}
              >
                {IconComp ? (
                  <IconComp className="h-3 w-3 flex-shrink-0" strokeWidth={2} />
                ) : (
                  <span className="h-3 w-3" />
                )}
              </span>
            );
          }
          // 如果没有图标配置，使用默认图标
          return <LayersIcon className="h-3 w-3 flex-shrink-0" />;
        },
        issueTypes: typeFilterOptions ?? [],
        ...operatorConfigs,
      }) as TFilterConfig<TWorkItemFilterProperty, TFilterValue>,
    [isFilterEnabled, workItemTypes, typeFilterOptions, operatorConfigs]
  );

  // Build custom property filter configs from all project extra fields
  const customPropertyConfigs = useMemo(
    () =>
      projectExtraFields && projectExtraFields.length > 0 && workItemTypes
        ? buildCustomPropertyConfigs(projectExtraFields, workItemTypes ?? [], members ?? [])
        : [],
    [projectExtraFields, workItemTypes, members]
  );

  // Build configMap entry for custom properties
  const customPropertyConfigMap = useMemo(
    () =>
      Object.fromEntries(
        customPropertyConfigs.map((c) => [c.id, c])
      ) as { [key in TWorkItemFilterProperty]?: TFilterConfig<TWorkItemFilterProperty, TFilterValue> },
    [customPropertyConfigs]
  );

  return {
    areAllConfigsInitialized,
    configs: [
      nameFilterConfig,
      stateFilterConfig,
      stateGroupFilterConfig,
      assigneeFilterConfig,
      priorityFilterConfig,
      projectFilterConfig,
      mentionFilterConfig,
      labelFilterConfig,
      cycleFilterConfig,
      moduleFilterConfig,
      releaseFilterConfig,
      productFilterConfig,
      productModuleFilterConfig,
      stageFilterConfig,
      issueTypeFilterConfig,
      startDateFilterConfig,
      targetDateFilterConfig,
      createdAtFilterConfig,
      updatedAtFilterConfig,
      createdByFilterConfig,
      subscriberFilterConfig,
      ...customPropertyConfigs,
    ],
    configMap: {
      name: nameFilterConfig,
      project_id: projectFilterConfig,
      state_group: stateGroupFilterConfig,
      state_id: stateFilterConfig,
      label_id: labelFilterConfig,
      cycle_id: cycleFilterConfig,
      module_id: moduleFilterConfig,
      release_id: releaseFilterConfig,
      product_id: productFilterConfig,
      product_module_id: productModuleFilterConfig,
      stage_id: stageFilterConfig,
      assignee_id: assigneeFilterConfig,
      mention_id: mentionFilterConfig,
      created_by_id: createdByFilterConfig,
      subscriber_id: subscriberFilterConfig,
      priority: priorityFilterConfig,
      type_id: issueTypeFilterConfig,
      start_date: startDateFilterConfig,
      target_date: targetDateFilterConfig,
      created_at: createdAtFilterConfig,
      updated_at: updatedAtFilterConfig,
      ...customPropertyConfigMap,
    } as { [key in TWorkItemFilterProperty]?: TFilterConfig<TWorkItemFilterProperty, TFilterValue> },
    isFilterEnabled,
    members: members ?? [],
  };
};
