# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import pytz

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers

# Module imports
from .base import BaseSerializer
from .issue import IssueStateSerializer
from .project import ProjectLiteSerializer
from .user import UserLiteSerializer
from plane.db.models import (
    Cycle,
    CycleActivity,
    CycleComment,
    CycleIssue,
    CycleOverdueRecord,
    CycleUserProperties,
    ProjectStage,
    User,
)
from plane.utils.cycle.rules import check_cycle_state
from plane.utils.cycle_release_product import (
    current_cycle_product_ids,
    cycle_product_error,
    normalize_product_ids,
    set_cycle_products,
)
from plane.utils.issue_stage import validate_stage_in_project
from plane.utils.timezone_converter import convert_to_utc


class CycleWriteSerializer(BaseSerializer):
    owned_by_id = serializers.PrimaryKeyRelatedField(
        source="owned_by",
        queryset=User.objects.all(),
        required=False,
    )
    stage_id = serializers.PrimaryKeyRelatedField(
        source="stage", queryset=ProjectStage.objects.all(), required=False, allow_null=True
    )
    # 关联产品：新建至少一个；更新时不传 = 不动。真值是 CycleProduct 关联行，
    # 读出走视图的 product_ids 注解
    product_ids = serializers.ListField(child=serializers.UUIDField(), write_only=True, required=False)

    def validate(self, data):
        status = data.get("status")
        user = self.context.get("user")

        # 关联产品：规则在 utils/cycle_release_product.py
        if self.instance is None or "product_ids" in data:
            product_ids = normalize_product_ids(data.get("product_ids"))
            error = cycle_product_error(
                project_id=(self.instance and self.instance.project_id) or self.context.get("project_id"),
                product_ids=product_ids,
                current_ids=current_cycle_product_ids(self.instance.id) if self.instance else [],
                creating=self.instance is None,
            )
            if error:
                raise serializers.ValidationError(error)
            data["product_ids"] = product_ids

        # 项目阶段：只要求属于同一项目，规则在 utils/issue_stage.py
        if "stage" in data:
            validate_stage_in_project(
                data.get("stage"),
                (self.instance and self.instance.project_id) or self.context.get("project_id"),
            )
        has_end_date_in_payload = "end_date" in data
        has_test_handoff_date_in_payload = "test_handoff_date" in data

        if self.instance and has_end_date_in_payload and data.get("end_date") is None:
            raise serializers.ValidationError("结束时间不可清空")

        # 转测日期：创建时必填、更新时不可清空
        if self.instance is None:
            if data.get("test_handoff_date", None) is None:
                raise serializers.ValidationError("转测日期为必填项")
        elif has_test_handoff_date_in_payload and data.get("test_handoff_date") is None:
            raise serializers.ValidationError("转测日期不可清空")

        if (
            data.get("start_date", None) is not None
            or data.get("end_date", None) is not None
            or data.get("test_handoff_date", None) is not None
        ):
            project_id = (
                self.initial_data.get("project_id", None)
                or (self.instance and self.instance.project_id)
                or self.context.get("project_id", None)
            )
            if data.get("start_date", None) is not None:
                data["start_date"] = convert_to_utc(
                    date=str(data.get("start_date").date()),
                    project_id=project_id,
                    is_start_date=True,
                )
            if data.get("end_date", None) is not None:
                data["end_date"] = convert_to_utc(
                    date=str(data.get("end_date").date()),
                    project_id=project_id,
                )
            if data.get("test_handoff_date", None) is not None:
                data["test_handoff_date"] = convert_to_utc(
                    date=str(data.get("test_handoff_date").date()),
                    project_id=project_id,
                )

        effective_start = data.get("start_date", self.instance.start_date if self.instance else None)
        effective_end = data.get("end_date", self.instance.end_date if self.instance else None)
        effective_handoff = data.get(
            "test_handoff_date", self.instance.test_handoff_date if self.instance else None
        )

        if (
            effective_start is not None
            and effective_end is not None
            and effective_start > effective_end
        ):
            raise serializers.ValidationError("Start date cannot exceed end date")

        # 转测日期必须落在开始日期和结束日期之间
        if effective_handoff is not None:
            if effective_start is not None and effective_handoff < effective_start:
                raise serializers.ValidationError("转测日期不能早于开始日期")
            if effective_end is not None and effective_handoff > effective_end:
                raise serializers.ValidationError("转测日期不能晚于结束日期")

        if self.instance and "owned_by" in data:
            requested_owner = data.get("owned_by")
            requested_owner_id = getattr(requested_owner, "id", None)
            if requested_owner_id != self.instance.owned_by_id and self.instance.owned_by_id != getattr(user, "id", None):
                raise serializers.ValidationError(
                    {
                        "error": "仅当前迭代负责人可以修改负责人",
                    }
                )

        if status and self.instance and status != self.instance.status:
            if self.instance.owned_by_id != getattr(user, "id", None):
                raise serializers.ValidationError(
                    {
                        "error": "不符合状态流转规则",
                        "reasons": ["状态只能由负责人修改"],
                    }
                )

            result = check_cycle_state(self.instance, Cycle.Status(status))
            if not result.allowed:
                raise serializers.ValidationError(
                    {
                        "error": "不符合状态流转规则",
                        "reasons": result.reasons,
                    }
                )
        return data

    def create(self, validated_data):
        product_ids = validated_data.pop("product_ids", [])
        with transaction.atomic():
            cycle = super().create(validated_data)
            set_cycle_products(cycle, product_ids)
        return cycle

    def update(self, instance, validated_data):
        product_ids = validated_data.pop("product_ids", None)
        with transaction.atomic():
            cycle = super().update(instance, validated_data)
            if product_ids is not None:
                set_cycle_products(cycle, product_ids)
        return cycle

    class Meta:
        model = Cycle
        fields = "__all__"
        read_only_fields = ["workspace", "project", "owned_by", "archived_at"]


class CycleSerializer(BaseSerializer):
    # favorite
    is_favorite = serializers.BooleanField(read_only=True)
    total_issues = serializers.IntegerField(read_only=True)
    # state group wise distribution
    cancelled_issues = serializers.IntegerField(read_only=True)
    completed_issues = serializers.IntegerField(read_only=True)
    started_issues = serializers.IntegerField(read_only=True)
    unstarted_issues = serializers.IntegerField(read_only=True)
    backlog_issues = serializers.IntegerField(read_only=True)

    # active | draft | upcoming | completed
    status = serializers.CharField(read_only=True)

    class Meta:
        model = Cycle
        fields = [
            # necessary fields
            "id",
            "workspace_id",
            "project_id",
            # model fields
            "name",
            "description",
            "suggested_test_scope",
            "start_date",
            "end_date",
            "test_handoff_date",
            "owned_by_id",
            "view_props",
            "sort_order",
            "external_source",
            "external_id",
            "progress_snapshot",
            "logo_props",
            "release_id",
            "stage_id",
            # meta fields
            "is_favorite",
            "total_issues",
            "cancelled_issues",
            "completed_issues",
            "started_issues",
            "unstarted_issues",
            "backlog_issues",
            "status",
        ]
        read_only_fields = fields

class ProductCycleSerializer(BaseSerializer):
    """产品页「迭代」页签的行。只读、轻量，与 ProductReleaseSerializer 对称。

    不要换成 CycleSerializer：它的计数字段依赖项目侧 CycleViewSet.get_queryset 的注解；
    这个端点全量返回，description、view_props 这类大字段也不该带过来。
    计数由 ProductCycleViewSet 注解，口径同项目侧列表；progress_snapshot 是转移未完成
    工作项时冻结的计数，前端有快照就按快照算进度（同项目侧），不带会算高。
    """

    project_detail = ProjectLiteSerializer(source="project", read_only=True)
    owned_by_detail = UserLiteSerializer(source="owned_by", read_only=True)
    total_issues = serializers.IntegerField(read_only=True)
    completed_issues = serializers.IntegerField(read_only=True)
    cancelled_issues = serializers.IntegerField(read_only=True)
    total_requirements = serializers.IntegerField(read_only=True)
    completed_requirements = serializers.IntegerField(read_only=True)
    cancelled_requirements = serializers.IntegerField(read_only=True)

    class Meta:
        model = Cycle
        fields = [
            "id",
            "name",
            "status",
            "start_date",
            "end_date",
            "test_handoff_date",
            "project_id",
            "project_detail",
            "owned_by_id",
            "owned_by_detail",
            "progress_snapshot",
            "total_issues",
            "completed_issues",
            "cancelled_issues",
            "total_requirements",
            "completed_requirements",
            "cancelled_requirements",
            "created_at",
        ]
        read_only_fields = fields

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # 迭代日期是按项目时区的零点存成 UTC 的：和项目侧列表一样先转回项目时区，
        # 前端只取日期部分，不转会差一天
        project_tz = pytz.timezone(instance.project.timezone)
        for field in ("start_date", "end_date", "test_handoff_date"):
            value = getattr(instance, field)
            data[field] = value.astimezone(project_tz).isoformat() if value else None
        return data


class CycleSimpleFieldSerializer(BaseSerializer):
    class Meta:
        model = Cycle
        fields = ['id','name','start_date','end_date']

class CycleIssueSerializer(BaseSerializer):
    issue_detail = IssueStateSerializer(read_only=True, source="issue")
    sub_issues_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = CycleIssue
        fields = "__all__"
        read_only_fields = ["workspace", "project", "cycle"]


class CycleUserPropertiesSerializer(BaseSerializer):
    class Meta:
        model = CycleUserProperties
        fields = "__all__"
        read_only_fields = ["workspace", "project", "cycle", "user"]


class CycleOverdueRecordSerializer(BaseSerializer):
    snapshot_owner_detail = UserLiteSerializer(read_only=True, source="snapshot_owner")

    class Meta:
        model = CycleOverdueRecord
        fields = [
            "id",
            "cycle",
            "phase",
            "started_at",
            "ended_at",
            "triggered_by",
            "snapshot_owner",
            "snapshot_owner_detail",
            "snapshot_status",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields


class CycleCommentSerializer(BaseSerializer):
    actor_detail = UserLiteSerializer(read_only=True, source="actor")

    class Meta:
        model = CycleComment
        fields = [
            "id",
            "workspace",
            "project",
            "cycle",
            "actor",
            "actor_detail",
            "comment_stripped",
            "comment_json",
            "comment_html",
            "parent",
            "edited_at",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
        ]
        read_only_fields = [
            "workspace",
            "project",
            "cycle",
            "actor",
            "comment_stripped",
            "edited_at",
            "created_by",
            "updated_by",
            "created_at",
            "updated_at",
        ]


class CycleActivitySerializer(BaseSerializer):
    actor_detail = UserLiteSerializer(read_only=True, source="actor")

    class Meta:
        model = CycleActivity
        fields = [
            "id",
            "workspace",
            "project",
            "cycle",
            "actor",
            "actor_detail",
            "verb",
            "field",
            "old_value",
            "new_value",
            "old_identifier",
            "new_identifier",
            "comment",
            "cycle_comment",
            "epoch",
            "extra",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields
