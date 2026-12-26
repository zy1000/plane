# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from rest_framework import serializers

from plane.db.models import ProductProject, RequirementItemStatus

from .base import BaseSerializer
from .data_dictionary import DataDictionaryItemLiteSerializer
from .project import ProjectLiteSerializer
from .user import UserLiteSerializer


class ProductProjectSerializer(BaseSerializer):
    """产品 ↔ 项目关联行。

    两端各自的详情都平铺出来：项目侧的「关联产品」列表要产品名与标识，产品侧的
    「关联项目」tab 要项目名与图标，一个序列化器两边都够用。
    """

    product_name = serializers.CharField(source="product.name", read_only=True)
    product_short_name = serializers.CharField(
        source="product.short_name", read_only=True, allow_null=True
    )
    product_identifier = serializers.CharField(
        source="product.identifier", read_only=True
    )
    product_code = serializers.CharField(source="product.code", read_only=True)
    product_logo_props = serializers.JSONField(
        source="product.logo_props", read_only=True
    )
    # 项目也可以关联产品集（is_set 的产品）：项目「产品」页据此分「产品集 / 产品」两组；
    # 普通产品带出所属产品集的名称。视图 select_related 到 product__product_set
    product_is_set = serializers.BooleanField(source="product.is_set", read_only=True)
    product_set_name = serializers.CharField(
        source="product.product_set.name", read_only=True, allow_null=True
    )
    # 所属产品集 id：前端把产品挂到产品集下面显示父子结构，按名字挂会在重名时挂错
    product_set_id = serializers.UUIDField(
        source="product.product_set_id", read_only=True, allow_null=True
    )
    # 产品集在工作区可见范围内的总产品数（仅项目侧列表注入 set_member_counts 时返回，普通产品恒为 None）
    product_set_member_count = serializers.SerializerMethodField()
    # 项目概览「关联产品」卡要一眼看到产品处在哪个阶段、谁在负责；老产品这两项
    # 可能为空（迁移后未补齐），前端按空处理。视图 select_related 到
    # product__stage__dictionary / product__project_lead，否则每行两次查询
    product_stage_detail = DataDictionaryItemLiteSerializer(
        source="product.stage", read_only=True
    )
    product_project_lead_detail = UserLiteSerializer(
        source="product.project_lead", read_only=True
    )
    project_detail = ProjectLiteSerializer(source="project", read_only=True)
    # 产品概览「关联项目」卡的负责人列；视图 select_related 到 project__project_lead
    project_lead_detail = UserLiteSerializer(source="project.project_lead", read_only=True)
    status_counts = serializers.SerializerMethodField()
    requirement_count = serializers.SerializerMethodField()
    # 产品自身的需求总数（仅项目侧列表注入 product_requirement_counts 时返回，与产品需求页同口径）
    product_requirement_count = serializers.SerializerMethodField()

    class Meta:
        model = ProductProject
        fields = [
            "id",
            "product",
            "project",
            "workspace",
            "product_name",
            "product_short_name",
            "product_identifier",
            "product_code",
            "product_logo_props",
            "product_is_set",
            "product_set_name",
            "product_set_id",
            "product_set_member_count",
            "product_stage_detail",
            "product_project_lead_detail",
            "project_detail",
            "project_lead_detail",
            "requirement_count",
            "product_requirement_count",
            "status_counts",
            "created_at",
            "created_by",
        ]
        # 关联行没有可改的属性 —— 建立与解除就是它的全部生命周期，
        # 写入一律走批量端点的 {products, removed_products} 数组。
        read_only_fields = fields

    def _counts(self, obj):
        """这条关联上有多少需求、各状态各多少（需求级状态，跨项目共享）。

        context["status_counts"] 由视图一次分组查询喂进来。产品侧按 project_id 分桶
        （utils/requirement_project.status_counts_by_project），项目侧按 product_id
        分桶（status_counts_by_product），用 context["status_counts_by"] = "product"
        切换取桶的键。拿不到就返回全 0 而不是报错。
        """
        counts = self.context.get("status_counts") or {}
        key = (
            obj.product_id
            if self.context.get("status_counts_by") == "product"
            else obj.project_id
        )
        return counts.get(str(key))

    def get_status_counts(self, obj):
        return self._counts(obj) or {}

    def get_product_set_member_count(self, obj):
        if not obj.product.is_set:
            return None
        counts = self.context.get("set_member_counts")
        if counts is None:
            return None
        return counts.get(str(obj.product_id), 0)

    def get_requirement_count(self, obj):
        counts = self._counts(obj)
        if not counts:
            return 0
        # 只累计五个状态键：bucket 里另有 issue_total 等工作项聚合键（见
        # status_counts_by_project），对整个 dict 求和会把工作项数算进需求数
        return sum(counts.get(value, 0) for value in RequirementItemStatus.values)

    def get_product_requirement_count(self, obj):
        counts = self.context.get("product_requirement_counts")
        if counts is None:
            return None
        return counts.get(str(obj.product_id), 0)
