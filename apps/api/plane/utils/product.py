"""产品的权限判断（docs/permission-refactor/data-permission-plan.md）。

产品没有自己的成员和 key：
- 产品本体（新建 / 改基本信息 / 删）看工作区的 workspace.product.*，产品集看 workspace.product_set.*，
  产品 / 产品集负责人能改自己负责的这一条；
- 产品内容（需求、用例、评审…）看能进的关联项目里的项目 key，见 permissions/base.py::_get_user_product_permission_keys；
- 可见性在 utils/visibility.py：直通 / 负责人 / 评审人 / 可见项目关联的产品 / 各工作区权限组的产品白名单并集。
"""

from enum import Enum

from plane.app.permissions.base import (
    _get_user_product_permission_keys,
    _get_user_project_permission_keys,
    workspace_context,
)
from plane.app.permissions.keys import PermissionKey
from plane.db.models import Project
from plane.utils.visibility import can_access_product, visible_products_q, visible_projects_q


def can_create_product(user, workspace) -> bool:
    return PermissionKey.WORKSPACE_PRODUCT_CREATE.value in workspace_context(user, workspace).keys


def can_create_product_set(user, workspace) -> bool:
    return PermissionKey.WORKSPACE_PRODUCT_SET_CREATE.value in workspace_context(user, workspace).keys


def product_edit_permission_key(product) -> PermissionKey:
    return PermissionKey.WORKSPACE_PRODUCT_SET_EDIT if product.is_set else PermissionKey.WORKSPACE_PRODUCT_EDIT


def product_delete_permission_key(product) -> PermissionKey:
    return PermissionKey.WORKSPACE_PRODUCT_SET_DELETE if product.is_set else PermissionKey.WORKSPACE_PRODUCT_DELETE


def can_manage_workspace_products(user, workspace) -> bool:
    """能维护工作区里所有产品的基本信息（能改任一产品）。"""
    return PermissionKey.WORKSPACE_PRODUCT_EDIT.value in workspace_context(user, workspace).keys


def can_see_all_products(user, workspace) -> bool:
    """直通身份看全部；其他人看白名单（见 visibility）。保留给只问「是不是全看得见」的调用方。"""
    return workspace_context(user, workspace).passthrough


def filter_visible_products(queryset, user, workspace):
    """产品列表与各处候选池共用的可见性过滤。"""
    if not workspace_context(user, workspace).is_member:
        return queryset.none()
    return queryset.filter(visible_products_q(user, workspace, None))


def has_product_permission(user, product, *permission_keys) -> bool:
    """持有任一指定 key 即 True（project.* 取自关联项目，workspace.* 取自工作区）。"""
    wanted = {key.value if isinstance(key, Enum) else str(key) for key in permission_keys}
    return bool(_get_user_product_permission_keys(user, product) & wanted)


def readable_project_ids(user, slug, project_ids, *permission_keys):
    """`project_ids` 里当前用户能进、未归档、且持有任一指定项目 key 的项目 id。

    产品页列项目级资源（迭代 / 发布）用：在项目页看不到的人，产品页不能反而给他开一扇窗。
    逐项目算权限 key —— 候选是挂了本产品的项目，个位数量级，先例见
    views/stage_review/product.py::_readable_project_ids。
    """
    wanted = {key.value if isinstance(key, Enum) else str(key) for key in permission_keys}
    projects = (
        Project.objects.filter(pk__in=project_ids, workspace__slug=slug, archived_at__isnull=True)
        .filter(visible_projects_q(user, slug, None))
        .select_related("project_lead", "created_by")
    )
    return [
        project.id
        for project in projects
        if wanted & _get_user_project_permission_keys(user, slug, str(project.id), project=project)
    ]


def can_manage_product(user, product) -> bool:
    """改产品 / 产品集基本信息：对应负责人或 workspace.product.edit / workspace.product_set.edit。"""
    return has_product_permission(user, product, product_edit_permission_key(product))


def can_delete_product(user, product) -> bool:
    """删产品 / 产品集：workspace.product.delete / workspace.product_set.delete。"""
    return has_product_permission(user, product, product_delete_permission_key(product))


def can_view_product(user, product) -> bool:
    return can_access_product(user, product.workspace, product.id)


def can_edit_product_requirements(user, product) -> bool:
    return has_product_permission(user, product, PermissionKey.PROJECT_REQUIREMENT_EDIT)
