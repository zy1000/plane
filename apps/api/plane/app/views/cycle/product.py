# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""产品侧的迭代列表视图。

迭代是项目级资源，通过 CycleProduct 关联行挂到产品上（一个迭代可挂多个产品）。
这里列出关联了本产品的迭代，只读：建迭代、改迭代仍走项目侧。与
views/release/product.py 对称。
"""

from django.db.models import Count, IntegerField, OuterRef, Subquery, Value
from django.db.models.functions import Coalesce
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey
from plane.app.serializers import ProductCycleSerializer
from plane.app.views.base import BaseViewSet
from plane.app.views.requirement.mixins import get_scoped_product
from plane.db.models import Cycle, CycleProduct, Issue, ProductProject, RequirementCycle
from plane.utils.product import readable_project_ids
from plane.utils.requirement_project import container_requirement_counts
from plane.utils.visibility import visible_projects_q


def _cycle_issue_count_subquery(state_group=None):
    """按 issue_cycle 计工作项，清掉 Issue.Meta.ordering。"""
    filters = {
        "issue_cycle__cycle_id": OuterRef("pk"),
        "issue_cycle__deleted_at__isnull": True,
    }
    if state_group is not None:
        filters["state__group"] = state_group
    return (
        Issue.issue_objects.filter(**filters)
        .order_by()
        .values("issue_cycle__cycle_id")
        .annotate(cnt=Count("pk"))
        .values("cnt")
    )


class ProductCycleViewSet(BaseViewSet):
    """产品侧：关联了本产品的迭代列表。

    产品可见性走 get_scoped_product（看不见的产品一律 404）；迭代再按所在项目收窄 ——
    没有该项目「查看迭代」权限的人，在项目页看不到的迭代，产品页也不给他看。
    """

    model = Cycle
    serializer_class = ProductCycleSerializer

    def list(self, request, slug, product_id):
        product = get_scoped_product(request.user, slug=slug, product_id=product_id)
        if product is None:
            return Response({"error": "Product not found."}, status=status.HTTP_404_NOT_FOUND)

        zero = Value(0, output_field=IntegerField())
        bound_cycles = Cycle.objects.filter(
            workspace__slug=slug,
            # 用 id IN 子查询而不是连表：行天然唯一，下面的计数注解才能安全共存
            id__in=CycleProduct.objects.filter(product_id=product.id).values("cycle_id"),
            # 归档迭代走项目侧的独立端点
            archived_at__isnull=True,
        )
        # 产品可见 ≠ 迭代所在项目也可见：只列能进、未归档、且有「查看迭代」权限的项目
        project_ids = readable_project_ids(
            request.user,
            slug,
            bound_cycles.order_by().values_list("project_id", flat=True).distinct(),
            PermissionKey.PROJECT_CYCLE_VIEW,
        )
        cycles = (
            bound_cycles.filter(project_id__in=project_ids)
            # cover_image_url / avatar_url 属性会各自触碰资产外键，不带上就是 N+1
            .select_related("project", "project__cover_image_asset", "owned_by", "owned_by__avatar_asset")
            .annotate(
                total_issues=Coalesce(Subquery(_cycle_issue_count_subquery()[:1]), zero),
                completed_issues=Coalesce(Subquery(_cycle_issue_count_subquery("completed")[:1]), zero),
                cancelled_issues=Coalesce(Subquery(_cycle_issue_count_subquery("cancelled")[:1]), zero),
                **container_requirement_counts(RequirementCycle, "cycle"),
            )
            .order_by("-created_at")
        )
        # 可见关联项目数：为 0 时前端展示「未关联项目」空态，而不是「没有迭代」
        linked_project_count = (
            ProductProject.objects.filter(
                workspace__slug=slug,
                product_id=product.id,
                project__archived_at__isnull=True,
            )
            .filter(visible_projects_q(request.user, slug, "project"))
            .values("project_id")
            .distinct()
            .count()
        )
        return Response(
            {
                "linked_project_count": linked_project_count,
                "cycles": ProductCycleSerializer(cycles, many=True).data,
            },
            status=status.HTTP_200_OK,
        )
