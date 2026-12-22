"""通用的相邻记录（上一条 / 下一条）查询工具。

给定有序 queryset 与当前记录，按字典序构造单次数据库查询（LIMIT 1），
避免在大数据集上拉取全量 ID 列表。
"""

from django.db.models import Q


def _build_lex_q(fields_with_op, current):
    combined = Q()
    eq_prefix = Q()
    for field_name, op in fields_with_op:
        val = getattr(current, field_name)
        if val is None:
            continue
        combined |= eq_prefix & Q(**{f"{field_name}__{op}": val})
        eq_prefix &= Q(**{field_name: val})
    return combined


def find_adjacent_objects(queryset, current, order_fields, *, only_fields=None):
    """按 order_fields 定义的列表展示顺序，查找 current 的上一条与下一条对象。

    Args:
        queryset: 已按作用域与权限过滤的基础 QuerySet。
        current: 当前模型实例（需包含 order_fields 中的字段值）。
        order_fields: [(field_name, "asc" | "desc"), ...]，末项应为唯一键（如 "id"）。
        only_fields: 可选字段白名单，用于精简 SELECT 列。

    Returns:
        (prev_obj, next_obj)，不存在时对应元素为 None。
    """
    next_ops = []
    prev_ops = []
    next_order = []
    prev_order = []

    for field_name, direction in order_fields:
        if direction == "asc":
            next_ops.append((field_name, "gt"))
            prev_ops.append((field_name, "lt"))
            next_order.append(field_name)
            prev_order.append(f"-{field_name}")
        else:
            next_ops.append((field_name, "lt"))
            prev_ops.append((field_name, "gt"))
            next_order.append(f"-{field_name}")
            prev_order.append(field_name)

    base = queryset.only(*only_fields) if only_fields else queryset
    prev_q = _build_lex_q(prev_ops, current)
    next_q = _build_lex_q(next_ops, current)

    prev_obj = base.filter(prev_q).order_by(*prev_order).first() if prev_q else None
    next_obj = base.filter(next_q).order_by(*next_order).first() if next_q else None
    return prev_obj, next_obj
