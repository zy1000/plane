from rest_framework import serializers

COPY_PLACEMENT_MODES = ("auto", "manual")
COPY_ASSIGNEE_MODES = ("none", "preserve", "specify")
MAX_COPY_REQUIREMENTS = 2000


class RequirementCopySourceItemSerializer(serializers.Serializer):
    source_product_id = serializers.UUIDField()
    requirement_ids = serializers.ListField(
        child=serializers.UUIDField(),
        allow_empty=False,
        max_length=MAX_COPY_REQUIREMENTS,
    )

    def validate_requirement_ids(self, value):
        return list(dict.fromkeys(value))


class RequirementCopySerializer(serializers.Serializer):
    sources = RequirementCopySourceItemSerializer(many=True, allow_empty=False)
    placement_mode = serializers.ChoiceField(
        choices=COPY_PLACEMENT_MODES, default="auto"
    )
    target_module_id = serializers.UUIDField(
        required=False, allow_null=True, default=None
    )
    assignee_mode = serializers.ChoiceField(
        choices=COPY_ASSIGNEE_MODES, default="none"
    )
    assignee_id = serializers.UUIDField(required=False, allow_null=True, default=None)

    def validate(self, attrs):
        merged_by_product = {}
        for entry in attrs.get("sources") or []:
            pid = entry["source_product_id"]
            bucket = merged_by_product.setdefault(pid, [])
            seen = set(bucket)
            for req_id in entry["requirement_ids"]:
                if req_id not in seen:
                    bucket.append(req_id)
                    seen.add(req_id)

        merged_sources = [
            {"source_product_id": pid, "requirement_ids": req_ids}
            for pid, req_ids in merged_by_product.items()
            if req_ids
        ]
        total_count = sum(len(item["requirement_ids"]) for item in merged_sources)
        if total_count == 0:
            raise serializers.ValidationError({"sources": "请至少选择一条要导入的需求。"})
        if total_count > MAX_COPY_REQUIREMENTS:
            raise serializers.ValidationError(
                {"sources": f"单次最多导入 {MAX_COPY_REQUIREMENTS} 条需求。"}
            )
        attrs["sources"] = merged_sources

        if attrs.get("assignee_mode") == "specify" and not attrs.get("assignee_id"):
            raise serializers.ValidationError({"assignee_id": "请选择负责人。"})

        return attrs
