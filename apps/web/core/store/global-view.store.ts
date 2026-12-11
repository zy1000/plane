/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { set, cloneDeep, isEqual } from "lodash-es";
import { action, computed, makeObservable, observable, runInAction } from "mobx";
import { computedFn } from "mobx-utils";
// plane imports
import type { IWorkspaceView, TViewScope } from "@plane/types";
// services
import { WorkspaceService } from "@/services/workspace.service";
// store
import type { CoreRootStore } from "./root.store";

/** 没有 scope 的历史工作区视图都是跨项目工作项视图 */
const getWorkspaceViewScope = (view: IWorkspaceView): TViewScope => view.scope ?? "issues";
const getScopedWorkspaceKey = (workspaceSlug: string, scope: TViewScope) => `${workspaceSlug}__${scope}`;

export interface IGlobalViewStore {
  // observables
  globalViewMap: Record<string, IWorkspaceView>;
  fetchedScopeMap: Record<string, boolean>;
  // computed
  currentWorkspaceViews: string[] | null;
  // computed actions
  getSearchedViews: (searchQuery: string) => string[] | null;
  getScopedWorkspaceViews: (workspaceSlug: string, scope: TViewScope) => IWorkspaceView[] | undefined;
  getViewDetailsById: (viewId: string) => IWorkspaceView | null;
  // fetch actions
  fetchAllGlobalViews: (workspaceSlug: string) => Promise<IWorkspaceView[]>;
  fetchScopedGlobalViews: (workspaceSlug: string, scope: TViewScope) => Promise<IWorkspaceView[]>;
  fetchGlobalViewDetails: (workspaceSlug: string, viewId: string) => Promise<IWorkspaceView>;
  // crud actions
  createGlobalView: (workspaceSlug: string, data: Partial<IWorkspaceView>) => Promise<IWorkspaceView>;
  updateGlobalView: (
    workspaceSlug: string,
    viewId: string,
    data: Partial<IWorkspaceView>,
    shouldSyncFilters?: boolean
  ) => Promise<IWorkspaceView | undefined>;
  deleteGlobalView: (workspaceSlug: string, viewId: string) => Promise<any>;
}

export class GlobalViewStore implements IGlobalViewStore {
  // observables
  globalViewMap: Record<string, IWorkspaceView> = {};
  fetchedScopeMap: Record<string, boolean> = {};
  // root store
  rootStore;
  // services
  workspaceService;

  constructor(_rootStore: CoreRootStore) {
    makeObservable(this, {
      // observables
      globalViewMap: observable,
      fetchedScopeMap: observable,
      // computed
      currentWorkspaceViews: computed,
      // actions
      fetchAllGlobalViews: action,
      fetchScopedGlobalViews: action,
      fetchGlobalViewDetails: action,
      deleteGlobalView: action,
      updateGlobalView: action,
      createGlobalView: action,
    });

    // root store
    this.rootStore = _rootStore;
    // services
    this.workspaceService = new WorkspaceService();

    this.createGlobalView = this.createGlobalView.bind(this);
    this.updateGlobalView = this.updateGlobalView.bind(this);
  }

  /**
   * @description returns list of views for current workspace（仅工作区工作项视图，不含项目列表 / 产品列表页内视图）
   */
  get currentWorkspaceViews() {
    const currentWorkspaceDetails = this.rootStore.workspaceRoot.currentWorkspace;
    if (!currentWorkspaceDetails) return null;

    return (
      Object.keys(this.globalViewMap ?? {})?.filter((viewId) => {
        const view = this.globalViewMap[viewId];
        return view?.workspace === currentWorkspaceDetails.id && getWorkspaceViewScope(view) === "issues";
      }) ?? null
    );
  }

  /**
   * @description returns list of views for current workspace based on search query
   * @param searchQuery
   * @returns
   */
  getSearchedViews = computedFn((searchQuery: string) => {
    const currentWorkspaceDetails = this.rootStore.workspaceRoot.currentWorkspace;
    if (!currentWorkspaceDetails) return null;

    return (
      Object.keys(this.globalViewMap ?? {})?.filter((viewId) => {
        const view = this.globalViewMap[viewId];
        return (
          view?.workspace === currentWorkspaceDetails.id &&
          getWorkspaceViewScope(view) === "issues" &&
          view?.name?.toLowerCase().includes(searchQuery.toLowerCase())
        );
      }) ?? null
    );
  });

  /**
   * 工作区级页内视图页签用：某页面范围（projects / products）下的全部视图
   */
  getScopedWorkspaceViews = computedFn((workspaceSlug: string, scope: TViewScope) => {
    if (!this.fetchedScopeMap[getScopedWorkspaceKey(workspaceSlug, scope)]) return undefined;
    const workspace = this.rootStore.workspaceRoot.getWorkspaceBySlug(workspaceSlug);
    if (!workspace) return undefined;

    return Object.values(this.globalViewMap ?? {})
      .filter((view) => view?.workspace === workspace.id && getWorkspaceViewScope(view) === scope)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name));
  });

  /**
   * @description returns view details for given viewId
   * @param viewId
   */
  getViewDetailsById = computedFn((viewId: string): IWorkspaceView | null => this.globalViewMap[viewId] ?? null);

  /**
   * @description fetch all global views for given workspace
   * @param workspaceSlug
   */
  fetchAllGlobalViews = async (workspaceSlug: string): Promise<IWorkspaceView[]> =>
    await this.workspaceService.getAllViews(workspaceSlug, "issues").then((response) => {
      runInAction(() => {
        response.forEach((view) => {
          set(this.globalViewMap, view.id, view);
        });
        this.fetchedScopeMap[getScopedWorkspaceKey(workspaceSlug, "issues")] = true;
      });
      return response;
    });

  /**
   * @description 拉取工作区指定页面的页内视图（如 projects / products）
   */
  fetchScopedGlobalViews = async (workspaceSlug: string, scope: TViewScope): Promise<IWorkspaceView[]> =>
    await this.workspaceService.getAllViews(workspaceSlug, scope).then((response) => {
      const workspaceId = this.rootStore.workspaceRoot.getWorkspaceBySlug(workspaceSlug)?.id;
      const incomingIds = new Set(response.map((view) => view.id));
      runInAction(() => {
        if (workspaceId) {
          Object.keys(this.globalViewMap).forEach((viewId) => {
            const existing = this.globalViewMap[viewId];
            if (
              existing?.workspace === workspaceId &&
              getWorkspaceViewScope(existing) === scope &&
              !incomingIds.has(viewId)
            ) {
              delete this.globalViewMap[viewId];
            }
          });
        }
        response.forEach((view) => {
          set(this.globalViewMap, view.id, view);
        });
        this.fetchedScopeMap[getScopedWorkspaceKey(workspaceSlug, scope)] = true;
      });
      return response;
    });

  /**
   * @description fetch view details for given viewId
   * @param viewId
   */
  fetchGlobalViewDetails = async (workspaceSlug: string, viewId: string): Promise<IWorkspaceView> =>
    await this.workspaceService.getViewDetails(workspaceSlug, viewId).then((response) => {
      runInAction(() => {
        set(this.globalViewMap, viewId, response);
      });
      return response;
    });

  /**
   * @description create new global view
   * @param workspaceSlug
   * @param data
   */
  async createGlobalView(workspaceSlug: string, data: Partial<IWorkspaceView>) {
    try {
      const response = await this.workspaceService.createView(workspaceSlug, data);
      runInAction(() => {
        set(this.globalViewMap, response.id, response);
      });

      return response;
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  /**
   * @description update global view
   * @param workspaceSlug
   * @param viewId
   * @param data
   */
  async updateGlobalView(
    workspaceSlug: string,
    viewId: string,
    data: Partial<IWorkspaceView>,
    shouldSyncFilters: boolean = true
  ): Promise<IWorkspaceView | undefined> {
    const currentViewData = this.getViewDetailsById(viewId) ? cloneDeep(this.getViewDetailsById(viewId)) : undefined;
    try {
      Object.keys(data).forEach((key) => {
        const currentKey = key as keyof IWorkspaceView;
        set(this.globalViewMap, [viewId, currentKey], data[currentKey]);
      });

      const currentView = await this.workspaceService.updateView(workspaceSlug, viewId, data);
      runInAction(() => {
        set(this.globalViewMap, viewId, currentView);
      });

      // applying the filters in the global view
      if (shouldSyncFilters && !isEqual(currentViewData?.rich_filters || {}, currentView?.rich_filters || {})) {
        await this.rootStore.issue.workspaceIssuesFilter.updateFilterExpression(
          workspaceSlug,
          viewId,
          currentView?.rich_filters || {}
        );
        this.rootStore.issue.workspaceIssues.fetchIssuesWithExistingPagination(workspaceSlug, viewId, "mutation");
      }
      return currentView;
    } catch (error) {
      runInAction(() => {
        Object.keys(data).forEach((key) => {
          const currentKey = key as keyof IWorkspaceView;
          if (currentViewData) set(this.globalViewMap, [viewId, currentKey], currentViewData[currentKey]);
        });
      });
      if (!shouldSyncFilters) throw error;
    }
  }

  /**
   * @description delete global view
   * @param workspaceSlug
   * @param viewId
   */
  deleteGlobalView = async (workspaceSlug: string, viewId: string): Promise<any> =>
    await this.workspaceService.deleteView(workspaceSlug, viewId).then(() => {
      runInAction(() => {
        delete this.globalViewMap[viewId];
      });
    });
}
