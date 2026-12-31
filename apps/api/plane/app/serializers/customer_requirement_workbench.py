from rest_framework import serializers

from plane.app.serializers.base import BaseSerializer
from plane.app.serializers.user import UserLiteSerializer
from plane.db.models import (
    CustomerRequirementAcceptanceCriterion,
    CustomerRequirementAnalysis,
    CustomerRequirementAnalysisStance,
    CustomerRequirementLifecycleLog,
    CustomerRequirementLifecycleStage,
    CustomerRequirementVerifyMethod,
    CustomerRequirementVerifyStatus,
)
from plane.utils.customer_requirement_workbench import (
    VERIFY_METHOD_LABELS,
    normalize_verify_method,
)


class CustomerRequirementAnalysisSerializer(BaseSerializer):
    author_detail = UserLiteSerializer(source="author", read_only=True)
    linked_clarification_code = serializers.SerializerMethodField()
    linked_clarification_status = serializers.SerializerMethodField()

    class Meta:
        model = CustomerRequirementAnalysis
        fields = [
            "id",
            "requirement_id",
            "author_id",
            "author_detail",
            "role_label",
            "stance",
            "content",
            "assumptions",
            "linked_clarification_id",
            "linked_clarification_code",
            "linked_clarification_status",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_linked_clarification_code(self, obj):
        if not obj.linked_clarification_id or not obj.linked_clarification:
            return None
        if obj.linked_clarification.deleted_at is not None:
            return None
        return obj.linked_clarification.code

    def get_linked_clarification_status(self, obj):
        if not obj.linked_clarification_id or not obj.linked_clarification:
            return None
        if obj.linked_clarification.deleted_at is not None:
            return None
        return obj.linked_clarification.status


class CustomerRequirementAnalysisWriteSerializer(serializers.Serializer):
    stance = serializers.ChoiceField(
        choices=CustomerRequirementAnalysisStance.choices,
        default=CustomerRequirementAnalysisStance.ALIGNED,
    )
    content = serializers.CharField(max_length=10000)
    assumptions = serializers.ListField(
        child=serializers.CharField(max_length=500, allow_blank=True),
        required=False,
        default=list,
    )
    role_label = serializers.CharField(
        max_length=64, required=False, allow_blank=True, default=""
    )

    def validate_content(self, value):
        cleaned = (value or "").strip()
        if not cleaned:
            raise serializers.ValidationError("需求分析内容不能为空。")
        return cleaned

    def validate_assumptions(self, value):
        return [item.strip() for item in (value or []) if item and item.strip()]


class CustomerRequirementAnalysisClarificationLinkSerializer(serializers.Serializer):
    clarification_id = serializers.UUIDField()


class CustomerRequirementAcceptanceCriterionSerializer(BaseSerializer):
    verifier_detail = UserLiteSerializer(source="verifier", read_only=True)
    method_label = serializers.SerializerMethodField()
    effective_test_case_code = serializers.SerializerMethodField()
    test_case_title = serializers.SerializerMethodField()

    class Meta:
        model = CustomerRequirementAcceptanceCriterion
        fields = [
            "id",
            "requirement_id",
            "code",
            "text",
            "method",
            "method_label",
            "test_case_id",
            "test_case_code",
            "effective_test_case_code",
            "test_case_title",
            "status",
            "verifier_id",
            "verifier_detail",
            "verified_at",
            "sort_order",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_method_label(self, obj):
        return VERIFY_METHOD_LABELS.get(obj.method, obj.method)

    def get_effective_test_case_code(self, obj):
        if obj.test_case_id and obj.test_case and obj.test_case.deleted_at is None:
            return obj.test_case.code
        return obj.test_case_code or ""

    def get_test_case_title(self, obj):
        if obj.test_case_id and obj.test_case and obj.test_case.deleted_at is None:
            return obj.test_case.name
        return ""


class CustomerRequirementAcceptanceCriterionCreateSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=5000)
    method = serializers.CharField(required=False, allow_blank=True, default="internal")
    test_case_id = serializers.UUIDField(required=False, allow_null=True)
    test_case_code = serializers.CharField(
        required=False, allow_blank=True, max_length=50, default=""
    )

    def validate_text(self, value):
        cleaned = (value or "").strip()
        if not cleaned:
            raise serializers.ValidationError("验收标准描述不能为空。")
        return cleaned

    def validate_method(self, value):
        return normalize_verify_method(value)


class CustomerRequirementAcceptanceCriterionUpdateSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=5000, required=False)
    method = serializers.CharField(required=False, allow_blank=True)
    test_case_id = serializers.UUIDField(required=False, allow_null=True)
    test_case_code = serializers.CharField(
        required=False, allow_blank=True, max_length=50
    )
    status = serializers.ChoiceField(
        choices=CustomerRequirementVerifyStatus.choices, required=False
    )

    def validate_text(self, value):
        cleaned = (value or "").strip()
        if not cleaned:
            raise serializers.ValidationError("验收标准描述不能为空。")
        return cleaned

    def validate_method(self, value):
        return normalize_verify_method(value)


class CustomerRequirementLifecycleLogSerializer(BaseSerializer):
    actor_detail = UserLiteSerializer(source="actor", read_only=True)

    class Meta:
        model = CustomerRequirementLifecycleLog
        fields = [
            "id",
            "requirement_id",
            "actor_id",
            "actor_detail",
            "action",
            "tone",
            "verb",
            "field",
            "old_value",
            "new_value",
            "extra",
            "created_at",
        ]
        read_only_fields = fields


class CustomerRequirementLifecycleStageWriteSerializer(serializers.Serializer):
    lifecycle_stage = serializers.ChoiceField(
        choices=CustomerRequirementLifecycleStage.choices,
        allow_null=True,
        required=False,
    )
