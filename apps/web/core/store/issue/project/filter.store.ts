/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { isEmpty, set } from "lodash-es";
import { action, computed, makeObservable, observable, runInAction } from "mobx";
// base class
import { computedFn } from "mobx-utils";
import type { TSupportedFilterTypeForUpdate } from "@plane/constants";
import { EIssueFilterType } from "@plane/constants";
import type {
  IIssueDisplayFilterOptions,
  IIssueDisplayProperties,
  TIssueKanbanFilters,
  IIssueFilters,
  TIssueParams,
  IssuePaginationOptions,
  TWorkItemFilterExpression,
  TWorkItemFilterConditionData,
  TWorkItemFilterAndGroup,
  TSupportedFilterForUpdate,
} from "@plane/types";
import { EIssuesStoreType, LOGICAL_OPERATOR } from "@plane/types";
import { handleIssueQueryParamsByLayout } from "@plane/utils";
import { applyDisabledGroupByFallback } from "../helpers/disabled-group-by";
import type { IBaseIssueFilterStore } from "../helpers/issue-filter-helper.store";
import { IssueFilterHelperStore } from "../helpers/issue-filter-helper.store";
// helpers
// types
import type { IIssueRootStore } from "../root.store";
import { ProjectService } from "@/services/project";
import {
  DEFAULT_PROJECT_ISSUE_SCOPE,
  getProjectIssueScopeKey,
  type TProjectIssueScope,
} from "./scope";
// constants
// services

// ─── State ID expansion helpers ──────────────────────────────────────────────

/**
 * 将过滤表达式中所有 state_id__* 条件的值扩展为包含同名状态的所有 ID。
 *
 * 背景：状态已与工作项类型绑定，同名状态（如 "todo"）在不同类型中拥有不同的
 * state_id。若只按单一 state_id 过滤，会漏掉其他类型的同名状态对应的工作项。
 * 本函数在生成 API 查询参数前将单个 state_id 扩展为所有同名 IDs，保证结果完整。
 */
export function expandStateIdsInExpression(
  expression: TWorkItemFilterExpression,
  stateNameToIdsMap: Map<string, string[]>
): TWorkItemFilterExpression {
  if (!expression || Object.keys(expression).length === 0) return expression;
  if (!stateNameToIdsMap || stateNameToIdsMap.size === 0) return expression;

  // 构建 stateId → 同名 IDs 的映射（只包含有多个 ID 的名称）
  const stateIdToSiblings = new Map<string, string[]>();
  for (const ids of stateNameToIdsMap.values()) {
    if (ids.length > 1) {
      for (const id of ids) stateIdToSiblings.set(id, ids);
    }
  }

  if (stateIdToSiblings.size === 0) return expression;

  // AND 组
  if (LOGICAL_OPERATOR.AND in expression) {
    const andGroup = expression as TWorkItemFilterAndGroup;
    const expanded = andGroup[LOGICAL_OPERATOR.AND].map((child) =>
      expandStateConditionData(child, stateIdToSiblings)
    );
    return { [LOGICAL_OPERATOR.AND]: expanded } as TWorkItemFilterExpression;
  }

  // 单条件
  return expandStateConditionData(
    expression as TWorkItemFilterConditionData,
    stateIdToSiblings
  ) as TWorkItemFilterExpression;
}

function expandStateConditionData(
  condition: TWorkItemFilterConditionData,
  stateIdToSiblings: Map<string, string[]>
): TWorkItemFilterConditionData {
  const hasStateKey = Object.keys(condition).some((k) => k.startsWith("state_id__"));
  if (!hasStateKey) return condition;

  const result: Record<string, unknown> = { ...condition };
  for (const key of Object.keys(condition)) {
    if (!key.startsWith("state_id__")) continue;
    const raw = (condition as Record<string, unknown>)[key];
    if (typeof raw !== "string" || !raw) continue;

    const ids = raw.split(",").map((id) => id.trim()).filter(Boolean);
    const expanded = new Set<string>(ids);
    for (const id of ids) {
      stateIdToSiblings.get(id)?.forEach((s) => expanded.add(s));
    }
    result[key] = Array.from(expanded).join(",");
  }
  return result as TWorkItemFilterConditionData;
}

export interface IProjectIssuesFilter extends IBaseIssueFilterStore {
  /** 当前页面的范围（工作项 / 缺陷 / 阶段详情） */
  activeScope: TProjectIssueScope;
  //helper actions
  setActiveScope: (scope: TProjectIssueScope) => void;
  getFilterParams: (
    options: IssuePaginationOptions,
    projectId: string,
    cursor: string | undefined,
    groupId: string | undefined,
    subGroupId: string | undefined,
    scope?: TProjectIssueScope
  ) => Partial<Record<TIssueParams, string | boolean>>;
  getIssueFilters(projectId: string, scope?: TProjectIssueScope): IIssueFilters | undefined;
  /** 已存的设置原样，不做功能关闭时的分组回落；页内视图页签比对「改没改过」、保存视图用这份 */
  getSavedIssueFilters(projectId: string, scope?: TProjectIssueScope): IIssueFilters | undefined;
  // action
  fetchFilters: (workspaceSlug: string, projectId: string, scope?: TProjectIssueScope) => Promise<void>;
  updateFilterExpression: (
    workspaceSlug: string,
    projectId: string,
    filters: TWorkItemFilterExpression,
    scope?: TProjectIssueScope
  ) => Promise<void>;
  updateFilters: (
    workspaceSlug: string,
    projectId: string,
    filterType: TSupportedFilterTypeForUpdate,
    filters: TSupportedFilterForUpdate,
    scope?: TProjectIssueScope
  ) => Promise<void>;
  /**
   * 页内视图页签切视图：筛选 + 显示设置 + 显示字段一次写入、一次拉取、一次回写后端。
   * 拆成三次 updateFilters 会互相取消在途请求，列表停在骨架屏。
   */
  applyViewSnapshot: (
    workspaceSlug: string,
    projectId: string,
    snapshot: {
      richFilters: TWorkItemFilterExpression;
      displayFilters?: Partial<IIssueDisplayFilterOptions>;
      displayProperties?: Partial<IIssueDisplayProperties>;
    },
    scope?: TProjectIssueScope
  ) => Promise<void>;
  /** 仅更新内存中的 richFilters 并触发数据刷新，不回写后端（供 typed 页面使用） */
  applyLocalRichFilters: (
    workspaceSlug: string,
    projectId: string,
    richFilters: TWorkItemFilterExpression,
    scope?: TProjectIssueScope
  ) => void;
  /** 仅重置内存中的 richFilters，不触发数据刷新（供 typed 页面卸载时恢复用） */
  restoreLocalRichFilters: (
    projectId: string,
    richFilters: TWorkItemFilterExpression,
    scope?: TProjectIssueScope
  ) => void;
  /** 仅更新内存中的 displayFilters 并触发数据刷新，不回写后端（供 typed 页面使用） */
  applyLocalDisplayFilters: (
    workspaceSlug: string,
    projectId: string,
    displayFilters: Partial<IIssueDisplayFilterOptions>,
    scope?: TProjectIssueScope
  ) => void;
  /** 仅重置内存中的 displayFilters，不触发数据刷新（供 typed 页面卸载时恢复用） */
  restoreLocalDisplayFilters: (
    projectId: string,
    displayFilters: Partial<IIssueDisplayFilterOptions>,
    scope?: TProjectIssueScope
  ) => void;
}

export class ProjectIssuesFilter extends IssueFilterHelperStore implements IProjectIssuesFilter {
  // observables
  filters: { [projectId: string]: IIssueFilters } = {};
  activeScope: TProjectIssueScope = DEFAULT_PROJECT_ISSUE_SCOPE;
  // root store
  rootIssueStore: IIssueRootStore;
  // services
  projectService;

  constructor(_rootStore: IIssueRootStore) {
    super();
    makeObservable(this, {
      // observables
      filters: observable,
      activeScope: observable,
      // computed
      issueFilters: computed,
      appliedFilters: computed,
      // actions
      setActiveScope: action,
      fetchFilters: action,
      updateFilterExpression: action,
      updateFilters: action,
      applyLocalRichFilters: action,
      restoreLocalRichFilters: action,
      applyLocalDisplayFilters: action,
      restoreLocalDisplayFilters: action,
    });
    // root store
    this.rootIssueStore = _rootStore;
    // services
    this.projectService = new ProjectService();
  }

  setActiveScope = (scope: TProjectIssueScope) => {
    this.activeScope = scope;
  };

  get issueFilters() {
    const projectId = this.rootIssueStore.projectId;
    if (!projectId) return undefined;

    return this.getIssueFilters(projectId, this.activeScope);
  }

  get appliedFilters() {
    const projectId = this.rootIssueStore.projectId;
    if (!projectId) return undefined;

    return this.getAppliedFilters(projectId, this.activeScope);
  }

  getIssueFilters(projectId: string, scope: TProjectIssueScope = this.activeScope) {
    // 项目关了迭代 / 模块 / 发布功能时，已存的按它分组读出来回落（不改写已存的设置）
    return applyDisabledGroupByFallback(
      this.getSavedIssueFilters(projectId, scope),
      this.rootIssueStore.rootStore.projectRoot.project.getProjectById(projectId)
    );
  }

  getSavedIssueFilters(projectId: string, scope: TProjectIssueScope = this.activeScope) {
    const displayFilters = this.filters[getProjectIssueScopeKey(projectId, scope)] || undefined;
    if (isEmpty(displayFilters)) return undefined;

    return this.computedIssueFilters(displayFilters);
  }

  getAppliedFilters(projectId: string, scope: TProjectIssueScope = this.activeScope) {
    const userFilters = this.getIssueFilters(projectId, scope);
    if (!userFilters) return undefined;

    const filteredParams = handleIssueQueryParamsByLayout(userFilters?.displayFilters?.layout, "issues");
    if (!filteredParams) return undefined;

    // 扩展 state_id：状态与工作项类型绑定后，同名状态在不同类型中有不同 ID。
    // 在生成 API 参数前将单个 state_id 扩展为所有同名状态的 IDs，确保结果完整。
    const stateNameToIdsMap = this.rootIssueStore.rootStore.state.getProjectStateNameToIdsMap(projectId);
    const expandedRichFilters = expandStateIdsInExpression(userFilters.richFilters, stateNameToIdsMap);

    const filteredRouteParams: Partial<Record<TIssueParams, string | boolean>> = this.computedFilteredParams(
      expandedRichFilters,
      userFilters?.displayFilters,
      filteredParams
    );

    return filteredRouteParams;
  }

  getFilterParams = computedFn(
    (
      options: IssuePaginationOptions,
      projectId: string,
      cursor: string | undefined,
      groupId: string | undefined,
      subGroupId: string | undefined,
      scope: TProjectIssueScope = this.activeScope
    ) => {
      const filterParams = this.getAppliedFilters(projectId, scope);
      const paginationParams = this.getPaginationParams(filterParams, options, cursor, groupId, subGroupId);
      return paginationParams;
    }
  );

  fetchFilters = async (
    workspaceSlug: string,
    projectId: string,
    scope: TProjectIssueScope = this.activeScope
  ) => {
    const scopedKey = getProjectIssueScopeKey(projectId, scope);
    if (scope !== DEFAULT_PROJECT_ISSUE_SCOPE && !isEmpty(this.filters[scopedKey])) return;

    const _filters = await this.projectService.getProjectUserProperties(workspaceSlug, projectId);

    const richFilters = _filters?.rich_filters;
    const displayFilters = this.computedDisplayFilters(_filters?.display_filters);
    const displayProperties = this.computedDisplayProperties(_filters?.display_properties);

    // fetching the kanban toggle helpers in the local storage
    const kanbanFilters = {
      group_by: [],
      sub_group_by: [],
    };
    const currentUserId = this.rootIssueStore.currentUserId;
    if (currentUserId) {
      const _kanbanFilters = this.handleIssuesLocalFilters.get(
        EIssuesStoreType.PROJECT,
        workspaceSlug,
        scopedKey,
        currentUserId
      );
      kanbanFilters.group_by = _kanbanFilters?.kanban_filters?.group_by || [];
      kanbanFilters.sub_group_by = _kanbanFilters?.kanban_filters?.sub_group_by || [];
    }

    runInAction(() => {
      set(this.filters, [scopedKey, "richFilters"], richFilters);
      set(this.filters, [scopedKey, "displayFilters"], displayFilters);
      set(this.filters, [scopedKey, "displayProperties"], displayProperties);
      set(this.filters, [scopedKey, "kanbanFilters"], kanbanFilters);
    });
  };

  /**
   * NOTE: This method is designed as a fallback function for the work item filter store.
   * Only use this method directly when initializing filter instances.
   * For regular filter updates, use this method as a fallback function for the work item filter store methods instead.
   */
  updateFilterExpression: IProjectIssuesFilter["updateFilterExpression"] = async (
    workspaceSlug,
    projectId,
    filters,
    scope = this.activeScope
  ) => {
    const scopedKey = getProjectIssueScopeKey(projectId, scope);
    try {
      runInAction(() => {
        set(this.filters, [scopedKey, "richFilters"], filters);
      });

      this.rootIssueStore.projectIssues.fetchIssuesWithExistingPagination(workspaceSlug, projectId, "mutation", scope);
      if (scope === DEFAULT_PROJECT_ISSUE_SCOPE) {
        await this.projectService.updateProjectUserProperties(workspaceSlug, projectId, {
          rich_filters: filters,
        });
      }
    } catch (error) {
      console.log("error while updating rich filters", error);
      throw error;
    }
  };

  updateFilters: IProjectIssuesFilter["updateFilters"] = async (
    workspaceSlug,
    projectId,
    type,
    filters,
    scope = this.activeScope
  ) => {
    const scopedKey = getProjectIssueScopeKey(projectId, scope);
    try {
      if (isEmpty(this.filters) || isEmpty(this.filters[scopedKey])) return;

      const _filters = {
        richFilters: this.filters[scopedKey].richFilters,
        displayFilters: this.filters[scopedKey].displayFilters as IIssueDisplayFilterOptions,
        displayProperties: this.filters[scopedKey].displayProperties as IIssueDisplayProperties,
        kanbanFilters: this.filters[scopedKey].kanbanFilters as TIssueKanbanFilters,
      };

      switch (type) {
        case EIssueFilterType.DISPLAY_FILTERS: {
          const updatedDisplayFilters = filters as IIssueDisplayFilterOptions;
          _filters.displayFilters = { ..._filters.displayFilters, ...updatedDisplayFilters };

          // set sub_group_by to null if group_by is set to null
          if (_filters.displayFilters.group_by === null) {
            _filters.displayFilters.sub_group_by = null;
            updatedDisplayFilters.sub_group_by = null;
          }
          // set sub_group_by to null if layout is switched to kanban group_by and sub_group_by are same
          if (
            _filters.displayFilters.layout === "kanban" &&
            _filters.displayFilters.group_by === _filters.displayFilters.sub_group_by
          ) {
            _filters.displayFilters.sub_group_by = null;
            updatedDisplayFilters.sub_group_by = null;
          }
          // set group_by to state_detail.group if layout is switched to kanban and group_by is null
          if (_filters.displayFilters.layout === "kanban" && _filters.displayFilters.group_by === null) {
            _filters.displayFilters.group_by = "state_detail.group";
            updatedDisplayFilters.group_by = "state_detail.group";
          }
          runInAction(() => {
            Object.keys(updatedDisplayFilters).forEach((_key) => {
              set(
                this.filters,
                [scopedKey, "displayFilters", _key],
                updatedDisplayFilters[_key as keyof IIssueDisplayFilterOptions]
              );
            });
          });

          if (this.getShouldClearIssues(updatedDisplayFilters)) {
            this.rootIssueStore.projectIssues.clear(true); // clear issues for local store when some filters like layout changes
          }

          if (this.getShouldReFetchIssues(updatedDisplayFilters)) {
            this.rootIssueStore.projectIssues.fetchIssuesWithExistingPagination(workspaceSlug, projectId, "mutation", scope);
          }

          if (scope === DEFAULT_PROJECT_ISSUE_SCOPE) {
            await this.projectService.updateProjectUserProperties(workspaceSlug, projectId, {
              display_filters: _filters.displayFilters,
            });
          }

          break;
        }
        case EIssueFilterType.DISPLAY_PROPERTIES: {
          const updatedDisplayProperties = filters as IIssueDisplayProperties;
          _filters.displayProperties = { ..._filters.displayProperties, ...updatedDisplayProperties };

          runInAction(() => {
            Object.keys(updatedDisplayProperties).forEach((_key) => {
              set(
                this.filters,
                [scopedKey, "displayProperties", _key],
                updatedDisplayProperties[_key as keyof IIssueDisplayProperties]
              );
            });
          });

          if (scope === DEFAULT_PROJECT_ISSUE_SCOPE) {
            await this.projectService.updateProjectUserProperties(workspaceSlug, projectId, {
              display_properties: _filters.displayProperties,
            });
          }
          break;
        }

        case EIssueFilterType.KANBAN_FILTERS: {
          const updatedKanbanFilters = filters as TIssueKanbanFilters;
          _filters.kanbanFilters = { ..._filters.kanbanFilters, ...updatedKanbanFilters };

          const currentUserId = this.rootIssueStore.currentUserId;
          if (currentUserId)
            this.handleIssuesLocalFilters.set(EIssuesStoreType.PROJECT, type, workspaceSlug, scopedKey, currentUserId, {
              kanban_filters: _filters.kanbanFilters,
            });

          runInAction(() => {
            Object.keys(updatedKanbanFilters).forEach((_key) => {
              set(
                this.filters,
                [scopedKey, "kanbanFilters", _key],
                updatedKanbanFilters[_key as keyof TIssueKanbanFilters]
              );
            });
          });

          break;
        }
        default:
          break;
      }
    } catch (error) {
      this.fetchFilters(workspaceSlug, projectId, scope);
      throw error;
    }
  };

  applyViewSnapshot: IProjectIssuesFilter["applyViewSnapshot"] = async (
    workspaceSlug,
    projectId,
    snapshot,
    scope = this.activeScope
  ) => {
    const scopedKey = getProjectIssueScopeKey(projectId, scope);
    const current = this.filters[scopedKey];
    if (isEmpty(current)) return;

    const currentDisplayFilters = current.displayFilters as IIssueDisplayFilterOptions;
    const nextDisplayFilters: IIssueDisplayFilterOptions = {
      ...currentDisplayFilters,
      ...(snapshot.displayFilters ?? {}),
    };
    // 与 updateFilters 同一套看板分组兜底
    if (nextDisplayFilters.group_by === null) nextDisplayFilters.sub_group_by = null;
    if (nextDisplayFilters.layout === "kanban" && nextDisplayFilters.group_by === nextDisplayFilters.sub_group_by)
      nextDisplayFilters.sub_group_by = null;
    if (nextDisplayFilters.layout === "kanban" && nextDisplayFilters.group_by === null)
      nextDisplayFilters.group_by = "state_detail.group";
    const nextDisplayProperties: IIssueDisplayProperties = {
      ...(current.displayProperties as IIssueDisplayProperties),
      ...(snapshot.displayProperties ?? {}),
    };
    const layoutChanged = nextDisplayFilters.layout !== currentDisplayFilters?.layout;

    runInAction(() => {
      set(this.filters, [scopedKey, "richFilters"], snapshot.richFilters);
      set(this.filters, [scopedKey, "displayFilters"], nextDisplayFilters);
      set(this.filters, [scopedKey, "displayProperties"], nextDisplayProperties);
    });

    if (layoutChanged) this.rootIssueStore.projectIssues.clear(true);
    this.rootIssueStore.projectIssues.fetchIssuesWithExistingPagination(workspaceSlug, projectId, "mutation", scope);

    if (scope === DEFAULT_PROJECT_ISSUE_SCOPE) {
      await this.projectService.updateProjectUserProperties(workspaceSlug, projectId, {
        rich_filters: snapshot.richFilters,
        display_filters: nextDisplayFilters,
        display_properties: nextDisplayProperties,
      });
    }
  };

  applyLocalRichFilters: IProjectIssuesFilter["applyLocalRichFilters"] = (
    workspaceSlug,
    projectId,
    richFilters,
    scope = this.activeScope
  ) => {
    const scopedKey = getProjectIssueScopeKey(projectId, scope);
    runInAction(() => {
      set(this.filters, [scopedKey, "richFilters"], richFilters);
    });
    this.rootIssueStore.projectIssues.fetchIssuesWithExistingPagination(workspaceSlug, projectId, "mutation", scope);
  };

  restoreLocalRichFilters: IProjectIssuesFilter["restoreLocalRichFilters"] = (
    projectId,
    richFilters,
    scope = this.activeScope
  ) => {
    const scopedKey = getProjectIssueScopeKey(projectId, scope);
    runInAction(() => {
      set(this.filters, [scopedKey, "richFilters"], richFilters);
    });
  };

  applyLocalDisplayFilters: IProjectIssuesFilter["applyLocalDisplayFilters"] = (
    workspaceSlug,
    projectId,
    displayFilters,
    scope = this.activeScope
  ) => {
    const scopedKey = getProjectIssueScopeKey(projectId, scope);
    const current = this.filters[scopedKey]?.displayFilters;
    if (!current) return;
    runInAction(() => {
      set(this.filters, [scopedKey, "displayFilters"], { ...current, ...displayFilters });
    });
    if (this.getShouldClearIssues(displayFilters as IIssueDisplayFilterOptions)) {
      this.rootIssueStore.projectIssues.clear(true);
    }
    this.rootIssueStore.projectIssues.fetchIssuesWithExistingPagination(workspaceSlug, projectId, "mutation", scope);
  };

  restoreLocalDisplayFilters: IProjectIssuesFilter["restoreLocalDisplayFilters"] = (
    projectId,
    displayFilters,
    scope = this.activeScope
  ) => {
    const scopedKey = getProjectIssueScopeKey(projectId, scope);
    const current = this.filters[scopedKey]?.displayFilters;
    if (!current) return;
    runInAction(() => {
      set(this.filters, [scopedKey, "displayFilters"], { ...current, ...displayFilters });
    });
  };
}
