# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import base64
from rest_framework import serializers

from .base import BaseSerializer
from .user import UserLiteSerializer
from plane.db.models import (
    FileAsset,
    Label,
    Page,
    PageLabel,
    PageVersion,
    Project,
    ProjectPage,
)
from plane.utils.content_validator import (
    validate_binary_data,
    validate_html_content,
)
from plane.utils.network_zone import asset_restricted


class PageSerializer(BaseSerializer):
    is_favorite = serializers.BooleanField(read_only=True)
    owned_by_detail = UserLiteSerializer(source="owned_by", read_only=True)
    parent_name = serializers.SerializerMethodField()
    labels = serializers.ListField(
        child=serializers.PrimaryKeyRelatedField(queryset=Label.objects.all()),
        write_only=True,
        required=False,
    )
    label_ids = serializers.ListField(child=serializers.UUIDField(), read_only=True)
    project_ids = serializers.ListField(child=serializers.UUIDField(), read_only=True)

    class Meta:
        model = Page
        fields = [
            "id",
            "name",
            "owned_by",
            "owned_by_detail",
            "access",
            "color",
            "labels",
            "parent",
            "parent_name",
            "is_folder",
            "sort_order",
            "is_favorite",
            "is_locked",
            "archived_at",
            "workspace",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
            "view_props",
            "logo_props",
            "label_ids",
            "project_ids",
        ]
        read_only_fields = [
            "workspace",
            "owned_by",
            "is_locked",
            "archived_at",
            "label_ids",
            "project_ids",
        ]

    def get_parent_name(self, obj):
        if getattr(obj, "parent_id", None) and getattr(obj, "parent", None):
            return obj.parent.name
        return None

    def validate_access(self, value):
        if value not in (Page.PUBLIC_ACCESS, Page.PRIVATE_ACCESS):
            raise serializers.ValidationError("无效的可见范围取值")
        return value

    def validate_labels(self, labels):
        if not labels:
            return labels
        project_id = self.context.get("project_id")
        if project_id:
            valid_count = Label.objects.filter(
                id__in=[lb.id for lb in labels],
                project_id=project_id,
            ).count()
            if valid_count != len(set(lb.id for lb in labels)):
                raise serializers.ValidationError("标签必须属于当前项目")
        return labels

    def create(self, validated_data):
        labels = validated_data.pop("labels", None)
        project_id = self.context["project_id"]
        owned_by_id = self.context["owned_by_id"]
        is_folder = bool(validated_data.get("is_folder", False))

        if is_folder:
            description_json = {}
            description_binary = None
            description_html = ""
        else:
            description_json = self.context.get("description_json") or {}
            description_binary = self.context.get("description_binary")
            raw_html = self.context.get("description_html", "<p></p>")
            if raw_html:
                is_valid, err_msg, clean_html = validate_html_content(raw_html)
                if not is_valid:
                    raise serializers.ValidationError({"description_html": err_msg})
                description_html = clean_html if clean_html is not None else raw_html
            else:
                description_html = "<p></p>"

            if isinstance(description_binary, str) and description_binary:
                try:
                    decoded = base64.b64decode(description_binary)
                except Exception:
                    raise serializers.ValidationError({"description_binary": "无效的二进制编码"})
                ok, err = validate_binary_data(decoded)
                if not ok:
                    raise serializers.ValidationError({"description_binary": err})
                description_binary = decoded

        project = Project.objects.get(pk=project_id)

        page = Page.objects.create(
            **validated_data,
            description_json=description_json,
            description_binary=description_binary,
            description_html=description_html,
            owned_by_id=owned_by_id,
            workspace_id=project.workspace_id,
        )

        ProjectPage.objects.create(
            workspace_id=page.workspace_id,
            project_id=project_id,
            page_id=page.id,
            created_by_id=page.created_by_id,
            updated_by_id=page.updated_by_id,
        )

        if labels is not None:
            PageLabel.objects.bulk_create(
                [
                    PageLabel(
                        label=label,
                        page=page,
                        workspace_id=page.workspace_id,
                        created_by_id=page.created_by_id,
                        updated_by_id=page.updated_by_id,
                    )
                    for label in labels
                ],
                batch_size=10,
            )
        return page

    def update(self, instance, validated_data):
        # 状态型与节点类型字段必须走专用端点，不允许通过通用 PATCH 绕过校验
        validated_data.pop("access", None)
        validated_data.pop("is_locked", None)
        validated_data.pop("archived_at", None)
        validated_data.pop("is_folder", None)

        labels = validated_data.pop("labels", None)
        if labels is not None:
            PageLabel.objects.filter(page=instance).delete()
            PageLabel.objects.bulk_create(
                [
                    PageLabel(
                        label=label,
                        page=instance,
                        workspace_id=instance.workspace_id,
                        created_by_id=instance.created_by_id,
                        updated_by_id=instance.updated_by_id,
                    )
                    for label in labels
                ],
                batch_size=10,
            )

        if "description_html" in validated_data:
            if instance.is_folder:
                validated_data.pop("description_html", None)
            else:
                raw_html = validated_data.get("description_html")
                if raw_html:
                    ok, err_msg, clean_html = validate_html_content(raw_html)
                    if not ok:
                        raise serializers.ValidationError({"description_html": err_msg})
                    validated_data["description_html"] = (
                        clean_html if clean_html is not None else raw_html
                    )

        return super().update(instance, validated_data)


class PageDetailSerializer(PageSerializer):
    description_html = serializers.CharField(required=False, allow_blank=True)

    class Meta(PageSerializer.Meta):
        fields = PageSerializer.Meta.fields + ["description_html"]


class PageMoveSerializer(serializers.Serializer):
    parent = serializers.UUIDField(required=False, allow_null=True)
    sort_order = serializers.FloatField(required=False)


class PageAttachmentSerializer(BaseSerializer):
    name = serializers.SerializerMethodField()
    mime_type = serializers.SerializerMethodField()
    asset_url = serializers.ReadOnlyField()
    created_by_detail = UserLiteSerializer(source="created_by", read_only=True)
    is_restricted = serializers.SerializerMethodField()

    class Meta:
        model = FileAsset
        fields = [
            "id",
            "name",
            "size",
            "mime_type",
            "asset_url",
            "is_restricted",
            "created_at",
            "created_by",
            "created_by_detail",
        ]

    def get_name(self, obj):
        return (obj.attributes or {}).get("name") or obj.filename or "file"

    def get_mime_type(self, obj):
        return (obj.attributes or {}).get("type") or "application/octet-stream"

    def get_is_restricted(self, obj):
        request = self.context.get("request")
        if request is None:
            return False
        return bool(asset_restricted(request, obj))


def _count_plain_chars(text: str | None) -> int:
    if not text:
        return 0
    return len("".join(text.split()))


class PageVersionSerializer(BaseSerializer):
    owned_by_detail = UserLiteSerializer(source="owned_by", read_only=True)
    word_count = serializers.SerializerMethodField()

    class Meta:
        model = PageVersion
        fields = [
            "id",
            "workspace",
            "page",
            "last_saved_at",
            "is_named",
            "version_name",
            "version_note",
            "word_count",
            "owned_by",
            "owned_by_detail",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
        ]
        read_only_fields = ["workspace", "page"]

    def get_word_count(self, obj):
        return _count_plain_chars(getattr(obj, "description_stripped", None))


class PageVersionDetailSerializer(BaseSerializer):
    owned_by_detail = UserLiteSerializer(source="owned_by", read_only=True)
    word_count = serializers.SerializerMethodField()
    previous_version = serializers.SerializerMethodField()

    class Meta:
        model = PageVersion
        fields = [
            "id",
            "workspace",
            "page",
            "last_saved_at",
            "is_named",
            "version_name",
            "version_note",
            "word_count",
            "description_html",
            "description_json",
            "previous_version",
            "owned_by",
            "owned_by_detail",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
        ]
        read_only_fields = ["workspace", "page"]

    def get_word_count(self, obj):
        return _count_plain_chars(getattr(obj, "description_stripped", None))

    def get_previous_version(self, obj):
        prev = self.context.get("previous_version")
        if prev is None:
            return None
        return {
            "id": str(prev.id),
            "is_named": bool(prev.is_named),
            "version_name": prev.version_name or "",
            "last_saved_at": prev.last_saved_at.isoformat() if prev.last_saved_at else None,
            "owned_by": str(prev.owned_by_id) if prev.owned_by_id else None,
            "owned_by_detail": UserLiteSerializer(prev.owned_by).data if prev.owned_by else None,
            "description_html": prev.description_html or "<p></p>",
        }


class PageBinaryUpdateSerializer(serializers.Serializer):
    """Serializer for updating page binary description with validation"""

    description_binary = serializers.CharField(required=False, allow_blank=True)
    description_html = serializers.CharField(required=False, allow_blank=True)
    description_json = serializers.JSONField(required=False, allow_null=True)

    def validate_description_binary(self, value):
        if not value:
            return value

        try:
            binary_data = base64.b64decode(value)
            is_valid, error_message = validate_binary_data(binary_data)
            if not is_valid:
                raise serializers.ValidationError(f"Invalid binary data: {error_message}")
            return binary_data
        except Exception as e:
            if isinstance(e, serializers.ValidationError):
                raise
            raise serializers.ValidationError("Failed to decode base64 data")

    def validate_description_html(self, value):
        if not value:
            return value

        is_valid, error_message, sanitized_html = validate_html_content(value)
        if not is_valid:
            raise serializers.ValidationError(error_message)

        return sanitized_html if sanitized_html is not None else value

    def update(self, instance, validated_data):
        update_fields = ["updated_at"]
        updated_by = validated_data.get("updated_by")
        if updated_by is not None:
            instance.updated_by = updated_by
            update_fields.append("updated_by")

        if "description_binary" in validated_data:
            instance.description_binary = validated_data.get("description_binary")
            update_fields.append("description_binary")

        if "description_html" in validated_data:
            instance.description_html = validated_data.get("description_html")
            update_fields.append("description_html")

        if "description_json" in validated_data:
            instance.description_json = validated_data.get("description_json")
            update_fields.append("description_json")

        instance.save(
            update_fields=update_fields,
            disable_auto_set_user=updated_by is not None,
        )
        return instance
