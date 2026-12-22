"""需求澄清（Q&A）请求/响应序列化器。"""

from rest_framework import serializers

from plane.app.serializers.base import BaseSerializer
from plane.app.serializers.customer_requirement import is_html_blank
from plane.app.serializers.data_dictionary import DataDictionaryItemLiteSerializer
from plane.app.serializers.user import UserLiteSerializer
from plane.db.models import (
    CustomerRequirement,
    DataDictionaryItem,
    Requirement,
    RequirementClarification,
    RequirementClarificationActivity,
    RequirementClarificationStatus,
    User,
    WorkspaceMember,
)
from plane.utils.content_validator import validate_html_content
from plane.utils.network_zone import can_download_asset
from plane.utils.requirement_clarification_link import requirement_display_code


def _serialize_asset(asset, request=None):
    attributes = asset.attributes or {}
    return {
        "id": str(asset.id),
        "name": attributes.get("name") or asset.filename or "",
        "size": int(asset.size or 0),
        "type": attributes.get("type") or "",
        "is_uploaded": bool(asset.is_uploaded),
        "can_download": can_download_asset(request, asset) if request is not None else True,
        "created_at": asset.created_at,
        "created_by_id": str(asset.created_by_id) if asset.created_by_id else None,
        "created_by_detail": UserLiteSerializer(asset.created_by).data if asset.created_by_id else None,
    }


class RequirementClarificationActivitySerializer(BaseSerializer):
    actor_detail = UserLiteSerializer(source="actor", read_only=True)

    class Meta:
        model = RequirementClarificationActivity
        fields = [
            "id",
            "verb",
            "field",
            "old_value",
            "new_value",
            "batch_key",
            "extra",
            "actor",
            "actor_detail",
            "created_at",
        ]
        read_only_fields = fields


class RequirementClarificationListSerializer(BaseSerializer):
    scope_type = serializers.SerializerMethodField()
    project_id = serializers.UUIDField(read_only=True)
    product_id = serializers.UUIDField(read_only=True)
    project_name = serializers.SerializerMethodField()
    product_name = serializers.SerializerMethodField()
    proposer_id = serializers.UUIDField(read_only=True)
    proposer_detail = UserLiteSerializer(source="proposer", read_only=True)
    assignee_id = serializers.UUIDField(read_only=True)
    assignee_detail = UserLiteSerializer(source="assignee", read_only=True)
    product_category_ids = serializers.SerializerMethodField()
    product_categories_detail = serializers.SerializerMethodField()
    dev_requirements = serializers.SerializerMethodField()
    customer_requirements = serializers.SerializerMethodField()
    attachment_count = serializers.SerializerMethodField()

    class Meta:
        model = RequirementClarification
        fields = [
            "id",
            "code",
            "scope_type",
            "project_id",
            "product_id",
            "project_name",
            "product_name",
            "open_date",
            "proposer_id",
            "proposer_detail",
            "assignee_id",
            "assignee_detail",
            "status",
            "close_date",
            "ref_doc",
            "original_requirement_stripped",
            "question_stripped",
            "answer_stripped",
            "remark",
            "product_category_ids",
            "product_categories_detail",
            "dev_requirements",
            "customer_requirements",
            "attachment_count",
            "created_by",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_scope_type(self, obj):
        return obj.scope_type

    def get_project_name(self, obj):
        return obj.project.name if obj.project_id else None

    def get_product_name(self, obj):
        return obj.product.name if obj.product_id else None

    def get_product_category_ids(self, obj):
        return [str(link.category_item_id) for link in obj.category_links.all()]

    def get_product_categories_detail(self, obj):
        items = [link.category_item for link in obj.category_links.all() if link.category_item_id]
        return DataDictionaryItemLiteSerializer(items, many=True).data

    def get_dev_requirements(self, obj):
        rows = []
        for link in obj.dev_requirement_links.all():
            req = link.requirement
            if req is None or req.deleted_at is not None:
                continue
            rows.append(
                {
                    "id": str(req.id),
                    "display_id": requirement_display_code(req),
                    "title": req.title,
                    "status": req.status,
                    "product_id": str(req.product_id) if req.product_id else None,
                    "product_name": req.product.name if req.product_id else None,
                }
            )
        return rows

    def get_customer_requirements(self, obj):
        visible_project_ids = self.context.get("visible_project_ids")
        rows = []
        for link in obj.customer_requirement_links.all():
            cr = link.customer_requirement
            if cr is None or cr.deleted_at is not None:
                continue
            if visible_project_ids is not None and cr.project_id not in visible_project_ids:
                continue
            code = requirement_display_code(cr)
            rows.append(
                {
                    "id": str(cr.id),
                    "code": code,
                    "display_id": code,
                    "title": cr.title,
                    "status": cr.status,
                    "project_id": str(cr.project_id),
                }
            )
        return rows

    def get_attachment_count(self, obj):
        uploaded = getattr(obj, "uploaded_assets", None)
        if uploaded is not None:
            return len(uploaded)
        return obj.assets.filter(is_uploaded=True, is_deleted=False).count()


class RequirementClarificationDetailSerializer(RequirementClarificationListSerializer):
    attachments = serializers.SerializerMethodField()
    activities = serializers.SerializerMethodField()

    class Meta(RequirementClarificationListSerializer.Meta):
        fields = [
            *RequirementClarificationListSerializer.Meta.fields,
            "original_requirement_html",
            "question_html",
            "answer_html",
            "attachments",
            "activities",
        ]
        read_only_fields = fields

    def get_attachments(self, obj):
        request = self.context.get("request")
        uploaded = getattr(obj, "uploaded_assets", None)
        assets = uploaded if uploaded is not None else obj.assets.filter(is_uploaded=True, is_deleted=False).order_by("created_at")
        return [_serialize_asset(asset, request=request) for asset in assets]

    def get_activities(self, obj):
        acts = obj.activities.all()
        return RequirementClarificationActivitySerializer(acts, many=True).data


class RequirementClarificationWriteSerializer(serializers.Serializer):
    open_date = serializers.DateField(required=False)
    proposer_id = serializers.UUIDField(required=False)
    assignee_id = serializers.UUIDField(required=False)
    status = serializers.ChoiceField(choices=RequirementClarificationStatus.choices, required=False)
    close_date = serializers.DateField(required=False, allow_null=True)
    ref_doc = serializers.CharField(max_length=500, required=False, allow_blank=True, allow_null=True)
    original_requirement_html = serializers.CharField(required=False, allow_blank=True)
    question_html = serializers.CharField(required=False, allow_blank=True)
    answer_html = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    remark = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    product_category_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_empty=True
    )
    dev_requirement_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_empty=True
    )
    customer_requirement_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_empty=True
    )

    def _validate_html_field(self, value, label, *, required_non_blank):
        cleaned = value or ""
        if required_non_blank and is_html_blank(cleaned):
            raise serializers.ValidationError(f"{label}不能为空。")
        if cleaned:
            ok, err_msg, clean_html = validate_html_content(cleaned)
            if not ok:
                raise serializers.ValidationError(err_msg or f"{label}内容格式不合法。")
            return clean_html or ""
        return ""

    def validate(self, attrs):
        is_create = not self.context.get("is_update", False)
        workspace = self.context["workspace"]
        project = self.context.get("project")
        product = self.context.get("product")

        # 必填检查
        if is_create:
            if "original_requirement_html" not in attrs:
                raise serializers.ValidationError({"original_requirement_html": "原始需求不能为空。"})
            if "question_html" not in attrs:
                raise serializers.ValidationError({"question_html": "问题不能为空。"})
            if "assignee_id" not in attrs:
                raise serializers.ValidationError({"assignee_id": "请选择负责人。"})

        if "original_requirement_html" in attrs:
            attrs["original_requirement_html"] = self._validate_html_field(
                attrs["original_requirement_html"], "原始需求", required_non_blank=True
            )
        if "question_html" in attrs:
            attrs["question_html"] = self._validate_html_field(
                attrs["question_html"], "问题", required_non_blank=True
            )
        if "answer_html" in attrs:
            attrs["answer_html"] = self._validate_html_field(
                attrs["answer_html"], "回复", required_non_blank=False
            )

        # 人员必须是工作区活跃成员
        member_ids_to_check = {}
        if "proposer_id" in attrs:
            member_ids_to_check["proposer"] = attrs.pop("proposer_id")
        if "assignee_id" in attrs:
            member_ids_to_check["assignee"] = attrs.pop("assignee_id")

        if member_ids_to_check:
            valid_member_ids = set(
                WorkspaceMember.objects.filter(
                    workspace=workspace,
                    is_active=True,
                    member_id__in=list(member_ids_to_check.values()),
                ).values_list("member_id", flat=True)
            )
            users_by_id = {
                u.id: u for u in User.objects.filter(id__in=list(valid_member_ids))
            }
            for target_key, uid in member_ids_to_check.items():
                if uid not in users_by_id:
                    label = "提出人" if target_key == "proposer" else "负责人"
                    raise serializers.ValidationError({f"{target_key}_id": f"{label}必须是当前工作区活跃成员。"})
                attrs[target_key] = users_by_id[uid]

        # 产品类别字典多选校验
        if "product_category_ids" in attrs:
            cat_ids = list(dict.fromkeys(attrs.pop("product_category_ids") or []))
            if cat_ids:
                items = list(
                    DataDictionaryItem.objects.filter(
                        id__in=cat_ids,
                        workspace=workspace,
                        dictionary__key="product_category",
                    )
                )
                if len(items) != len(cat_ids):
                    raise serializers.ValidationError({"product_category_ids": "包含无效的产品类别字典值。"})
                by_id = {item.id: item for item in items}
                attrs["product_categories"] = [by_id[cid] for cid in cat_ids]
            else:
                attrs["product_categories"] = []

        # 新建时可携带的关联需求（严格限定当前作用域且排除标准库条目）
        if "dev_requirement_ids" in attrs:
            req_ids = list(dict.fromkeys(attrs.pop("dev_requirement_ids") or []))
            if req_ids:
                req_qs = Requirement.objects.filter(
                    id__in=req_ids,
                    workspace=workspace,
                    deleted_at__isnull=True,
                    product__isnull=False,
                ).select_related("product", "origin_product")
                if product is not None:
                    req_qs = req_qs.filter(product=product)
                elif project is not None:
                    req_qs = req_qs.filter(
                        requirement_projects__project=project,
                        requirement_projects__deleted_at__isnull=True,
                    ).distinct()
                reqs = list(req_qs)
                if len(reqs) != len(req_ids):
                    raise serializers.ValidationError({"dev_requirement_ids": "包含无效或不在当前范围内的研发需求。"})
                attrs["dev_requirements"] = reqs
            else:
                attrs["dev_requirements"] = []

        if "customer_requirement_ids" in attrs:
            cr_ids = list(dict.fromkeys(attrs.pop("customer_requirement_ids") or []))
            if cr_ids:
                if project is None:
                    raise serializers.ValidationError({"customer_requirement_ids": "产品侧不支持直接关联客户需求。"})
                crs = list(
                    Requirement.objects.filter(
                        id__in=cr_ids,
                        workspace=workspace,
                        project=project,
                        deleted_at__isnull=True,
                    ).select_related("project")
                )
                if len(crs) != len(cr_ids):
                    raise serializers.ValidationError({"customer_requirement_ids": "包含无效的客户需求。"})
                attrs["customer_requirements"] = crs
            else:
                attrs["customer_requirements"] = []

        return attrs


class RequirementClarificationBulkStatusSerializer(serializers.Serializer):
    clarification_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False)
    status = serializers.ChoiceField(choices=RequirementClarificationStatus.choices)


class RequirementClarificationBulkAssigneeSerializer(serializers.Serializer):
    clarification_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False)
    assignee_id = serializers.UUIDField()


class RequirementClarificationBulkDeleteSerializer(serializers.Serializer):
    clarification_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False)
