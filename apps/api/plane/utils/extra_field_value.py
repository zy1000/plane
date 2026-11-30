# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""工作项类型自定义字段（TypeExtraField）值的校验与持久化辅助。

`IssueCreateSerializer` 在 `validate / create / update / to_representation` 中
会复用本模块，把字段类型分发、值列归一化、必填校验、`Issue` 与
`TypeExtraFieldValue` 的批量 upsert 等逻辑收敛到一处。
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Dict, Iterable, List, Optional, Tuple

from django.db import IntegrityError, transaction

from plane.db.models import (
    ProjectMember,
    TypeExtraField,
    TypeExtraFieldValue,
    User,
)
from plane.utils.number_field import coerce_number, is_same_number, number_range_error
from plane.utils.rich_text_field import (
    FIELD_TYPE_RICH_TEXT,
    clean_rich_text,
    is_blank_rich_text,
    rich_text_to_plain,
)


FIELD_TYPE_TEXT = "text"
FIELD_TYPE_NUMBER = "number"
FIELD_TYPE_DATE = "date"
FIELD_TYPE_BOOLEAN = "boolean"
FIELD_TYPE_SELECT = "select"
FIELD_TYPE_USER = "user"


def _is_field_value_empty(field: TypeExtraField, value: Any) -> bool:
    """按字段类型判空：富文本的空内容是 ``<p></p>`` 这样的空壳，不是空串。"""

    if field.field_type == FIELD_TYPE_RICH_TEXT:
        return is_blank_rich_text(value)
    return _is_value_empty(value)


def _is_value_empty(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str) and value.strip() == "":
        return True
    if isinstance(value, (list, tuple, dict)) and len(value) == 0:
        return True
    return False


def is_extra_field_value_empty(value: Any, field: Optional[TypeExtraField] = None) -> bool:
    """传了 field 就按字段类型判空（富文本的空壳也算空）。"""

    if field is not None:
        return _is_field_value_empty(field, value)
    return _is_value_empty(value)


def _coerce_value_for_field(
    field: TypeExtraField, value: Any, project_id: str
) -> Tuple[Any, Optional[str]]:
    """根据字段类型把前端传入的 value 归一化为可持久化的形态。

    返回 `(normalized_value, error_message)`：当 `error_message` 非空表示校验失败。
    ``project_id`` 是工作项所在的项目：字段归方案、不代表某个项目，人员字段的成员资格
    要按工作项的项目校验（需求 3.1.2）。
    """

    field_type = field.field_type

    if _is_value_empty(value):
        return None, None

    if field_type == FIELD_TYPE_TEXT:
        if not isinstance(value, str):
            value = str(value)
        return value, None

    if field_type == FIELD_TYPE_RICH_TEXT:
        return clean_rich_text(value)

    if field_type == FIELD_TYPE_NUMBER:
        return coerce_number(field, value)

    if field_type == FIELD_TYPE_DATE:
        if isinstance(value, date) and not isinstance(value, datetime):
            return value, None
        if isinstance(value, datetime):
            return value.date(), None
        try:
            return datetime.strptime(str(value)[:10], "%Y-%m-%d").date(), None
        except (TypeError, ValueError):
            return None, "日期格式不合法，请使用 YYYY-MM-DD"

    if field_type == FIELD_TYPE_BOOLEAN:
        if isinstance(value, bool):
            return value, None
        if isinstance(value, (int, float)):
            return bool(value), None
        if isinstance(value, str):
            normalized = value.strip().lower()
            if normalized in {"true", "1", "yes"}:
                return True, None
            if normalized in {"false", "0", "no"}:
                return False, None
        return None, "布尔值格式不合法"

    if field_type == FIELD_TYPE_SELECT:
        allowed = _select_option_values(field)
        if _is_multi_selection(field):
            if not isinstance(value, (list, tuple)):
                return None, "多选字段需要传入数组"
            values = list(value)
            if allowed:
                invalid = [v for v in values if v not in allowed]
                if invalid:
                    return None, "所选选项不在可选范围内"
            return values, None
        if isinstance(value, (list, tuple)):
            return None, "单选字段不支持多个值"
        if allowed and value not in allowed:
            return None, "所选选项不在可选范围内"
        return value, None

    if field_type == FIELD_TYPE_USER:
        if _is_multi_selection(field):
            if not isinstance(value, (list, tuple)):
                return None, "多选用户字段需要传入数组"
            user_ids = [str(v) for v in value if v not in (None, "")]
            if not user_ids:
                return None, None
            unique_ids = set(user_ids)
            valid_count = ProjectMember.objects.filter(
                project_id=project_id,
                member_id__in=list(unique_ids),
                is_active=True,
            ).values("member_id").distinct().count()
            if valid_count != len(unique_ids):
                return None, "存在不属于当前项目的成员"
            return user_ids, None
        if isinstance(value, (list, tuple)):
            return None, "单选用户字段不支持多个值"
        if not ProjectMember.objects.filter(
            project_id=project_id,
            member_id=value,
            is_active=True,
        ).exists():
            return None, "该用户不是当前项目成员"
        return str(value), None

    return value, None


def _is_multi_selection(field: TypeExtraField) -> bool:
    """从 field.options 推断 select / user 字段是否为多选模式。

    与前端 `getSelectionMode` 保持一致，兼容以下写法：
    - `{"selection_mode": "multiple"}` 或 `"multi"`
    - `{"selectionMode": "multiple"}`
    - `{"multiple": True}`
    """

    options = field.options
    if not isinstance(options, dict):
        return False
    mode = options.get("selection_mode") or options.get("selectionMode")
    if mode in {"multiple", "multi"}:
        return True
    return options.get("multiple") is True


def _select_option_values(field: TypeExtraField) -> List[Any]:
    """从 field.options 中提取允许的选项值集合。

    支持以下两种存储形式：
    - `{"options": [{"key": "a", "label": "A"}, ...]}`
    - `[{"key": "a", "label": "A"}, ...]` 或 `["a", "b", ...]`
    """

    options = field.options or {}
    raw_options: Iterable[Any]
    if isinstance(options, dict):
        raw_options = options.get("options") or options.get("choices") or []
    else:
        raw_options = options

    result: List[Any] = []
    for item in raw_options or []:
        if isinstance(item, dict):
            value = item.get("key") if "key" in item else item.get("value")
            if value is not None:
                result.append(value)
        else:
            result.append(item)
    return result


def _value_columns(field: TypeExtraField, normalized_value: Any) -> Dict[str, Any]:
    """把归一化后的值按字段类型写入到对应的具体列。"""

    columns: Dict[str, Any] = {
        "value": None,
        "value_text": None,
        "value_number": None,
        "value_date": None,
    }
    if normalized_value is None:
        return columns

    if field.field_type == FIELD_TYPE_TEXT:
        columns["value_text"] = normalized_value
    elif field.field_type == FIELD_TYPE_RICH_TEXT:
        # value 存 HTML，value_text 存抽出来的纯文本（导出、检索用）
        columns["value_text"] = rich_text_to_plain(normalized_value)
    elif field.field_type == FIELD_TYPE_NUMBER:
        columns["value_number"] = normalized_value
    elif field.field_type == FIELD_TYPE_DATE:
        columns["value_date"] = normalized_value
    columns["value"] = _value_for_jsonfield(field, normalized_value)
    return columns


def _value_for_jsonfield(field: TypeExtraField, normalized_value: Any) -> Any:
    """JSON 列保存的值（确保 JSON 可序列化）。"""

    if isinstance(normalized_value, Decimal):
        return float(normalized_value)
    if isinstance(normalized_value, date) and not isinstance(
        normalized_value, datetime
    ):
        return normalized_value.isoformat()
    if isinstance(normalized_value, datetime):
        return normalized_value.isoformat()
    return normalized_value


def validate_extra_field_values(
    raw_values: List[Dict[str, Any]],
    project_id: str,
    issue_type_id: Optional[str],
    require_all: bool = True,
    existing_values: Optional[Dict[str, Any]] = None,
) -> Tuple[List[Tuple[TypeExtraField, Any]], Dict[str, List[str]]]:
    """对一组 `extra_field_values` 做项目/类型/必填/类型校验。

    返回 `(items, errors)`：
    - `items` 是 `(field, normalized_value)` 列表，可直接喂给 `save_extra_field_values`
    - `errors` 当非空时，调用方应抛 `ValidationError({"extra_field_values": errors})`
    - `require_all=False` 表示 PATCH 部分更新，仅校验本次提交的字段
    """

    if not issue_type_id:
        return [], {}

    fields_qs = TypeExtraField.objects.filter(
        scheme__projects=project_id,
        issue_type_id=issue_type_id,
        is_active=True,
        deleted_at__isnull=True,
    )
    field_map: Dict[str, TypeExtraField] = {str(f.id): f for f in fields_qs}

    from plane.utils.field_linkage import evaluate_linkage, sources
    proposed = dict(existing_values or {})
    proposed.update(pending_extra_field_values(raw_values))
    effective_values, _, _ = evaluate_linkage(list(field_map.values()), proposed)

    errors: Dict[str, List[str]] = {}
    items: List[Tuple[TypeExtraField, Any]] = []
    seen_ids = set()

    for raw in raw_values or []:
        field_id = str(raw.get("extra_field_id"))
        if field_id in seen_ids:
            errors.setdefault(field_id, []).append("同一字段不能重复填写")
            continue
        seen_ids.add(field_id)

        field = field_map.get(field_id)
        if field is None:
            errors.setdefault(field_id, []).append("字段不属于该工作项类型")
            continue

        raw_value = effective_values.get(field_id)
        normalized, err = _coerce_value_for_field(field, raw_value, project_id)
        # 取值范围只卡本次改动的值：前端每次提交都带上全部字段，范围是后来才收紧的存量值不该挡住其他字段保存
        if (
            not err
            and normalized is not None
            and field.field_type == FIELD_TYPE_NUMBER
            and not is_same_number(raw_value, (existing_values or {}).get(field_id))
        ):
            err = number_range_error(field, normalized)
        if err:
            errors.setdefault(field_id, []).append(err)
            continue
        items.append((field, normalized))

    combined = dict(existing_values or {})
    combined.update({str(field.id): value for field, value in items})
    normalized, visible, _ = evaluate_linkage(list(field_map.values()), combined)
    affected = {key for key in seen_ids if combined.get(key) != (existing_values or {}).get(key)}
    dependents = set()
    for _ in field_map:
        added = {key for key, field in field_map.items() if set(sources(field.linkage)) & affected}
        dependents.update(added)
        if added <= affected:
            break
        affected.update(added)
    cleaned = []
    for field_id, field in field_map.items():
        value = normalized.get(field_id)
        changed = combined.get(field_id) != value
        if field_id not in visible:
            errors.pop(field_id, None)
        if field_id in seen_ids or changed:
            cleaned.append((field, value))
        # A partial upstream edit may clear B; B can be completed in the next edit.
        if field_id in visible and field.is_required and _is_field_value_empty(field, value):
            if require_all or (field_id in seen_ids and field_id not in dependents):
                errors.setdefault(field_id, []).append(f"{field.name} 为必填字段")
    items = cleaned

    return items, errors


def pending_extra_field_values(raw_values: Any) -> Dict[str, Any]:
    """把请求里的 `extra_field_values` 列表转成 `{extra_field_id: value}`。

    状态流转的必填校验发生在 serializer 落库之前，要叠加这份本次一起提交的值。
    """

    if not isinstance(raw_values, list):
        return {}
    return {
        str(raw.get("extra_field_id")): raw.get("value")
        for raw in raw_values
        if isinstance(raw, dict) and raw.get("extra_field_id")
    }


def get_missing_required_extra_fields(
    issue, pending_values: Optional[Dict[str, Any]] = None
) -> List[TypeExtraField]:
    """返回 issue 当前类型下未填写的 active required 自定义字段。

    `pending_values` 是本次请求里一起提交、还没落库的 `{extra_field_id: value}`，优先于库里的值。
    """

    if not getattr(issue, "type_id", None):
        return []

    required_fields = list(
        TypeExtraField.objects.filter(
            scheme__projects=issue.project_id,
            issue_type_id=issue.type_id,
            is_active=True,
            deleted_at__isnull=True,
        ).order_by("sort_order", "created_at")
    )
    if not required_fields:
        return []

    value_map = {
        str(value.extra_field_id): value.value
        for value in TypeExtraFieldValue.objects.filter(
            issue=issue,
            extra_field_id__in=[field.id for field in required_fields],
            deleted_at__isnull=True,
        )
    }
    if pending_values:
        value_map.update(pending_values)
    from plane.utils.field_linkage import evaluate_linkage
    normalized, visible, _ = evaluate_linkage(required_fields, value_map)
    return [field for field in required_fields if field.is_required and str(field.id) in visible
            and _is_field_value_empty(field, normalized.get(str(field.id)))]


def save_extra_field_values(
    issue,
    items: List[Tuple[TypeExtraField, Any]],
    project_id: str,
    workspace_id: str,
    actor_id: Optional[str] = None,
) -> None:
    """把校验后的字段值写入（或更新）`TypeExtraFieldValue`。

    使用 `(issue, extra_field)` 的唯一约束做 upsert：已存在则更新值列，
    不存在则创建。本次未提交的字段保持原值（增量更新）。
    """

    if not items:
        return

    with transaction.atomic():
        existing = {
            str(v.extra_field_id): v
            for v in TypeExtraFieldValue.objects.filter(
                issue=issue,
                deleted_at__isnull=True,
                extra_field_id__in=[f.id for f, _ in items],
            )
        }

        to_create: List[TypeExtraFieldValue] = []
        for field, normalized in items:
            columns = _value_columns(field, normalized)
            existing_value = existing.get(str(field.id))
            if existing_value is not None:
                for column, value in columns.items():
                    setattr(existing_value, column, value)
                if actor_id is not None:
                    existing_value.updated_by_id = actor_id
                existing_value.save(
                    update_fields=list(columns.keys())
                    + (["updated_by_id", "updated_at"] if actor_id else ["updated_at"])
                )
                continue
            to_create.append(
                TypeExtraFieldValue(
                    issue=issue,
                    extra_field=field,
                    project_id=project_id,
                    workspace_id=workspace_id,
                    created_by_id=actor_id,
                    updated_by_id=actor_id,
                    **columns,
                )
            )

        if to_create:
            try:
                TypeExtraFieldValue.objects.bulk_create(to_create, batch_size=20)
            except IntegrityError:
                pass


def serialize_extra_field_values(issue) -> List[Dict[str, Any]]:
    """把 issue 已存在的扩展字段值组装成统一形态返回前端。"""

    queryset = TypeExtraFieldValue.objects.filter(
        issue=issue,
        deleted_at__isnull=True,
    ).select_related("extra_field")
    return [
        {
            "extra_field_id": str(item.extra_field_id),
            "field_type": item.extra_field.field_type,
            "value": item.value,
        }
        for item in queryset
    ]
