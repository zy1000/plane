# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""产品侧的发布列表视图。

发布单是项目级资源，通过 Release.product 挂到唯一一个产品上。这里列出关联了
本产品的发布单，并给每行标注本产品有多少需求被圈进去。只读：建单、改单仍走项目侧。
存量发布单没填产品的不会出现在任何产品下。
"""

from django.db.models import (
    CharField,
    Count,
    Exists,
    IntegerField,
    OuterRef,
    Subquery,
    Value,
)
from django.db.models.functions import Coalesce
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey
from plane.app.serializers import ProductReleaseSerializer
from plane.app.views.base import BaseViewSet
from plane.app.views.requirement.mixins import get_scoped_product
from plane.db.models import (
    Issue,
    ProductProject,
    Release,
    ReleaseOverduePhase,
    ReleaseOverdueRecord,
    RequirementRelease,
)
from plane.utils.product import readable_project_ids
from plane.utils.requirement_project import container_requirement_counts
from plane.utils.visibility import visible_projects_q


def _release_issue_count_subquery(state_group=None):
    """项目侧列表同口径：按 issue_release 计工作项，清掉 Issue.Meta.ordering。"""
    filters = {
        "issue_release__release_id": OuterRef("pk"),
        "issue_release__deleted_at__isnull": True,
    }
    if state_group is not None:
        filters["state__group"] = state_group
    return (
        Issue.issue_objects.filter(**filters)
        .order_by()
        .values("issue_release__release_id")
        .annotate(cnt=Count("pk"))
        .values("cnt")
    )


def _annotate_release_progress_and_overdue(queryset):
    """进度环 + 逾期标签所需注解，字段名与项目侧 ReleaseViewSet 对齐。"""
    active_overdue_phase_subquery = (
        ReleaseOverdueRecord.objects.filter(
            release_id=OuterRef("pk"),
            ended_at__isnull=True,
            deleted_at__isnull=True,
        )
        .order_by("-started_at")
        .values("phase")[:1]
    )
    zero = Value(0, output_field=IntegerField())
    return queryset.annotate(
        total_issues=Coalesce(Subquery(_release_issue_count_subquery()[:1]), zero),
        completed_issues=Coalesce(
            Subquery(_release_issue_count_subquery("completed")[:1]), zero
        ),
        cancelled_issues=Coalesce(
            Subquery(_release_issue_count_subquery("cancelled")[:1]), zero
        ),
        **container_requirement_counts(RequirementRelease, "release"),
        has_active_overdue=Exists(
            ReleaseOverdueRecord.objects.filter(
                release_id=OuterRef("pk"),
                ended_at__isnull=True,
                deleted_at__isnull=True,
            )
        ),
        has_overdue_history=Exists(
            ReleaseOverdueRecord.objects.filter(
                release_id=OuterRef("pk"),
                deleted_at__isnull=True,
            )
        ),
        has_active_dev_overdue=Exists(
            ReleaseOverdueRecord.objects.filter(
                release_id=OuterRef("pk"),
                phase=ReleaseOverduePhase.DEV,
                ended_at__isnull=True,
                deleted_at__isnull=True,
            )
        ),
        has_active_test_overdue=Exists(
            ReleaseOverdueRecord.objects.filter(
                release_id=OuterRef("pk"),
                phase=ReleaseOverduePhase.TEST,
                ended_at__isnull=True,
                deleted_at__isnull=True,
            )
        ),
        has_dev_overdue_history=Exists(
            ReleaseOverdueRecord.objects.filter(
                release_id=OuterRef("pk"),
                phase=ReleaseOverduePhase.DEV,
                deleted_at__isnull=True,
            )
        ),
        has_test_overdue_history=Exists(
            ReleaseOverdueRecord.objects.filter(
                release_id=OuterRef("pk"),
                phase=ReleaseOverduePhase.TEST,
                deleted_at__isnull=True,
            )
        ),
        active_overdue_phase=Coalesce(
            Subquery(active_overdue_phase_subquery, output_field=CharField()),
            Value(None, output_field=CharField()),
        ),
    )


class ProductReleaseViewSet(BaseViewSet):
    """产品侧：关联了本产品的发布单列表。填上产品导航里的 releases 占位 tab。

    产品可见性走 get_scoped_product（看不见的产品一律 404）；发布单再按所在项目收窄 ——
    没有该项目「查看发布」权限的人，在项目页看不到的发布单，产品页也不给他看。
    """

    model = Release
    serializer_class = ProductReleaseSerializer

    def list(self, request, slug, product_id):
        product = get_scoped_product(request.user, slug=slug, product_id=product_id)
        if product is None:
            return Response(
                {"error": "Product not found."}, status=status.HTTP_404_NOT_FOUND
            )

        # 可见关联项目：只用来算 linked_project_count（区分两档空态），不再圈定发布单范围
        project_ids = list(
            ProductProject.objects.filter(
                workspace__slug=slug,
                product_id=product.id,
                # 归档项目排除口径与 projects tab 一致，两边不一致会出现
                # 「项目列表看不到、发布列表却在列」的矛盾态
                project__archived_at__isnull=True,
            )
            .filter(visible_projects_q(request.user, slug, "project"))
            .values_list("project_id", flat=True)
            .distinct()
        )

        requirement_count = (
            RequirementRelease.objects.filter(
                release_id=OuterRef("pk"),
                deleted_at__isnull=True,
                # FK 正向遍历不套软删 manager，必须显式排掉已删需求
                requirement__deleted_at__isnull=True,
                requirement__product_id=product.id,
            )
            # 清掉 Meta.ordering，否则 created_at 会被拖进子查询的 GROUP BY
            .order_by()
            .values("release_id")
            .annotate(cnt=Count("pk"))
            .values("cnt")
        )
        bound_releases = Release.objects.filter(
            workspace__slug=slug,
            # 发布单属于哪个产品只看 Release.product
            product_id=product.id,
            # 归档发布走项目侧的独立端点，口径对齐项目侧列表
            archived_at__isnull=True,
        )
        # 产品可见 ≠ 发布所在项目也可见：只列能进、未归档、且有「查看发布」权限的项目
        readable_ids = readable_project_ids(
            request.user,
            slug,
            bound_releases.order_by().values_list("project_id", flat=True).distinct(),
            PermissionKey.PROJECT_RELEASE_VIEW,
        )
        releases = (
            bound_releases.filter(project_id__in=readable_ids)
            # cover_image_url / avatar_url 属性会各自触碰资产外键，不带上就是
            # 随行数增长的 N+1
            .select_related(
                "project", "project__cover_image_asset", "lead", "lead__avatar_asset"
            )
            .annotate(
                product_requirement_count=Coalesce(
                    Subquery(requirement_count[:1]),
                    Value(0),
                    output_field=IntegerField(),
                )
            )
            .order_by("-created_at")
        )
        releases = _annotate_release_progress_and_overdue(releases)
        return Response(
            {
                # 可见关联项目数：为 0 时前端展示「未关联项目」空态而非「无发布单」。
                # 用收窄后的数，避免「显示有项目却一张发布单都看不到」的矛盾态。
                "linked_project_count": len(project_ids),
                "releases": ProductReleaseSerializer(releases, many=True).data,
            },
            status=status.HTTP_200_OK,
        )
