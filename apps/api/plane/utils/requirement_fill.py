"""产品需求「从其他产品填充」：候选来源、两级匹配预览与批量更新载荷构建。

核心不变量：
1. **只更新、不新增需求行**：来源产品多出的需求只在预览响应里作为 `unmatched_source_rows`
   提示，不跨产品隐式建行（建需求带标准库溯源与模块挂靠，由「从标准库导入」负责）。
2. **只写目标产品自有行**：产品集引用行（`product_id != target_product.id`）、评审中
   （`pending_change_item_id` 非空）、已关闭（`status == closed`）一律只读跳过并在预览里说明。
3. **落库走既有权威路径**：构建出的更新项全部经过 `RequirementBatchUpdateSerializer` 深度校验，
   真正执行时直接灌入 `layer.save_batch`，乐观锁、`approved -> modified` 审批态派生与字段规则
   校验零分叉。
"""

from __future__ import annotations

from copy import deepcopy
import datetime
from html import escape as html_escape
import re
from typing import Any
from uuid import uuid4

from django.db.models import Count
from django.utils.html import strip_tags

from plane.app.permissions.base import bulk_product_permission_keys
from plane.app.permissions.keys import PermissionKey
from plane.app.serializers.requirement import RequirementBatchUpdateSerializer
from plane.db.models import (
    Product,
    Requirement,
    RequirementFieldType,
    RequirementItemStatus,
    RequirementPriority,
    RequirementProductScope,
    User,
)
from plane.utils.product import filter_visible_products
from plane.utils.requirement import (
    BUILTIN_COLUMNS,
    RequirementFieldSpec,
    _is_empty_requirement_value,
    builtin_filter_specs,
    builtin_values_from_row,
    field_attr,
    field_specs_for_requirement_types,
    get_requirement_select_mode,
    get_requirement_select_options,
    requirement_content_values,
    requirement_types_field_payload_from_specs,
    resolve_builtin_field_layout,
    source_display_id_map,
)
from plane.utils.requirement_rule import format_rule_text
from plane.utils.requirement_scope import (
    converted_display_id,
    has_references,
    mark_references,
    origin_display_id,
    origin_identifier_map,
    product_rows_queryset,
)


OVERWRITE_MODES = ("non_empty", "only_empty", "full")
EXTRA_SUBFORM_MODES = ("ignore", "append")

# 允许跨产品填充的内置列（status 是交付状态轴，parent_id 是本产品内部行外键，均不跨产品填充）
FILLABLE_BUILTIN_KEYS = (
    "title",
    "description_html",
    "priority",
    "assignee_id",
    "start_date",
    "target_date",
)

BUILTIN_MATCH_KEYS = ("source_display_id", "display_id", "origin_display_id", "title")

_BUILTIN_META = {spec["id"]: spec for spec in builtin_filter_specs()}
_PRIORITY_LABELS = dict(RequirementPriority.choices)
_PRIORITY_BY_LABEL = {
    **{value.casefold(): value for value, _ in RequirementPriority.choices},
    **{label.strip().casefold(): value for value, label in RequirementPriority.choices},
}
_MULTI_SPLIT_RE = re.compile(r"[、,，;；\n\r]+")


class RequirementFillError(Exception):
    def __init__(self, message: str, *, code: str = "REQUIREMENT_FILL_INVALID", status_code: int = 400):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code


# ---------------------------------------------------------------------------
# 1. 候选来源产品与字段结构
# ---------------------------------------------------------------------------


def list_fill_candidates(user, *, target_product: Product) -> dict:
    """列出当前工作区内用户有「需求 · 查看」权限的其他产品/产品集及各需求类型计数与字段结构。"""
    workspace = target_product.workspace

    # 1) 先按工作区聚合统计真正含有需求的产品及各需求类型条数，避免对工作区内数千个空产品全量实例化与算权限
    counts_by_product_type: dict[str, dict[str, int]] = {}
    own_rows = (
        Requirement.objects.filter(
            workspace_id=workspace.id,
            product_id__isnull=False,
            requirement_type_id__isnull=False,
        )
        .exclude(product_id=target_product.id)
        .order_by()
        .values("product_id", "requirement_type_id")
        .annotate(count=Count("id"))
    )
    for entry in own_rows:
        pid = str(entry["product_id"])
        tid = str(entry["requirement_type_id"])
        counts_by_product_type.setdefault(pid, {})[tid] = entry["count"]

    ref_rows = (
        RequirementProductScope.objects.filter(
            workspace_id=workspace.id,
            requirement__deleted_at__isnull=True,
            requirement__requirement_type_id__isnull=False,
        )
        .exclude(product_id=target_product.id)
        .order_by()
        .values("product_id", "requirement__requirement_type_id")
        .annotate(count=Count("id"))
    )
    for entry in ref_rows:
        pid = str(entry["product_id"])
        tid = str(entry["requirement__requirement_type_id"])
        bucket = counts_by_product_type.setdefault(pid, {})
        bucket[tid] = bucket.get(tid, 0) + entry["count"]

    if not counts_by_product_type:
        return {"products": [], "requirement_types": []}

    # 2) 仅针对有需求的候选产品做可见性过滤与权限批量计算
    candidates_qs = (
        filter_visible_products(
            Product.objects.filter(
                workspace_id=workspace.id,
                id__in=list(counts_by_product_type.keys()),
            ),
            user,
            workspace,
        )
        .order_by("is_set", "identifier", "name")
    )
    visible_products = list(candidates_qs)
    if not visible_products:
        return {"products": [], "requirement_types": []}

    for product in visible_products:
        product.workspace = workspace

    keys_by_product = bulk_product_permission_keys(user, visible_products)
    readable_products = [
        product
        for product in visible_products
        if PermissionKey.PROJECT_REQUIREMENT_VIEW.value in keys_by_product.get(product.id, ())
    ]
    if not readable_products:
        return {"products": [], "requirement_types": []}

    all_type_ids = sorted(
        {
            tid
            for product in readable_products
            for tid, count in counts_by_product_type.get(str(product.id), {}).items()
            if count > 0
        }
    )
    _, specs_by_type = field_specs_for_requirement_types(all_type_ids)
    type_payloads = requirement_types_field_payload_from_specs(all_type_ids, specs_by_type)
    type_name_by_id = {item["id"]: item["name"] for item in type_payloads}
    type_order = {item["id"]: index for index, item in enumerate(type_payloads)}

    product_items = []
    for product in readable_products:
        pid = str(product.id)
        type_counts = counts_by_product_type.get(pid, {})
        ordered_types = sorted(
            (
                {
                    "id": tid,
                    "name": type_name_by_id.get(tid, ""),
                    "count": count,
                }
                for tid, count in type_counts.items()
                if count > 0 and tid in type_name_by_id
            ),
            key=lambda item: type_order.get(item["id"], 9999),
        )
        total_count = sum(item["count"] for item in ordered_types)
        if total_count == 0:
            continue
        product_items.append(
            {
                "id": pid,
                "name": product.name,
                "short_name": product.short_name or "",
                "identifier": product.identifier,
                "is_set": bool(product.is_set),
                "product_template_id": (
                    str(product.product_template_id)
                    if product.product_template_id
                    else None
                ),
                "requirement_count": total_count,
                "requirement_types": ordered_types,
            }
        )

    return {
        "products": product_items,
        "requirement_types": type_payloads,
    }


# ---------------------------------------------------------------------------
# 2. 字段读取、匹配键提取、可读文本渲染与跨类型值适配
# ---------------------------------------------------------------------------


def _row_display_id(row: Requirement, *, scope_identifiers: dict, origin_identifiers: dict) -> str:
    converted = converted_display_id(row, origin_identifiers)
    if converted:
        return converted
    prefix = scope_identifiers.get(row.product_id)
    if not prefix or row.sequence_id is None:
        return ""
    return f"{prefix}-{row.sequence_id}"


def _build_scope_identifiers(product: Product) -> dict:
    mapping = {product.id: product.identifier}
    if product.product_set_id and product.product_set:
        mapping[product.product_set_id] = product.product_set.identifier
    return mapping


def _load_scoped_rows(product: Product, requirement_type_id) -> tuple[list[Requirement], dict]:
    """加载某个产品在指定需求类型下的需求行（含产品集引用行标记）及编号辅助映射。"""
    from plane.app.views.requirement.row_base import annotate_pending

    base_qs = (
        product_rows_queryset(product)
        if has_references(product)
        else Requirement.objects.filter(product_id=product.id).order_by("sort_order", "created_at", "id")
    )
    rows = list(annotate_pending(base_qs.filter(requirement_type_id=requirement_type_id)))
    if product.product_set_id:
        rows = mark_references(rows, product.id)

    meta = {
        "source_display_ids": source_display_id_map(rows),
        "origin_identifiers": origin_identifier_map(rows),
        "scope_identifiers": _build_scope_identifiers(product),
    }
    return rows, meta


def _get_row_source_code(row: Requirement, meta: dict) -> str:
    if not row.source_library_id:
        return ""
    return str(
        meta["source_display_ids"].get(f"{row.source_library_id}:{row.source_sequence_id}") or ""
    ).strip()


def _select_label_maps(field) -> tuple[dict[str, str], dict[str, str], set[str]]:
    id_to_label: dict[str, str] = {}
    label_to_id: dict[str, str] = {}
    for option in get_requirement_select_options(field):
        if not isinstance(option, dict) or not option.get("id"):
            continue
        opt_id = str(option["id"])
        label = str(option.get("label") or "").strip()
        id_to_label[opt_id] = label
        if label:
            label_to_id[label.casefold()] = opt_id
    return id_to_label, label_to_id, set(id_to_label.keys())


def _format_leaf_text(value: Any, spec_or_builtin: Any, user_names: dict[str, str]) -> str:
    """将内置列或自定义叶子字段的值转成可读字符串（供匹配键提取与预览对比展示共用）。"""
    if value is None or value == "" or value == []:
        return ""

    key = field_attr(spec_or_builtin, "id")
    field_type = field_attr(spec_or_builtin, "field_type")

    if key == "priority":
        return _PRIORITY_LABELS.get(str(value), str(value))
    if key in ("start_date", "target_date"):
        return value.isoformat() if hasattr(value, "isoformat") else str(value)
    if key == "assignee_id" or field_type == RequirementFieldType.MEMBER:
        return user_names.get(str(value), str(value))
    if field_type == RequirementFieldType.BOOLEAN:
        if value is True:
            return "是"
        if value is False:
            return "否"
        return ""
    if field_type == RequirementFieldType.SELECT:
        id_to_label, _, _ = _select_label_maps(spec_or_builtin)
        if isinstance(value, list):
            labels = [id_to_label.get(str(item), str(item)) for item in value if item]
            return "、".join(item for item in labels if item)
        return id_to_label.get(str(value), str(value))
    if field_type in (
        RequirementFieldType.ATTACHMENT,
        RequirementFieldType.PARSED_ATTACHMENT,
        RequirementFieldType.IMAGE,
    ):
        if not isinstance(value, list):
            return ""
        names = [
            str(item.get("name") or item.get("asset_id") or "")
            for item in value
            if isinstance(item, dict)
        ]
        return "、".join(name for name in names if name)
    if field_type == RequirementFieldType.RULE:
        if isinstance(value, dict):
            return format_rule_text(
                str(value.get("expr") or ""),
                multiple=bool(value.get("multiple")),
                allow_custom=bool(value.get("allow_custom")),
            )
        return str(value).strip()
    if field_type == RequirementFieldType.RULE_VALUE:
        if isinstance(value, list):
            parts = [
                str(item.get("name") or "")
                if isinstance(item, dict)
                else strip_tags(str(item)).strip()
                for item in value
                if item
            ]
            return "、".join(part for part in parts if part)
        return strip_tags(str(value)).strip()
    if field_type == RequirementFieldType.RICH_TEXT or key == "description_html":
        return strip_tags(str(value)).strip()
    return str(value).strip()


def _extract_row_match_key(
    row: Requirement,
    match_key: str,
    *,
    meta: dict,
    root_specs_by_id: dict[str, RequirementFieldSpec],
    user_names: dict[str, str],
) -> str:
    if match_key == "source_display_id":
        return _get_row_source_code(row, meta)
    if match_key == "display_id":
        return _row_display_id(
            row,
            scope_identifiers=meta["scope_identifiers"],
            origin_identifiers=meta["origin_identifiers"],
        ).strip()
    if match_key == "origin_display_id":
        return str(origin_display_id(row, meta["origin_identifiers"]) or "").strip()
    if match_key == "title":
        return str(row.title or "").strip()
    if match_key in _BUILTIN_META:
        raw = getattr(row, match_key, None)
        if match_key == "assignee_id":
            return str(raw) if raw else ""
        return _format_leaf_text(raw, _BUILTIN_META[match_key], user_names)

    spec = root_specs_by_id.get(match_key)
    if spec is None:
        return ""
    raw_val = (row.data or {}).get(match_key)
    if spec.field_type == RequirementFieldType.MEMBER:
        return str(raw_val).strip() if raw_val else ""
    return _format_leaf_text(raw_val, spec, user_names)


def _extract_subform_match_key(
    values: dict,
    key_spec: RequirementFieldSpec,
    user_names: dict[str, str],
) -> str:
    raw_val = (values or {}).get(key_spec.id)
    if key_spec.field_type == RequirementFieldType.MEMBER:
        return str(raw_val).strip() if raw_val else ""
    return _format_leaf_text(raw_val, key_spec, user_names)


def _empty_value_for_target(target_spec_or_builtin: Any) -> Any:
    key = field_attr(target_spec_or_builtin, "id")
    field_type = field_attr(target_spec_or_builtin, "field_type")
    if key == "title":
        return ""
    if key == "priority":
        return RequirementPriority.NONE.value
    if key in ("description_html", "assignee_id", "start_date", "target_date"):
        return None
    if field_type in (
        RequirementFieldType.ATTACHMENT,
        RequirementFieldType.PARSED_ATTACHMENT,
        RequirementFieldType.IMAGE,
    ):
        return []
    if field_type == RequirementFieldType.SELECT and get_requirement_select_mode(target_spec_or_builtin) == "multiple":
        return []
    return None


def _is_value_empty(value: Any) -> bool:
    return _is_empty_requirement_value(value)


def _adapt_leaf_value(
    raw_source_value: Any,
    source_spec: Any,
    target_spec: Any,
    user_names: dict[str, str],
) -> tuple[Any, str | None]:
    """将来源字段值适配为目标字段所需的存储形状。不兼容时返回 `(None, 中文错误原因)`。"""
    target_name = field_attr(target_spec, "name") or field_attr(target_spec, "id") or ""
    target_id = field_attr(target_spec, "id")
    target_type = field_attr(target_spec, "field_type")
    source_type = field_attr(source_spec, "field_type")

    if _is_value_empty(raw_source_value):
        return _empty_value_for_target(target_spec), None

    # 1. 目标是内置列
    if target_id in FILLABLE_BUILTIN_KEYS:
        if target_id == "title":
            text = _format_leaf_text(raw_source_value, source_spec, user_names)
            return text, None
        if target_id == "description_html":
            if source_type == RequirementFieldType.RICH_TEXT or field_attr(source_spec, "id") == "description_html":
                return str(raw_source_value), None
            text = _format_leaf_text(raw_source_value, source_spec, user_names)
            return f"<p>{html_escape(text)}</p>" if text else None, None
        if target_id == "priority":
            if field_attr(source_spec, "id") == "priority":
                val_str = str(raw_source_value.value if hasattr(raw_source_value, "value") else raw_source_value)
                return val_str, None
            text = _format_leaf_text(raw_source_value, source_spec, user_names).strip().casefold()
            mapped = _PRIORITY_BY_LABEL.get(text)
            if not mapped:
                return None, f"「{target_name}」无法识别来源优先级「{text}」"
            return mapped, None
        if target_id == "assignee_id":
            if field_attr(source_spec, "id") == "assignee_id" or source_type == RequirementFieldType.MEMBER:
                return str(raw_source_value), None
            return None, f"「{target_name}」仅支持从成员或负责人字段填充"
        if target_id in ("start_date", "target_date"):
            if isinstance(raw_source_value, datetime.date):
                return raw_source_value.isoformat(), None
            text = _format_leaf_text(raw_source_value, source_spec, user_names).strip()
            try:
                return datetime.date.fromisoformat(text).isoformat(), None
            except ValueError:
                return None, f"「{target_name}」需要 YYYY-MM-DD 格式的日期，来源值为「{text}」"

    # 2. 目标是自定义叶子字段
    if target_type == RequirementFieldType.TEXT:
        if source_type == RequirementFieldType.TEXT and isinstance(raw_source_value, str):
            return raw_source_value, None
        return _format_leaf_text(raw_source_value, source_spec, user_names), None

    if target_type == RequirementFieldType.RICH_TEXT:
        if source_type == RequirementFieldType.RICH_TEXT or field_attr(source_spec, "id") == "description_html":
            return str(raw_source_value), None
        text = _format_leaf_text(raw_source_value, source_spec, user_names)
        return f"<p>{html_escape(text)}</p>" if text else None, None

    if target_type == RequirementFieldType.BOOLEAN:
        if isinstance(raw_source_value, bool):
            return raw_source_value, None
        text = _format_leaf_text(raw_source_value, source_spec, user_names).strip().casefold()
        if text in ("是", "true", "1", "yes"):
            return True, None
        if text in ("否", "false", "0", "no"):
            return False, None
        return None, f"布尔字段「{target_name}」无法识别来源值「{text}」"

    if target_type == RequirementFieldType.MEMBER:
        if source_type == RequirementFieldType.MEMBER or field_attr(source_spec, "id") == "assignee_id":
            return str(raw_source_value), None
        return None, f"成员字段「{target_name}」仅支持从成员或负责人字段填充"

    if target_type == RequirementFieldType.SELECT:
        _, tgt_label_to_id, tgt_id_set = _select_label_maps(target_spec)
        src_id_to_label, _, _ = _select_label_maps(source_spec) if source_type == RequirementFieldType.SELECT else ({}, {}, set())
        target_mode = get_requirement_select_mode(target_spec)

        raw_items: list[str] = []
        if isinstance(raw_source_value, list):
            raw_items = [str(item) for item in raw_source_value if item not in (None, "")]
        elif source_type == RequirementFieldType.SELECT:
            raw_items = [str(raw_source_value)]
        else:
            text = _format_leaf_text(raw_source_value, source_spec, user_names)
            raw_items = (
                [part.strip() for part in _MULTI_SPLIT_RE.split(text) if part.strip()]
                if target_mode == "multiple"
                else ([text.strip()] if text.strip() else [])
            )

        resolved_ids: list[str] = []
        missing_labels: list[str] = []
        for token in raw_items:
            if token in tgt_id_set:
                if token not in resolved_ids:
                    resolved_ids.append(token)
                continue
            label = src_id_to_label.get(token, token).strip()
            matched_id = tgt_label_to_id.get(label.casefold())
            if matched_id:
                if matched_id not in resolved_ids:
                    resolved_ids.append(matched_id)
            else:
                missing_labels.append(label or token)

        if missing_labels:
            return None, f"字段「{target_name}」中不存在选项「{'、'.join(missing_labels)}」"
        if target_mode == "single":
            if len(resolved_ids) > 1:
                return None, f"字段「{target_name}」为单选，来源包含多个选项"
            return (resolved_ids[0] if resolved_ids else None), None
        return resolved_ids, None

    if target_type in (
        RequirementFieldType.ATTACHMENT,
        RequirementFieldType.PARSED_ATTACHMENT,
        RequirementFieldType.IMAGE,
    ):
        if not isinstance(raw_source_value, list) or any(
            not isinstance(item, dict) or not item.get("asset_id") for item in raw_source_value
        ):
            return None, f"字段「{target_name}」仅支持从附件或图片字段填充"
        if target_type == RequirementFieldType.PARSED_ATTACHMENT and len(raw_source_value) > 1:
            return None, f"文件字段「{target_name}」每行只能包含一个文件"
        return deepcopy(raw_source_value), None

    if target_type == RequirementFieldType.RULE:
        if isinstance(raw_source_value, dict):
            return deepcopy(raw_source_value), None
        text = _format_leaf_text(raw_source_value, source_spec, user_names)
        return {"expr": text} if text else None, None

    if target_type == RequirementFieldType.RULE_VALUE:
        if source_type == RequirementFieldType.RULE_VALUE:
            return deepcopy(raw_source_value), None
        if source_type == RequirementFieldType.IMAGE and isinstance(raw_source_value, list):
            return deepcopy(raw_source_value), None
        if source_type == RequirementFieldType.SELECT:
            src_id_to_label, _, _ = _select_label_maps(source_spec)
            if isinstance(raw_source_value, list):
                return [src_id_to_label.get(str(item), str(item)) for item in raw_source_value if item], None
            return src_id_to_label.get(str(raw_source_value), str(raw_source_value)), None
        return _format_leaf_text(raw_source_value, source_spec, user_names), None

    return deepcopy(raw_source_value), None


def _apply_overwrite_policy(
    old_value: Any,
    adapted_source_value: Any,
    *,
    source_is_empty: bool,
    overwrite_mode: str,
    target_spec: Any,
) -> tuple[Any, bool]:
    """根据写入方式计算最终值与是否发生实质变更。"""
    target_is_empty = _is_value_empty(old_value)

    if overwrite_mode == "only_empty":
        if not target_is_empty or source_is_empty:
            return deepcopy(old_value), False
        return deepcopy(adapted_source_value), adapted_source_value != old_value

    if overwrite_mode == "non_empty":
        if source_is_empty:
            return deepcopy(old_value), False
        return deepcopy(adapted_source_value), adapted_source_value != old_value

    # full：完全按来源覆盖（来源为空则置空）
    next_val = (
        _empty_value_for_target(target_spec)
        if source_is_empty
        else deepcopy(adapted_source_value)
    )
    if target_is_empty and _is_value_empty(next_val):
        return deepcopy(old_value), False
    return next_val, next_val != old_value


def _flatten_validation_errors(detail: Any, field_names: dict[str, str]) -> list[str]:
    messages: list[str] = []

    def walk(node: Any, prefix: str = ""):
        if isinstance(node, dict):
            for key, child in node.items():
                key_str = str(key)
                if key_str in ("data", "builtin", "non_field_errors"):
                    walk(child, prefix)
                else:
                    label = field_names.get(key_str, key_str)
                    next_prefix = f"{prefix} · {label}" if prefix else label
                    walk(child, next_prefix)
        elif isinstance(node, list):
            for item in node:
                walk(item, prefix)
        else:
            text = str(node).strip()
            if not text:
                return
            if text == "This field is required.":
                text = "必填字段不能为空"
            if prefix and not text.startswith(prefix):
                messages.append(f"{prefix}：{text}")
            else:
                messages.append(text)

    walk(detail)
    return list(dict.fromkeys(messages))


# ---------------------------------------------------------------------------
# 3. 核心：构建匹配预览与批量更新载荷
# ---------------------------------------------------------------------------


def prepare_requirement_fill(
    *,
    owner,
    layer,
    target_product: Product,
    source_product: Product,
    config: dict,
) -> dict:
    """对目标产品与来源产品执行两级匹配、差异对比与写序列化器深度校验。

    返回结构既用于 `preview` 端点直接序列化返回，也给 `apply` 端点提供经过完整校验的
    `batch_updates_by_id`（`{requirement_id: update_payload}`）。
    """
    target_type_id = str(config["target_requirement_type_id"])
    source_type_id = str(config["source_requirement_type_id"])
    target_match_key = str(config["target_match_key"])
    source_match_key = str(config["source_match_key"])
    overwrite_mode = config["overwrite_mode"]
    extra_subform_rows = config["extra_subform_rows"]
    field_mappings = config.get("field_mappings") or []
    subform_mappings = config.get("subform_mappings") or []

    # 解析两边需求类型的字段结构
    _, specs_by_type = field_specs_for_requirement_types(
        list(dict.fromkeys([target_type_id, source_type_id]))
    )
    target_specs = [spec for spec in specs_by_type.get(target_type_id, []) if spec.is_active]
    source_specs = [spec for spec in specs_by_type.get(source_type_id, []) if spec.is_active]

    target_root_specs = {spec.id: spec for spec in target_specs if spec.parent_field_id is None}
    source_root_specs = {spec.id: spec for spec in source_specs if spec.parent_field_id is None}

    target_children_by_form: dict[str, dict[str, RequirementFieldSpec]] = {}
    for spec in target_specs:
        if spec.parent_field_id:
            target_children_by_form.setdefault(spec.parent_field_id, {})[spec.id] = spec

    source_children_by_form: dict[str, dict[str, RequirementFieldSpec]] = {}
    for spec in source_specs:
        if spec.parent_field_id:
            source_children_by_form.setdefault(spec.parent_field_id, {})[spec.id] = spec

    field_name_lookup = {
        **{k: meta["name"] for k, meta in _BUILTIN_META.items()},
        **{spec.id: spec.name for spec in target_specs},
    }

    # 校验传入的匹配依据和属性映射是否合法
    def resolve_root_descriptor(key: str, root_map: dict[str, RequirementFieldSpec], side_label: str):
        if key in FILLABLE_BUILTIN_KEYS:
            return _BUILTIN_META[key]
        spec = root_map.get(key)
        if spec is None or spec.field_type == RequirementFieldType.FORM:
            raise RequirementFillError(f"{side_label}属性「{key}」不存在或不支持直接填充。")
        return spec

    def validate_match_key(key: str, root_map: dict[str, RequirementFieldSpec], side_label: str):
        if key in BUILTIN_MATCH_KEYS or key in FILLABLE_BUILTIN_KEYS:
            return
        spec = root_map.get(key)
        if spec is None or spec.field_type in (
            RequirementFieldType.FORM,
            RequirementFieldType.ATTACHMENT,
            RequirementFieldType.IMAGE,
        ):
            raise RequirementFillError(f"{side_label}需求匹配依据字段无效。")

    validate_match_key(target_match_key, target_root_specs, "目标")
    validate_match_key(source_match_key, source_root_specs, "来源")

    resolved_root_mappings: list[tuple[str, Any, str, Any]] = []
    seen_target_roots = set()
    for item in field_mappings:
        t_key = str(item["target_field"])
        s_key = str(item["source_field"])
        if t_key in seen_target_roots:
            raise RequirementFillError(f"目标属性「{field_name_lookup.get(t_key, t_key)}」重复配置。")
        seen_target_roots.add(t_key)
        t_desc = resolve_root_descriptor(t_key, target_root_specs, "目标")
        s_desc = resolve_root_descriptor(s_key, source_root_specs, "来源")
        resolved_root_mappings.append((t_key, t_desc, s_key, s_desc))

    resolved_subforms = []
    seen_target_forms = set()
    for sf in subform_mappings:
        t_form_id = str(sf["target_form_field_id"])
        s_form_id = str(sf["source_form_field_id"])
        t_key_id = str(sf["target_key_field_id"])
        s_key_id = str(sf["source_key_field_id"])
        child_list = sf.get("child_mappings") or []
        if not child_list:
            continue
        if t_form_id in seen_target_forms:
            raise RequirementFillError("同一目标表单不能重复配置。")
        seen_target_forms.add(t_form_id)

        t_form = target_root_specs.get(t_form_id)
        s_form = source_root_specs.get(s_form_id)
        if not t_form or t_form.field_type != RequirementFieldType.FORM:
            raise RequirementFillError("目标表单字段不存在。")
        if not s_form or s_form.field_type != RequirementFieldType.FORM:
            raise RequirementFillError("来源表单字段不存在。")

        t_children = target_children_by_form.get(t_form_id, {})
        s_children = source_children_by_form.get(s_form_id, {})
        t_key_spec = t_children.get(t_key_id)
        s_key_spec = s_children.get(s_key_id)
        if not t_key_spec or t_key_spec.field_type in (
            RequirementFieldType.ATTACHMENT,
            RequirementFieldType.IMAGE,
        ):
            raise RequirementFillError(f"表单「{t_form.name}」的目标行匹配子字段无效。")
        if not s_key_spec or s_key_spec.field_type in (
            RequirementFieldType.ATTACHMENT,
            RequirementFieldType.IMAGE,
        ):
            raise RequirementFillError(f"表单「{s_form.name}」的来源行匹配子字段无效。")

        resolved_children: list[tuple[RequirementFieldSpec, RequirementFieldSpec]] = []
        seen_t_child = set()
        for child_map in child_list:
            tc_id = str(child_map["target_field_id"])
            sc_id = str(child_map["source_field_id"])
            if tc_id == t_key_id:
                continue
            if tc_id in seen_t_child:
                continue
            seen_t_child.add(tc_id)
            tc_spec = t_children.get(tc_id)
            sc_spec = s_children.get(sc_id)
            if not tc_spec or not sc_spec:
                raise RequirementFillError(f"表单「{t_form.name}」中包含无效的子字段映射。")
            resolved_children.append((tc_spec, sc_spec))

        if resolved_children:
            resolved_subforms.append(
                {
                    "target_form": t_form,
                    "source_form": s_form,
                    "target_key_spec": t_key_spec,
                    "source_key_spec": s_key_spec,
                    "all_target_children": list(t_children.values()),
                    "child_mappings": resolved_children,
                }
            )

    if not resolved_root_mappings and not resolved_subforms:
        raise RequirementFillError("请至少勾选一项需要填充的属性。")

    # 加载目标与来源需求行
    target_rows, target_meta = _load_scoped_rows(target_product, target_type_id)
    source_rows, source_meta = _load_scoped_rows(source_product, source_type_id)

    # 一次性收集涉及的用户显示名（供成员/负责人列展示与匹配）
    user_ids: set[str] = set()
    for row in [*target_rows, *source_rows]:
        if row.assignee_id:
            user_ids.add(str(row.assignee_id))
        for val in (row.data or {}).values():
            if isinstance(val, str) and len(val) == 36:
                user_ids.add(val)
            elif isinstance(val, list):
                for sub_row in val:
                    if isinstance(sub_row, dict):
                        for c_val in (sub_row.get("values") or {}).values():
                            if isinstance(c_val, str) and len(c_val) == 36:
                                user_ids.add(c_val)
    valid_uuids = []
    for uid in user_ids:
        try:
            from uuid import UUID

            valid_uuids.append(UUID(uid))
        except ValueError:
            pass
    user_names = (
        {
            str(uid): (display_name or email or str(uid))
            for uid, display_name, email in User.objects.filter(id__in=valid_uuids).values_list(
                "id", "display_name", "email"
            )
        }
        if valid_uuids
        else {}
    )

    # 建立来源需求匹配索引 & 目标需求重键检测
    source_by_key: dict[str, list[Requirement]] = {}
    source_key_of_row: dict[Any, str] = {}
    for s_row in source_rows:
        s_val = _extract_row_match_key(
            s_row,
            source_match_key,
            meta=source_meta,
            root_specs_by_id=source_root_specs,
            user_names=user_names,
        )
        source_key_of_row[s_row.id] = s_val
        if s_val:
            source_by_key.setdefault(s_val, []).append(s_row)

    target_by_key: dict[str, list[Requirement]] = {}
    target_key_of_row: dict[Any, str] = {}
    for t_row in target_rows:
        t_val = _extract_row_match_key(
            t_row,
            target_match_key,
            meta=target_meta,
            root_specs_by_id=target_root_specs,
            user_names=user_names,
        )
        target_key_of_row[t_row.id] = t_val
        if t_val:
            target_by_key.setdefault(t_val, []).append(t_row)

    # 准备写序列化器的校验 context（仅对自有行）
    own_rows_by_id = {row.id: row for row in target_rows if row.product_id == target_product.id}
    batch_context = {
        "owner": owner,
        "parent_queryset": layer.queryset,
        "requirement_type_resolver": layer.requirement_type_resolver,
        "default_requirement_type_id": layer.default_requirement_type_id,
        "row_requirement_types": {
            row_id: row.requirement_type_id for row_id, row in own_rows_by_id.items()
        },
        "rows_by_id": own_rows_by_id,
    }

    matched_source_row_ids = set()
    preview_rows = []
    batch_updates_by_id: dict[str, dict] = {}

    for t_row in target_rows:
        t_id_str = str(t_row.id)
        t_display_id = _row_display_id(
            t_row,
            scope_identifiers=target_meta["scope_identifiers"],
            origin_identifiers=target_meta["origin_identifiers"],
        )
        t_match_val = target_key_of_row.get(t_row.id, "")
        is_reference = getattr(t_row, "reference_scope_id", None) is not None or (
            t_row.product_id != target_product.id
        )

        matched_sources = source_by_key.get(t_match_val, []) if t_match_val else []
        for ms in matched_sources:
            matched_source_row_ids.add(ms.id)

        # 1) 未匹配
        if not t_match_val or not matched_sources:
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": "closed" if t_row.status == RequirementItemStatus.CLOSED else t_row.approval_state,
                    "match_value": t_match_val or "",
                    "source_display_id": None,
                    "source_title": None,
                    "category": "unmatched",
                    "status_code": "unmatched",
                    "pill_text": "未匹配",
                    "selectable": False,
                    "summary": (
                        f"匹配键值「{t_match_val}」在来源产品 {source_product.identifier} 中无对应需求"
                        if t_match_val
                        else "目标需求该匹配依据字段为空，无法匹配"
                    ),
                    "errors": [],
                    "root_diffs": [],
                    "subform_diffs": [],
                }
            )
            continue

        first_source = matched_sources[0]
        s_display_id = _row_display_id(
            first_source,
            scope_identifiers=source_meta["scope_identifiers"],
            origin_identifiers=source_meta["origin_identifiers"],
        )

        # 2) 来源或目标匹配键重复
        if len(matched_sources) > 1:
            hit_ids = "、".join(
                _row_display_id(
                    item,
                    scope_identifiers=source_meta["scope_identifiers"],
                    origin_identifiers=source_meta["origin_identifiers"],
                )
                for item in matched_sources
            )
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": t_row.approval_state,
                    "match_value": t_match_val,
                    "source_display_id": s_display_id,
                    "source_title": first_source.title or "",
                    "category": "issue",
                    "status_code": "duplicate_source_key",
                    "pill_text": "匹配键重复",
                    "selectable": False,
                    "summary": f"来源产品存在 {len(matched_sources)} 条匹配键为「{t_match_val}」的需求（{hit_ids}），无法唯一对应",
                    "errors": [],
                    "root_diffs": [],
                    "subform_diffs": [],
                }
            )
            continue

        if len(target_by_key.get(t_match_val, [])) > 1:
            hit_ids = "、".join(
                _row_display_id(
                    item,
                    scope_identifiers=target_meta["scope_identifiers"],
                    origin_identifiers=target_meta["origin_identifiers"],
                )
                for item in target_by_key[t_match_val]
            )
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": t_row.approval_state,
                    "match_value": t_match_val,
                    "source_display_id": s_display_id,
                    "source_title": first_source.title or "",
                    "category": "issue",
                    "status_code": "duplicate_target_key",
                    "pill_text": "匹配键重复",
                    "selectable": False,
                    "summary": f"当前产品存在多条匹配键为「{t_match_val}」的需求（{hit_ids}），无法唯一对应",
                    "errors": [],
                    "root_diffs": [],
                    "subform_diffs": [],
                }
            )
            continue

        s_row = first_source

        # 3) 只读闸门：引用行 / 评审中 / 已关闭
        if is_reference:
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": t_row.approval_state,
                    "match_value": t_match_val,
                    "source_display_id": s_display_id,
                    "source_title": s_row.title or "",
                    "category": "issue",
                    "status_code": "reference_readonly",
                    "pill_text": "引用只读",
                    "selectable": False,
                    "summary": "产品集引用需求为只读，请先转为自有后再填充",
                    "errors": [],
                    "root_diffs": [],
                    "subform_diffs": [],
                }
            )
            continue

        if t_row.pending_change_item_id:
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": t_row.approval_state,
                    "match_value": t_match_val,
                    "source_display_id": s_display_id,
                    "source_title": s_row.title or "",
                    "category": "issue",
                    "status_code": "in_review",
                    "pill_text": "评审中跳过",
                    "selectable": False,
                    "summary": "目标需求处于「评审中」，内容已锁定，自动跳过",
                    "errors": [],
                    "root_diffs": [],
                    "subform_diffs": [],
                }
            )
            continue

        if t_row.status == RequirementItemStatus.CLOSED:
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": "closed",
                    "match_value": t_match_val,
                    "source_display_id": s_display_id,
                    "source_title": s_row.title or "",
                    "category": "issue",
                    "status_code": "closed",
                    "pill_text": "已关闭跳过",
                    "selectable": False,
                    "summary": "目标需求处于「已关闭」，内容只读，自动跳过",
                    "errors": [],
                    "root_diffs": [],
                    "subform_diffs": [],
                }
            )
            continue

        # 4) 计算根属性与子表单属性变更
        next_builtin = builtin_values_from_row(t_row)
        next_builtin.pop("status", None)
        next_data = deepcopy(t_row.data or {})

        row_errors: list[str] = []
        root_diffs = []
        changed_root_count = 0

        for t_key, t_desc, s_key, s_desc in resolved_root_mappings:
            old_raw = (
                getattr(t_row, t_key, None)
                if t_key in FILLABLE_BUILTIN_KEYS
                else (t_row.data or {}).get(t_key)
            )
            src_raw = (
                getattr(s_row, s_key, None)
                if s_key in FILLABLE_BUILTIN_KEYS
                else (s_row.data or {}).get(s_key)
            )
            src_empty = _is_value_empty(src_raw)
            adapted_val, adapt_err = _adapt_leaf_value(src_raw, s_desc, t_desc, user_names)
            if adapt_err:
                row_errors.append(adapt_err)
                final_val, changed = deepcopy(old_raw), False
            else:
                final_val, changed = _apply_overwrite_policy(
                    old_raw,
                    adapted_val,
                    source_is_empty=src_empty,
                    overwrite_mode=overwrite_mode,
                    target_spec=t_desc,
                )

            if t_key in FILLABLE_BUILTIN_KEYS:
                next_builtin[t_key] = final_val
            else:
                next_data[t_key] = final_val

            if changed:
                changed_root_count += 1

            root_diffs.append(
                {
                    "field_id": t_key,
                    "field_name": field_attr(t_desc, "name") or t_key,
                    "old_display": _format_leaf_text(old_raw, t_desc, user_names),
                    "new_display": _format_leaf_text(final_val, t_desc, user_names),
                    "changed": changed,
                }
            )

        # 子表单逐个匹配
        subform_diffs = []
        duplicate_subform_msg: str | None = None
        total_unmatched_target_keys: list[str] = []
        total_appended_keys: list[str] = []
        subform_summary_parts: list[str] = []
        changed_subform_count = 0

        for sf_cfg in resolved_subforms:
            t_form: RequirementFieldSpec = sf_cfg["target_form"]
            s_form: RequirementFieldSpec = sf_cfg["source_form"]
            t_key_spec: RequirementFieldSpec = sf_cfg["target_key_spec"]
            s_key_spec: RequirementFieldSpec = sf_cfg["source_key_spec"]
            child_mappings: list[tuple[RequirementFieldSpec, RequirementFieldSpec]] = sf_cfg["child_mappings"]

            t_sub_rows = list((t_row.data or {}).get(t_form.id) or [])
            s_sub_rows = list((s_row.data or {}).get(s_form.id) or [])

            # 检查来源子表单匹配键是否有重复
            src_sub_by_key: dict[str, dict] = {}
            src_dup_keys: list[str] = []
            for s_item in s_sub_rows:
                if not isinstance(s_item, dict):
                    continue
                s_vals = s_item.get("values") or {}
                sk = _extract_subform_match_key(s_vals, s_key_spec, user_names)
                if not sk:
                    continue
                if sk in src_sub_by_key:
                    if sk not in src_dup_keys:
                        src_dup_keys.append(sk)
                else:
                    src_sub_by_key[sk] = s_vals

            # 检查目标子表单匹配键是否有重复
            tgt_seen_keys: set[str] = set()
            tgt_dup_keys: list[str] = []
            for t_item in t_sub_rows:
                if not isinstance(t_item, dict):
                    continue
                t_vals = t_item.get("values") or {}
                tk = _extract_subform_match_key(t_vals, t_key_spec, user_names)
                if not tk:
                    continue
                if tk in tgt_seen_keys:
                    if tk not in tgt_dup_keys:
                        tgt_dup_keys.append(tk)
                else:
                    tgt_seen_keys.add(tk)

            if src_dup_keys or tgt_dup_keys:
                if src_dup_keys:
                    duplicate_subform_msg = (
                        f"来源需求 {s_display_id} 的「{s_form.name}」中，"
                        f"{s_key_spec.name}「{'、'.join(src_dup_keys)}」重复出现，无法唯一对应"
                    )
                else:
                    duplicate_subform_msg = (
                        f"目标需求 {t_display_id} 的「{t_form.name}」中，"
                        f"{t_key_spec.name}「{'、'.join(tgt_dup_keys)}」重复出现，无法唯一对应"
                    )
                subform_diffs.append(
                    {
                        "form_field_id": t_form.id,
                        "form_name": t_form.name,
                        "target_key_name": t_key_spec.name,
                        "source_key_name": s_key_spec.name,
                        "columns": [{"field_id": tc.id, "field_name": tc.name} for tc, _ in child_mappings],
                        "rows": [
                            {
                                "row_kind": "dup_error",
                                "target_key": "、".join(src_dup_keys or tgt_dup_keys),
                                "source_key": "、".join(src_dup_keys or tgt_dup_keys),
                                "cells": [],
                                "note": duplicate_subform_msg,
                            }
                        ],
                    }
                )
                break

            used_src_keys: set[str] = set()
            next_sub_rows = []
            row_diff_entries = []
            matched_sub_count = 0
            form_unmatched_keys: list[str] = []
            form_appended_keys: list[str] = []
            form_changed = False

            for t_item in t_sub_rows:
                if not isinstance(t_item, dict):
                    continue
                row_id = t_item.get("id") or str(uuid4())
                t_vals = deepcopy(t_item.get("values") or {})
                tk = _extract_subform_match_key(t_vals, t_key_spec, user_names)
                s_vals = src_sub_by_key.get(tk) if tk else None

                if s_vals is None:
                    form_unmatched_keys.append(tk or "空编号")
                    next_sub_rows.append({"id": row_id, "values": t_vals})
                    row_diff_entries.append(
                        {
                            "row_kind": "target_unmatched",
                            "target_key": tk or "—",
                            "source_key": "—",
                            "cells": [
                                {
                                    "field_id": tc.id,
                                    "field_name": tc.name,
                                    "old_display": _format_leaf_text(t_vals.get(tc.id), tc, user_names),
                                    "new_display": _format_leaf_text(t_vals.get(tc.id), tc, user_names),
                                    "changed": False,
                                }
                                for tc, _ in child_mappings
                            ],
                            "note": "来源无对应行（保留原值）",
                        }
                    )
                    continue

                used_src_keys.add(tk)
                matched_sub_count += 1
                cells = []
                sub_row_changed = False

                for tc_spec, sc_spec in child_mappings:
                    old_c = t_vals.get(tc_spec.id)
                    src_c = s_vals.get(sc_spec.id)
                    src_c_empty = _is_value_empty(src_c)
                    adapted_c, c_err = _adapt_leaf_value(src_c, sc_spec, tc_spec, user_names)
                    if c_err:
                        row_errors.append(f"{t_form.name} [{tk}] {c_err}")
                        final_c, c_changed = deepcopy(old_c), False
                    else:
                        final_c, c_changed = _apply_overwrite_policy(
                            old_c,
                            adapted_c,
                            source_is_empty=src_c_empty,
                            overwrite_mode=overwrite_mode,
                            target_spec=tc_spec,
                        )
                    t_vals[tc_spec.id] = final_c
                    if c_changed:
                        sub_row_changed = True
                        form_changed = True
                    cells.append(
                        {
                            "field_id": tc_spec.id,
                            "field_name": tc_spec.name,
                            "old_display": _format_leaf_text(old_c, tc_spec, user_names),
                            "new_display": _format_leaf_text(final_c, tc_spec, user_names),
                            "changed": c_changed,
                        }
                    )

                next_sub_rows.append({"id": row_id, "values": t_vals})
                row_diff_entries.append(
                    {
                        "row_kind": "updated" if sub_row_changed else "unchanged",
                        "target_key": tk,
                        "source_key": _extract_subform_match_key(s_vals, s_key_spec, user_names),
                        "cells": cells,
                        "note": "将更新" if sub_row_changed else "无变化",
                    }
                )

            # 处理来源多出的子表单行
            for s_item in s_sub_rows:
                if not isinstance(s_item, dict):
                    continue
                s_vals = s_item.get("values") or {}
                sk = _extract_subform_match_key(s_vals, s_key_spec, user_names)
                if not sk or sk in used_src_keys:
                    continue

                if extra_subform_rows == "append":
                    new_sub_vals = {
                        child.id: deepcopy(child.default_value)
                        for child in sf_cfg["all_target_children"]
                    }
                    adapted_key_val, key_err = _adapt_leaf_value(
                        s_vals.get(s_key_spec.id), s_key_spec, t_key_spec, user_names
                    )
                    if key_err:
                        row_errors.append(f"{t_form.name} [{sk}] {key_err}")
                    else:
                        new_sub_vals[t_key_spec.id] = adapted_key_val

                    cells = []
                    for tc_spec, sc_spec in child_mappings:
                        src_c = s_vals.get(sc_spec.id)
                        adapted_c, c_err = _adapt_leaf_value(src_c, sc_spec, tc_spec, user_names)
                        if c_err:
                            row_errors.append(f"{t_form.name} [{sk}] {c_err}")
                            final_c = deepcopy(tc_spec.default_value)
                        else:
                            final_c = adapted_c
                        new_sub_vals[tc_spec.id] = final_c
                        cells.append(
                            {
                                "field_id": tc_spec.id,
                                "field_name": tc_spec.name,
                                "old_display": "",
                                "new_display": _format_leaf_text(final_c, tc_spec, user_names),
                                "changed": not _is_value_empty(final_c),
                            }
                        )

                    next_sub_rows.append({"id": str(uuid4()), "values": new_sub_vals})
                    form_appended_keys.append(sk)
                    form_changed = True
                    row_diff_entries.append(
                        {
                            "row_kind": "source_append",
                            "target_key": f"{sk}（新增）",
                            "source_key": sk,
                            "cells": cells,
                            "note": "将追加至目标子表单",
                        }
                    )
                else:
                    cells = [
                        {
                            "field_id": tc_spec.id,
                            "field_name": tc_spec.name,
                            "old_display": "",
                            "new_display": _format_leaf_text(s_vals.get(sc_spec.id), sc_spec, user_names),
                            "changed": False,
                        }
                        for tc_spec, sc_spec in child_mappings
                    ]
                    row_diff_entries.append(
                        {
                            "row_kind": "source_ignored",
                            "target_key": "—",
                            "source_key": sk,
                            "cells": cells,
                            "note": "来源多出行（按策略忽略）",
                        }
                    )

            next_data[t_form.id] = next_sub_rows
            if form_changed:
                changed_subform_count += 1
            total_unmatched_target_keys.extend(form_unmatched_keys)
            total_appended_keys.extend(form_appended_keys)
            subform_summary_parts.append(f"{t_form.name} {matched_sub_count}/{len(t_sub_rows)} 行匹配")

            subform_diffs.append(
                {
                    "form_field_id": t_form.id,
                    "form_name": t_form.name,
                    "target_key_name": t_key_spec.name,
                    "source_key_name": s_key_spec.name,
                    "columns": [{"field_id": tc.id, "field_name": tc.name} for tc, _ in child_mappings],
                    "rows": row_diff_entries,
                }
            )

        if duplicate_subform_msg:
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": t_row.approval_state,
                    "match_value": t_match_val,
                    "source_display_id": s_display_id,
                    "source_title": s_row.title or "",
                    "category": "issue",
                    "status_code": "duplicate_subform_key",
                    "pill_text": "子行键重复",
                    "selectable": False,
                    "summary": duplicate_subform_msg,
                    "errors": [duplicate_subform_msg],
                    "root_diffs": root_diffs,
                    "subform_diffs": subform_diffs,
                }
            )
            continue

        # 5) 深度写校验：只有确实有值变化且无前置转换错误的行才过写序列化器
        total_changed_attrs = changed_root_count + changed_subform_count
        update_payload = {
            "id": t_row.id,
            "data": next_data,
            "builtin": next_builtin,
            "version": t_row.version,
        }

        if total_changed_attrs > 0 and not row_errors:
            serializer = RequirementBatchUpdateSerializer(
                data=update_payload,
                context=batch_context,
            )
            if not serializer.is_valid():
                row_errors.extend(_flatten_validation_errors(serializer.errors, field_name_lookup))
            else:
                # 以写序列化器规范化后的 data/builtin 复核是否真的改动了需求内容或排期属性
                validated_item = serializer.validated_data
                probe = Requirement(
                    data=validated_item["data"],
                    attachments=t_row.attachments,
                    **validated_item["builtin"],
                )
                same_content = requirement_content_values(probe) == requirement_content_values(t_row)
                same_non_content = all(
                    validated_item["builtin"].get(col) == getattr(t_row, col, None)
                    for col in ("priority", "assignee_id", "start_date", "target_date")
                )
                if same_content and same_non_content:
                    total_changed_attrs = 0
                else:
                    batch_updates_by_id[t_id_str] = {
                        "id": t_row.id,
                        "data": validated_item["data"],
                        "builtin": validated_item["builtin"],
                        "version": t_row.version,
                    }

        if row_errors:
            is_rule_err = any("取值" in msg or "区间" in msg or "选项" in msg for msg in row_errors)
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": t_row.approval_state,
                    "match_value": t_match_val,
                    "source_display_id": s_display_id,
                    "source_title": s_row.title or "",
                    "category": "issue",
                    "status_code": "validation_error",
                    "pill_text": "规则校验拦截" if is_rule_err else "校验未通过",
                    "selectable": False,
                    "summary": "；".join(row_errors),
                    "errors": row_errors,
                    "root_diffs": root_diffs,
                    "subform_diffs": subform_diffs,
                }
            )
            continue

        has_unmatched_sub = len(total_unmatched_target_keys) > 0

        if total_changed_attrs == 0:
            summary_msg = (
                f"所选属性值无变化；目标子表单「{'、'.join(total_unmatched_target_keys[:4])}」在来源中无对应行"
                if has_unmatched_sub
                else "已匹配，所选属性当前值与来源一致"
            )
            preview_rows.append(
                {
                    "requirement_id": t_id_str,
                    "target_display_id": t_display_id,
                    "target_title": t_row.title or "",
                    "approval_state": t_row.approval_state,
                    "match_value": t_match_val,
                    "source_display_id": s_display_id,
                    "source_title": s_row.title or "",
                    "category": "unchanged",
                    "status_code": "unchanged",
                    "pill_text": "无变化",
                    "selectable": False,
                    "summary": summary_msg,
                    "errors": [],
                    "root_diffs": root_diffs,
                    "subform_diffs": subform_diffs,
                }
            )
            continue

        parts = [f"更新 {total_changed_attrs} 项属性"]
        parts.extend(subform_summary_parts)
        if has_unmatched_sub:
            shown = "、".join(total_unmatched_target_keys[:4])
            suffix = f" 等 {len(total_unmatched_target_keys)} 行" if len(total_unmatched_target_keys) > 4 else ""
            parts.append(f"目标「{shown}」{suffix}未匹配保留原值")
        if total_appended_keys:
            shown = "、".join(total_appended_keys[:4])
            suffix = f" 等 {len(total_appended_keys)} 行" if len(total_appended_keys) > 4 else ""
            parts.append(f"追加来源新行「{shown}」{suffix}")

        preview_rows.append(
            {
                "requirement_id": t_id_str,
                "target_display_id": t_display_id,
                "target_title": t_row.title or "",
                "approval_state": t_row.approval_state,
                "match_value": t_match_val,
                "source_display_id": s_display_id,
                "source_title": s_row.title or "",
                "category": "partial" if has_unmatched_sub else "updatable",
                "status_code": "partial" if has_unmatched_sub else "updatable",
                "pill_text": "部分子行未匹配" if has_unmatched_sub else "可更新",
                "selectable": True,
                "summary": "；".join(parts),
                "errors": [],
                "root_diffs": root_diffs,
                "subform_diffs": subform_diffs,
            }
        )

    # 来源产品中有、但未被目标产品任何行命中的需求
    unmatched_source_rows = []
    for s_row in source_rows:
        if s_row.id in matched_source_row_ids:
            continue
        unmatched_source_rows.append(
            {
                "id": str(s_row.id),
                "display_id": _row_display_id(
                    s_row,
                    scope_identifiers=source_meta["scope_identifiers"],
                    origin_identifiers=source_meta["origin_identifiers"],
                ),
                "match_value": source_key_of_row.get(s_row.id, "") or "",
                "title": s_row.title or "",
            }
        )

    counts = {
        "all": len(preview_rows),
        "updatable": sum(1 for item in preview_rows if item["category"] == "updatable"),
        "partial": sum(1 for item in preview_rows if item["category"] == "partial"),
        "unmatched": sum(1 for item in preview_rows if item["category"] == "unmatched"),
        "issue": sum(1 for item in preview_rows if item["category"] == "issue"),
        "unchanged": sum(1 for item in preview_rows if item["category"] == "unchanged"),
        "selectable": sum(1 for item in preview_rows if item["selectable"]),
    }

    return {
        "counts": counts,
        "results": preview_rows,
        "unmatched_source_rows": unmatched_source_rows,
        "batch_updates_by_id": batch_updates_by_id,
    }
