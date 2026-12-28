# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""工作区设置 › 成员 › 项目权限：按成员维度查看并修改其在各活跃项目中的角色与权限组。

设计口径：
- 仅列出目标成员已加入的活跃未归档项目，并受当前操作人的项目可见范围约束。
- 各项目是否可编辑严格遵循分级权限：操作人在该项目拥有 ``project.member.manage``（或项目/工作区直通）
  且满足 ``validate_project_role_grant`` 的防自我提权 / 禁改负责人与管理员规则。
- 标准权限组在接口层统一使用模板 ID（``WorkspaceRole.id``），写库时按需生成 ``ProjectRole`` 引用行；
  跨项目批量修改权限组仅作用于「项目标准权限组」，替换时保留各项目原有自定义权限组，
  对项目已排除的标准权限组自动跳过并返回跳过明细。
"""

from collections import defaultdict

from django.db import transaction

from plane.app.permissions.base import (
    _is_instance_admin,
    bulk_project_permission_keys,
    resolve_project_grant,
    validate_project_role_grant,
    workspace_context,
)
from plane.app.permissions.keys import PermissionKey
from plane.db.models import (
    Project,
    ProjectGroupRole,
    ProjectMember,
    ProjectMemberRole,
    ProjectRole,
    ProjectRoleJobRole,
    WorkspaceGroupMember,
    WorkspaceRole,
    WorkspaceRoleProjectExclusion,
)
from plane.utils.group_job_roles import workspace_group_job_roles
from plane.utils.job_role import member_job_role_map, set_member_job_roles, validate_job_role_ids
from plane.utils.permission_groups import effective_payload, template_reference_row
from plane.utils.visibility import visible_project_scope
from plane.utils.workspace_access import _Bindings


class MemberProjectAccessError(Exception):
    def __init__(self, message, status_code=400):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _is_project_lead(project, user_id):
    if project.project_lead_id:
        return project.project_lead_id == user_id
    return project.created_by_id == user_id


def _visible_active_project_members(workspace, target_user_id, actor, project_ids=None):
    """目标成员已加入、未归档且当前操作人可见的活跃 ProjectMember 列表（按项目名排序）。"""
    queryset = (
        ProjectMember.objects.filter(
            workspace=workspace,
            member_id=target_user_id,
            is_active=True,
            deleted_at__isnull=True,
            project__deleted_at__isnull=True,
            project__archived_at__isnull=True,
        )
        .select_related("project", "project__workspace")
        .order_by("project__name")
    )
    if project_ids is not None:
        queryset = queryset.filter(project_id__in=list(project_ids))
    visible = visible_project_scope(actor, workspace)
    if not visible.all:
        queryset = queryset.filter(project_id__in=list(visible.ids))
    return list(queryset)


def _standard_groups_payload(workspace):
    """工作区全部项目标准权限组及其绑定的角色 ID。"""
    templates = list(
        WorkspaceRole.objects.filter(
            workspace=workspace,
            kind=WorkspaceRole.KIND_PROJECT_TEMPLATE,
            deleted_at__isnull=True,
        ).order_by("created_at")
    )
    template_job_roles = workspace_group_job_roles(workspace.id, [WorkspaceRole.KIND_PROJECT_TEMPLATE])
    return [
        {
            "id": str(tpl.id),
            "name": tpl.name,
            "job_role_ids": [str(jid) for jid in template_job_roles.get(tpl.id, [])],
        }
        for tpl in templates
    ]


def _workspace_project_groups_payload(workspace, workspace_member):
    """成员持有且包含 project.* 权限的工作区权限组（含直绑、经团队、经工作区角色）。"""
    bindings = _Bindings(workspace, workspace_member)
    result = []
    for role in bindings.of_kind(WorkspaceRole.KIND_WORKSPACE):
        keys = effective_payload(role)["permission_keys"]
        if any(key.startswith("project.") for key in keys):
            result.append({"id": str(role.id), "name": role.name})
    return result


def _build_project_rows(workspace, workspace_member, project_members, actor):
    """批量组装项目权限行（零 N+1）。"""
    if not project_members:
        return []

    target_user_id = workspace_member.member_id
    pm_ids = [pm.id for pm in project_members]
    project_ids = [pm.project_id for pm in project_members]
    project_id_strs = [str(pid) for pid in project_ids]

    # 1. 操作人在各项目是否有 project.member.manage 权限 + 防提权 / 禁改判断
    actor_ctx = workspace_context(actor, workspace)
    actor_keys_by_project = bulk_project_permission_keys(
        actor,
        workspace,
        project_id_strs,
        [PermissionKey.PROJECT_MEMBER_MANAGE.value],
    )
    target_is_ws_owner = bool(workspace.owner_id and workspace.owner_id == target_user_id)
    target_is_instance_admin = _is_instance_admin(workspace_member.member)

    # 2. 目标成员在各项目的角色
    job_roles_by_pm = member_job_role_map(pm_ids, project=True)

    # 3. 各项目排除的项目标准权限组
    excluded_by_project = defaultdict(set)
    for pid, tpl_id in WorkspaceRoleProjectExclusion.objects.filter(
        role__workspace=workspace,
        role__kind=WorkspaceRole.KIND_PROJECT_TEMPLATE,
        role__deleted_at__isnull=True,
        project_id__in=project_ids,
    ).values_list("project_id", "role_id"):
        excluded_by_project[pid].add(tpl_id)

    # 4. 目标成员在各项目直接绑定的权限组（区分标准权限组模板 ID 与自定义权限组 ID）
    direct_std_by_pm = defaultdict(list)
    direct_custom_by_pm = defaultdict(list)
    for row in (
        ProjectMemberRole.objects.filter(
            member_id__in=pm_ids,
            deleted_at__isnull=True,
            role__deleted_at__isnull=True,
        )
        .select_related("role", "role__source_template")
        .order_by("created_at")
    ):
        role = row.role
        if role.source_template_id:
            if (
                role.source_template is not None
                and role.source_template.deleted_at is None
                and role.source_template_id not in excluded_by_project.get(row.project_id, set())
            ):
                tpl_str = str(role.source_template_id)
                if tpl_str not in direct_std_by_pm[row.member_id]:
                    direct_std_by_pm[row.member_id].append(tpl_str)
        else:
            role_str = str(role.id)
            if role_str not in direct_custom_by_pm[row.member_id]:
                direct_custom_by_pm[row.member_id].append(role_str)

    # 5. 各项目自定义权限组列表及其绑定的角色
    custom_roles = list(
        ProjectRole.objects.filter(
            project_id__in=project_ids,
            source_template__isnull=True,
            deleted_at__isnull=True,
        ).order_by("created_at")
    )
    custom_job_roles_by_role = defaultdict(list)
    if custom_roles:
        for role_id, jid in (
            ProjectRoleJobRole.objects.filter(role_id__in=[role.id for role in custom_roles])
            .order_by("created_at")
            .values_list("role_id", "job_role_id")
        ):
            custom_job_roles_by_role[role_id].append(str(jid))
    custom_groups_by_project = defaultdict(list)
    for role in custom_roles:
        custom_groups_by_project[role.project_id].append(
            {
                "id": str(role.id),
                "name": role.name,
                "job_role_ids": custom_job_roles_by_role.get(role.id, []),
            }
        )

    # 6. 目标成员经团队在各项目继承的权限组
    team_ids = list(
        WorkspaceGroupMember.objects.filter(
            member=workspace_member,
            group__workspace=workspace,
            group__deleted_at__isnull=True,
            deleted_at__isnull=True,
        ).values_list("group_id", flat=True)
    )
    team_inherited_by_project = defaultdict(list)
    if team_ids:
        seen_team_entries = set()
        for link in (
            ProjectGroupRole.objects.filter(
                project_id__in=project_ids,
                group_id__in=team_ids,
                deleted_at__isnull=True,
                role__deleted_at__isnull=True,
            )
            .select_related("group", "role", "role__source_template")
            .order_by("group__name", "created_at")
        ):
            role = link.role
            if role.source_template_id:
                if (
                    role.source_template is None
                    or role.source_template.deleted_at is not None
                    or role.source_template_id in excluded_by_project.get(link.project_id, set())
                ):
                    continue
                group_id = str(role.source_template_id)
                group_name = role.source_template.name
                is_standard = True
            else:
                group_id = str(role.id)
                group_name = role.name
                is_standard = False
            dedup_key = (link.project_id, group_id, link.group_id)
            if dedup_key in seen_team_entries:
                continue
            seen_team_entries.add(dedup_key)
            team_inherited_by_project[link.project_id].append(
                {
                    "group_id": group_id,
                    "group_name": group_name,
                    "is_standard": is_standard,
                    "team_id": str(link.group_id),
                    "team_name": link.group.name,
                }
            )

    rows = []
    for pm in project_members:
        project = pm.project
        pid_str = str(project.id)
        target_is_lead = _is_project_lead(project, target_user_id)
        actor_is_passthrough = actor_ctx.passthrough or _is_project_lead(project, actor.id)

        if actor_is_passthrough:
            can_manage = True
            readonly_reason = ""
        elif PermissionKey.PROJECT_MEMBER_MANAGE.value not in actor_keys_by_project.get(pid_str, set()):
            can_manage = False
            readonly_reason = "无该项目成员管理权限"
        elif str(target_user_id) == str(actor.id):
            can_manage = False
            readonly_reason = "不能修改自己的项目权限组或角色"
        elif target_is_ws_owner:
            can_manage = False
            readonly_reason = "不能修改工作区所有者的权限组或角色"
        elif target_is_instance_admin:
            can_manage = False
            readonly_reason = "不能修改实例管理员的权限组或角色"
        elif target_is_lead:
            can_manage = False
            readonly_reason = "项目负责人不可修改"
        else:
            can_manage = True
            readonly_reason = ""

        rows.append(
            {
                "project_id": pid_str,
                "project_member_id": str(pm.id),
                "name": project.name,
                "identifier": project.identifier or "",
                "code": project.code or "",
                "rd_project_no": project.rd_project_no or "",
                "is_lead": target_is_lead,
                "can_manage": can_manage,
                "readonly_reason": readonly_reason,
                "job_role_ids": [str(jid) for jid in job_roles_by_pm.get(pm.id, [])],
                "direct_standard_group_ids": direct_std_by_pm.get(pm.id, []),
                "direct_custom_group_ids": direct_custom_by_pm.get(pm.id, []),
                "excluded_standard_group_ids": [str(tid) for tid in excluded_by_project.get(project.id, set())],
                "custom_groups": custom_groups_by_project.get(project.id, []),
                "team_inherited_groups": team_inherited_by_project.get(project.id, []),
            }
        )
    return rows


def build_member_project_access(workspace, workspace_member, actor):
    """查询某工作区成员在所有活跃可见项目中的角色与权限组全貌。"""
    workspace_job_role_ids = [
        str(jid) for jid in workspace_member.job_role_links.values_list("job_role_id", flat=True)
    ]
    project_members = _visible_active_project_members(workspace, workspace_member.member_id, actor)
    return {
        "member_id": str(workspace_member.id),
        "user_id": str(workspace_member.member_id),
        "workspace_job_role_ids": workspace_job_role_ids,
        "workspace_project_groups": _workspace_project_groups_payload(workspace, workspace_member),
        "standard_groups": _standard_groups_payload(workspace),
        "projects": _build_project_rows(workspace, workspace_member, project_members, actor),
    }


def _assert_actor_can_manage_project(actor, workspace, project):
    grant = resolve_project_grant(actor, workspace.slug, str(project.id), project=project)
    if not grant.is_member or (
        not grant.passthrough and PermissionKey.PROJECT_MEMBER_MANAGE.value not in grant.keys
    ):
        raise MemberProjectAccessError(f"无项目「{project.name}」的成员管理权限。", status_code=403)


def update_member_single_project_access(
    workspace,
    workspace_member,
    project_id,
    actor,
    *,
    job_role_ids,
    standard_group_ids,
    custom_group_ids,
):
    """整份更新某成员在单个活跃项目里的角色与直绑权限组（标准组 + 本项目自定义组）。"""
    project = (
        Project.objects.filter(
            pk=project_id,
            workspace=workspace,
            deleted_at__isnull=True,
            archived_at__isnull=True,
        )
        .select_related("workspace")
        .first()
    )
    if project is None:
        raise MemberProjectAccessError("项目不存在或已归档。", status_code=404)

    _assert_actor_can_manage_project(actor, workspace, project)

    pm = (
        ProjectMember.objects.filter(
            project=project,
            workspace=workspace,
            member_id=workspace_member.member_id,
            is_active=True,
            deleted_at__isnull=True,
        )
        .select_related("project", "project__workspace")
        .first()
    )
    if pm is None:
        raise MemberProjectAccessError("该成员不是此项目的活跃成员。", status_code=404)

    valid_job_roles, invalid_job_roles = validate_job_role_ids(workspace.id, job_role_ids)
    if invalid_job_roles:
        raise MemberProjectAccessError("包含无效的角色 ID。", status_code=400)

    std_ids = list(dict.fromkeys(str(value) for value in standard_group_ids or [] if value))
    custom_ids = list(dict.fromkeys(str(value) for value in custom_group_ids or [] if value))

    templates = {
        str(tpl.id): tpl
        for tpl in WorkspaceRole.objects.filter(
            workspace=workspace,
            kind=WorkspaceRole.KIND_PROJECT_TEMPLATE,
            id__in=std_ids,
            deleted_at__isnull=True,
        )
    }
    if len(templates) != len(std_ids):
        raise MemberProjectAccessError("包含无效的项目标准权限组 ID。", status_code=400)

    excluded_tpl_ids = {
        str(tid)
        for tid in WorkspaceRoleProjectExclusion.objects.filter(
            project=project, role_id__in=std_ids
        ).values_list("role_id", flat=True)
    }
    if excluded_tpl_ids:
        names = [templates[tid].name for tid in std_ids if tid in excluded_tpl_ids]
        raise MemberProjectAccessError(f"该项目已排除以下标准权限组：{'、'.join(names)}。", status_code=400)

    custom_role_map = {
        str(role.id): role
        for role in ProjectRole.objects.filter(
            project=project,
            source_template__isnull=True,
            id__in=custom_ids,
            deleted_at__isnull=True,
        )
    }
    if len(custom_role_map) != len(custom_ids):
        raise MemberProjectAccessError("包含无效或不属于本项目的自定义权限组 ID。", status_code=400)

    with transaction.atomic():
        target_role_objs = [template_reference_row(project, templates[tid]) for tid in std_ids] + [
            custom_role_map[cid] for cid in custom_ids
        ]
        existing_role_ids = set(
            ProjectMemberRole.objects.filter(member=pm, deleted_at__isnull=True).values_list("role_id", flat=True)
        )
        existing_job_ids = {str(jid) for jid in pm.job_role_links.values_list("job_role_id", flat=True)}

        added_roles = [role for role in target_role_objs if role.id not in existing_role_ids]
        added_jobs = [jid for jid in valid_job_roles if jid not in existing_job_ids]

        err = validate_project_role_grant(
            actor,
            project,
            pm.member_id,
            added_project_roles=added_roles,
            added_job_role_ids=added_jobs,
        )
        if err:
            raise MemberProjectAccessError(err, status_code=403)

        wanted_role_ids = {role.id for role in target_role_objs}
        ProjectMemberRole.objects.filter(member=pm).exclude(role_id__in=wanted_role_ids).delete(soft=False)
        to_create = [
            ProjectMemberRole(
                member=pm,
                role=role,
                project=project,
                workspace=workspace,
                created_by=actor,
                updated_by=actor,
            )
            for role in target_role_objs
            if role.id not in existing_role_ids
        ]
        if to_create:
            ProjectMemberRole.objects.bulk_create(to_create, ignore_conflicts=True)

        set_member_job_roles(pm, valid_job_roles, project=True)

    return _build_project_rows(workspace, workspace_member, [pm], actor)[0]


def bulk_update_member_project_access(
    workspace,
    workspace_member,
    actor,
    *,
    project_ids,
    target,
    mode,
    ids,
):
    """跨多个项目批量设置某成员的项目角色或项目标准权限组（追加 / 替换 / 移除）。"""
    if target not in ("job_role", "standard_group"):
        raise MemberProjectAccessError("target 只能是 job_role 或 standard_group。", status_code=400)
    if mode not in ("append", "replace", "remove"):
        raise MemberProjectAccessError("mode 只能是 append、replace 或 remove。", status_code=400)
    if not project_ids:
        raise MemberProjectAccessError("请至少选择一个项目。", status_code=400)
    if mode in ("append", "remove") and not ids:
        raise MemberProjectAccessError("请至少选择一个目标项。", status_code=400)

    clean_ids = list(dict.fromkeys(str(value) for value in ids or [] if value))
    valid_job_roles = []
    templates_by_id = {}

    if target == "job_role":
        valid_job_roles, invalid = validate_job_role_ids(workspace.id, clean_ids)
        if invalid:
            raise MemberProjectAccessError("包含无效的角色 ID。", status_code=400)
    else:
        templates_by_id = {
            str(tpl.id): tpl
            for tpl in WorkspaceRole.objects.filter(
                workspace=workspace,
                kind=WorkspaceRole.KIND_PROJECT_TEMPLATE,
                id__in=clean_ids,
                deleted_at__isnull=True,
            )
        }
        if len(templates_by_id) != len(clean_ids):
            raise MemberProjectAccessError("包含无效的项目标准权限组 ID。", status_code=400)

    pms = _visible_active_project_members(workspace, workspace_member.member_id, actor, project_ids=project_ids)
    if not pms:
        raise MemberProjectAccessError("没有找到可修改的活跃项目。", status_code=400)

    # 先校验全部所选项目的管理权限
    for pm in pms:
        _assert_actor_can_manage_project(actor, workspace, pm.project)

    pm_ids = [pm.id for pm in pms]
    proj_ids = [pm.project_id for pm in pms]

    existing_jobs_by_pm = {
        pm_id: {str(jid) for jid in vals} for pm_id, vals in member_job_role_map(pm_ids, project=True).items()
    }
    excluded_by_project = defaultdict(set)
    if target == "standard_group":
        for pid, tid in WorkspaceRoleProjectExclusion.objects.filter(
            project_id__in=proj_ids,
            role_id__in=clean_ids,
        ).values_list("project_id", "role_id"):
            excluded_by_project[pid].add(str(tid))

    existing_std_by_pm = defaultdict(set)
    if target == "standard_group":
        for pm_id, tpl_id in ProjectMemberRole.objects.filter(
            member_id__in=pm_ids,
            deleted_at__isnull=True,
            role__deleted_at__isnull=True,
            role__source_template__isnull=False,
        ).values_list("member_id", "role__source_template_id"):
            existing_std_by_pm[pm_id].add(str(tpl_id))

    skipped = []

    with transaction.atomic():
        if target == "job_role":
            target_set = set(valid_job_roles)
            for pm in pms:
                existing = existing_jobs_by_pm.get(pm.id, set())
                if mode == "append":
                    next_ids = sorted(existing | target_set)
                elif mode == "remove":
                    next_ids = sorted(existing - target_set)
                else:
                    next_ids = sorted(target_set)
                added_jobs = [jid for jid in next_ids if jid not in existing]
                err = validate_project_role_grant(
                    actor,
                    pm.project,
                    pm.member_id,
                    added_job_role_ids=added_jobs,
                )
                if err:
                    raise MemberProjectAccessError(f"项目「{pm.project.name}」：{err}", status_code=403)
                set_member_job_roles(pm, next_ids, project=True)
        else:
            for pm in pms:
                project = pm.project
                excluded_here = excluded_by_project.get(project.id, set())
                valid_tpl_ids = [tid for tid in clean_ids if tid not in excluded_here]
                excluded_tpl_ids = [tid for tid in clean_ids if tid in excluded_here]

                if excluded_tpl_ids and mode != "remove":
                    skipped.append(
                        {
                            "project_id": str(project.id),
                            "project_name": project.name,
                            "excluded_group_names": [templates_by_id[tid].name for tid in excluded_tpl_ids],
                        }
                    )

                existing_std = existing_std_by_pm.get(pm.id, set())
                if mode == "remove":
                    err = validate_project_role_grant(actor, project, pm.member_id)
                    if err:
                        raise MemberProjectAccessError(f"项目「{project.name}」：{err}", status_code=403)
                    ProjectMemberRole.objects.filter(
                        member=pm,
                        role__source_template_id__in=clean_ids,
                    ).delete(soft=False)
                else:
                    # 按需建标准权限组引用行（仅对未排除的模板），并在事务内完成超权校验
                    to_add_tpl_ids = [tid for tid in valid_tpl_ids if tid not in existing_std]
                    added_roles = [template_reference_row(project, templates_by_id[tid]) for tid in to_add_tpl_ids]
                    err = validate_project_role_grant(
                        actor,
                        project,
                        pm.member_id,
                        added_project_roles=added_roles,
                    )
                    if err:
                        raise MemberProjectAccessError(f"项目「{project.name}」：{err}", status_code=403)

                    if mode == "replace":
                        # 仅替换直绑的项目标准权限组，完整保留本项目自定义权限组（source_template IS NULL）
                        ProjectMemberRole.objects.filter(
                            member=pm,
                            role__source_template__isnull=False,
                        ).exclude(role__source_template_id__in=valid_tpl_ids).delete(soft=False)

                    if added_roles:
                        ProjectMemberRole.objects.bulk_create(
                            [
                                ProjectMemberRole(
                                    member=pm,
                                    role=role,
                                    project=project,
                                    workspace=workspace,
                                    created_by=actor,
                                    updated_by=actor,
                                )
                                for role in added_roles
                            ],
                            ignore_conflicts=True,
                        )

    updated_rows = _build_project_rows(workspace, workspace_member, pms, actor)
    return {
        "updated_count": len(pms),
        "skipped": skipped,
        "projects": updated_rows,
    }
