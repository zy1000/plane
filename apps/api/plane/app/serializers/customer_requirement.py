"""客户需求的序列化：List / Detail 负责输出，Write 与各动作的 serializer 负责输入校验。

规则（取号、评审、关闭）都在 ``utils/customer_requirement.py``；这里只校验形状、必填和归属。
"""

from dataclasses import replace
import re
from types import SimpleNamespace

from django.db import transaction
from rest_framework import serializers

from plane.app.serializers.data_dictionary import DataDictionaryItemLiteSerializer
from plane.app.serializers.requirement import (
    RequirementConfigurationConflict,
    RequirementFieldNodeWriteSerializer,
    validate_requirement_data,
    validate_requirement_leaf_value,
)
from plane.app.serializers.user import UserLiteSerializer
from plane.db.models import (
    CustomerRequirement,
    CustomerRequirementActivity,
    CustomerRequirementField,
    CustomerRequirementModule,
    CustomerRequirementReview,
    CustomerRequirementReviewDecision,
    CustomerRequirementReviewer,
    CustomerRequirementSchemaConfig,
    CustomerRequirementStatus,
    DataDictionaryItem,
    ProjectMember,
    RequirementFieldType,
    User,
)
from plane.db.models.requirement import RequirementApprovalType
from plane.utils.customer_requirement import expand_module_subtree_ids
from plane.utils.customer_requirement_schema import (
    CUSTOMER_ORDERABLE_BUILTIN_COLUMNS,
    ensure_customer_requirement_schema_config,
    get_customer_requirement_field_specs,
    sync_customer_requirement_fields,
)
from plane.utils.data_dictionary import CUSTOMER_REQUIREMENT_DICTIONARY_FIELD_KEYS
from plane.utils.html_processor import strip_tags
from plane.utils.requirement import _is_empty_requirement_value

from .base import BaseSerializer


#: 没有文字也算有内容的节点，与前端 isRichTextValueEmpty 的 NON_TEXT_TAGS 同一份：
#: 编辑器把上传的图片序列化成 <image-component>，不是 <img>
NON_TEXT_TAG_PATTERN = re.compile(r"<(img|image-component|table|hr|pre|mention-component)\b", re.IGNORECASE)


def is_html_blank(value):
    """富文本是不是空的：没有文字、也没有图片 / 表格这类非文字内容。"""
    value = value or ""
    return not strip_tags(value).strip() and not NON_TEXT_TAG_PATTERN.search(value)


# --- 输出 -------------------------------------------------------------------


class CustomerRequirementReviewerSerializer(BaseSerializer):
    reviewer_detail = UserLiteSerializer(source="reviewer", read_only=True)

    class Meta:
        model = CustomerRequirementReviewer
        fields = ["id", "reviewer", "reviewer_detail", "decision", "comment", "decided_at"]
        read_only_fields = fields


class CustomerRequirementReviewSerializer(BaseSerializer):
    """一轮评审及其评审人。视图要 prefetch ``reviewers__reviewer``。"""

    reviewers = CustomerRequirementReviewerSerializer(many=True, read_only=True)
    submitted_by_detail = UserLiteSerializer(source="submitted_by", read_only=True)

    class Meta:
        model = CustomerRequirementReview
        fields = [
            "id",
            "round",
            "approval_type",
            "required_count",
            "status",
            "submitted_by",
            "submitted_by_detail",
            "submitted_at",
            "concluded_at",
            "reviewers",
        ]
        read_only_fields = fields


class CustomerRequirementListSerializer(BaseSerializer):
    """列表行：带描述、验收标准与自定义字段 data 以支持表格列显隐及逐格行内编辑。视图已 select_related / prefetch。"""

    module_id = serializers.UUIDField(read_only=True)
    owner_id = serializers.UUIDField(read_only=True)
    owner_detail = UserLiteSerializer(source="owner", read_only=True)
    source_id = serializers.UUIDField(read_only=True)
    source_detail = DataDictionaryItemLiteSerializer(source="source", read_only=True)
    requirement_type_id = serializers.UUIDField(read_only=True)
    requirement_type_detail = DataDictionaryItemLiteSerializer(source="requirement_type", read_only=True)
    priority_id = serializers.UUIDField(read_only=True)
    priority_detail = DataDictionaryItemLiteSerializer(source="priority", read_only=True)
    close_reason_id = serializers.UUIDField(read_only=True)
    close_reason_detail = DataDictionaryItemLiteSerializer(source="close_reason", read_only=True)
    # 评审人 = 当前这一轮提交时选的人；草稿（没提交 / 已撤回 / 通过后又改了内容）时为空
    reviewer_ids = serializers.SerializerMethodField()
    # 当前这一轮是谁提交的：只有提交人能撤回
    review_submitted_by = serializers.SerializerMethodField()

    class Meta:
        model = CustomerRequirement
        fields = [
            "id",
            "workspace",
            "project",
            "code",
            "title",
            "description_html",
            "acceptance_criteria_html",
            "data",
            "module_id",
            "owner_id",
            "owner_detail",
            "source_id",
            "source_detail",
            "requirement_type_id",
            "requirement_type_detail",
            "priority_id",
            "priority_detail",
            "status",
            "close_reason_id",
            "close_reason_detail",
            "close_reason_note",
            "closed_at",
            "review_status",
            "reviewer_ids",
            "review_submitted_by",
            "reviewed_at",
            "created_by",
            "updated_by",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def to_representation(self, instance):
        from plane.utils.attachment_field import enrich_requirement_data_attachments

        data = super().to_representation(instance)
        custom_data = data.get("data")
        if isinstance(custom_data, dict) and custom_data:
            data["data"] = enrich_requirement_data_attachments(
                custom_data,
                request=self.context.get("request"),
                assets_by_id=self.context.get("assets_by_id"),
                zone_restricted=self.context.get("zone_restricted"),
            )
        return data

    def get_reviewer_ids(self, obj):
        review = obj.current_review
        if review is None:
            return []
        return [str(row.reviewer_id) for row in review.reviewers.all()]

    def get_review_submitted_by(self, obj):
        review = obj.current_review
        return str(review.submitted_by_id) if review is not None and review.submitted_by_id else None


class CustomerRequirementDetailSerializer(CustomerRequirementListSerializer):
    current_review = CustomerRequirementReviewSerializer(read_only=True)

    class Meta(CustomerRequirementListSerializer.Meta):
        fields = CustomerRequirementListSerializer.Meta.fields + [
            "current_review",
        ]
        read_only_fields = fields


class CustomerRequirementActivitySerializer(BaseSerializer):
    actor_detail = UserLiteSerializer(source="actor", read_only=True)

    class Meta:
        model = CustomerRequirementActivity
        fields = [
            "id",
            "requirement",
            "actor",
            "actor_detail",
            "verb",
            "field",
            "old_value",
            "new_value",
            "comment",
            "extra",
            "created_at",
        ]
        read_only_fields = fields


# --- 输入 -------------------------------------------------------------------


def _assert_project_member(project_id, user):
    """人员得是本项目的在职成员，否则负责人 / 评审人就能指给项目外的人。"""
    if not ProjectMember.objects.filter(project_id=project_id, member=user, is_active=True).exists():
        raise serializers.ValidationError("CUSTOMER_REQUIREMENT_MEMBER_NOT_IN_PROJECT")
    return user


def _dictionary_item_field(required=False):
    return serializers.PrimaryKeyRelatedField(
        queryset=DataDictionaryItem.objects.select_related("dictionary"),
        required=required,
        allow_null=not required,
    )


def _assert_dictionary_item(item, field, workspace_id):
    """字典值必须来自本工作区、且是这个字段对应的那本系统字典。"""
    if item is None:
        return item
    key = CUSTOMER_REQUIREMENT_DICTIONARY_FIELD_KEYS[field]
    if str(item.workspace_id) != str(workspace_id) or item.dictionary.key != key:
        raise serializers.ValidationError("CUSTOMER_REQUIREMENT_DICTIONARY_ITEM_INVALID")
    return item


class CustomerRequirementWriteSerializer(serializers.ModelSerializer):
    """新建 / 部分更新共用。状态、评审、关闭原因不从这里改（各有自己的动作接口）。

    context 要带 ``project_id`` / ``workspace_id``。
    """

    title = serializers.CharField(max_length=255)
    description_html = serializers.CharField(trim_whitespace=False)
    acceptance_criteria_html = serializers.CharField(
        required=False, allow_blank=True, allow_null=True, default="", trim_whitespace=False
    )
    module_id = serializers.PrimaryKeyRelatedField(
        source="module", queryset=CustomerRequirementModule.objects.all(), required=False, allow_null=True
    )
    owner_id = serializers.PrimaryKeyRelatedField(
        source="owner", queryset=User.objects.all(), required=False, allow_null=True
    )
    source_id = _dictionary_item_field()
    requirement_type_id = _dictionary_item_field()
    priority_id = _dictionary_item_field()
    data = serializers.DictField(required=False)

    class Meta:
        model = CustomerRequirement
        fields = [
            "title",
            "description_html",
            "acceptance_criteria_html",
            "module_id",
            "owner_id",
            "source_id",
            "requirement_type_id",
            "priority_id",
            "data",
        ]

    def validate_title(self, value):
        if not value or not value.strip():
            raise serializers.ValidationError("CUSTOMER_REQUIREMENT_TITLE_REQUIRED")
        return value.strip()

    def validate_description_html(self, value):
        # 只有空标签也算没填；只贴了图片 / 表格的算填了
        if is_html_blank(value):
            raise serializers.ValidationError("CUSTOMER_REQUIREMENT_DESCRIPTION_REQUIRED")
        return value

    def validate_acceptance_criteria_html(self, value):
        return value or ""

    def validate_module_id(self, value):
        if value is not None and str(value.project_id) != str(self.context["project_id"]):
            raise serializers.ValidationError("CUSTOMER_REQUIREMENT_MODULE_NOT_IN_PROJECT")
        return value

    def validate_owner_id(self, value):
        return value if value is None else _assert_project_member(self.context["project_id"], value)

    def validate_source_id(self, value):
        return _assert_dictionary_item(value, "source", self.context["workspace_id"])

    def validate_requirement_type_id(self, value):
        return _assert_dictionary_item(value, "requirement_type", self.context["workspace_id"])

    def validate_priority_id(self, value):
        return _assert_dictionary_item(value, "priority", self.context["workspace_id"])

    def validate(self, attrs):
        # 声明成 *_id 的字典字段没有 source，落到模型上要换回关系名
        for field in ("source", "requirement_type", "priority"):
            if f"{field}_id" in attrs:
                attrs[field] = attrs.pop(f"{field}_id")

        workspace_id = self.context["workspace_id"]
        owner_stub = SimpleNamespace(workspace_id=workspace_id)
        if self.instance is None:
            specs = get_customer_requirement_field_specs(workspace_id)
            attrs["data"] = validate_requirement_data(
                owner=owner_stub,
                data=attrs.get("data") or {},
                fields=specs,
            )
        elif "data" in attrs:
            raw_incoming = attrs["data"] or {}
            current_data = self.instance.data or {}
            merged_data = {**current_data, **raw_incoming}
            specs = get_customer_requirement_field_specs(workspace_id)
            adjusted_specs = []
            for spec in specs:
                # 存量行逐格行内编辑时：原本就为空且本次未显式触碰的其他必填根字段不阻塞当前列保存
                if (
                    spec.parent_field_id is None
                    and spec.is_required
                    and spec.id not in raw_incoming
                    and _is_empty_requirement_value(current_data.get(spec.id))
                ):
                    adjusted_specs.append(replace(spec, is_required=False))
                else:
                    adjusted_specs.append(spec)
            attrs["data"] = validate_requirement_data(
                owner=owner_stub,
                data=merged_data,
                fields=adjusted_specs,
                current_data=current_data,
            )
        return attrs


class _BulkIdsSerializer(serializers.Serializer):
    ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False, max_length=500)

    def validate_ids(self, value):
        return list(dict.fromkeys(value))


class CustomerRequirementBulkDeleteSerializer(_BulkIdsSerializer):
    pass


class CustomerRequirementBulkModuleSerializer(_BulkIdsSerializer):
    """``module_id`` 为 null = 设成未归类。"""

    module_id = serializers.PrimaryKeyRelatedField(
        source="module", queryset=CustomerRequirementModule.objects.all(), allow_null=True
    )

    def validate_module_id(self, value):
        if value is not None and str(value.project_id) != str(self.context["project_id"]):
            raise serializers.ValidationError("CUSTOMER_REQUIREMENT_MODULE_NOT_IN_PROJECT")
        return value


class CustomerRequirementBulkStatusSerializer(_BulkIdsSerializer):
    """改成已关闭必须带关闭原因；其余状态不收关闭原因。"""

    status = serializers.ChoiceField(choices=CustomerRequirementStatus.choices)
    close_reason_id = _dictionary_item_field()
    close_reason_note = serializers.CharField(required=False, allow_blank=True, default="", max_length=2000)

    def validate(self, attrs):
        close_reason = attrs.pop("close_reason_id", None)
        if attrs["status"] == CustomerRequirementStatus.CLOSED:
            if close_reason is None:
                raise serializers.ValidationError({"close_reason_id": "CUSTOMER_REQUIREMENT_CLOSE_REASON_REQUIRED"})
            _assert_dictionary_item(close_reason, "close_reason", self.context["workspace_id"])
            attrs["close_reason"] = close_reason
        else:
            attrs["close_reason"] = None
            attrs["close_reason_note"] = ""
        return attrs


class CustomerRequirementBulkSubmitReviewSerializer(_BulkIdsSerializer):
    """评审人 + 通过规则，口径同研发需求的 ``RequirementChangeApprovalSpecSerializer``。"""

    approval_type = serializers.ChoiceField(choices=RequirementApprovalType.choices)
    required_count = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    reviewer_ids = serializers.PrimaryKeyRelatedField(
        many=True, queryset=User.objects.all(), required=False, default=list
    )

    def validate_reviewer_ids(self, value):
        users = list({user.id: user for user in value}.values())
        for user in users:
            _assert_project_member(self.context["project_id"], user)
        return users

    def validate(self, attrs):
        approval_type = attrs["approval_type"]
        required_count = attrs.get("required_count")
        reviewers = attrs["reviewer_ids"]
        if approval_type == RequirementApprovalType.NONE:
            if reviewers:
                raise serializers.ValidationError({"reviewer_ids": "CUSTOMER_REQUIREMENT_REVIEWERS_NOT_ALLOWED"})
        elif not reviewers:
            raise serializers.ValidationError({"reviewer_ids": "CUSTOMER_REQUIREMENT_REVIEWERS_REQUIRED"})
        if approval_type == RequirementApprovalType.N_OF_M:
            if required_count is None:
                raise serializers.ValidationError({"required_count": "CUSTOMER_REQUIREMENT_REQUIRED_COUNT_REQUIRED"})
            if required_count > len(reviewers):
                raise serializers.ValidationError({"required_count": "CUSTOMER_REQUIREMENT_REQUIRED_COUNT_TOO_LARGE"})
        else:
            attrs["required_count"] = None
        return attrs


class CustomerRequirementReviewDecisionSerializer(serializers.Serializer):
    """评审结论。不通过必须写评审意见。

    ``review_id`` 是评审人打开页面时看到的那一轮：提交人可能已经撤回、改了内容又提了新一轮，
    旧页面上的结论不能算到新一轮头上（规则里在行锁内比对）。
    """

    review_id = serializers.UUIDField()
    decision = serializers.ChoiceField(
        choices=[CustomerRequirementReviewDecision.APPROVED, CustomerRequirementReviewDecision.REJECTED]
    )
    comment = serializers.CharField(required=False, allow_blank=True, default="", max_length=2000)

    def validate(self, attrs):
        attrs["comment"] = (attrs.get("comment") or "").strip()
        if attrs["decision"] == CustomerRequirementReviewDecision.REJECTED and not attrs["comment"]:
            raise serializers.ValidationError({"comment": "CUSTOMER_REQUIREMENT_REVIEW_COMMENT_REQUIRED"})
        return attrs


# --- 模块 -------------------------------------------------------------------


class CustomerRequirementModuleSerializer(serializers.ModelSerializer):
    """模块的平铺输出（创建 / 更新 / 移动的响应）。树形读取走 ``build_module_tree_payload``。"""

    class Meta:
        model = CustomerRequirementModule
        fields = ["id", "name", "parent", "sort_order", "created_at", "updated_at"]
        read_only_fields = fields


class CustomerRequirementModuleWriteSerializer(serializers.ModelSerializer):
    """模块的创建 / 重命名 / 换父。项目由视图注入 save()；同级重名由 DB 条件唯一约束兜底。"""

    class Meta:
        model = CustomerRequirementModule
        fields = ["name", "parent", "sort_order"]

    def validate_name(self, value):
        value = (value or "").strip()
        if not value:
            raise serializers.ValidationError("模块名称不能为空。")
        return value

    def validate_parent(self, value):
        if value is None:
            return value
        if str(value.project_id) != str(self.context["project_id"]):
            raise serializers.ValidationError("父模块必须属于同一个项目。")
        # 换父防环：新父不能落在自己（含自身）的子树里
        if self.instance is not None and str(value.id) in set(expand_module_subtree_ids(self.instance.id)):
            raise serializers.ValidationError("父模块不能是自身或自己的子模块。")
        return value


class CustomerRequirementModuleMoveSerializer(serializers.Serializer):
    """拖拽移动模块：改父级，并按锚点插到同级的前 / 后（无锚点追加到末尾）。

    校验通过后 validated_data 里是模型实例：module / target_parent / anchor。
    """

    module_id = serializers.UUIDField()
    target_parent_id = serializers.UUIDField(required=False, allow_null=True)
    anchor_id = serializers.UUIDField(required=False, allow_null=True)
    placement = serializers.ChoiceField(choices=["before", "after"], required=False, default="after")

    def _get_module(self, module_id, error):
        module = CustomerRequirementModule.objects.filter(
            id=module_id, project_id=self.context["project_id"]
        ).first()
        if module is None:
            raise serializers.ValidationError({"error": error})
        return module

    def validate(self, attrs):
        module = self._get_module(attrs["module_id"], "模块不存在。")
        target_parent = None
        if attrs.get("target_parent_id"):
            target_parent = self._get_module(attrs["target_parent_id"], "目标模块不存在。")
            if str(target_parent.id) in set(expand_module_subtree_ids(module.id)):
                raise serializers.ValidationError({"error": "不能移动到自身或自己的子模块下。"})
        anchor = None
        if attrs.get("anchor_id"):
            anchor = self._get_module(attrs["anchor_id"], "参照模块不存在。")
            if anchor.id == module.id or anchor.parent_id != (target_parent.id if target_parent else None):
                raise serializers.ValidationError({"error": "参照模块必须与目标位置同级。"})
        attrs.update(module=module, target_parent=target_parent, anchor=anchor)
        return attrs


# --- 全局客户需求字段配置（模板中心） -----------------------------------------


class CustomerRequirementBuiltinFieldLayoutWriteSerializer(serializers.Serializer):
    key = serializers.ChoiceField(choices=CUSTOMER_ORDERABLE_BUILTIN_COLUMNS)
    show_in_library = serializers.BooleanField(required=False, default=True)
    position = serializers.IntegerField(min_value=0)


class CustomerRequirementConfigurationWriteSerializer(serializers.Serializer):
    """工作区级客户需求自定义字段与内置列混排顺序保存入口。"""

    expected_updated_at = serializers.DateTimeField(required=False, allow_null=True)
    fields = RequirementFieldNodeWriteSerializer(many=True)
    builtin_fields = CustomerRequirementBuiltinFieldLayoutWriteSerializer(many=True, required=False)
    confirm_data_loss = serializers.BooleanField(required=False, default=False)

    def to_internal_value(self, data):
        # 客户需求没有标准需求库概念：在进 RequirementFieldNodeWriteSerializer 前统一把
        # show_in_library 规范为 True，解除研发需求「未纳入标准库不能设必填」的约束。
        if isinstance(data, dict) and isinstance(data.get("fields"), list):
            normalized_fields = []
            for root in data["fields"]:
                if not isinstance(root, dict):
                    normalized_fields.append(root)
                    continue
                next_root = {**root, "show_in_library": True}
                if isinstance(root.get("children"), list):
                    next_root["children"] = [
                        {**child, "show_in_library": True} if isinstance(child, dict) else child
                        for child in root["children"]
                    ]
                normalized_fields.append(next_root)
            data = {**data, "fields": normalized_fields}
        return super().to_internal_value(data)

    def validate(self, attrs):
        builtin_fields = attrs.get("builtin_fields")
        if builtin_fields is None:
            return attrs

        keys = [entry["key"] for entry in builtin_fields]
        if len(keys) != len(set(keys)) or set(keys) != set(CUSTOMER_ORDERABLE_BUILTIN_COLUMNS):
            raise serializers.ValidationError(
                {"builtin_fields": "必须完整且不重复地提交全部可排序内置字段。"}
            )
        positions = [entry["position"] for entry in builtin_fields]
        total = len(builtin_fields) + len(attrs["fields"])
        if len(positions) != len(set(positions)) or any(position >= total for position in positions):
            raise serializers.ValidationError(
                {"builtin_fields": "内置字段位置必须是混排列表中的唯一有效下标。"}
            )
        return attrs

    def validate_fields(self, value):
        workspace = self.context["workspace"]
        names = [item["name"].casefold() for item in value]
        if len(names) != len(set(names)):
            raise serializers.ValidationError("根字段名称不能重复。")

        existing_ids = set(
            CustomerRequirementField.objects.filter(workspace=workspace).values_list("id", flat=True)
        )
        submitted_ids = []
        for root in value:
            if root.get("id"):
                submitted_ids.append(root["id"])
            for child in root.get("children") or []:
                if child.get("id"):
                    submitted_ids.append(child["id"])
        if len(submitted_ids) != len(set(submitted_ids)):
            raise serializers.ValidationError("同一个字段 ID 不能重复提交。")
        invalid_ids = set(submitted_ids).difference(existing_ids)
        if invalid_ids:
            raise serializers.ValidationError("存在不属于当前工作区客户需求配置的字段 ID。")

        owner_stub = SimpleNamespace(workspace_id=workspace.id)
        for root in value:
            if root["field_type"] != RequirementFieldType.FORM:
                root["default_value"] = validate_requirement_leaf_value(
                    owner=owner_stub,
                    field=root,
                    value=root.get("default_value"),
                    enforce_required=False,
                )
            for child in root.get("children") or []:
                child["default_value"] = validate_requirement_leaf_value(
                    owner=owner_stub,
                    field=child,
                    value=child.get("default_value"),
                    enforce_required=False,
                )
        return value

    @transaction.atomic
    def save(self, **kwargs):
        workspace = self.context["workspace"]
        ensure_customer_requirement_schema_config(workspace)
        config_obj = (
            CustomerRequirementSchemaConfig.objects.select_for_update()
            .filter(workspace=workspace)
            .first()
        )
        expected = self.validated_data.get("expected_updated_at")
        if expected is not None and config_obj.updated_at != expected:
            raise RequirementConfigurationConflict

        request = self.context.get("request")
        created_field_ids = sync_customer_requirement_fields(
            config_obj=config_obj,
            field_payloads=self.validated_data["fields"],
            builtin_layout=self.validated_data.get("builtin_fields"),
            actor=getattr(request, "user", None),
            confirm_data_loss=self.validated_data["confirm_data_loss"],
        )
        config_obj.refresh_from_db()
        return config_obj, created_field_ids
