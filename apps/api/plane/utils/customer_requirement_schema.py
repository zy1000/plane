"""客户需求全局（工作区级）自定义字段与内置列布局配置引擎。

客户需求在每个工作区内只有唯一一套全局字段定义（``CustomerRequirementField``）和单例配置头
（``CustomerRequirementSchemaConfig``），不划分多个需求类型、也没有标准需求库概念。

底层字段树形状（``RequirementFieldSpec``）、取值规则语法与 ``data`` JSON 存储格式与研发需求完全同构，
前端的构建器、单元格编辑器、子表单表格可直接共用。
"""

from copy import deepcopy

from django.utils import timezone

from plane.db.models import (
    CustomerRequirement,
    CustomerRequirementField,
    CustomerRequirementSchemaConfig,
    RequirementFieldType,
    User,
)
from plane.utils.requirement import (
    SORT_ORDER_STEP,
    RequirementDataLossError,
    RequirementFieldSpec,
    _clean_requirement_data_for_fields,
    _clear_requirement_value_for_field,
    _is_empty_requirement_value,
    field_tree_from_specs,
    get_requirement_select_mode,
    get_requirement_select_options,
    select_config_removes_values,
)
from plane.utils.requirement_rule import format_rule_text, parse_rule

#: 参与与自定义根字段混排列序的 8 个客户需求内置列（code / module / title 固定在表格左侧，不入混排）
CUSTOMER_ORDERABLE_BUILTIN_COLUMNS = (
    "description_html",
    "acceptance_criteria_html",
    "status",
    "review",
    "requirement_type",
    "source",
    "priority",
    "owner",
)


def ensure_customer_requirement_schema_config(workspace):
    """获取或惰性初始化工作区的客户需求字段配置单例行。"""
    config = CustomerRequirementSchemaConfig.objects.filter(workspace=workspace).first()
    if config is not None:
        return config
    config, _ = CustomerRequirementSchemaConfig.objects.get_or_create(workspace=workspace)
    return config


def customer_field_specs_from_models(fields):
    return [
        RequirementFieldSpec(
            id=str(field.id),
            parent_field_id=str(field.parent_field_id) if field.parent_field_id else None,
            name=field.name,
            field_type=field.field_type,
            is_required=field.is_required,
            is_active=field.is_active,
            sort_order=field.sort_order,
            config=deepcopy(field.config) or {},
            default_value=deepcopy(field.default_value),
            show_in_library=True,
            requirement_type_id=None,
        )
        for field in fields
    ]


def get_customer_requirement_field_specs(workspace_id):
    rows = (
        CustomerRequirementField.objects.filter(workspace_id=workspace_id)
        .select_related("parent_field")
        .order_by("sort_order", "created_at", "id")
    )
    return customer_field_specs_from_models(rows)


def serialize_customer_requirement_field_tree(workspace_id):
    return field_tree_from_specs(get_customer_requirement_field_specs(workspace_id))


def resolve_customer_builtin_field_layout(source):
    """客户需求内置字段布局 -> 归一化的有序 ``[{key, show_in_library, sort_order}]``。

    缺省顺序下内置列 ``sort_order`` 小于 1000（第一个自定义字段为 1000），即「内置在前、自定义在后」。
    保留 ``show_in_library: True`` 以兼容前端共用构建器与布局合并函数的结构类型。
    """
    if isinstance(source, CustomerRequirementSchemaConfig):
        source = source.builtin_field_layout
    stored = {}
    for entry in source or []:
        if not isinstance(entry, dict):
            continue
        key = entry.get("key")
        if key in CUSTOMER_ORDERABLE_BUILTIN_COLUMNS and key not in stored:
            stored[key] = entry

    divisor = len(CUSTOMER_ORDERABLE_BUILTIN_COLUMNS) + 1
    resolved = []
    for index, column in enumerate(CUSTOMER_ORDERABLE_BUILTIN_COLUMNS):
        default = {
            "key": column,
            "show_in_library": True,
            "sort_order": (index + 1) * SORT_ORDER_STEP / divisor,
        }
        entry = stored.get(column)
        if entry is not None:
            try:
                default["sort_order"] = float(entry.get("sort_order"))
            except (TypeError, ValueError):
                pass
        resolved.append(default)
    resolved.sort(key=lambda item: item["sort_order"])
    return resolved


def count_customer_requirement_field_values(workspace_id):
    """统计工作区内每个客户需求自定义字段（含子字段）有多少条客户需求填了非空值。"""
    specs = get_customer_requirement_field_specs(workspace_id)
    counts = {spec.id: 0 for spec in specs}
    if not specs:
        return counts

    root_ids = [spec.id for spec in specs if spec.parent_field_id is None]
    children_by_parent = {}
    for spec in specs:
        if spec.parent_field_id is not None:
            children_by_parent.setdefault(spec.parent_field_id, []).append(spec.id)

    rows = CustomerRequirement.objects.filter(workspace_id=workspace_id).values_list("data", flat=True)
    for data in rows.iterator(chunk_size=1000):
        if not isinstance(data, dict):
            continue
        for root_id in root_ids:
            value = data.get(root_id)
            if _is_empty_requirement_value(value):
                continue
            counts[root_id] += 1
            child_ids = children_by_parent.get(root_id)
            if not child_ids or not isinstance(value, list):
                continue
            hit = set()
            for row in value:
                values = row.get("values") if isinstance(row, dict) else None
                if not isinstance(values, dict):
                    continue
                hit.update(
                    child_id
                    for child_id in child_ids
                    if not _is_empty_requirement_value(values.get(child_id))
                )
            for child_id in hit:
                counts[child_id] += 1
    return counts


def _resolve_customer_rule_value_sources(saved_fields, created_field_ids):
    """动态取值字段的规则来源（``config.rule_field_id``）落库后回填真实 UUID 并校验同级启用。"""
    by_id = {str(field.id): field for field in saved_fields}
    for field in saved_fields:
        if field.field_type != RequirementFieldType.RULE_VALUE:
            continue
        config = field.config or {}
        reference = str(config.get("rule_field_id") or "")
        source_id = created_field_ids.get(reference, reference)
        source = by_id.get(source_id)
        if (
            source is None
            or source.field_type != RequirementFieldType.RULE
            or not source.is_active
            or source.parent_field_id != field.parent_field_id
        ):
            if field.is_active:
                raise ValueError(f"动态取值字段「{field.name}」需要选择规则来源")
            continue
        if config.get("rule_field_id") != source_id:
            field.config = {**config, "rule_field_id": source_id}
            field.save(update_fields=["config", "updated_at"])


def _apply_customer_field_cleanup(*, rows, removed_fields, reset_select_fields, actor=None):
    changed_rows = []
    if not removed_fields and not reset_select_fields:
        return changed_rows

    now = timezone.now()
    for row in rows:
        cleaned_data, changed = _clean_requirement_data_for_fields(row.data or {}, removed_fields)
        for field, empty_value in reset_select_fields:
            cleaned_data, select_changed = _clear_requirement_value_for_field(
                cleaned_data,
                field,
                empty_value,
            )
            changed = changed or select_changed
        if changed:
            row.data = cleaned_data
            row.updated_at = now
            row.updated_by = actor
            changed_rows.append(row)
    return changed_rows


def sync_customer_requirement_fields(
    *,
    config_obj,
    field_payloads,
    builtin_layout=None,
    actor=None,
    confirm_data_loss=False,
):
    """同步保存工作区全局客户需求自定义字段树与内置列顺序，含删字段/改类型/缩选项的 409 清值保护。"""
    workspace_id = config_obj.workspace_id
    existing_fields = {
        field.id: field
        for field in CustomerRequirementField.objects.filter(workspace_id=workspace_id).select_related("parent_field")
    }
    submitted_ids = set()
    created_field_ids = {}
    saved_fields = []
    data_loss_fields = []
    reset_select_fields = {}

    def save_field(payload, parent=None, index=0):
        field_id = payload.get("id")
        if field_id:
            field = existing_fields.get(field_id)
            if field is None:
                raise ValueError("提交的字段不属于当前工作区的客户需求字段配置。")
            expected_parent_id = parent.id if parent else None
            if field.parent_field_id != expected_parent_id:
                raise ValueError("已有字段不能在根字段与子表单字段之间跨层级移动。")
            if field.field_type != payload["field_type"]:
                data_loss_fields.append(deepcopy(field))
            elif select_config_removes_values(field, payload):
                reset_select_fields[field.id] = (
                    deepcopy(field),
                    [] if get_requirement_select_mode(payload) == "multiple" else None,
                )
            submitted_ids.add(field.id)
        else:
            field = CustomerRequirementField(
                workspace_id=workspace_id,
                parent_field=parent,
            )

        field.name = payload["name"]
        field.field_type = payload["field_type"]
        field.is_required = bool(payload.get("is_required", False))
        field.is_active = bool(payload.get("is_active", True))
        field.sort_order = (index + 1) * SORT_ORDER_STEP
        field.config = deepcopy(payload.get("config") or {})
        field.default_value = deepcopy(payload.get("default_value"))
        field.full_clean(exclude=["created_by", "updated_by"])
        if field._state.adding and actor is not None:
            field.created_by = actor
        if actor is not None:
            field.updated_by = actor
        field.save()
        saved_fields.append(field)

        client_id = payload.get("client_id")
        if client_id:
            created_field_ids[str(client_id)] = str(field.id)

        for child_index, child_payload in enumerate(payload.get("children") or []):
            save_field(child_payload, parent=field, index=child_index)
        return field

    if builtin_layout is not None:
        taken = {entry["position"] for entry in builtin_layout}
        total = len(field_payloads) + len(builtin_layout)
        custom_slots = [slot for slot in range(total) if slot not in taken]
    else:
        custom_slots = list(range(len(field_payloads)))

    for root_index, root_payload in enumerate(field_payloads):
        save_field(root_payload, index=custom_slots[root_index])

    _resolve_customer_rule_value_sources(saved_fields, created_field_ids)

    deleted_fields = [field for field_id, field in existing_fields.items() if field_id not in submitted_ids]
    cleanup_fields_by_id = {field.id: field for field in [*deleted_fields, *data_loss_fields]}
    cleanup_fields = list(cleanup_fields_by_id.values())

    changed_rows = []
    if cleanup_fields or reset_select_fields:
        changed_rows = _apply_customer_field_cleanup(
            rows=CustomerRequirement.objects.filter(workspace_id=workspace_id).select_for_update(of=("self",)),
            removed_fields=cleanup_fields,
            reset_select_fields=list(reset_select_fields.values()),
            actor=actor,
        )

    if changed_rows and not confirm_data_loss:
        raise RequirementDataLossError(len(changed_rows))

    if deleted_fields:
        CustomerRequirementField.objects.filter(id__in=[field.id for field in deleted_fields]).delete()
    if changed_rows:
        CustomerRequirement.objects.bulk_update(changed_rows, ["data", "updated_at", "updated_by"])

    config_obj.updated_by = actor
    update_fields = ["updated_at", "updated_by"]
    if builtin_layout is not None:
        config_obj.builtin_field_layout = [
            {
                "key": entry["key"],
                "show_in_library": True,
                "sort_order": (entry["position"] + 1) * SORT_ORDER_STEP,
            }
            for entry in sorted(builtin_layout, key=lambda entry: entry["position"])
        ]
        update_fields.append("builtin_field_layout")
    config_obj.save(update_fields=update_fields)
    return created_field_ids


# --- 自定义字段值比对与活动日志可读化 -----------------------------------------


def _normalize_comparable_custom_value(field_type, value):
    """将 None / "" / [] 等空值形态归一化以便判断字段值是否发生实质变化。"""
    if value is None or value == "" or value == []:
        return None
    if field_type == RequirementFieldType.RULE and isinstance(value, dict):
        expr = str(value.get("expr") or "").strip()
        return value if expr else None
    return value


def _format_scalar_custom_value(spec, value, user_names_by_id):
    if value is None or value == "" or value == []:
        return ""
    ft = spec.field_type
    if ft == RequirementFieldType.BOOLEAN:
        return "是" if value is True else "否" if value is False else ""
    if ft == RequirementFieldType.SELECT:
        options_map = {
            str(opt.get("id")): str(opt.get("label") or "")
            for opt in get_requirement_select_options(spec)
            if isinstance(opt, dict) and opt.get("id")
        }
        if isinstance(value, list):
            return "、".join(options_map.get(str(v), str(v)) for v in value if v)
        return options_map.get(str(value), str(value))
    if ft == RequirementFieldType.MEMBER:
        return user_names_by_id.get(str(value), str(value))
    if ft in (RequirementFieldType.ATTACHMENT, RequirementFieldType.IMAGE):
        if isinstance(value, list):
            return "、".join(str(item.get("name") or "") for item in value if isinstance(item, dict) and item.get("name"))
        return ""
    if ft == RequirementFieldType.RULE:
        if isinstance(value, dict) and value.get("expr"):
            return format_rule_text(
                str(value.get("expr") or ""),
                bool(value.get("multiple")),
                bool(value.get("allow_custom")),
            )
        return ""
    if ft == RequirementFieldType.RULE_VALUE:
        if isinstance(value, list):
            if value and isinstance(value[0], dict):
                return "、".join(str(item.get("name") or "") for item in value if isinstance(item, dict) and item.get("name"))
            return "、".join(str(v) for v in value if v)
        return str(value)
    return str(value)


def diff_customer_requirement_custom_data(workspace_id, old_data, new_data):
    """对比新旧 ``data``，返回所有发生实质变化的根自定义字段列表：
    ``[(spec, summary_only, old_text, new_text), ...]``。

    ``summary_only=True`` 表示富文本或可重复子表单，活动日志只记「更新了 <字段名>」（old/new 为 None）。
    """
    old_data = old_data or {}
    new_data = new_data or {}
    specs = [spec for spec in get_customer_requirement_field_specs(workspace_id) if spec.parent_field_id is None]
    if not specs:
        return []

    specs_by_id = {spec.id: spec for spec in specs}
    changed_specs = []
    member_ids = set()
    for spec in specs:
        old_val = _normalize_comparable_custom_value(spec.field_type, old_data.get(spec.id))
        new_val = _normalize_comparable_custom_value(spec.field_type, new_data.get(spec.id))
        if old_val == new_val:
            continue
        changed_specs.append((spec, old_val, new_val))
        if spec.field_type == RequirementFieldType.MEMBER:
            if old_val:
                member_ids.add(str(old_val))
            if new_val:
                member_ids.add(str(new_val))

    if not changed_specs:
        return []

    user_names_by_id = {}
    if member_ids:
        user_names_by_id = {
            str(uid): name
            for uid, name in User.objects.filter(id__in=list(member_ids)).values_list("id", "display_name")
        }

    diffs = []
    for spec, old_val, new_val in changed_specs:
        summary_only = spec.field_type in (RequirementFieldType.FORM, RequirementFieldType.RICH_TEXT)
        if spec.field_type == RequirementFieldType.RULE_VALUE:
            rule_id = str((spec.config or {}).get("rule_field_id") or "")
            for candidate_data in (new_data, old_data):
                rule_obj = candidate_data.get(rule_id) if rule_id in specs_by_id else None
                if isinstance(rule_obj, dict) and parse_rule(rule_obj.get("expr") or "").get("rich"):
                    summary_only = True
                    break
        if summary_only:
            diffs.append((spec, True, None, None))
        else:
            diffs.append(
                (
                    spec,
                    False,
                    _format_scalar_custom_value(spec, old_val, user_names_by_id),
                    _format_scalar_custom_value(spec, new_val, user_names_by_id),
                )
            )
    return diffs
