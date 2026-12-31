from copy import deepcopy

from django.utils.html import strip_tags
from rest_framework import serializers

from plane.db.models import (
    FileAsset,
    Requirement,
    RequirementFieldType,
    RequirementItemStatus,
    RequirementLibrary,
    RequirementModule,
    RequirementPriority,
)
from plane.utils.content_validator import validate_html_content
from plane.utils.requirement import (
    BUILTIN_COLUMN_DEFAULTS,
    BUILTIN_COLUMNS,
    RULE_FIELD_TYPES,
    TITLE_MAX_LENGTH,
    builtin_filter_specs,
    builtin_values_from_payload,
    field_attr,
    get_requirement_eligible_user_ids,
    get_requirement_select_mode,
    get_requirement_select_options,
    library_hidden_builtin_columns,
)
from plane.utils.requirement_module import module_scope_filter
from plane.utils.requirement_rule import (
    canonical_rule_expr,
    check_rule_value,
    describe_rule_error,
    describe_value_error,
    parse_rule,
    rule_accepts_custom,
    rule_has_options,
    rule_is_usable,
    split_rule_flags,
)
from plane.utils.requirement_scope import (
    converted_display_id,
    origin_display_id,
    origin_identifier_map,
)

from .base import BaseSerializer

#: 动态取值不符合规则时：block 拒绝保存，warn 放行（前端只标红）
RULE_VIOLATION_MODES = ("block", "warn")


class RequirementFieldWriteSerializer(serializers.Serializer):
    id = serializers.UUIDField(required=False)
    client_id = serializers.CharField(required=False, max_length=64)
    name = serializers.CharField(max_length=255, trim_whitespace=True)
    field_type = serializers.ChoiceField(choices=RequirementFieldType.choices)
    is_required = serializers.BooleanField(required=False, default=False)
    is_active = serializers.BooleanField(required=False, default=True)
    config = serializers.DictField(required=False, default=dict)
    default_value = serializers.JSONField(required=False, allow_null=True)
    show_in_library = serializers.BooleanField(required=False, default=True)
    # 新节点绑定通用字段时带上；已有节点的绑定以库里存的为准，带不带都不看
    # （见 utils/requirement_field_library.expand_library_bound_payloads）
    library_field_id = serializers.UUIDField(required=False, allow_null=True)

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Field name cannot be empty.")
        return value

    def validate(self, attrs):
        if attrs["field_type"] == RequirementFieldType.PARSED_ATTACHMENT:
            from plane.utils.requirement import normalize_parsed_attachment_columns

            config = attrs.get("config") or {}
            attrs["default_value"] = None
            attrs["is_required"] = True
            attrs["config"] = {
                **config,
                "columns": normalize_parsed_attachment_columns(config.get("columns")),
            }
            return attrs
        if attrs["field_type"] in RULE_FIELD_TYPES:
            # 规则每条需求各填各的，取值要有规则才谈得上合法 —— 字段级默认值对这两类没有意义
            attrs["default_value"] = None
            if attrs["field_type"] == RequirementFieldType.RULE_VALUE:
                config = attrs.get("config") or {}
                on_violation = config.get("on_violation") or "block"
                if on_violation not in RULE_VIOLATION_MODES:
                    raise serializers.ValidationError(
                        {"config": {"on_violation": "Use block or warn."}}
                    )
                # rule_field_id 可能是已有字段的 id，也可能是同一次载荷里新建字段的
                # client_id；指向是否有效要等全部字段落库后才能判（见
                # utils/requirement.py 的 resolve_rule_value_sources）
                rule_field_id = config.get("rule_field_id")
                attrs["config"] = {
                    **config,
                    "rule_field_id": str(rule_field_id) if rule_field_id else None,
                    "on_violation": on_violation,
                }
            return attrs
        if attrs["field_type"] != RequirementFieldType.SELECT:
            return attrs

        config = attrs.get("config") or {}
        selection_mode = config.get("selection_mode", "single")
        if selection_mode not in ("single", "multiple"):
            raise serializers.ValidationError(
                {"config": {"selection_mode": "Use single or multiple."}}
            )
        raw_options = config.get("options")
        if not isinstance(raw_options, list) or not raw_options:
            raise serializers.ValidationError(
                {"config": {"options": "A selector requires at least one option."}}
            )

        option_ids = set()
        option_labels = set()
        options = []
        for index, option in enumerate(raw_options):
            if not isinstance(option, dict):
                raise serializers.ValidationError(
                    {"config": {"options": f"Option {index + 1} must be an object."}}
                )
            try:
                option_id = str(
                    serializers.UUIDField().run_validation(option.get("id"))
                )
            except serializers.ValidationError as exc:
                raise serializers.ValidationError(
                    {
                        "config": {
                            "options": f"Option {index + 1} must include a valid id."
                        }
                    }
                ) from exc
            try:
                label = serializers.CharField(
                    max_length=255,
                    trim_whitespace=True,
                    allow_blank=False,
                ).run_validation(option.get("label"))
            except serializers.ValidationError as exc:
                raise serializers.ValidationError(
                    {
                        "config": {
                            "options": f"Option {index + 1} must include a label."
                        }
                    }
                ) from exc

            normalized_label = label.casefold()
            if option_id in option_ids:
                raise serializers.ValidationError(
                    {"config": {"options": "Option ids must be unique."}}
                )
            if normalized_label in option_labels:
                raise serializers.ValidationError(
                    {"config": {"options": "Option labels must be unique."}}
                )
            option_ids.add(option_id)
            option_labels.add(normalized_label)
            options.append({"id": option_id, "label": label})

        attrs["config"] = {
            **config,
            "selection_mode": selection_mode,
            "options": options,
        }
        return attrs


class RequirementFieldNodeWriteSerializer(RequirementFieldWriteSerializer):
    children = RequirementFieldWriteSerializer(many=True, required=False, default=list)

    def validate(self, attrs):
        attrs = super().validate(attrs)
        field_type = attrs["field_type"]
        children = attrs.get("children") or []

        requirement_type = self.context.get("requirement_type")
        is_customer_scope = (
            requirement_type is not None
            and getattr(requirement_type, "scope", None) == "customer"
        )
        if is_customer_scope:
            attrs["show_in_library"] = True
            for child in children:
                child["show_in_library"] = True
        else:
            offenders = [
                node["name"]
                for node in [attrs, *children]
                if not node.get("show_in_library", True) and node.get("is_required")
            ]
            if offenders:
                raise serializers.ValidationError(
                    {
                        "is_required": (
                            "A field kept out of the standard library cannot be "
                            "required, because library items never carry it: "
                            f"{', '.join(offenders)}"
                        )
                    }
                )
        if field_type == RequirementFieldType.PARSED_ATTACHMENT:
            raise serializers.ValidationError(
                {"field_type": "文件字段只能添加在可重复表单中。"}
            )
        if field_type != RequirementFieldType.FORM and children:
            raise serializers.ValidationError(
                {"children": "Only form fields can contain child fields."}
            )
        if any(
            child["field_type"] == RequirementFieldType.FORM for child in children
        ):
            raise serializers.ValidationError(
                {"children": "A form child cannot also be a form field."}
            )
        if (
            sum(
                1
                for child in children
                if child["field_type"] == RequirementFieldType.PARSED_ATTACHMENT
            )
            > 1
        ):
            raise serializers.ValidationError(
                {"children": "同一个可重复表单最多只能包含一个文件字段。"}
            )
        if field_type == RequirementFieldType.FORM:
            attrs["default_value"] = None

        names = [child["name"].casefold() for child in children]
        if len(names) != len(set(names)):
            raise serializers.ValidationError(
                {"children": "Child field names must be unique within a form."}
            )
        return attrs


def _canonical_asset_values(
    owner,
    value,
    *,
    image_only=False,
    with_meta=False,
    current_value=None,
    allow_editable_meta=False,
    preserve_legacy_unchanged=False,
):
    """附件 / 图片值 -> 规范化的附件对象数组。

    - 需求级附件（``with_meta=True, allow_editable_meta=False``）：带上传人与时间；
    - 需求自定义附件字段（``allow_editable_meta=True, with_meta=True, preserve_legacy_unchanged=True``）：
      支持修改文件名与文件描述，并维护上传人/上传时间/修改时间；对老行未做任何修改的
      存量 4 键项维持原形状，避免改需求其它列时把未改动的附件误判成内容变更。
    """
    from plane.utils.attachment_field import canonicalize_attachment_items

    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise serializers.ValidationError("File values must be an array.")
    asset_ids = []
    for item in value:
        if not isinstance(item, dict) or not item.get("asset_id"):
            raise serializers.ValidationError("Each file must include an asset_id.")
        asset_ids.append(item["asset_id"])
    assets = {
        str(asset.id): asset
        for asset in FileAsset.objects.filter(
            id__in=asset_ids,
            workspace_id=owner.workspace_id,
            entity_type=FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT,
            is_uploaded=True,
            is_deleted=False,
        ).select_related("created_by")
    }
    if len(assets) != len(set(str(item) for item in asset_ids)):
        raise serializers.ValidationError(
            "Files must be uploaded requirement assets from this workspace."
        )

    result, err = canonicalize_attachment_items(
        value,
        assets_by_id=assets,
        existing_value=current_value,
        image_only=image_only,
        allow_editable_meta=allow_editable_meta,
        with_meta=with_meta,
        preserve_legacy_unchanged=preserve_legacy_unchanged,
        reject_blank_name=allow_editable_meta,
    )
    if err:
        raise serializers.ValidationError(err)
    return result


def _split_filename_base_and_ext(filename):
    text = str(filename or "").strip()
    dot_idx = text.rfind(".")
    if dot_idx <= 0 or dot_idx == len(text) - 1:
        return text, ""
    return text[:dot_idx], text[dot_idx:]


def _canonical_parsed_attachment_value(owner, value, *, current_value=None):
    """子表单文件字段值 -> 单元素附件数组（或空数组供外层按 enforce_required 判定）。

    强制不变量：
    1. 每一行最多且必须关联 1 个文件（不允许单格多文件）；
    2. 显示名称可编辑主文件名，但若原文件含扩展名则锁定原扩展名不可篡改，且主文件名非空。
    """
    from plane.utils.attachment_field import _asset_default_name

    if value in (None, "", []):
        return []
    if not isinstance(value, list):
        raise serializers.ValidationError("文件字段值必须为数组。")
    if len(value) > 1:
        raise serializers.ValidationError("文件字段每行只能关联一个文件。")

    canonical = _canonical_asset_values(
        owner,
        value,
        with_meta=True,
        current_value=current_value,
        allow_editable_meta=True,
        preserve_legacy_unchanged=False,
    )
    if not canonical:
        return []
    if len(canonical) > 1:
        raise serializers.ValidationError("文件字段每行只能关联一个文件。")

    item = canonical[0]
    asset = FileAsset.objects.filter(
        pk=item["asset_id"],
        workspace_id=owner.workspace_id,
    ).first()
    if asset is not None:
        _, orig_ext = _split_filename_base_and_ext(_asset_default_name(asset))
        submitted_name = str(item.get("name") or "").strip()
        if orig_ext:
            if not submitted_name.lower().endswith(orig_ext.lower()):
                raise serializers.ValidationError("文件扩展名不可修改。")
            base_part = submitted_name[: len(submitted_name) - len(orig_ext)].strip()
            if not base_part:
                raise serializers.ValidationError("文件名称不能为空")
            item["name"] = f"{base_part}{orig_ext}"
        elif not submitted_name:
            raise serializers.ValidationError("文件名称不能为空")

    return [item]


def _canonical_rule(field, value):
    """取值规则字段的值 -> `{expr, multiple, allow_custom}` 或 None。

    expr 原样保留（只去首尾空白），解析不过就拒绝保存；标志用不上时一律存成 False（多选只对
    选项，「*」只对选项和区间），免得「没改内容」被比成「改了」。两个标志既可以走开关，也可以
    直接写在规则后面（`{A,B}+*`，与 Excel 同一种写法），存库时一律拆出来。
    """
    name = field_attr(field, "name") or ""
    if value in (None, ""):
        return None
    if isinstance(value, str):
        value = {"expr": value}
    if not isinstance(value, dict) or not isinstance(value.get("expr") or "", str):
        raise serializers.ValidationError(f"{name}：取值规则格式不正确")
    expr, multiple, allow_custom = split_rule_flags(value.get("expr") or "")
    if not expr:
        return None
    parsed = parse_rule(expr)
    if not parsed["ok"]:
        raise serializers.ValidationError(
            f"{name}：取值规则无法识别（{describe_rule_error(parsed['error'])}）"
        )
    has_options = rule_has_options(parsed)
    return {
        "expr": canonical_rule_expr(expr, parsed),
        "multiple": (multiple or bool(value.get("multiple"))) and has_options,
        "allow_custom": (allow_custom or bool(value.get("allow_custom")))
        and rule_accepts_custom(parsed),
    }


def _comparable_rule_value(value):
    """动态取值比较「动没动」用的形状：去空白，空串 / 空数组归 None；图片只看是哪几张。"""
    if isinstance(value, str):
        return value.strip() or None
    if isinstance(value, list):
        items = [
            item.strip()
            if isinstance(item, str)
            else str(item.get("asset_id") or "")
            if isinstance(item, dict)
            else item
            for item in value
        ]
        return [item for item in items if item not in ("", None)] or None
    return value


def _reshape_rule_value(value, *, as_list):
    """不校验内容，只把取值收成规则要求的形状（warn 模式、规则缺失时用）。"""
    items = value if isinstance(value, list) else [value]
    items = list(dict.fromkeys(item.strip() for item in items if item.strip()))
    if not items:
        return None
    return items if as_list else "、".join(items)


def _canonical_rule_value(field, value, *, owner, rule, current_value):
    """动态取值字段的值 -> (规范值, 规则是否为富文本)。

    **只在值相对库里已存的那一份变了时才按规则校验。** 规则后来改了导致旧值不再合法
    不拦（前端标红）—— 否则逐格保存会死锁：先改规则被旧值拦，先改值又被旧规则拦。
    所以「动没动」排在形状检查前面：规则从「图片」改成别的，旧图片还挂在这一格上，
    不能因为它不是字符串就把整行拦住。
    rule 是同一次保存后的同级取值规则（已规范化）；规则没填或写的是「文本」时按普通文本收，
    不校验内容。
    on_violation == "warn" 不拦取值，只规范形状。
    """
    name = field_attr(field, "name") or ""
    rule = rule if isinstance(rule, dict) else {}
    parsed = parse_rule(rule.get("expr") or "")
    is_rich = bool(parsed.get("rich"))
    comparable = _comparable_rule_value(value)
    if comparable is None:
        return None, is_rich
    if comparable == _comparable_rule_value(current_value):
        return current_value, is_rich

    if parsed.get("image"):
        # 资产归属与类型的校验同图片字段一条路径，warn 模式也不放过 —— 这是安全校验
        try:
            assets = _canonical_asset_values(owner, value, image_only=True)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError(f"{name}：只能上传图片") from exc
        return (assets or None), is_rich

    if not isinstance(value, (str, list)) or (
        isinstance(value, list) and any(not isinstance(item, str) for item in value)
    ):
        raise serializers.ValidationError(f"{name}：取值格式不正确")

    blocking = (field_attr(field, "config") or {}).get("on_violation") != "warn"
    if not rule_is_usable(parsed):
        # 写错的规则存不进库（_canonical_rule 会拒），这一支只兜历史数据
        if blocking and not parsed["ok"]:
            raise serializers.ValidationError(f"{name}：取值规则无法识别")
        return _reshape_rule_value(value, as_list=False), is_rich

    if parsed.get("text"):
        # 规则写的是「文本」：与规则留空一样按普通文本收，不校验内容
        return _reshape_rule_value(value, as_list=False), is_rich

    if is_rich:
        if isinstance(value, list):
            if blocking:
                raise serializers.ValidationError(f"{name}：取值格式不正确")
            value = _reshape_rule_value(value, as_list=False)
        # 清洗与 rich_text 叶子同一条路径，warn 模式也不放过 —— 这是安全校验不是业务规则
        is_valid, error_message, sanitized_html = validate_html_content(value)
        if not is_valid:
            raise serializers.ValidationError(
                error_message or "HTML content is not valid."
            )
        return (sanitized_html if sanitized_html is not None else value), is_rich

    multiple = bool(rule.get("multiple")) and rule_has_options(parsed)
    result = check_rule_value(
        parsed, multiple, bool(rule.get("allow_custom")), value
    )
    if result["ok"]:
        return result["value"], is_rich
    if not blocking:
        return _reshape_rule_value(value, as_list=multiple), is_rich
    raise serializers.ValidationError(
        f"{name}：{describe_value_error(parsed, result['error'])}"
    )


def validate_requirement_leaf_value(
    *, owner, field, value, enforce_required=True, current_value=None, rule=None
):
    """current_value 是这一格更新前的值。成员字段只在**换人**时校验成员资格 —— 已离开
    工作区的人挂在旧行上不该让整行写不动，与内置列负责人 / 父项的「只拦新指派」一致。
    动态取值同理，只在值变了时按规则校验（见 _canonical_rule_value）。

    rule 只对动态取值字段有意义：同级那个取值规则字段在同一次保存后的值。"""
    field_type = field_attr(field, "field_type")
    is_required = bool(field_attr(field, "is_required", False))
    rule_value_is_rich = False

    if field_type in (RequirementFieldType.TEXT, RequirementFieldType.RICH_TEXT):
        if value is not None and not isinstance(value, str):
            raise serializers.ValidationError("Text values must be strings.")
        if field_type == RequirementFieldType.RICH_TEXT and value:
            is_valid, error_message, sanitized_html = validate_html_content(value)
            if not is_valid:
                raise serializers.ValidationError(
                    error_message or "HTML content is not valid."
                )
            value = sanitized_html if sanitized_html is not None else value
    elif field_type == RequirementFieldType.MEMBER:
        if value in ("", None):
            value = None
        else:
            try:
                member_id = serializers.UUIDField().run_validation(value)
            except serializers.ValidationError as exc:
                raise serializers.ValidationError("Member values must be UUIDs.") from exc
            unchanged = current_value not in ("", None) and str(member_id) == str(
                current_value
            )
            if not unchanged:
                eligible_ids = get_requirement_eligible_user_ids(
                    workspace_id=owner.workspace_id,
                    user_ids=[member_id],
                )
                if member_id not in eligible_ids:
                    raise serializers.ValidationError(
                        "The selected member is not active in this workspace."
                    )
            value = str(member_id)
    elif field_type == RequirementFieldType.BOOLEAN:
        if value is not None and not isinstance(value, bool):
            raise serializers.ValidationError("Boolean values must be true or false.")
    elif field_type == RequirementFieldType.SELECT:
        option_ids = {
            str(option.get("id"))
            for option in get_requirement_select_options(field)
            if isinstance(option, dict) and option.get("id")
        }
        if get_requirement_select_mode(field) == "multiple":
            if value in (None, ""):
                value = []
            if not isinstance(value, list):
                raise serializers.ValidationError(
                    "Multiple selector values must be an array."
                )
            if any(not isinstance(item, str) for item in value):
                raise serializers.ValidationError(
                    "Selector values must be option ids."
                )
            if len(value) != len(set(value)):
                raise serializers.ValidationError(
                    "Selector values cannot contain duplicates."
                )
            if set(value).difference(option_ids):
                raise serializers.ValidationError(
                    "One or more selected options are not available."
                )
        else:
            if value in ("", None):
                value = None
            elif not isinstance(value, str):
                raise serializers.ValidationError(
                    "Single selector values must be an option id."
                )
            elif value not in option_ids:
                raise serializers.ValidationError(
                    "The selected option is not available."
                )
    elif field_type == RequirementFieldType.ATTACHMENT:
        value = _canonical_asset_values(
            owner,
            value,
            with_meta=True,
            current_value=current_value,
            allow_editable_meta=True,
            preserve_legacy_unchanged=True,
        )
    elif field_type == RequirementFieldType.PARSED_ATTACHMENT:
        value = _canonical_parsed_attachment_value(
            owner,
            value,
            current_value=current_value,
        )
    elif field_type == RequirementFieldType.IMAGE:
        value = _canonical_asset_values(owner, value, image_only=True)
    elif field_type == RequirementFieldType.RULE:
        value = _canonical_rule(field, value)
    elif field_type == RequirementFieldType.RULE_VALUE:
        value, rule_value_is_rich = _canonical_rule_value(
            field, value, owner=owner, rule=rule, current_value=current_value
        )
    else:
        raise serializers.ValidationError("This value is not valid for a form field.")

    is_empty = value is None or value == "" or value == []
    if isinstance(value, str) and (
        field_type == RequirementFieldType.RICH_TEXT or rule_value_is_rich
    ):
        is_empty = not strip_tags(value).strip()
    if enforce_required and is_required and is_empty:
        raise serializers.ValidationError("This field is required.")
    return value


def validate_requirement_data(*, owner, data, fields, current_data=None):
    """校验并规范化一行需求数据（合并态，含内置字段）。

    current_data 是更新路径上这一行当前的 data，只用于成员字段的「只拦新指派」判定
    （见 validate_requirement_leaf_value）；新增路径不传。

    owner 是这行数据的归属（基线或标准库），只用于取 workspace_id 做资产与成员
    校验。fields 必须由调用方显式给出 —— 就是这一行所绑定的那个需求类型的字段。

    刻意不留「fields 为 None 就自己去查」的兜底：兜底会解析成空列表，然后把任何非空
    data 都报成「Unknown root field ids」，错得很难查。
    """
    if not isinstance(data, dict):
        raise serializers.ValidationError("Requirement data must be an object.")

    fields = list(fields)
    roots = [field for field in fields if field.parent_field_id is None]
    children_by_parent = {}
    for field in fields:
        if field.parent_field_id:
            children_by_parent.setdefault(field.parent_field_id, []).append(field)

    unknown_root_ids = set(data).difference(str(field.id) for field in roots)
    if unknown_root_ids:
        raise serializers.ValidationError(
            {"data": f"Unknown root field ids: {', '.join(sorted(unknown_root_ids))}"}
        )

    current_data = current_data or {}
    canonical = {}
    used_child_row_ids = set()

    def validate_rule_values(siblings, values, current_values, canonical_values, *, active):
        """第二遍：动态取值要看同级取值规则**这一次保存后**的值，所以排在其它叶子之后。
        canonical_values 里已按字段顺序占好了位（值为 None），这里只回填。"""
        rule_ids = {
            str(sibling.id)
            for sibling in siblings
            if sibling.field_type == RequirementFieldType.RULE
        }
        for sibling in siblings:
            if sibling.field_type != RequirementFieldType.RULE_VALUE:
                continue
            sibling_key = str(sibling.id)
            rule_field_id = str((sibling.config or {}).get("rule_field_id") or "")
            canonical_values[sibling_key] = validate_requirement_leaf_value(
                owner=owner,
                field=sibling,
                value=values.get(sibling_key, sibling.default_value),
                enforce_required=active and sibling.is_active,
                current_value=current_values.get(sibling_key),
                rule=(
                    canonical_values.get(rule_field_id)
                    if rule_field_id in rule_ids
                    else None
                ),
            )

    for field in roots:
        field_key = str(field.id)
        raw_value = data.get(field_key, field.default_value)
        if field.field_type == RequirementFieldType.RULE_VALUE:
            canonical[field_key] = None
            continue
        if field.field_type != RequirementFieldType.FORM:
            canonical[field_key] = validate_requirement_leaf_value(
                owner=owner,
                field=field,
                value=raw_value,
                enforce_required=field.is_active,
                current_value=current_data.get(field_key),
            )
            continue

        rows = raw_value if raw_value is not None else []
        if not isinstance(rows, list):
            raise serializers.ValidationError(
                {field_key: "Form values must be an array."}
            )
        if field.is_active and field.is_required and not rows:
            raise serializers.ValidationError(
                {field_key: "This form requires at least one child record."}
            )

        child_fields = children_by_parent.get(field.id, [])
        child_ids = {str(child.id) for child in child_fields}
        parsed_child = next(
            (
                child
                for child in child_fields
                if child.is_active
                and child.field_type == RequirementFieldType.PARSED_ATTACHMENT
            ),
            None,
        )
        parsed_child_key = str(parsed_child.id) if parsed_child is not None else None
        prev_parsed_name_counts = {}
        if parsed_child_key is not None:
            for prev_row in current_data.get(field_key) or []:
                if not isinstance(prev_row, dict):
                    continue
                prev_vals = prev_row.get("values") or {}
                prev_items = (
                    prev_vals.get(parsed_child_key)
                    if isinstance(prev_vals, dict)
                    else None
                )
                if (
                    isinstance(prev_items, list)
                    and prev_items
                    and isinstance(prev_items[0], dict)
                ):
                    prev_folded = (
                        str(prev_items[0].get("name") or "").strip().casefold()
                    )
                    if prev_folded:
                        prev_parsed_name_counts[prev_folded] = (
                            prev_parsed_name_counts.get(prev_folded, 0) + 1
                        )
        seen_parsed_name_counts = {}
        current_rows_by_id = {
            str(item.get("id")): (item.get("values") or {})
            for item in (current_data.get(field_key) or [])
            if isinstance(item, dict) and item.get("id")
        }
        canonical_rows = []
        for row in rows:
            if not isinstance(row, dict) or not row.get("id"):
                raise serializers.ValidationError(
                    {field_key: "Every form row must include an id."}
                )
            try:
                row_id = str(serializers.UUIDField().run_validation(row["id"]))
            except serializers.ValidationError as exc:
                raise serializers.ValidationError(
                    {field_key: "Form row ids must be UUIDs."}
                ) from exc
            if row_id in used_child_row_ids:
                raise serializers.ValidationError(
                    {field_key: "Form row ids must be unique within a detail."}
                )
            used_child_row_ids.add(row_id)
            values = row.get("values") or {}
            if not isinstance(values, dict):
                raise serializers.ValidationError(
                    {field_key: "Form row values must be an object."}
                )
            unknown_child_ids = set(values).difference(child_ids)
            if unknown_child_ids:
                raise serializers.ValidationError(
                    {
                        field_key: (
                            "Unknown child field ids: "
                            + ", ".join(sorted(unknown_child_ids))
                        )
                    }
                )
            canonical_values = {}
            current_values = current_rows_by_id.get(row_id, {})
            for child in child_fields:
                child_key = str(child.id)
                if child.field_type == RequirementFieldType.RULE_VALUE:
                    canonical_values[child_key] = None
                    continue
                canonical_values[child_key] = validate_requirement_leaf_value(
                    owner=owner,
                    field=child,
                    value=values.get(child_key, child.default_value),
                    enforce_required=field.is_active and child.is_active,
                    current_value=current_values.get(child_key),
                )
            validate_rule_values(
                child_fields,
                values,
                current_values,
                canonical_values,
                active=field.is_active,
            )
            if field.is_active and parsed_child_key is not None:
                parsed_items = canonical_values.get(parsed_child_key) or []
                if isinstance(parsed_items, list) and parsed_items:
                    file_name = str((parsed_items[0] or {}).get("name") or "").strip()
                    folded_name = file_name.casefold()
                    if folded_name:
                        next_count = seen_parsed_name_counts.get(folded_name, 0) + 1
                        # 只拦截新产生的同名项，避免早期已落库的历史同名行把整条需求的后续编辑与删除锁死
                        max_allowed = max(1, prev_parsed_name_counts.get(folded_name, 0))
                        if next_count > max_allowed:
                            raise serializers.ValidationError(
                                {
                                    field_key: (
                                        f"子表单「{field.name}」中已存在同名文件"
                                        f"「{file_name}」，请勿重复上传或使用相同文件名。"
                                    )
                                }
                            )
                        seen_parsed_name_counts[folded_name] = next_count
            canonical_rows.append({"id": row_id, "values": canonical_values})
        canonical[field_key] = canonical_rows
    validate_rule_values(roots, data, current_data, canonical, active=True)
    return canonical


class RequirementBuiltinWriteSerializer(serializers.Serializer):
    """一行需求的八个内置字段。

    与 data 平级：data 只装自定义字段，这里只装内置列。字段级的取值合法性交给
    DRF，跨行/跨表的规则（负责人是不是本工作区的人、父项在不在同一归属下、父项
    链会不会成环）放在 validate_requirement_builtin_values。
    """

    # 八个字段一律 required=False 且**不给 default**。
    #
    # 给了 default，DRF 会把没传的列也塞进 validated_data，于是「客户端真的提交了这一列」
    # 与「DRF 补了个缺省值」再也分不开 —— 一个只改标题的 PATCH 会带着其余列的缺省值到达
    # 写入层，把已填的值清空。缺省值改由 builtin_values_from_payload（新增路径）
    # 与 current_row 回填（更新路径）各自负责。
    title = serializers.CharField(
        max_length=TITLE_MAX_LENGTH, allow_blank=True, required=False
    )
    description_html = serializers.CharField(
        allow_blank=True, allow_null=True, required=False
    )
    # status 不在这里 —— 它是**交付状态轴**，走独立的状态写入口
    # （RequirementStatusWriteSerializer + utils/requirement_project.set_requirement_status），
    # 不算内容。网格的批量保存 payload 恒带全部八个内置列，所以这里选择静默忽略而不是
    # 报 400，值一律由 validate_requirement_builtin_values 从当前行/缺省值回填。
    priority = serializers.ChoiceField(
        choices=RequirementPriority.choices,
        required=False,
    )
    assignee_id = serializers.UUIDField(required=False, allow_null=True)
    start_date = serializers.DateField(required=False, allow_null=True)
    target_date = serializers.DateField(required=False, allow_null=True)
    parent_id = serializers.UUIDField(required=False, allow_null=True)

    def validate_description_html(self, value):
        if not value:
            return value
        is_valid, error_message, sanitized_html = validate_html_content(value)
        if not is_valid:
            raise serializers.ValidationError(
                error_message or "HTML content is not valid."
            )
        return sanitized_html if sanitized_html is not None else value

    def validate(self, attrs):
        start_date = attrs.get("start_date")
        target_date = attrs.get("target_date")
        if start_date and target_date and start_date > target_date:
            raise serializers.ValidationError(
                {"target_date": "The due date cannot be earlier than the start date."}
            )
        return attrs


def _validate_close_reason_attrs(
    attrs,
    *,
    workspace_id,
    require_close_reason=False,
    forbid_released=False,
):
    """校验状态合法性（客户需求禁止已发布）与关闭原因（关闭时按作用域要求必填，非关闭时清空）。"""
    status_value = attrs.get("status")
    if forbid_released and status_value == RequirementItemStatus.RELEASED:
        raise serializers.ValidationError({"status": "客户需求不支持「已发布」状态。"})

    if status_value != RequirementItemStatus.CLOSED:
        attrs["close_reason_id"] = None
        attrs["close_reason_note"] = ""
        return attrs

    close_reason_id = attrs.get("close_reason_id")
    if close_reason_id is None:
        if require_close_reason:
            raise serializers.ValidationError({"close_reason_id": "关闭客户需求时必须选择关闭原因。"})
        attrs["close_reason_note"] = (attrs.get("close_reason_note") or "").strip()
        return attrs

    from plane.db.models import DataDictionaryItem

    valid = DataDictionaryItem.objects.filter(
        id=close_reason_id,
        workspace_id=workspace_id,
        dictionary__key="customer_requirement_close_reason",
    ).exists()
    if not valid:
        raise serializers.ValidationError({"close_reason_id": "所选关闭原因无效。"})
    attrs["close_reason_note"] = (attrs.get("close_reason_note") or "").strip()
    return attrs


class RequirementStatusWriteSerializer(serializers.Serializer):
    """需求级交付状态的独立写入口。与内容 PATCH 分开：不带 version 乐观锁、不进
    内容 diff、评审中的行也能改（项目客户需求评审中禁关由视图把关）；closed 行改成任意非 closed 值即重开。"""

    status = serializers.ChoiceField(choices=RequirementItemStatus.choices)
    close_reason_id = serializers.UUIDField(required=False, allow_null=True)
    close_reason_note = serializers.CharField(
        required=False, allow_blank=True, default="", max_length=2000
    )

    def validate(self, attrs):
        workspace_id = self.context.get("workspace_id")
        require_close_reason = bool(self.context.get("require_close_reason"))
        forbid_released = bool(self.context.get("forbid_released"))
        return _validate_close_reason_attrs(
            attrs,
            workspace_id=workspace_id,
            require_close_reason=require_close_reason,
            forbid_released=forbid_released,
        )


class RequirementBulkScopeSerializer(serializers.Serializer):
    """批量设置使用范围：add 加上 / remove 去掉 / replace 换成这些产品。"""

    requirement_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False, max_length=1000)
    product_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=True)
    mode = serializers.ChoiceField(choices=["add", "remove", "replace"])


class RequirementScopeWriteSerializer(serializers.Serializer):
    """产品集需求的使用范围：整份替换成这批产品。空数组 = 不给任何产品用。"""

    product_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=True)


def validate_requirement_builtin_values(
    *, owner, values, parent_queryset, row_id=None, current_row=None
):
    """校验内置列里那些 DRF 管不到的部分，返回可直接当模型 kwargs 的完整八列。

    parent_queryset 是这一行所在的那一批行（已按归属过滤）—— 父项只能在这批里选，
    这样产品需求就不会指到标准库的条目上去。

    current_row 是更新路径上的那一行。**必须传**：builtin_values_from_payload 恒返回全
    八列，没有它，一个只改标题的 PATCH 会把其余列一起写成缺省值。有了 current_row，
    未提交的列沿用行上的当前值。

    status 永远走这条回填路径 —— 写序列化器根本不收它，所以「客户端提交的 status」这个
    概念不存在，行上是什么就还是什么。改写它的只有独立的状态写入口与两条自动推进
    （utils/requirement_project）。内容写路径落库时也不写这一列。
    """
    values = dict(values or {})
    values.pop("status", None)
    if current_row is not None:
        submitted = set(values.keys())
        for column in BUILTIN_COLUMNS:
            if column not in submitted:
                values[column] = field_attr(current_row, column)

    # 未纳入标准库的内置列在库里既不展示也不该存在（集合按需求类型布局解析，status
    # 恒在其中）。这里是库写入路径的唯一执行点。
    if isinstance(owner, RequirementLibrary):
        for column in library_hidden_builtin_columns(owner.requirement_type):
            values[column] = BUILTIN_COLUMN_DEFAULTS[column]

    assignee_id = values.get("assignee_id")
    # 与下面父项的规则同一个道理：只拦**新指派**。负责人离开工作区后，他名下的需求
    # 仍然要能改标题、改描述 —— 回填出来的旧值不该让整行写不动
    current_assignee_id = (
        str(field_attr(current_row, "assignee_id"))
        if current_row is not None and field_attr(current_row, "assignee_id")
        else None
    )
    if assignee_id and str(assignee_id) != current_assignee_id:
        eligible_ids = get_requirement_eligible_user_ids(
            workspace_id=owner.workspace_id,
            user_ids=[assignee_id],
        )
        if assignee_id not in eligible_ids:
            raise serializers.ValidationError(
                {"assignee_id": "The selected member is not active in this workspace."}
            )

    parent_id = values.get("parent_id")
    if parent_id:
        if row_id and str(parent_id) == str(row_id):
            raise serializers.ValidationError(
                {"parent_id": "A requirement cannot be its own parent."}
            )
        # 一次取全这批行的父指针，逐级 get 会在深层级上退化成 N 次查询
        parent_by_id = {}
        status_by_id = {}
        for item_id, item_parent_id, item_status in parent_queryset.values_list(
            "id", "parent_id", "status"
        ):
            parent_by_id[str(item_id)] = str(item_parent_id) if item_parent_id else None
            status_by_id[str(item_id)] = item_status
        if str(parent_id) not in parent_by_id:
            raise serializers.ValidationError(
                {"parent_id": "The parent requirement was not found in this scope."}
            )
        # 已关闭的需求不进任何关联选择器，父项也不例外。只拦**新指派**：更新路径会从
        # current_row 回填 parent_id，无条件拦会让已关闭父项下的所有子需求改不了任何内容
        current_parent_id = (
            str(field_attr(current_row, "parent_id"))
            if current_row is not None and field_attr(current_row, "parent_id")
            else None
        )
        if (
            str(parent_id) != current_parent_id
            and status_by_id.get(str(parent_id)) == RequirementItemStatus.CLOSED
        ):
            raise serializers.ValidationError(
                {"parent_id": "A closed requirement cannot be selected as parent."}
            )
        if row_id:
            seen = set()
            cursor = str(parent_id)
            while cursor is not None and cursor not in seen:
                if cursor == str(row_id):
                    raise serializers.ValidationError(
                        {"parent_id": "This parent would create a cycle."}
                    )
                seen.add(cursor)
                cursor = parent_by_id.get(cursor)

    return builtin_values_from_payload(values)


class RequirementConfigurationConflict(Exception):
    pass


ROW_FIELDS = [
    "id",
    "product_id",
    "project_id",
    "library_id",
    "requirement_type_id",
    # 作用域内自增序号 + 展示编号。产品/项目行的 display_id 是服务端拼的
    # ECOM-1（前缀是每个 RowLayer 的常量，从 context 拿，零查询）；库条目的
    # display_id 直接就是手填的 code。
    "sequence_id",
    "code",
    "display_id",
    # 标准库出处。source_library_id 是裸 UUID（不是外键），前缀按页批量解析，
    # 见 BaseRequirementRowViewSet._row_context。手工创建的行三个都是 None。
    "source_library_id",
    "source_sequence_id",
    "source_display_id",
    # 产品集相关（utils/requirement_scope.py）。origin_display_id：这条是从产品集的哪条需求
    # 「转为自有」来的（MP01-3），不是转来的为 None。scope_product_ids：产品集需求的使用范围
    # （引用它的产品 id），只有产品集的需求列表会带映射，别处为 None。
    # 产品页里一行是不是引用，前端看 product_id 是否等于当前产品。
    "origin_display_id",
    "scope_product_ids",
    # 这一行是从产品集引用进来的（只在产品的需求列表里为 True）：内容只读，
    # 整条跟随产品集、只读，要改先转为自有
    "is_reference",
    *BUILTIN_COLUMNS,
    # 关单原因三列（非内容只读输出，不进 BUILTIN_COLUMNS / 版本快照 / diff）
    "close_reason_id",
    "close_reason_detail",
    "close_reason_note",
    "closed_at",
    # 客户需求全生命周期工作台扩展字段
    "customer_category_id",
    "customer_category_detail",
    "customer_source_id",
    "customer_source_detail",
    "customer_stakeholder_ids",
    "customer_stakeholders_detail",
    "origin_ref",
    "lifecycle_stage",
    "lifecycle_stage_override",
    "effective_approval_state",
    "last_change_rejected",
    "consensus_summary",
    "analysis_completion",
    "acceptance_summary",
    "implementation_summary",
    "assignee_detail",
    "assignee_ids",
    "assignees_detail",
    "created_by_detail",
    # 模块挂靠（只读输出）。模块不是内容：不在 BUILTIN_COLUMNS 里、不进版本
    # 快照与变更单 diff，写入口是 set-module 端点与创建时的 module_id。
    # module_name 随行拍平，网格模块列与详情抽屉直接用，不用前端再解析树。
    "module_id",
    "module_name",
    "data",
    # 需求级附件（只读输出）。算内容但不是内置列，写入口是更新载荷顶层的 attachments。
    "attachments",
    "sort_order",
    # 乐观锁计数器。与审批版本链（approved_version）是两个完全不同的数字，前端把它
    # 叫 lock_version 以免混淆。
    "version",
    "approval_state",
    "approved_version",
    "pending_change_request_id",
    "pending_change_type",
    "is_locked",
    "can_submit_review",
    "can_withdraw",
    # 这条需求被哪些项目引用（RequirementProject）。只有产品需求列表会注解它，
    # 别处拿不到注解时返回 []，见 utils/requirement_project.annotate_project_ids。
    "project_ids",
    # 关联的需求澄清（Q&A）数量；由研发需求（产品/项目）与项目客户需求列表注解，别处默认 0
    "clarification_count",
    "created_at",
    "updated_at",
    "created_by",
    "updated_by",
]


class RequirementSerializer(BaseSerializer):
    """一条需求条目。

    八个内置字段是行上的平铺键，与 data 平级；data 只装自定义字段（key 是字段 UUID）。
    前端因此有两组列：固定的内置列 + 需求类型给的自定义列。

    审批态的四个派生字段（approval_state / is_locked / can_*）一律由服务端算 —— 前端
    从 pending_change_request_id 反推会漏掉权限这一维。
    """

    approval_state = serializers.CharField(read_only=True)
    is_locked = serializers.BooleanField(read_only=True)
    pending_change_request_id = serializers.SerializerMethodField()
    pending_change_type = serializers.SerializerMethodField()
    can_submit_review = serializers.SerializerMethodField()
    can_withdraw = serializers.SerializerMethodField()
    display_id = serializers.SerializerMethodField()
    source_display_id = serializers.SerializerMethodField()
    origin_display_id = serializers.SerializerMethodField()
    scope_product_ids = serializers.SerializerMethodField()
    is_reference = serializers.SerializerMethodField()
    project_ids = serializers.SerializerMethodField()
    clarification_count = serializers.SerializerMethodField()
    module_name = serializers.SerializerMethodField()
    close_reason_detail = serializers.SerializerMethodField()
    customer_category_detail = serializers.SerializerMethodField()
    customer_source_detail = serializers.SerializerMethodField()
    customer_stakeholder_ids = serializers.SerializerMethodField()
    customer_stakeholders_detail = serializers.SerializerMethodField()
    origin_ref = serializers.SerializerMethodField()
    lifecycle_stage = serializers.SerializerMethodField()
    effective_approval_state = serializers.CharField(read_only=True)
    consensus_summary = serializers.SerializerMethodField()
    analysis_completion = serializers.SerializerMethodField()
    acceptance_summary = serializers.SerializerMethodField()
    implementation_summary = serializers.SerializerMethodField()
    assignee_detail = serializers.SerializerMethodField()
    assignee_ids = serializers.SerializerMethodField()
    assignees_detail = serializers.SerializerMethodField()
    created_by_detail = serializers.SerializerMethodField()

    def to_representation(self, instance):
        from plane.utils.attachment_field import (
            enrich_attachment_refs,
            enrich_requirement_data_attachments,
        )

        data = super().to_representation(instance)
        attachments = data.get("attachments")
        if isinstance(attachments, list) and attachments:
            data["attachments"] = enrich_attachment_refs(
                attachments,
                request=self.context.get("request"),
                assets_by_id=self.context.get("assets_by_id"),
                zone_restricted=self.context.get("zone_restricted"),
                asset_zones=self.context.get("asset_zones"),
            )
        custom_data = data.get("data")
        if isinstance(custom_data, dict) and custom_data:
            data["data"] = enrich_requirement_data_attachments(
                custom_data,
                request=self.context.get("request"),
                assets_by_id=self.context.get("assets_by_id"),
                zone_restricted=self.context.get("zone_restricted"),
                asset_zones=self.context.get("asset_zones"),
            )
        return data

    def _attachments_with_can_download(self, attachments):
        """附件引用是存在行上的 JSON，没有资产对象；大网用户按归属映射补 can_download。

        走 _row_context 的列表带 asset_zones 按批查过；别的入口缺映射时才逐行查一次。
        """
        from plane.utils.network_zone import (
            asset_zone_map,
            requester_restricted,
            zone_downloadable,
        )

        restricted = self.context.get("zone_restricted")
        if restricted is None:
            request = self.context.get("request")
            restricted = requester_restricted(request) if request is not None else False
        zones = self.context.get("asset_zones")
        if restricted and zones is None:
            zones = asset_zone_map(
                ref.get("asset_id") for ref in attachments if isinstance(ref, dict)
            )
        return [
            {
                **ref,
                "can_download": zone_downloadable(
                    (zones or {}).get(str(ref.get("asset_id"))), restricted
                ),
            }
            if isinstance(ref, dict)
            else ref
            for ref in attachments
        ]

    class Meta:
        model = Requirement
        fields = ROW_FIELDS
        read_only_fields = fields

    def get_project_ids(self, obj):
        # 没注解就是 [] 而不是 None —— 前端直接 map，
        # 少一处 ?? [] 就少一处忘了写的机会
        return [str(item) for item in getattr(obj, "project_ids", None) or []]

    def get_clarification_count(self, obj):
        return int(getattr(obj, "clarification_count", 0) or 0)

    def get_module_name(self, obj):
        if not obj.module_id:
            return None
        # 优先走 context 的批量映射（_row_context 会带，写路径的内存实例靠它免 N+1）；
        # 列表入口没带映射时退回 FK 取值 —— 那些 queryset 都 select_related("module") 了
        names = self.context.get("module_names")
        if names is not None:
            return names.get(str(obj.module_id))
        return obj.module.name if obj.module else None

    def get_close_reason_detail(self, obj):
        if not obj.close_reason_id:
            return None
        close_reasons = self.context.get("close_reason_map")
        if close_reasons is not None:
            return close_reasons.get(str(obj.close_reason_id))
        item = obj.close_reason
        if item is None:
            return None
        return {"id": str(item.id), "label": item.label, "color": item.color}

    def _dict_item_detail(self, obj, attr_id, attr_obj):
        item_id = getattr(obj, attr_id, None)
        if not item_id:
            return None
        dict_map = self.context.get("dict_item_map") or self.context.get("close_reason_map")
        if dict_map is not None and str(item_id) in dict_map:
            return dict_map.get(str(item_id))
        item = getattr(obj, attr_obj, None)
        if item is None:
            return None
        return {"id": str(item.id), "label": item.label, "color": item.color}

    def get_customer_category_detail(self, obj):
        return self._dict_item_detail(obj, "customer_category_id", "customer_category")

    def get_customer_source_detail(self, obj):
        return self._dict_item_detail(obj, "customer_source_id", "customer_source")

    def _stakeholders_detail_list(self, obj):
        raw_ids = getattr(obj, "customer_stakeholder_ids", None)
        if not isinstance(raw_ids, list) or not raw_ids:
            return []
        ordered = []
        seen = set()
        for raw in raw_ids:
            if not raw:
                continue
            sid = str(raw).strip()
            if sid and sid not in seen:
                seen.add(sid)
                ordered.append(sid)
        if not ordered:
            return []
        dict_map = self.context.get("dict_item_map")
        if dict_map is not None:
            return [dict_map[sid] for sid in ordered if sid in dict_map]
        from plane.db.models import DataDictionaryItem

        found = {
            str(item.id): {"id": str(item.id), "label": item.label, "color": item.color}
            for item in DataDictionaryItem.objects.filter(id__in=ordered).only(
                "id", "label", "color"
            )
        }
        return [found[sid] for sid in ordered if sid in found]

    def get_customer_stakeholder_ids(self, obj):
        return [item["id"] for item in self._stakeholders_detail_list(obj)]

    def get_customer_stakeholders_detail(self, obj):
        return self._stakeholders_detail_list(obj)

    def get_origin_ref(self, obj):
        if not obj.project_id:
            return None
        from plane.utils.customer_requirement_workbench import normalize_origin_ref

        return normalize_origin_ref(getattr(obj, "origin_ref", None))

    def _workbench_metrics(self, obj):
        if not obj.project_id:
            return None
        metrics_map = self.context.get("customer_workbench_metrics")
        if metrics_map is not None and str(obj.id) in metrics_map:
            return metrics_map[str(obj.id)]
        from plane.utils.customer_requirement_workbench import (
            prefetch_customer_workbench_metrics,
        )

        computed = prefetch_customer_workbench_metrics([obj])
        return computed.get(str(obj.id))

    def get_lifecycle_stage(self, obj):
        m = self._workbench_metrics(obj)
        return m.get("lifecycle_stage") if m else None

    def get_consensus_summary(self, obj):
        m = self._workbench_metrics(obj)
        return m.get("consensus_summary") if m else None

    def get_analysis_completion(self, obj):
        m = self._workbench_metrics(obj)
        return m.get("analysis_completion") if m else None

    def get_acceptance_summary(self, obj):
        m = self._workbench_metrics(obj)
        return m.get("acceptance_summary") if m else None

    def get_implementation_summary(self, obj):
        m = self._workbench_metrics(obj)
        return m.get("implementation_summary") if m else None

    def _user_detail(self, user_id):
        if not user_id:
            return None
        user_map = self.context.get("user_lite_map")
        if user_map is not None:
            return user_map.get(str(user_id))
        return None

    def get_assignee_detail(self, obj):
        return self._user_detail(obj.assignee_id)

    def get_assignee_ids(self, obj):
        m = self._workbench_metrics(obj)
        if m and isinstance(m.get("assignee_ids"), list):
            return m["assignee_ids"]
        return [str(obj.assignee_id)] if obj.assignee_id else []

    def get_assignees_detail(self, obj):
        ids = self.get_assignee_ids(obj)
        if not ids:
            return []
        details = []
        for uid in ids:
            item = self._user_detail(uid)
            if item is not None:
                details.append(item)
        return details

    def get_created_by_detail(self, obj):
        return self._user_detail(obj.created_by_id)

    def _origin_identifiers(self, obj):
        """「转为自有」来源产品集的编号映射。_row_context 按批给；别的入口没带时
        只对转来的行逐行补查（这种行很少，不值得让每个入口都去准备映射）。"""
        identifiers = self.context.get("origin_identifiers")
        if identifiers is None and obj.sub_sequence_id is not None:
            identifiers = origin_identifier_map([obj])
        return identifiers or {}

    def get_origin_display_id(self, obj):
        return origin_display_id(obj, self._origin_identifiers(obj))

    def get_is_reference(self, obj):
        # mark_references 在引用行上留的记号
        return getattr(obj, "reference_scope_id", None) is not None

    def get_scope_product_ids(self, obj):
        scope_products = self.context.get("scope_product_ids")
        if scope_products is None:
            return None
        return [str(product_id) for product_id in scope_products.get(obj.id, [])]

    def get_display_id(self, obj):
        # 库条目的编号是用户手填的 code，不做任何拼接
        if obj.library_id:
            return obj.code
        # 转为自有的行沿用来源的主编号 + 副编号（MP01-3-1）
        converted = converted_display_id(obj, self._origin_identifiers(obj))
        if converted:
            return converted
        # 产品/项目作用域前缀对一批行是常量 —— 一个 RowLayer 只服务一个产品/项目；
        # 产品引用了产品集需求时同一页混着两种前缀，由 row_scope_identifiers 逐行给
        prefix = (self.context.get("row_scope_identifiers") or {}).get(
            obj.product_id
        ) or self.context.get("scope_identifier")
        if not prefix or obj.sequence_id is None:
            return None
        return f"{prefix}-{obj.sequence_id}"

    def get_source_display_id(self, obj):
        if not obj.source_library_id:
            return None
        # 实时跟随来源库条目当前的手填编号（source_display_id_map 按批反查）。
        # 拿不到映射说明调用方用的是 _serializer_context 而不是 _row_context ——
        # 这时来源编号会静默消失（不报错），排查从这里开始
        return (self.context.get("source_display_ids") or {}).get(
            f"{obj.source_library_id}:{obj.source_sequence_id}"
        )

    def get_pending_change_request_id(self, obj):
        value = getattr(obj, "pending_change_request_id", None)
        return str(value) if value else None

    def get_pending_change_type(self, obj):
        return getattr(obj, "pending_change_type", None)

    def _can_write(self):
        return bool(self.context.get("can_write"))

    def get_can_submit_review(self, obj):
        # 标准库条目不走审批；在评审中的行也不能重复提交；已关闭的行内容只读，
        # 不能提内容评审（「申请删除」走行菜单，不看这个信号）
        if (
            obj.library_id
            or obj.pending_change_item_id
            or obj.status == RequirementItemStatus.CLOSED
            # 引用的需求内容归产品集，评审也在产品集里提
            or self.get_is_reference(obj)
        ):
            return False
        return self._can_write() and obj.approval_state != "approved"

    def get_can_withdraw(self, obj):
        if not obj.pending_change_item_id or self.get_is_reference(obj):
            return False
        request = self.context.get("request")
        user = getattr(request, "user", None)
        submitter_id = getattr(obj, "pending_change_submitted_by", None)
        if user is None or user.is_anonymous or submitter_id is None:
            return False
        return str(submitter_id) == str(user.id)


class _RequirementBuiltinWriteMixin:
    """写入路径共用的内置字段校验。

    context 里要有 owner 与 parent_queryset —— 后者划定父项的可选范围（这一行所在
    的那一批行），由视图从 RowLayer 传进来。
    """

    def resolve_builtin(self, attrs, *, row_id=None, current_row=None):
        return validate_requirement_builtin_values(
            owner=self.context["owner"],
            values=attrs.get("builtin") or {},
            parent_queryset=self.context["parent_queryset"],
            current_row=current_row,
            row_id=row_id,
        )


class _RequirementCodeWriteMixin:
    """库条目手填编号（code）的写入校验。

    刻意**不校验格式** —— 只有两条规则：非空、库内唯一（不含软删，口径同
    req_unique_library_code_active）。建行可以不带编号（行内新增的空行），由工厂
    补「库标识-序号」占位编号；已有的编号不能清空。产品/项目路径带 code 会被显式
    拒绝，而不是静默丢弃 —— 尽早暴露用错端点的客户端。
    """

    def resolve_code(self, attrs, *, on_create, row_id=None):
        owner = self.context["owner"]
        if not isinstance(owner, RequirementLibrary):
            if "code" in attrs:
                raise serializers.ValidationError(
                    {"code": "Only library items accept a manual code."}
                )
            return attrs
        code = (attrs.get("code") or "").strip()
        if not code:
            if on_create:
                # 建行不带编号 = 让工厂补占位编号（见 _new_library_item）
                attrs.pop("code", None)
                return attrs
            if "code" not in attrs:
                # update 不带 code = 不改编号
                return attrs
            raise serializers.ValidationError({"code": "REQUIREMENT_CODE_REQUIRED"})
        duplicates = Requirement.objects.filter(library=owner, code=code)
        if row_id:
            duplicates = duplicates.exclude(pk=row_id)
        if duplicates.exists():
            raise serializers.ValidationError(
                {"code": "REQUIREMENT_CODE_ALREADY_EXISTS"}
            )
        attrs["code"] = code
        return attrs


class _RequirementCustomerExtensionWriteMixin:
    """项目客户需求专属结构化属性校验（分类、来源、原始需求出处）。"""

    def resolve_customer_extensions(self, attrs):
        owner = self.context.get("owner")
        project_id = getattr(owner, "project_id", None)
        if not project_id:
            return attrs

        from plane.utils.customer_requirement_workbench import (
            normalize_origin_ref,
            validate_customer_dictionary_item,
            validate_customer_dictionary_items,
        )

        if "customer_category_id" in attrs and attrs["customer_category_id"] is not None:
            item = validate_customer_dictionary_item(
                owner.workspace_id,
                attrs["customer_category_id"],
                "customer_requirement_type",
            )
            if item is None:
                raise serializers.ValidationError(
                    {"customer_category_id": "无效的客户需求分类字典项。"}
                )

        if "customer_source_id" in attrs and attrs["customer_source_id"] is not None:
            item = validate_customer_dictionary_item(
                owner.workspace_id,
                attrs["customer_source_id"],
                "customer_requirement_source",
            )
            if item is None:
                raise serializers.ValidationError(
                    {"customer_source_id": "无效的客户需求来源字典项。"}
                )

        if "customer_stakeholder_ids" in attrs:
            ordered_ids, invalid_ids = validate_customer_dictionary_items(
                owner.workspace_id,
                attrs["customer_stakeholder_ids"],
                "customer_requirement_stakeholder",
            )
            if invalid_ids:
                raise serializers.ValidationError(
                    {"customer_stakeholder_ids": "部分所选需求相关方不是有效的字典项。"}
                )
            attrs["customer_stakeholder_ids"] = ordered_ids

        if "origin_ref" in attrs:
            attrs["origin_ref"] = normalize_origin_ref(attrs["origin_ref"])

        if "assignee_ids" in attrs:
            raw_ids = list(dict.fromkeys(attrs["assignee_ids"] or []))
            if raw_ids:
                eligible_ids = get_requirement_eligible_user_ids(
                    workspace_id=owner.workspace_id,
                    user_ids=raw_ids,
                )
                invalid = [uid for uid in raw_ids if uid not in eligible_ids]
                if invalid:
                    raise serializers.ValidationError(
                        {"assignee_ids": "部分所选负责人不是当前工作区的活跃成员。"}
                    )
            attrs["assignee_ids"] = raw_ids

        return attrs


class RequirementCreateSerializer(
    _RequirementBuiltinWriteMixin,
    _RequirementCodeWriteMixin,
    _RequirementCustomerExtensionWriteMixin,
    serializers.Serializer,
):
    """新增一条需求。

    必须指明这行绑定哪个需求类型 —— 字段由类型提供，data 也按该类型的字段校验。
    标准库的条目不用传，库本身就固定了类型（default_requirement_type_id）。
    """

    data = serializers.DictField(required=False, default=dict)
    builtin = RequirementBuiltinWriteSerializer(required=False, default=dict)
    requirement_type_id = serializers.UUIDField(required=False)
    before_id = serializers.UUIDField(required=False, allow_null=True)
    after_id = serializers.UUIDField(required=False, allow_null=True)
    # 创建时随行挂模块（左侧树选中某模块后新建自动挂靠）。模块不是内容，所以
    # 不进 builtin；更新走 set-module 端点，RequirementUpdateSerializer 不收它。
    module_id = serializers.UUIDField(required=False, allow_null=True)
    # 库条目手填编号，库作用域必填（resolve_code）；产品/项目路径不接受。
    # 顶层字段而不是 builtin 键 —— builtin 同时是产品路径的写载荷。
    code = serializers.CharField(required=False, allow_blank=True, max_length=255)
    attachments = serializers.JSONField(required=False)
    # 项目客户需求扩展写字段
    customer_category_id = serializers.UUIDField(required=False, allow_null=True)
    customer_source_id = serializers.UUIDField(required=False, allow_null=True)
    customer_stakeholder_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False
    )
    origin_ref = serializers.DictField(required=False)
    assignee_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False
    )
    first_acceptance_criterion = serializers.CharField(
        required=False, allow_blank=True, max_length=2000
    )

    _TOP_LEVEL_BUILTIN_KEYS = (
        "title",
        "description_html",
        "status",
        "priority",
        "assignee_id",
        "start_date",
        "target_date",
        "parent_id",
    )

    def to_internal_value(self, data):
        if isinstance(data, dict) and any(
            k in data for k in self._TOP_LEVEL_BUILTIN_KEYS
        ):
            copied = dict(data)
            raw_builtin = copied.get("builtin")
            merged_builtin = dict(raw_builtin) if isinstance(raw_builtin, dict) else {}
            for k in self._TOP_LEVEL_BUILTIN_KEYS:
                if k in copied and k not in merged_builtin:
                    merged_builtin[k] = copied[k]
            copied["builtin"] = merged_builtin
            data = copied
        return super().to_internal_value(data)

    def validate_attachments(self, value):
        return _canonical_asset_values(
            self.context["owner"],
            value,
            with_meta=True,
            current_value=None,
            allow_editable_meta=True,
            preserve_legacy_unchanged=True,
        )

    def validate(self, attrs):
        if attrs.get("before_id") and attrs.get("after_id"):
            raise serializers.ValidationError(
                "Only one insertion anchor can be provided."
            )

        module_id = attrs.get("module_id")
        if module_id:
            scope = module_scope_filter(self.context["owner"])
            if scope is None or not RequirementModule.objects.filter(
                id=module_id, **scope
            ).exists():
                raise serializers.ValidationError(
                    {"module_id": "The module was not found."}
                )

        resolver = self.context["requirement_type_resolver"]
        requirement_type_id = attrs.get("requirement_type_id") or self.context.get(
            "default_requirement_type_id"
        )
        if requirement_type_id is None:
            raise serializers.ValidationError(
                {"requirement_type_id": "This field is required."}
            )
        if resolver.resolve(requirement_type_id) is None:
            raise serializers.ValidationError(
                {"requirement_type_id": "The requirement type was not found."}
            )

        attrs["requirement_type_id"] = requirement_type_id
        owner = self.context["owner"]
        specs = resolver.specs(requirement_type_id)
        if getattr(owner, "project_id", None) and not attrs.get("data"):
            # 项目客户需求采用固定核心属性，未传自定义字段 data 时跳过必填自定义字段阻塞
            attrs["data"] = {}
        else:
            attrs["data"] = validate_requirement_data(
                owner=owner,
                data=attrs.get("data") or {},
                fields=specs,
            )
        attrs["builtin"] = self.resolve_builtin(attrs)
        attrs = self.resolve_customer_extensions(attrs)
        return self.resolve_code(attrs, on_create=True)


class RequirementUpdateSerializer(
    _RequirementBuiltinWriteMixin,
    _RequirementCodeWriteMixin,
    _RequirementCustomerExtensionWriteMixin,
    serializers.Serializer,
):
    """更新一条需求。

    不接受 requirement_type_id —— 行与需求类型的绑定创建后不可变，调用方按行上
    已存的 requirement_type_id 取字段传进 context["fields"]。
    """

    data = serializers.DictField(required=False)
    builtin = RequirementBuiltinWriteSerializer(required=False, default=dict)
    version = serializers.IntegerField(min_value=1)
    # 库条目手填编号；不带 = 不改。产品/项目路径不接受。
    code = serializers.CharField(required=False, allow_blank=True, max_length=255)
    # 需求级附件整组替换；不带 = 不改。产品与库条目两侧都收。
    attachments = serializers.JSONField(required=False)
    # 项目客户需求扩展写字段
    customer_category_id = serializers.UUIDField(required=False, allow_null=True)
    customer_source_id = serializers.UUIDField(required=False, allow_null=True)
    customer_stakeholder_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False
    )
    origin_ref = serializers.DictField(required=False)
    assignee_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False
    )

    def validate_data(self, value):
        current_row = self.context.get("current_row")
        return validate_requirement_data(
            owner=self.context["owner"],
            data=value,
            fields=self.context["fields"],
            current_data=getattr(current_row, "data", None),
        )

    def validate_attachments(self, value):
        current_row = self.context.get("current_row")
        return _canonical_asset_values(
            self.context["owner"],
            value,
            with_meta=True,
            current_value=getattr(current_row, "attachments", None),
            allow_editable_meta=True,
            preserve_legacy_unchanged=True,
        )

    def validate(self, attrs):
        current_row = self.context.get("current_row")
        if "data" not in attrs:
            attrs["data"] = deepcopy(getattr(current_row, "data", None) or {})
        attrs["builtin"] = self.resolve_builtin(
            attrs,
            row_id=self.context["row_id"],
            current_row=current_row,
        )
        attrs = self.resolve_customer_extensions(attrs)
        return self.resolve_code(
            attrs, on_create=False, row_id=self.context["row_id"]
        )


class RequirementBatchCreateSerializer(RequirementCreateSerializer):
    client_id = serializers.UUIDField()


class RequirementBatchUpdateSerializer(
    _RequirementBuiltinWriteMixin, _RequirementCodeWriteMixin, serializers.Serializer
):
    """批量更新的一项：按行自己的需求类型校验 data。

    validate_data 看不到同级的 id，所以校验整体放在 validate 里做。
    """

    id = serializers.UUIDField()
    data = serializers.DictField()
    builtin = RequirementBuiltinWriteSerializer(required=False, default=dict)
    version = serializers.IntegerField(min_value=1)
    # 库条目手填编号；不带 = 不改。产品/项目路径不接受。
    code = serializers.CharField(required=False, allow_blank=True, max_length=255)

    def validate(self, attrs):
        row_requirement_types = self.context["row_requirement_types"]
        requirement_type_id = row_requirement_types.get(attrs["id"])
        if requirement_type_id is None:
            raise serializers.ValidationError(
                {"id": "The requirement was not found."}
            )
        current_row = (self.context.get("rows_by_id") or {}).get(attrs["id"])
        attrs["data"] = validate_requirement_data(
            owner=self.context["owner"],
            data=attrs["data"],
            fields=self.context["requirement_type_resolver"].specs(
                requirement_type_id
            ),
            current_data=getattr(current_row, "data", None),
        )
        attrs["builtin"] = self.resolve_builtin(
            attrs,
            row_id=attrs["id"],
            current_row=current_row,
        )
        return self.resolve_code(attrs, on_create=False, row_id=attrs["id"])


class RequirementBatchDeleteSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    version = serializers.IntegerField(min_value=1)


class RequirementImportSerializer(serializers.Serializer):
    """从标准库导入条目到产品需求。

    只收归属与条目，不收 data —— data 是从库条目原样拷过来的。两侧引用的是同一个
    需求类型，字段 UUID 因此完全一致，不需要任何重映射。
    """

    library_id = serializers.UUIDField()
    # 一次收完，调用方**不要**自己切批：remap_imported_parents 只在本批内部重接父项，
    # 分批会让跨批的父子对静默丢掉层级。弹窗支持「勾整库」之后这个上限是会被摸到的，
    # 所以放宽而不是让前端切片（单次事务本来就已经锁了整个作用域，收多点不多锁什么）。
    item_ids = serializers.ListField(
        child=serializers.UUIDField(), allow_empty=False, max_length=2000
    )
    before_id = serializers.UUIDField(required=False, allow_null=True)
    after_id = serializers.UUIDField(required=False, allow_null=True)
    # 导入到的目标产品模块；空 = 未归类。include_submodules=True 时将源库完整目录结构挂到该模块下
    module_id = serializers.UUIDField(required=False, allow_null=True)
    include_submodules = serializers.BooleanField(required=False, default=False)
    # 批量导入时统一设置的负责人；不传或空则沿用默认导入逻辑
    assignee_id = serializers.UUIDField(required=False, allow_null=True)

    def validate(self, attrs):
        if attrs.get("before_id") and attrs.get("after_id"):
            raise serializers.ValidationError(
                "Only one insertion anchor can be provided."
            )
        assignee_id = attrs.get("assignee_id")
        owner = self.context.get("owner")
        if assignee_id and owner is not None:
            eligible_ids = get_requirement_eligible_user_ids(
                workspace_id=owner.workspace_id,
                user_ids=[assignee_id],
            )
            if assignee_id not in eligible_ids:
                raise serializers.ValidationError(
                    {"assignee_id": "The selected member is not active in this workspace."}
                )
        attrs["item_ids"] = list(dict.fromkeys(attrs["item_ids"]))
        return attrs


class RequirementSetModuleSerializer(serializers.Serializer):
    """批量挂靠 / 移动需求到模块。

    module_id 必传：显式传 null 才是「移回全部（取消挂靠）」，漏传按参数缺失报错，
    避免把误发的空请求当成批量摘除。
    """

    requirement_ids = serializers.ListField(
        child=serializers.UUIDField(), allow_empty=False
    )
    module_id = serializers.UUIDField(required=True, allow_null=True)

    def validate_requirement_ids(self, value):
        return list(dict.fromkeys(value))


BULK_EDITABLE_CUSTOM_FIELD_TYPES = frozenset(
    {
        RequirementFieldType.TEXT,
        RequirementFieldType.MEMBER,
        RequirementFieldType.SELECT,
        RequirementFieldType.BOOLEAN,
    }
)

BULK_BUILTIN_FIELD_KEYS = (
    "status",
    "priority",
    "assignee_id",
    "start_date",
    "target_date",
)


class RequirementSubformRowTargetSerializer(serializers.Serializer):
    requirement_id = serializers.UUIDField()
    row_ids = serializers.ListField(
        child=serializers.UUIDField(), allow_empty=False, max_length=500
    )

    def validate_row_ids(self, value):
        return [str(item) for item in dict.fromkeys(value)]


class RequirementSubformBulkOperationSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=["update", "delete"])
    form_id = serializers.UUIDField()
    targets = RequirementSubformRowTargetSerializer(
        many=True, allow_empty=False, max_length=1000
    )
    values = serializers.DictField(required=False)


class RequirementBulkUpdateSerializer(serializers.Serializer):
    """需求网格勾选后的批量改属性（支持整条需求级修改 + 按子表单记录行单独勾选精准修改/删除）。

    契约同用例批量面板：「出现即修改，未传保持不变」；可空列显式传 null 表示清空。
    """

    requirement_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_empty=False, max_length=5000
    )
    visible_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, default=list, max_length=200
    )
    status = serializers.ChoiceField(
        choices=RequirementItemStatus.choices, required=False
    )
    close_reason_id = serializers.UUIDField(required=False, allow_null=True)
    close_reason_note = serializers.CharField(
        required=False, allow_blank=True, default="", max_length=2000
    )
    priority = serializers.ChoiceField(
        choices=RequirementPriority.choices, required=False
    )
    assignee_id = serializers.UUIDField(required=False, allow_null=True)
    start_date = serializers.DateField(required=False, allow_null=True)
    target_date = serializers.DateField(required=False, allow_null=True)
    custom_fields = serializers.DictField(required=False)
    subform_fields = serializers.DictField(required=False)
    subform_operation = RequirementSubformBulkOperationSerializer(required=False)

    def validate_requirement_ids(self, value):
        return list(dict.fromkeys(value))

    def validate_visible_ids(self, value):
        return list(dict.fromkeys(value))

    def validate(self, attrs):
        owner = self.context.get("owner")
        fields = self.context.get("fields") or []

        active_roots = {}
        active_children_by_parent = {}
        for field in fields:
            if not bool(field_attr(field, "is_active", True)):
                continue
            parent_id = field_attr(field, "parent_field_id")
            if parent_id is None:
                active_roots[str(field_attr(field, "id"))] = field
            else:
                active_children_by_parent.setdefault(str(parent_id), {})[
                    str(field_attr(field, "id"))
                ] = field

        def validate_child_values_map(form_key, raw_child_map):
            form_field = active_roots.get(form_key)
            if (
                form_field is None
                or field_attr(form_field, "field_type") != RequirementFieldType.FORM
            ):
                raise serializers.ValidationError(
                    {"subform_fields": f"子表单字段不存在或已停用：{form_key}"}
                )
            if not isinstance(raw_child_map, dict) or not raw_child_map:
                raise serializers.ValidationError(
                    {"subform_fields": "请至少选择一项要修改的子表单字段。"}
                )
            child_lookup = active_children_by_parent.get(form_key, {})
            canonical_children = {}
            for raw_child_id, raw_val in raw_child_map.items():
                child_key = str(raw_child_id)
                child_field = child_lookup.get(child_key)
                if child_field is None:
                    raise serializers.ValidationError(
                        {"subform_fields": f"子表单子字段不存在或已停用：{child_key}"}
                    )
                child_type = field_attr(child_field, "field_type")
                child_name = field_attr(child_field, "name")
                if child_type not in BULK_EDITABLE_CUSTOM_FIELD_TYPES:
                    raise serializers.ValidationError(
                        {"subform_fields": f"子字段「{child_name}」不支持批量修改。"}
                    )
                try:
                    canonical_children[child_key] = validate_requirement_leaf_value(
                        owner=owner,
                        field=child_field,
                        value=raw_val,
                        enforce_required=True,
                    )
                except serializers.ValidationError as exc:
                    raise serializers.ValidationError(
                        {child_key: exc.detail}
                    ) from exc
            return form_field, canonical_children

        # 模式 B：按子表单记录行单独勾选（精准批量修改或批量删除所选子记录）
        subform_op = attrs.get("subform_operation")
        if subform_op is not None:
            form_key = str(subform_op["form_id"])
            form_field = active_roots.get(form_key)
            if (
                form_field is None
                or field_attr(form_field, "field_type") != RequirementFieldType.FORM
            ):
                raise serializers.ValidationError(
                    {"subform_operation": "目标子表单不存在或已停用。"}
                )
            targets_by_req = {}
            ordered_req_ids = []
            for item in subform_op["targets"]:
                req_id = item["requirement_id"]
                if req_id not in targets_by_req:
                    targets_by_req[req_id] = set()
                    ordered_req_ids.append(req_id)
                targets_by_req[req_id].update(item["row_ids"])

            canonical_values = {}
            if subform_op["action"] == "update":
                _, canonical_values = validate_child_values_map(
                    form_key, subform_op.get("values") or {}
                )

            attrs["requirement_ids"] = ordered_req_ids
            attrs["subform_operation"] = {
                "action": subform_op["action"],
                "form_id": form_key,
                "form_name": field_attr(form_field, "name"),
                "form_is_required": bool(field_attr(form_field, "is_required", False)),
                "targets_by_req": targets_by_req,
                "values": canonical_values,
            }
            return attrs

        # 模式 A：整条需求级勾选批量修改
        if not attrs.get("requirement_ids"):
            raise serializers.ValidationError({"requirement_ids": "请选择要修改的需求。"})

        builtin_keys = [key for key in BULK_BUILTIN_FIELD_KEYS if key in attrs]
        raw_custom = attrs.get("custom_fields") or {}
        raw_subforms = attrs.get("subform_fields") or {}
        if "custom_fields" in attrs and not isinstance(attrs["custom_fields"], dict):
            raise serializers.ValidationError({"custom_fields": "自定义字段参数格式错误。"})
        if "subform_fields" in attrs and not isinstance(attrs["subform_fields"], dict):
            raise serializers.ValidationError({"subform_fields": "子表单字段参数格式错误。"})

        if not builtin_keys and not raw_custom and not raw_subforms:
            raise serializers.ValidationError("请至少选择一项要修改的属性。")

        if "status" in attrs and owner is not None:
            is_project_customer = bool(getattr(owner, "project_id", None))
            _validate_close_reason_attrs(
                attrs,
                workspace_id=owner.workspace_id,
                require_close_reason=is_project_customer,
                forbid_released=is_project_customer,
            )

        if isinstance(owner, RequirementLibrary):
            hidden = set(library_hidden_builtin_columns(owner.requirement_type))
            for key in builtin_keys:
                if key in hidden:
                    raise serializers.ValidationError(
                        {key: "该属性未纳入当前标准需求库。"}
                    )

        start_date = attrs.get("start_date")
        target_date = attrs.get("target_date")
        if start_date and target_date and start_date > target_date:
            raise serializers.ValidationError(
                {"target_date": "截止日期不能早于开始日期。"}
            )

        if "assignee_id" in attrs and attrs["assignee_id"] is not None and owner is not None:
            eligible_ids = get_requirement_eligible_user_ids(
                workspace_id=owner.workspace_id,
                user_ids=[attrs["assignee_id"]],
            )
            if attrs["assignee_id"] not in eligible_ids:
                raise serializers.ValidationError(
                    {"assignee_id": "所选负责人不是当前工作区的活跃成员。"}
                )

        if raw_custom:
            canonical_custom = {}
            for raw_field_id, raw_value in raw_custom.items():
                field_key = str(raw_field_id)
                field = active_roots.get(field_key)
                if field is None:
                    raise serializers.ValidationError(
                        {"custom_fields": f"自定义字段不存在或已停用：{field_key}"}
                    )
                field_type = field_attr(field, "field_type")
                field_name = field_attr(field, "name")
                if field_type not in BULK_EDITABLE_CUSTOM_FIELD_TYPES:
                    raise serializers.ValidationError(
                        {"custom_fields": f"字段「{field_name}」不支持批量修改。"}
                    )
                try:
                    canonical_custom[field_key] = validate_requirement_leaf_value(
                        owner=owner,
                        field=field,
                        value=raw_value,
                        enforce_required=True,
                    )
                except serializers.ValidationError as exc:
                    raise serializers.ValidationError(
                        {field_key: exc.detail}
                    ) from exc
            attrs["custom_fields"] = canonical_custom
        else:
            attrs.pop("custom_fields", None)

        if raw_subforms:
            canonical_subforms = {}
            for raw_form_id, raw_child_map in raw_subforms.items():
                if not raw_child_map:
                    continue
                form_key = str(raw_form_id)
                _, canonical_children = validate_child_values_map(
                    form_key, raw_child_map
                )
                canonical_subforms[form_key] = canonical_children
            if canonical_subforms:
                attrs["subform_fields"] = canonical_subforms
            else:
                attrs.pop("subform_fields", None)
        else:
            attrs.pop("subform_fields", None)

        return attrs


class RequirementRollbackSerializer(serializers.Serializer):
    """回滚到某个已通过版本。只收版本号 —— 内容一律由服务端从版本行里读。"""

    version = serializers.IntegerField(min_value=1)


class RequirementBatchSaveSerializer(serializers.Serializer):
    """网格的批量保存。

    没有 expected_updated_at：它原本是 max(基线, 各需求类型).updated_at，而字段结构
    变更现在立即生效，任何一次类型编辑都会顶高这个 max，把所有打开着的网格的暂存编辑
    全部打成 409 —— 哪怕改的类型跟他无关。真实冲突由逐行 version 覆盖。
    """

    creates = RequirementBatchCreateSerializer(
        many=True, required=False, default=list
    )
    updates = RequirementBatchUpdateSerializer(
        many=True, required=False, default=list
    )
    deletes = RequirementBatchDeleteSerializer(
        many=True, required=False, default=list
    )

    def validate(self, attrs):
        creates = attrs["creates"]
        updates = attrs["updates"]
        deletes = attrs["deletes"]
        if not creates and not updates and not deletes:
            raise serializers.ValidationError(
                "At least one requirement operation is required."
            )

        client_ids = [item["client_id"] for item in creates]
        if len(client_ids) != len(set(client_ids)):
            raise serializers.ValidationError(
                {"creates": "Client ids cannot contain duplicates."}
            )

        update_ids = [item["id"] for item in updates]
        if len(update_ids) != len(set(update_ids)):
            raise serializers.ValidationError(
                {"updates": "Requirement ids cannot contain duplicates."}
            )

        delete_ids = [item["id"] for item in deletes]
        if len(delete_ids) != len(set(delete_ids)):
            raise serializers.ValidationError(
                {"deletes": "Requirement ids cannot contain duplicates."}
            )
        if set(update_ids).intersection(delete_ids):
            raise serializers.ValidationError(
                "A requirement cannot be updated and deleted in the same request."
            )

        # 库条目手填编号的批内查重：单项校验只对照库内已有行，两条 create（或
        # create 与改号的 update）在同一批里撞号要在这里拦，否则落库时才撞
        # req_unique_library_code_active，整批 500。
        codes = [
            item["code"]
            for item in [*creates, *updates]
            if item.get("code")
        ]
        if len(codes) != len(set(codes)):
            raise serializers.ValidationError(
                {"code": "REQUIREMENT_CODE_DUPLICATED_IN_BATCH"}
            )
        return attrs


class RequirementFilterSerializer(serializers.Serializer):
    # 不是 UUIDField：内置列用列名当 field_id（"title"、"status"…），与自定义
    # 字段的 UUID 在同一个维度上表达
    field_id = serializers.CharField(max_length=64)
    operator = serializers.ChoiceField(
        choices=[
            "contains",
            "not_contains",
            "equals",
            "in",
            "not_in",
            "is_empty",
            "is_not_empty",
        ]
    )
    value = serializers.JSONField(required=False, allow_null=True)

    def _resolve_field(self, field_id):
        """字段可能是正式表的模型对象、草稿快照解析出的 spec，或内置列的伪字段，
        用 field_attr 一视同仁。调用方（需求列表入口）总是从 RowLayer 取好字段传
        进来，所以自定义字段这边只认 context["fields"]。"""
        return next(
            (
                field
                for field in [*builtin_filter_specs(), *self.context["fields"]]
                if str(field_attr(field, "id")) == str(field_id)
                # 表单、取值规则、动态取值不可筛选
                and field_attr(field, "field_type")
                not in (RequirementFieldType.FORM, *RULE_FIELD_TYPES)
            ),
            None,
        )

    @staticmethod
    def _coerce_bool_item(item):
        if item == "__empty__":
            return "__empty__"
        if isinstance(item, bool):
            return item
        if isinstance(item, str):
            low = item.strip().lower()
            if low == "true":
                return True
            if low == "false":
                return False
        raise serializers.ValidationError({"value": "The boolean filter value is invalid."})

    def validate(self, attrs):
        field = self._resolve_field(attrs["field_id"])
        if field is None:
            raise serializers.ValidationError(
                {"field_id": "The filter field was not found."}
            )
        field_type = field_attr(field, "field_type")
        operator = attrs["operator"]
        if operator in ("contains", "not_contains", "equals", "in", "not_in") and "value" not in attrs:
            raise serializers.ValidationError({"value": "This field is required."})
        if (
            operator in ("contains", "not_contains")
            and field_type
            not in (RequirementFieldType.TEXT, RequirementFieldType.RICH_TEXT)
            and not (
                field_type == RequirementFieldType.SELECT
                and get_requirement_select_mode(field) == "multiple"
            )
        ):
            raise serializers.ValidationError(
                {
                    "operator": (
                        "Contains is only supported for text fields and "
                        "multiple selectors."
                    )
                }
            )
        if operator in ("in", "not_in"):
            raw_val = attrs.get("value")
            values = raw_val if isinstance(raw_val, list) else [raw_val]
            if not values:
                raise serializers.ValidationError({"value": "At least one filter value is required."})
            if field_type == RequirementFieldType.SELECT:
                option_ids = {
                    str(option.get("id"))
                    for option in get_requirement_select_options(field)
                    if isinstance(option, dict) and option.get("id")
                }
                for item in values:
                    if item == "__empty__":
                        continue
                    if not isinstance(item, str) or item not in option_ids:
                        raise serializers.ValidationError(
                            {"value": "The filter option is not available."}
                        )
            elif field_type == RequirementFieldType.BOOLEAN:
                values = [self._coerce_bool_item(item) for item in values]
            attrs["value"] = values
        elif field_type == RequirementFieldType.SELECT and operator in (
            "contains",
            "not_contains",
            "equals",
        ):
            option_ids = {
                str(option.get("id"))
                for option in get_requirement_select_options(field)
                if isinstance(option, dict) and option.get("id")
            }
            value = attrs.get("value")
            if value != "__empty__" and (not isinstance(value, str) or value not in option_ids):
                raise serializers.ValidationError(
                    {"value": "The filter option is not available."}
                )
        attrs["field"] = field
        return attrs
