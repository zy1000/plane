# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from __future__ import annotations

from typing import Optional, Tuple

from django.db import connection
from django.utils import timezone

from plane.app.permissions.base import resolve_project_grant
from plane.app.permissions.keys import PermissionKey
from plane.db.models import Page, Project, UserFavorite
from plane.utils.page_errors import PageErrorCode


def is_project_page_enabled(project: Optional[Project]) -> bool:
    """判断项目的「文档」功能是否开启（研发模式开关 AND 项目自身开关）。"""
    if project is None or not project.page_view:
        return False
    dev_mode = getattr(project, "dev_mode", None)
    if dev_mode is not None:
        features = getattr(dev_mode, "features", None) or {}
        if features.get("page_view", True) is False:
            return False
    return True


def is_project_id_page_enabled(slug: str, project_id) -> bool:
    project = (
        Project.objects.select_related("dev_mode")
        .filter(id=project_id, workspace__slug=slug)
        .first()
    )
    return is_project_page_enabled(project)


def get_scoped_page(slug: str, project_id, page_id) -> Optional[Page]:
    """在指定 workspace + project 下安全获取单篇文档/文件夹（避免 M2M 双 JOIN 重复行）。"""
    return (
        Page.objects.filter(
            id=page_id,
            workspace__slug=slug,
            project_pages__project_id=project_id,
            project_pages__deleted_at__isnull=True,
        )
        .select_related("owned_by", "parent")
        .distinct()
        .first()
    )


def get_descendant_ids(page_id) -> list[str]:
    """通过递归 CTE 获取指定节点下的所有未软删子孙 ID。"""
    sql = """
    WITH RECURSIVE descendants AS (
        SELECT id FROM pages WHERE parent_id = %s AND deleted_at IS NULL
        UNION ALL
        SELECT p.id FROM pages p
        INNER JOIN descendants d ON p.parent_id = d.id
        WHERE p.deleted_at IS NULL
    )
    SELECT id FROM descendants;
    """
    with connection.cursor() as cursor:
        cursor.execute(sql, [str(page_id)])
        return [str(row[0]) for row in cursor.fetchall()]


def validate_page_hierarchy(
    *,
    slug: str,
    project_id,
    parent_id,
    access: int,
    is_folder: bool,
    self_page_id=None,
    owner_id=None,
) -> Tuple[Optional[Page], Optional[str]]:
    """校验目录树父子关系：同项目、未归档、公开/私有分区隔离、私有所有者隔离、文件夹不可挂入普通文档、防成环。"""
    if not parent_id:
        return None, None

    if self_page_id and str(parent_id) == str(self_page_id):
        return None, "不能将节点挂载到自身下"

    parent = get_scoped_page(slug, project_id, parent_id)
    if parent is None:
        return None, "上级节点不存在或不属于当前项目"

    if parent.archived_at is not None:
        return None, "不能挂载到已归档节点下"

    if int(parent.access) != int(access):
        return None, PageErrorCode.ACCESS_ISOLATION

    if is_folder and not parent.is_folder:
        return None, PageErrorCode.FOLDER_UNDER_NOTE_FORBIDDEN

    # 若是私有节点，父节点也必须属于同一所有者
    if int(access) == Page.PRIVATE_ACCESS and owner_id is not None:
        if str(parent.owned_by_id) != str(owner_id):
            return None, "不能挂载到他人私有节点下"

    if self_page_id:
        descendants = set(get_descendant_ids(self_page_id))
        if str(parent.id) in descendants:
            return None, "不能将节点移动到自身的子级下"

    return parent, None


def has_locked_descendants(page_id) -> bool:
    """检查指定节点的子孙中是否存在未软删的已锁定文档。"""
    descendants = get_descendant_ids(page_id)
    if not descendants:
        return False
    return Page.objects.filter(
        id__in=descendants,
        deleted_at__isnull=True,
        is_locked=True,
    ).exists()


def has_other_owner_in_subtree(page: Page, owner_id) -> bool:
    """检查子树中是否存在其他成员创建的节点（用于阻止公开目录转私有时吞掉他人文档）。"""
    descendants = get_descendant_ids(page.id)
    if not descendants:
        return False
    return (
        Page.objects.filter(id__in=descendants, deleted_at__isnull=True)
        .exclude(owned_by_id=owner_id)
        .exists()
    )


def archive_page_subtree(*, page: Page, slug: str) -> Tuple[object, list[str]]:
    """归档当前节点及其全部子孙节点，并清理关联收藏。"""
    today = timezone.now().date()
    now = timezone.now()
    target_ids = [str(page.id), *get_descendant_ids(page.id)]
    Page.objects.filter(id__in=target_ids, deleted_at__isnull=True).update(
        archived_at=today,
        updated_at=now,
    )
    UserFavorite.objects.filter(
        entity_type="page",
        entity_identifier__in=target_ids,
        workspace__slug=slug,
    ).delete(soft=False)
    return today, target_ids


def unarchive_page_subtree(*, page: Page) -> list[str]:
    """恢复归档节点（及其子孙）；若原父节点仍处于归档或已删除状态，则自动提升到当前分区根目录。"""
    now = timezone.now()
    if page.parent_id:
        parent = Page.objects.filter(id=page.parent_id).first()
        if parent is None or parent.archived_at is not None:
            page.parent = None
            page.save(update_fields=["parent", "updated_at"])

    target_ids = [str(page.id), *get_descendant_ids(page.id)]
    Page.objects.filter(id__in=target_ids, deleted_at__isnull=True).update(
        archived_at=None,
        updated_at=now,
    )
    return target_ids


def update_page_subtree_access(*, page: Page, target_access: int, slug: Optional[str] = None) -> list[str]:
    """将当前节点移至目标可见分区根级，并级联切换整棵子树的可见范围；转私有时清理非所有者收藏。"""
    now = timezone.now()
    target_ids = [str(page.id), *get_descendant_ids(page.id)]
    Page.objects.filter(id=page.id).update(
        parent=None,
        access=target_access,
        updated_at=now,
    )
    if len(target_ids) > 1:
        Page.objects.filter(id__in=target_ids[1:], deleted_at__isnull=True).update(
            access=target_access,
            updated_at=now,
        )
    if int(target_access) == Page.PRIVATE_ACCESS and slug:
        UserFavorite.objects.filter(
            entity_type="page",
            entity_identifier__in=target_ids,
            workspace__slug=slug,
        ).exclude(user_id=page.owned_by_id).delete(soft=False)
    return target_ids


def can_manage_page_access(user, slug: str, project_id, page: Page) -> bool:
    """仅文档创建人或拥有项目设置管理权限的管理员可变更公开/私有范围。"""
    if page.owned_by_id == user.id:
        return True
    grant = resolve_project_grant(user, slug, str(project_id))
    return bool(
        grant.passthrough
        or PermissionKey.PROJECT_SETTINGS_EDIT.value in grant.keys
    )
