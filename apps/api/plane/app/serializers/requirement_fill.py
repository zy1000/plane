from rest_framework import serializers

from plane.utils.requirement_fill import EXTRA_SUBFORM_MODES, OVERWRITE_MODES


class RequirementFillFieldMappingSerializer(serializers.Serializer):
    target_field = serializers.CharField(max_length=64, trim_whitespace=True)
    source_field = serializers.CharField(max_length=64, trim_whitespace=True)


class RequirementFillSubformChildMappingSerializer(serializers.Serializer):
    target_field_id = serializers.UUIDField()
    source_field_id = serializers.UUIDField()


class RequirementFillSubformMappingSerializer(serializers.Serializer):
    target_form_field_id = serializers.UUIDField()
    source_form_field_id = serializers.UUIDField()
    target_key_field_id = serializers.UUIDField()
    source_key_field_id = serializers.UUIDField()
    child_mappings = RequirementFillSubformChildMappingSerializer(
        many=True, required=False, default=list
    )


class RequirementFillPreviewSerializer(serializers.Serializer):
    source_product_id = serializers.UUIDField()
    target_requirement_type_id = serializers.UUIDField()
    source_requirement_type_id = serializers.UUIDField()
    target_match_key = serializers.CharField(
        max_length=64, trim_whitespace=True, default="source_display_id"
    )
    source_match_key = serializers.CharField(
        max_length=64, trim_whitespace=True, default="source_display_id"
    )
    overwrite_mode = serializers.ChoiceField(
        choices=OVERWRITE_MODES, default="non_empty"
    )
    extra_subform_rows = serializers.ChoiceField(
        choices=EXTRA_SUBFORM_MODES, default="ignore"
    )
    field_mappings = RequirementFillFieldMappingSerializer(
        many=True, required=False, default=list
    )
    subform_mappings = RequirementFillSubformMappingSerializer(
        many=True, required=False, default=list
    )

    def validate(self, attrs):
        has_root = bool(attrs.get("field_mappings"))
        has_sub = any(
            bool(item.get("child_mappings"))
            for item in (attrs.get("subform_mappings") or [])
        )
        if not has_root and not has_sub:
            raise serializers.ValidationError("请至少勾选一项需要填充的属性。")
        return attrs


class RequirementFillApplySerializer(RequirementFillPreviewSerializer):
    selected_requirement_ids = serializers.ListField(
        child=serializers.UUIDField(),
        allow_empty=False,
        max_length=5000,
    )

    def validate_selected_requirement_ids(self, value):
        return list(dict.fromkeys(value))
