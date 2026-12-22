from uuid import uuid4

from django.db import transaction
from rest_framework import serializers

from plane.app.serializers.user import UserLiteSerializer
from plane.db.models import (
    DataDictionary,
    DataDictionaryItem,
    RequirementField,
    RequirementFieldType,
    RequirementType,
    RequirementTypeScope,
    User,
)
from plane.utils.data_dictionary import ensure_system_dictionaries
from plane.utils.requirement import (
    LIBRARY_LOCKED_HIDDEN_BUILTIN_COLUMNS,
    ORDERABLE_BUILTIN_COLUMNS,
    get_requirement_eligible_user_ids,
    sync_requirement_type_fields,
)
from plane.utils.requirement_field_library import (
    RequirementFieldLibraryError,
    expand_library_bound_payloads,
)

from .base import BaseSerializer
from .requirement import (
    RequirementConfigurationConflict,
    RequirementFieldNodeWriteSerializer,
    validate_requirement_leaf_value,
)


CUSTOMER_PRESET_FIELD_KEYS = ("acceptance", "source", "category")
_FALLBACK_SOURCE_OPTIONS = ["竞品", "研发", "测试", "标书", "客户反馈", "售前", "其他"]
_FALLBACK_CATEGORY_OPTIONS = ["功能需求", "安全需求", "技术需求", "认证需求", "体验优化"]


def _dictionary_labels(workspace, key, fallback):
    ensure_system_dictionaries(workspace)
    dictionary = DataDictionary.objects.filter(workspace=workspace, key=key).only("id").first()
    if dictionary is None:
        return list(fallback)
    labels = list(
        DataDictionaryItem.objects.filter(dictionary=dictionary)
        .order_by("sort_order", "created_at", "id")
        .values_list("label", flat=True)
    )
    return labels or list(fallback)


def _create_customer_preset_fields(requirement_type, preset_keys, actor=None):
    """新建客户需求模板时按勾选项写入预置字段（验收标准 / 来源 / 需求分类）。"""
    workspace = requirement_type.workspace
    sort_order = 1000.0
    for key in preset_keys:
        if key == "acceptance":
            RequirementField.objects.create(
                requirement_type=requirement_type,
                name="验收标准",
                field_type=RequirementFieldType.RICH_TEXT,
                is_required=False,
                is_active=True,
                sort_order=sort_order,
                config={},
                default_value=None,
                show_in_library=True,
                created_by=actor,
                updated_by=actor,
            )
            sort_order += 1000.0
        elif key == "source":
            labels = _dictionary_labels(
                workspace, "customer_requirement_source", _FALLBACK_SOURCE_OPTIONS
            )
            RequirementField.objects.create(
                requirement_type=requirement_type,
                name="来源",
                field_type=RequirementFieldType.SELECT,
                is_required=False,
                is_active=True,
                sort_order=sort_order,
                config={
                    "selection_mode": "single",
                    "options": [{"id": str(uuid4()), "label": lbl} for lbl in labels],
                },
                default_value=None,
                show_in_library=True,
                created_by=actor,
                updated_by=actor,
            )
            sort_order += 1000.0
        elif key == "category":
            labels = _dictionary_labels(
                workspace, "customer_requirement_type", _FALLBACK_CATEGORY_OPTIONS
            )
            RequirementField.objects.create(
                requirement_type=requirement_type,
                name="需求分类",
                field_type=RequirementFieldType.SELECT,
                is_required=False,
                is_active=True,
                sort_order=sort_order,
                config={
                    "selection_mode": "single",
                    "options": [{"id": str(uuid4()), "label": lbl} for lbl in labels],
                },
                default_value=None,
                show_in_library=True,
                created_by=actor,
                updated_by=actor,
            )
            sort_order += 1000.0


class RequirementTypeSerializer(BaseSerializer):
    workspace_id = serializers.UUIDField(read_only=True)
    scope = serializers.ChoiceField(
        choices=RequirementTypeScope.choices,
        required=False,
        default=RequirementTypeScope.DEV,
    )
    owner_id = serializers.PrimaryKeyRelatedField(
        source="owner",
        queryset=User.objects.all(),
        required=False,
    )
    owner_detail = UserLiteSerializer(source="owner", read_only=True)
    name = serializers.CharField(max_length=255, required=False)
    description = serializers.CharField(required=False, allow_blank=True)
    field_count = serializers.SerializerMethodField()
    library_count = serializers.SerializerMethodField()
    requirement_count = serializers.SerializerMethodField()
    preset_fields = serializers.ListField(
        child=serializers.ChoiceField(choices=CUSTOMER_PRESET_FIELD_KEYS),
        required=False,
        write_only=True,
    )

    class Meta:
        model = RequirementType
        fields = [
            "id",
            "workspace_id",
            "scope",
            "name",
            "description",
            "owner_id",
            "owner_detail",
            "field_count",
            "library_count",
            "requirement_count",
            "preset_fields",
            "is_active",
            "sort_order",
            "logo_props",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
        ]
        read_only_fields = [
            "id",
            "workspace_id",
            "owner_detail",
            "field_count",
            "library_count",
            "requirement_count",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
        ]

    def get_field_count(self, obj):
        annotated_count = getattr(obj, "field_count", None)
        return annotated_count if annotated_count is not None else obj.fields.count()

    def get_library_count(self, obj):
        annotated_count = getattr(obj, "library_count", None)
        return annotated_count if annotated_count is not None else obj.libraries.count()

    def get_requirement_count(self, obj):
        annotated_count = getattr(obj, "requirement_count", None)
        return annotated_count if annotated_count is not None else obj.requirements.count()

    def validate_name(self, value):
        name = value.strip()
        if not name:
            raise serializers.ValidationError("Requirement type name cannot be empty.")
        return name

    def validate(self, attrs):
        workspace = self.context.get("workspace")
        if workspace is None:
            raise serializers.ValidationError({"workspace": "Workspace is required."})

        if self.instance is not None:
            submitted_scope = attrs.pop("scope", None)
            if submitted_scope is not None and submitted_scope != self.instance.scope:
                raise serializers.ValidationError(
                    {"scope": "Requirement type scope cannot be changed after creation."}
                )
            scope = self.instance.scope
        else:
            scope = attrs.get("scope", RequirementTypeScope.DEV)
            attrs["scope"] = scope

        name = attrs.get("name", getattr(self.instance, "name", None))
        if not name:
            raise serializers.ValidationError({"name": "This field is required."})
        duplicates = RequirementType.objects.filter(
            workspace=workspace, scope=scope, name=name
        )
        if self.instance:
            duplicates = duplicates.exclude(pk=self.instance.pk)
        if duplicates.exists():
            raise serializers.ValidationError(
                {"name": "A requirement type with this name already exists."}
            )

        owner = attrs.get("owner", getattr(self.instance, "owner", None))
        if owner is None:
            request = self.context.get("request")
            owner = getattr(request, "user", None)
            if owner is None or owner.is_anonymous:
                raise serializers.ValidationError({"owner_id": "Owner is required."})
            attrs["owner"] = owner

        # 工作区级资源，没有产品/项目作用域，口径就是「工作区成员」
        eligible_owner_ids = get_requirement_eligible_user_ids(
            workspace_id=workspace.id,
            user_ids=[owner.id],
        )
        if owner.id not in eligible_owner_ids:
            raise serializers.ValidationError(
                {"owner_id": "Owner must be a member of this workspace."}
            )
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        preset_fields = validated_data.pop("preset_fields", None)
        requirement_type = RequirementType(**validated_data)
        requirement_type.full_clean(exclude=["created_by", "updated_by"])
        requirement_type.save()
        if (
            requirement_type.scope == RequirementTypeScope.CUSTOMER
            and preset_fields
        ):
            request = self.context.get("request")
            actor = getattr(request, "user", None)
            if actor is not None and actor.is_anonymous:
                actor = None
            _create_customer_preset_fields(
                requirement_type, list(dict.fromkeys(preset_fields)), actor=actor
            )
        return requirement_type

    def update(self, instance, validated_data):
        validated_data.pop("preset_fields", None)
        for attribute, value in validated_data.items():
            setattr(instance, attribute, value)
        instance.full_clean(exclude=["created_by", "updated_by"])
        instance.save()
        return instance


class RequirementBuiltinFieldLayoutWriteSerializer(serializers.Serializer):
    """内置字段布局的一项。key 只收 7 个可排序内置列 —— title 锁定最前、code 不是
    内置列，客户端把它们发上来直接 400，而不是静默丢弃。"""

    key = serializers.ChoiceField(choices=ORDERABLE_BUILTIN_COLUMNS)
    show_in_library = serializers.BooleanField()
    position = serializers.IntegerField(min_value=0)


class RequirementTypeConfigurationWriteSerializer(serializers.Serializer):
    """需求类型的字段编辑入口。

    名称/描述与字段在同一次请求、同一把乐观锁下保存 —— 拆成两次请求会出现改名
    成功而字段保存 409 的半截状态。

    builtin_fields 可选（旧客户端不带，此时不改已存布局）；position 是
    「7 个可排序内置列 + 自定义根字段」统一列表里的 0 基下标。
    """

    expected_updated_at = serializers.DateTimeField()
    requirement_type = serializers.DictField(required=False)
    fields = RequirementFieldNodeWriteSerializer(many=True)
    builtin_fields = RequirementBuiltinFieldLayoutWriteSerializer(
        many=True, required=False
    )
    confirm_data_loss = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs):
        builtin_fields = attrs.get("builtin_fields")
        if builtin_fields is None:
            return attrs

        keys = [entry["key"] for entry in builtin_fields]
        if len(keys) != len(set(keys)) or set(keys) != set(ORDERABLE_BUILTIN_COLUMNS):
            raise serializers.ValidationError(
                {"builtin_fields": "Exactly the seven orderable builtin fields are required."}
            )
        requirement_type = self.context.get("requirement_type")
        is_customer_scope = (
            requirement_type is not None
            and requirement_type.scope == RequirementTypeScope.CUSTOMER
        )
        for entry in builtin_fields:
            if is_customer_scope:
                if entry["key"] in LIBRARY_LOCKED_HIDDEN_BUILTIN_COLUMNS:
                    entry["show_in_library"] = False
            elif (
                entry["key"] in LIBRARY_LOCKED_HIDDEN_BUILTIN_COLUMNS
                and entry["show_in_library"]
            ):
                raise serializers.ValidationError(
                    {"builtin_fields": "The status field can never be shown in libraries."}
                )
        positions = [entry["position"] for entry in builtin_fields]
        total = len(builtin_fields) + len(attrs["fields"])
        if len(positions) != len(set(positions)) or any(
            position >= total for position in positions
        ):
            raise serializers.ValidationError(
                {"builtin_fields": "Builtin field positions must be unique slots in the merged list."}
            )
        return attrs

    def validate_fields(self, value):
        requirement_type = self.context["requirement_type"]
        # 绑定了通用字段的节点先换成库里的定义，后面的重名 / 默认值校验都按换过的来
        try:
            value = expand_library_bound_payloads(requirement_type, value)
        except RequirementFieldLibraryError as exc:
            raise serializers.ValidationError(str(exc)) from exc

        names = [item["name"].casefold() for item in value]
        if len(names) != len(set(names)):
            raise serializers.ValidationError("Root field names must be unique.")

        existing_ids = set(
            RequirementField.objects.filter(
                requirement_type=requirement_type
            ).values_list("id", flat=True)
        )
        submitted_ids = []
        for root in value:
            if root.get("id"):
                submitted_ids.append(root["id"])
            for child in root.get("children") or []:
                if child.get("id"):
                    submitted_ids.append(child["id"])
        if len(submitted_ids) != len(set(submitted_ids)):
            raise serializers.ValidationError("A field id cannot be submitted twice.")
        invalid_ids = set(submitted_ids).difference(existing_ids)
        if invalid_ids:
            raise serializers.ValidationError(
                "One or more fields do not belong to this requirement type."
            )

        for root in value:
            if root["field_type"] != RequirementFieldType.FORM:
                root["default_value"] = validate_requirement_leaf_value(
                    owner=requirement_type,
                    field=root,
                    value=root.get("default_value"),
                    enforce_required=False,
                )
            for child in root.get("children") or []:
                child["default_value"] = validate_requirement_leaf_value(
                    owner=requirement_type,
                    field=child,
                    value=child.get("default_value"),
                    enforce_required=False,
                )
        return value

    def validate_requirement_type(self, value):
        requirement_type = self.context["requirement_type"]
        serializer = RequirementTypeSerializer(
            requirement_type,
            data=value,
            partial=True,
            context={
                "request": self.context.get("request"),
                "workspace": self.context["workspace"],
            },
        )
        serializer.is_valid(raise_exception=True)
        self._requirement_type_serializer = serializer
        return value

    @transaction.atomic
    def save(self, **kwargs):
        requirement_type = (
            RequirementType.objects.select_for_update()
            .filter(
                id=self.context["requirement_type"].id,
                workspace=self.context["workspace"],
            )
            .first()
        )
        if requirement_type is None:
            raise serializers.ValidationError("Requirement type not found.")
        if requirement_type.updated_at != self.validated_data["expected_updated_at"]:
            raise RequirementConfigurationConflict

        serializer = getattr(self, "_requirement_type_serializer", None)
        if serializer is not None:
            serializer.instance = requirement_type
            requirement_type = serializer.save()

        request = self.context.get("request")
        created_field_ids = sync_requirement_type_fields(
            requirement_type=requirement_type,
            field_payloads=self.validated_data["fields"],
            builtin_layout=self.validated_data.get("builtin_fields"),
            actor=getattr(request, "user", None),
            confirm_data_loss=self.validated_data["confirm_data_loss"],
        )
        requirement_type.refresh_from_db()
        return requirement_type, created_field_ids
