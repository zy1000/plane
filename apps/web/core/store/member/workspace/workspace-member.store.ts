/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { set, sortBy } from "lodash-es";
import { action, computed, makeObservable, observable, runInAction } from "mobx";
import { computedFn } from "mobx-utils";
// types
import type {
  IWorkspaceBulkInviteFormData,
  IWorkspaceMember,
  IWorkspaceMemberInvitation,
  TNetworkZone,
} from "@plane/types";
// plane-web constants
// services
import { matchesAnySearchTerm, parseMemberSearchTerms } from "@/helpers/member-search.helper";
import { WorkspaceService } from "@/services/workspace.service";
// types
import type { IRouterStore } from "@/store/router.store";
import type { IUserStore } from "@/store/user";
// store
import type { IMemberRootStore } from "../index.ts";
import type { IWorkspaceMemberFiltersStore } from "./workspace-member-filters.store";
import { WorkspaceMemberFiltersStore } from "./workspace-member-filters.store";
import type { RootStore } from "@/plane-web/store/root.store";

export interface IWorkspaceMembership {
  id: string;
  member: string;
  /** @deprecated 整数角色已退役，接口在删列前仍会带 */
  role?: number;
  /** 直绑的工作区权限组（不含隐式的「工作区成员」） */
  custom_role_ids: string[];
  /** 角色（数据字典 job_role 的值） */
  job_role_ids: string[];
  group_role_ids: string[];
  group_ids: string[];
  is_active?: boolean;
}

export interface IWorkspaceMemberStore {
  // observables
  workspaceMemberMap: Record<string, Record<string, IWorkspaceMembership>>;
  workspaceMemberInvitations: Record<string, IWorkspaceMemberInvitation[]>;
  // filters store
  filtersStore: IWorkspaceMemberFiltersStore;
  // computed
  workspaceMemberIds: string[] | null;
  workspaceMemberInvitationIds: string[] | null;
  memberMap: Record<string, IWorkspaceMembership> | null;
  // computed actions
  getWorkspaceMemberIds: (workspaceSlug: string) => string[];
  getFilteredWorkspaceMemberIds: (workspaceSlug: string) => string[];
  getSearchedWorkspaceMemberIds: (searchQuery: string) => string[] | null;
  getSearchedWorkspaceInvitationIds: (searchQuery: string) => string[] | null;
  getWorkspaceMemberDetails: (workspaceMemberId: string) => IWorkspaceMember | null;
  getWorkspaceInvitationDetails: (invitationId: string) => IWorkspaceMemberInvitation | null;
  // fetch actions
  fetchWorkspaceMembers: (workspaceSlug: string) => Promise<IWorkspaceMember[]>;
  fetchWorkspaceMemberInvitations: (workspaceSlug: string) => Promise<IWorkspaceMemberInvitation[]>;
  // crud actions
  updateMemberCustomRoles: (workspaceSlug: string, userId: string, customRoleIds: string[]) => Promise<string[]>;
  /** 整份替换成员的权限组和 / 或角色，没传的那一项不动 */
  updateMemberAccess: (
    workspaceSlug: string,
    userId: string,
    payload: { custom_role_ids?: string[]; job_role_ids?: string[] }
  ) => Promise<{ custom_role_ids: string[]; job_role_ids: string[] }>;
  /** 批量设置成员的角色 / 工作区权限组 / 数据权限 */
  bulkUpdateMembersAccess: (
    workspaceSlug: string,
    payload: {
      member_ids: string[];
      target: "job_role" | "workspace" | "data";
      mode: "append" | "replace" | "remove";
      ids: string[];
    }
  ) => Promise<{ updated: number; members: Record<string, { custom_role_ids: string[]; job_role_ids: string[] }> }>;
  /** 批量设置成员的大网 / 小网归属 */
  bulkUpdateMembersNetworkZone: (
    workspaceSlug: string,
    payload: { member_ids: string[]; network_zone: TNetworkZone | null }
  ) => Promise<{ updated: number; member_ids: string[]; network_zone: TNetworkZone | null }>;
  /** 角色页在角色上加人 / 移人后，只同步本地的角色列表（接口已调过） */
  setMemberJobRoleIds: (workspaceSlug: string, userId: string, jobRoleIds: string[]) => void;
  updateMemberNetworkZone:(workspaceSlug: string, userId: string, networkZone: TNetworkZone | null) => Promise<void>;
  updateMemberGroups: (
    workspaceSlug: string,
    userId: string,
    groupIds: string[]
  ) => Promise<{ group_ids: string[]; group_role_ids: string[] }>;
  removeMemberFromWorkspace: (workspaceSlug: string, userId: string) => Promise<void>;
  // invite actions
  inviteMembersToWorkspace: (workspaceSlug: string, data: IWorkspaceBulkInviteFormData) => Promise<void>;
  updateMemberInvitation: (
    workspaceSlug: string,
    invitationId: string,
    data: Partial<IWorkspaceMemberInvitation>
  ) => Promise<void>;
  deleteMemberInvitation: (workspaceSlug: string, invitationId: string) => Promise<void>;
  isUserSuspended: (userId: string, workspaceSlug: string) => boolean;
}

export class WorkspaceMemberStore implements IWorkspaceMemberStore {
  // observables
  workspaceMemberMap: {
    [workspaceSlug: string]: Record<string, IWorkspaceMembership>;
  } = {}; // { workspaceSlug: { userId: userDetails } }
  workspaceMemberInvitations: Record<string, IWorkspaceMemberInvitation[]> = {}; // { workspaceSlug: [invitations] }
  // filters store
  filtersStore: IWorkspaceMemberFiltersStore;
  // stores
  routerStore: IRouterStore;
  userStore: IUserStore;
  memberRoot: IMemberRootStore;
  // services
  workspaceService;

  constructor(_memberRoot: IMemberRootStore, _rootStore: RootStore) {
    makeObservable(this, {
      // observables
      workspaceMemberMap: observable,
      workspaceMemberInvitations: observable,
      // computed
      workspaceMemberIds: computed,
      workspaceMemberInvitationIds: computed,
      memberMap: computed,
      // actions
      fetchWorkspaceMembers: action,
      updateMemberCustomRoles: action,
      updateMemberAccess: action,
      bulkUpdateMembersAccess: action,
      bulkUpdateMembersNetworkZone: action,
      setMemberJobRoleIds: action,
      updateMemberGroups: action,
      removeMemberFromWorkspace: action,
      fetchWorkspaceMemberInvitations: action,
      updateMemberInvitation: action,
      deleteMemberInvitation: action,
    });
    // initialize filters store
    this.filtersStore = new WorkspaceMemberFiltersStore();
    // root store
    this.routerStore = _rootStore.router;
    this.userStore = _rootStore.user;
    this.memberRoot = _memberRoot;
    // services
    this.workspaceService = new WorkspaceService();
  }

  /**
   * @description get the list of all the user ids of all the members of the current workspace
   */
  get workspaceMemberIds() {
    const workspaceSlug = this.routerStore.workspaceSlug;
    if (!workspaceSlug) return null;

    return this.getWorkspaceMemberIds(workspaceSlug);
  }

  get memberMap() {
    const workspaceSlug = this.routerStore.workspaceSlug;
    if (!workspaceSlug) return null;
    return this.workspaceMemberMap?.[workspaceSlug] ?? {};
  }

  get workspaceMemberInvitationIds() {
    const workspaceSlug = this.routerStore.workspaceSlug;
    if (!workspaceSlug) return null;
    return this.workspaceMemberInvitations?.[workspaceSlug]?.map((inv) => inv.id);
  }

  getWorkspaceMemberIds = computedFn((workspaceSlug: string) => {
    let members = Object.values(this.workspaceMemberMap?.[workspaceSlug] ?? {});
    members = sortBy(members, [
      (m) => m.member !== this.userStore?.data?.id,
      (m) => this.memberRoot?.memberMap?.[m.member]?.display_name?.toLowerCase(),
    ]);
    //filter out bots
    const memberIds = members.filter((m) => !this.memberRoot?.memberMap?.[m.member]?.is_bot).map((m) => m.member);
    return memberIds;
  });

  /**
   * @description get the filtered and sorted list of all the user ids of all the members of the workspace
   * @param workspaceSlug
   */
  getFilteredWorkspaceMemberIds = computedFn((workspaceSlug: string) => {
    let members = Object.values(this.workspaceMemberMap?.[workspaceSlug] ?? {});
    //filter out bots and inactive members
    members = members.filter((m) => !this.memberRoot?.memberMap?.[m.member]?.is_bot);

    // Use filters store to get filtered member ids
    const memberIds = this.filtersStore.getFilteredMemberIds(
      members,
      this.memberRoot?.memberMap || {},
      (member) => member.member
    );

    return memberIds;
  });

  /**
   * @description get the list of all the user ids that match the search query of all the members of the current workspace
   * @param searchQuery
   */
  getSearchedWorkspaceMemberIds = computedFn((searchQuery: string) => {
    const workspaceSlug = this.routerStore.workspaceSlug;
    if (!workspaceSlug) return null;
    const filteredMemberIds = this.getFilteredWorkspaceMemberIds(workspaceSlug);
    if (!filteredMemberIds) return null;
    const terms = parseMemberSearchTerms(searchQuery);
    if (terms.length === 0) return filteredMemberIds;
    const searchedWorkspaceMemberIds = filteredMemberIds.filter((userId) => {
      const memberDetails = this.getWorkspaceMemberDetails(userId);
      if (!memberDetails) return false;
      // 姓名 / 显示名 / 邮箱 / 工号 / 域账号（扩展字段存在 memberMap 上）
      return matchesAnySearchTerm(
        [
          memberDetails.member.first_name,
          memberDetails.member.last_name,
          memberDetails.member.display_name,
          memberDetails.member.email,
          memberDetails.member.employee_id,
          memberDetails.member.ad_account,
        ],
        terms
      );
    });
    return searchedWorkspaceMemberIds;
  });

  /**
   * @description get the list of all the invitation ids that match the search query of all the member invitations of the current workspace
   * @param searchQuery
   */
  getSearchedWorkspaceInvitationIds = computedFn((searchQuery: string) => {
    const workspaceSlug = this.routerStore.workspaceSlug;
    if (!workspaceSlug) return null;
    const workspaceMemberInvitationIds = this.workspaceMemberInvitationIds;
    if (!workspaceMemberInvitationIds) return null;
    const searchedWorkspaceMemberInvitationIds = workspaceMemberInvitationIds.filter((invitationId) => {
      const invitationDetails = this.getWorkspaceInvitationDetails(invitationId);
      if (!invitationDetails) return false;
      const invitationSearchQuery = `${invitationDetails.email}`;
      return invitationSearchQuery.toLowerCase()?.includes(searchQuery.toLowerCase());
    });
    return searchedWorkspaceMemberInvitationIds;
  });

  /**
   * @description get the details of a workspace member
   * @param userId
   */
  getWorkspaceMemberDetails = computedFn((userId: string) => {
    const workspaceSlug = this.routerStore.workspaceSlug;
    if (!workspaceSlug) return null;
    const workspaceMember = this.workspaceMemberMap?.[workspaceSlug]?.[userId];
    if (!workspaceMember) return null;

    const memberDetails: IWorkspaceMember = {
      id: workspaceMember.id,
      role: workspaceMember.role as IWorkspaceMember["role"],
      custom_role_ids: workspaceMember.custom_role_ids,
      job_role_ids: workspaceMember.job_role_ids,
      group_role_ids: workspaceMember.group_role_ids,
      group_ids: workspaceMember.group_ids,
      member: this.memberRoot?.memberMap?.[workspaceMember.member],
      is_active: workspaceMember.is_active,
    };
    return memberDetails;
  });

  /**
   * @description get the details of a workspace member invitation
   * @param workspaceSlug
   * @param memberId
   */
  getWorkspaceInvitationDetails = computedFn((invitationId: string) => {
    const workspaceSlug = this.routerStore.workspaceSlug;
    if (!workspaceSlug) return null;
    const invitationsList = this.workspaceMemberInvitations?.[workspaceSlug];
    if (!invitationsList) return null;

    const invitation = invitationsList.find((inv) => inv.id === invitationId);
    return invitation ?? null;
  });

  /**
   * @description fetch all the members of a workspace
   * @param workspaceSlug
   */
  fetchWorkspaceMembers = async (workspaceSlug: string) =>
    await this.workspaceService.fetchWorkspaceMembers(workspaceSlug).then((response) => {
      runInAction(() => {
        response.forEach((member) => {
          set(this.memberRoot?.memberMap, member.member.id, {
            ...member.member,
            joining_date: member.created_at,
            employee_id: member.employee_id ?? null,
            department: member.department ?? null,
            department_id: member.department_id ?? null,
            department_name: member.department_name ?? null,
            leader: member.leader ?? null,
            ad_account: member.ad_account ?? null,
            last_login_time: member.last_login_time ?? null,
          });
          set(this.workspaceMemberMap, [workspaceSlug, member.member.id], {
            id: member.id,
            member: member.member.id,
            role: member.role,
            custom_role_ids: member.custom_role_ids ?? [],
            job_role_ids: member.job_role_ids ?? [],
            group_role_ids: member.group_role_ids ?? [],
            group_ids: member.group_ids ?? [],
            is_active: member.is_active,
          });
        });
      });
      return response;
    });

  updateMemberCustomRoles = async (workspaceSlug: string, userId: string, customRoleIds: string[]) => {
    const response = await this.updateMemberAccess(workspaceSlug, userId, { custom_role_ids: customRoleIds });
    return response.custom_role_ids;
  };

  setMemberJobRoleIds = (workspaceSlug: string, userId: string, jobRoleIds: string[]) => {
    if (!this.workspaceMemberMap?.[workspaceSlug]?.[userId]) return;
    set(this.workspaceMemberMap, [workspaceSlug, userId, "job_role_ids"], jobRoleIds);
  };

  updateMemberAccess = async (
    workspaceSlug: string,
    userId: string,
    payload: { custom_role_ids?: string[]; job_role_ids?: string[] }
  ) => {
    const memberDetails = this.getWorkspaceMemberDetails(userId);
    if (!memberDetails) throw new Error("Member not found");
    const previous = { ...this.workspaceMemberMap?.[workspaceSlug]?.[userId] };

    runInAction(() => {
      if (payload.custom_role_ids)
        set(this.workspaceMemberMap, [workspaceSlug, userId, "custom_role_ids"], payload.custom_role_ids);
      if (payload.job_role_ids)
        set(this.workspaceMemberMap, [workspaceSlug, userId, "job_role_ids"], payload.job_role_ids);
    });

    try {
      const response = await this.workspaceService.updateWorkspaceMemberCustomRoles(
        workspaceSlug,
        memberDetails.id,
        payload
      );
      runInAction(() => {
        set(this.workspaceMemberMap, [workspaceSlug, userId, "custom_role_ids"], response.custom_role_ids ?? []);
        set(this.workspaceMemberMap, [workspaceSlug, userId, "job_role_ids"], response.job_role_ids ?? []);
      });
      return response;
    } catch (error) {
      runInAction(() => {
        set(this.workspaceMemberMap, [workspaceSlug, userId, "custom_role_ids"], previous.custom_role_ids ?? []);
        set(this.workspaceMemberMap, [workspaceSlug, userId, "job_role_ids"], previous.job_role_ids ?? []);
      });
      throw error;
    }
  };

  /** 管理员改成员的大网 / 小网归属。成功后同步 memberMap，后端已踢掉此人会话 */
  updateMemberNetworkZone = async (workspaceSlug: string, userId: string, networkZone: TNetworkZone | null) => {
    const memberDetails = this.getWorkspaceMemberDetails(userId);
    if (!memberDetails) throw new Error("Member not found");
    const response = await this.workspaceService.updateWorkspaceMemberNetworkZone(
      workspaceSlug,
      memberDetails.id,
      networkZone
    );
    runInAction(() => {
      set(this.memberRoot?.memberMap, [userId, "network_zone"], response.network_zone ?? null);
    });
  };

  bulkUpdateMembersAccess = async (
    workspaceSlug: string,
    payload: {
      member_ids: string[];
      target: "job_role" | "workspace" | "data";
      mode: "append" | "replace" | "remove";
      ids: string[];
    }
  ) => {
    const response = await this.workspaceService.bulkUpdateWorkspaceMembersAccess(workspaceSlug, payload);
    runInAction(() => {
      Object.entries(response.members ?? {}).forEach(([userId, data]) => {
        if (!this.workspaceMemberMap?.[workspaceSlug]?.[userId]) return;
        set(this.workspaceMemberMap, [workspaceSlug, userId, "custom_role_ids"], data.custom_role_ids ?? []);
        set(this.workspaceMemberMap, [workspaceSlug, userId, "job_role_ids"], data.job_role_ids ?? []);
      });
    });
    return response;
  };

  bulkUpdateMembersNetworkZone = async (
    workspaceSlug: string,
    payload: { member_ids: string[]; network_zone: TNetworkZone | null }
  ) => {
    const response = await this.workspaceService.bulkUpdateWorkspaceMembersNetworkZone(workspaceSlug, payload);
    runInAction(() => {
      (response.member_ids ?? []).forEach((userId) => {
        if (!this.memberRoot?.memberMap?.[userId]) return;
        set(this.memberRoot.memberMap, [userId, "network_zone"], response.network_zone ?? null);
      });
    });
    return response;
  };

  updateMemberGroups = async (workspaceSlug: string, userId: string, groupIds: string[]) => {
    const memberDetails = this.getWorkspaceMemberDetails(userId);
    if (!memberDetails) throw new Error("Member not found");
    const previousGroupIds = this.workspaceMemberMap?.[workspaceSlug]?.[userId]?.group_ids ?? [];
    const previousGroupRoleIds = this.workspaceMemberMap?.[workspaceSlug]?.[userId]?.group_role_ids ?? [];

    runInAction(() => {
      set(this.workspaceMemberMap, [workspaceSlug, userId, "group_ids"], groupIds);
    });

    try {
      const response = await this.workspaceService.updateWorkspaceMemberGroups(
        workspaceSlug,
        memberDetails.id,
        groupIds
      );
      runInAction(() => {
        set(this.workspaceMemberMap, [workspaceSlug, userId, "group_ids"], response.group_ids);
        set(this.workspaceMemberMap, [workspaceSlug, userId, "group_role_ids"], response.group_role_ids);
      });
      return response;
    } catch (error) {
      runInAction(() => {
        set(this.workspaceMemberMap, [workspaceSlug, userId, "group_ids"], previousGroupIds);
        set(this.workspaceMemberMap, [workspaceSlug, userId, "group_role_ids"], previousGroupRoleIds);
      });
      throw error;
    }
  };

  /**
   * @description remove a member from workspace
   * @param workspaceSlug
   * @param userId
   */
  removeMemberFromWorkspace = async (workspaceSlug: string, userId: string) => {
    const memberDetails = this.getWorkspaceMemberDetails(userId);
    if (!memberDetails) throw new Error("Member not found");
    await this.workspaceService.deleteWorkspaceMember(workspaceSlug, memberDetails?.id).then(() => {
      runInAction(() => {
        set(this.workspaceMemberMap, [workspaceSlug, userId, "is_active"], false);
      });
    });
  };

  /**
   * @description fetch all the member invitations of a workspace
   * @param workspaceSlug
   */
  fetchWorkspaceMemberInvitations = async (workspaceSlug: string) =>
    await this.workspaceService.workspaceInvitations(workspaceSlug).then((response) => {
      runInAction(() => {
        set(this.workspaceMemberInvitations, workspaceSlug, response);
      });
      return response;
    });

  /**
   * @description bulk invite members to a workspace
   * @param workspaceSlug
   * @param data
   */
  inviteMembersToWorkspace = async (workspaceSlug: string, data: IWorkspaceBulkInviteFormData) => {
    const response = await this.workspaceService.inviteWorkspace(workspaceSlug, data);
    await this.fetchWorkspaceMemberInvitations(workspaceSlug);
    return response;
  };

  /**
   * @description update the role of a member invitation
   * @param workspaceSlug
   * @param invitationId
   * @param data
   */
  updateMemberInvitation = async (
    workspaceSlug: string,
    invitationId: string,
    data: Partial<IWorkspaceMemberInvitation>
  ) => {
    const originalMemberInvitations = [...this.workspaceMemberInvitations?.[workspaceSlug]]; // in case of error, we will revert back to original members
    try {
      const memberInvitations = originalMemberInvitations?.map((invitation) => ({
        ...invitation,
        ...(invitation.id === invitationId && data),
      }));
      // optimistic update
      runInAction(() => {
        set(this.workspaceMemberInvitations, workspaceSlug, memberInvitations);
      });
      await this.workspaceService.updateWorkspaceInvitation(workspaceSlug, invitationId, data);
    } catch (error) {
      // revert back to original members in case of error
      runInAction(() => {
        set(this.workspaceMemberInvitations, workspaceSlug, originalMemberInvitations);
      });
      throw error;
    }
  };

  /**
   * @description delete a member invitation
   * @param workspaceSlug
   * @param memberId
   */
  deleteMemberInvitation = async (workspaceSlug: string, invitationId: string) =>
    await this.workspaceService.deleteWorkspaceInvitations(workspaceSlug.toString(), invitationId).then(() => {
      runInAction(() => {
        this.workspaceMemberInvitations[workspaceSlug] = this.workspaceMemberInvitations[workspaceSlug].filter(
          (inv) => inv.id !== invitationId
        );
      });
    });

  isUserSuspended = computedFn((userId: string, workspaceSlug: string) => {
    if (!workspaceSlug) return false;
    const workspaceMember = this.workspaceMemberMap?.[workspaceSlug]?.[userId];
    return workspaceMember?.is_active === false;
  });
}
