"""需求列表通用表头排序解析器。

统一服务产品需求、项目客户需求、需求标准库（BaseRequirementRowViewSet）与
项目研发需求（ProjectRequirementViewSet）四个列表端点：
- 协议统一为 `?order_by=<column_key>&order=asc|desc`（缺省 `order=desc` 以兼容旧 picker）。
- `order_by` 为空或落到不可排序列（如子表单 `form`、附件 `attachment`、图片 `image` 等）时，
  静默保持原 queryset 默认顺序，不抛 400/500。
- 所有排序均基于单表表达式或标量子查询，不引入一对多 JOIN，不影响 OffsetPaginator 计数与切片；
  空值 / 空串统一 `nulls_last=True` 沉底。
"""

from django.db.models import (
    Case,
    F,
    Func,
    IntegerField,
    OuterRef,
    Q,
    Subquery,
    TextField,
    Value,
    When,
)
from django.db.models.fields.json import KeyTextTransform, KeyTransform
from django.db.models.functions import Cast, Coalesce, NullIf, Trim

from plane.db.models import (
    Requirement,
    RequirementApprovalState,
    RequirementFieldType,
    RequirementItemStatus,
    User,
)
from plane.utils.requirement_project import approval_state_q
from plane.utils.work_item_picker import PRIORITY_RANK

UNSORTABLE_FIELD_TYPES = frozenset(
    {
        RequirementFieldType.FORM,
        RequirementFieldType.ATTACHMENT,
        RequirementFieldType.PARSED_ATTACHMENT,
        RequirementFieldType.IMAGE,
    }
)

STATUS_RANK = {
    RequirementItemStatus.NOT_STARTED: 1,
    RequirementItemStatus.PROJECTED: 2,
    RequirementItemStatus.IN_PROGRESS: 3,
    RequirementItemStatus.RELEASED: 4,
    RequirementItemStatus.CLOSED: 5,
}

APPROVAL_STATE_ORDER = (
    (RequirementApprovalState.DRAFT, 1),
    (RequirementApprovalState.IN_REVIEW, 2),
    (RequirementApprovalState.PENDING_DELETION, 3),
    (RequirementApprovalState.MODIFIED, 4),
    (RequirementApprovalState.APPROVED, 5),
)


def _strip_html(expr):
    return NullIf(
        Trim(
            Func(
                Coalesce(expr, Value("", output_field=TextField()), output_field=TextField()),
                Value("<[^>]+>", output_field=TextField()),
                Value("", output_field=TextField()),
                Value("g", output_field=TextField()),
                function="REGEXP_REPLACE",
                output_field=TextField(),
            ),
            output_field=TextField(),
        ),
        Value("", output_field=TextField()),
        output_field=TextField(),
    )


def _non_empty_text(expr):
    return NullIf(
        Trim(expr, output_field=TextField()),
        Value("", output_field=TextField()),
        output_field=TextField(),
    )


def _ordered(expr, is_asc: bool, *, nulls_last: bool = True):
    return expr.asc(nulls_last=nulls_last) if is_asc else expr.desc(nulls_last=nulls_last)


def _priority_rank_expr():
    return Case(
        *[When(priority=key, then=Value(rank)) for key, rank in PRIORITY_RANK.items()],
        default=Value(0),
        output_field=IntegerField(),
    )


def _status_rank_expr():
    return Case(
        *[When(status=key, then=Value(rank)) for key, rank in STATUS_RANK.items()],
        default=Value(None),
        output_field=IntegerField(),
    )


def _approval_rank_expr():
    return Case(
        *[
            When(approval_state_q({state}), then=Value(rank))
            for state, rank in APPROVAL_STATE_ORDER
        ],
        default=Value(None),
        output_field=IntegerField(),
    )


def _select_label_map(field):
    config = getattr(field, "config", None) or {}
    options = config.get("options") if isinstance(config, dict) else None
    mapping = {}
    if isinstance(options, list):
        for option in options:
            if not isinstance(option, dict):
                continue
            opt_id = option.get("id")
            if not opt_id:
                continue
            label = option.get("label") or option.get("name") or str(opt_id)
            mapping[str(opt_id)] = str(label)
    return mapping


def _apply_custom_field_sort(queryset, field, is_asc: bool, fallback_ordering):
    field_id = str(getattr(field, "id", ""))
    field_type = getattr(field, "field_type", None)
    if not field_id or field_type in UNSORTABLE_FIELD_TYPES:
        return queryset

    if field_type == RequirementFieldType.TEXT:
        queryset = queryset.annotate(
            _sort_value=_non_empty_text(KeyTextTransform(field_id, "data"))
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if field_type == RequirementFieldType.RICH_TEXT:
        queryset = queryset.annotate(
            _sort_value=_strip_html(KeyTextTransform(field_id, "data"))
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if field_type == RequirementFieldType.BOOLEAN:
        queryset = queryset.annotate(
            _sort_bool_raw=KeyTextTransform(field_id, "data")
        ).annotate(
            _sort_value=Case(
                When(_sort_bool_raw="true", then=Value(1)),
                When(_sort_bool_raw="false", then=Value(0)),
                default=Value(None),
                output_field=IntegerField(),
            )
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if field_type == RequirementFieldType.SELECT:
        config = getattr(field, "config", None) or {}
        is_multiple = (
            isinstance(config, dict) and config.get("selection_mode") == "multiple"
        )
        raw_expr = (
            KeyTextTransform("0", KeyTransform(field_id, "data"))
            if is_multiple
            else KeyTextTransform(field_id, "data")
        )
        label_map = _select_label_map(field)
        queryset = queryset.annotate(_sort_select_raw=_non_empty_text(raw_expr))
        if label_map:
            queryset = queryset.annotate(
                _sort_value=Case(
                    *[
                        When(_sort_select_raw=opt_id, then=Value(label))
                        for opt_id, label in label_map.items()
                    ],
                    default=F("_sort_select_raw"),
                    output_field=TextField(),
                )
            )
            order_col = F("_sort_value")
        else:
            order_col = F("_sort_select_raw")
        return queryset.order_by(_ordered(order_col, is_asc), *fallback_ordering)

    if field_type == RequirementFieldType.MEMBER:
        member_label_subquery = (
            User.objects.annotate(_uid_str=Cast("id", output_field=TextField()))
            .filter(_uid_str=OuterRef("_sort_member_id"))
            .annotate(
                _member_label=Coalesce(
                    _non_empty_text(F("display_name")),
                    _non_empty_text(F("email")),
                    output_field=TextField(),
                )
            )
            .values("_member_label")[:1]
        )
        queryset = queryset.annotate(
            _sort_member_id=_non_empty_text(KeyTextTransform(field_id, "data"))
        ).annotate(
            _sort_value=Subquery(member_label_subquery, output_field=TextField())
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if field_type == RequirementFieldType.RULE:
        queryset = queryset.annotate(
            _sort_value=_non_empty_text(
                KeyTextTransform("expr", KeyTransform(field_id, "data"))
            )
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if field_type == RequirementFieldType.RULE_VALUE:
        val_json = KeyTransform(field_id, "data")
        first_json = KeyTransform("0", val_json)
        queryset = queryset.annotate(
            _sort_rv_type=Func(val_json, function="jsonb_typeof", output_field=TextField()),
            _sort_rv_first_type=Func(
                first_json, function="jsonb_typeof", output_field=TextField()
            ),
        ).annotate(
            _sort_value=Case(
                When(
                    _sort_rv_type="string",
                    then=_strip_html(KeyTextTransform(field_id, "data")),
                ),
                When(
                    Q(_sort_rv_type="array") & Q(_sort_rv_first_type="string"),
                    then=_non_empty_text(KeyTextTransform("0", val_json)),
                ),
                default=Value(None),
                output_field=TextField(),
            )
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    return queryset


def apply_requirement_sort(
    queryset,
    *,
    order_by: str | None,
    order: str | None = "desc",
    fields=(),
    scope: str = "product",
    owner_product_id=None,
    fallback_ordering=("sort_order", "created_at", "id"),
):
    """按表头字段与方向对 Requirement queryset 排序。

    调用方在按 `approval` / `approval_state` 排序前须先 `annotate_pending(queryset)`。
    """
    raw_key = (order_by or "").strip()
    if not raw_key:
        return queryset

    is_asc = (order or "desc").strip().lower() == "asc"

    if raw_key == "display_id":
        if scope == "library":
            queryset = queryset.annotate(_sort_code=_non_empty_text(F("code")))
            return queryset.order_by(
                _ordered(F("_sort_code"), is_asc),
                _ordered(F("sequence_id"), is_asc),
                *fallback_ordering,
            )
        if scope == "project_customer":
            return queryset.order_by(
                _ordered(F("sequence_id"), is_asc),
                *fallback_ordering,
            )
        # 与 get_display_id 口径一致：产品集「转为自有」行按原产品标识 + 原序号 + 副序号排序
        queryset = queryset.annotate(
            _sort_ident=Coalesce(
                _non_empty_text(F("origin_product__identifier")),
                _non_empty_text(F("product__identifier")),
                output_field=TextField(),
            ),
            _sort_seq=Coalesce(
                F("origin_sequence_id"),
                F("sequence_id"),
                output_field=IntegerField(),
            ),
            _sort_sub_seq=Coalesce(
                F("sub_sequence_id"),
                Value(0),
                output_field=IntegerField(),
            ),
        )
        return queryset.order_by(
            _ordered(F("_sort_ident"), is_asc),
            _ordered(F("_sort_seq"), is_asc),
            _ordered(F("_sort_sub_seq"), is_asc),
            *fallback_ordering,
        )

    if raw_key == "sequence_id":
        if scope == "project":
            return queryset.order_by(
                _ordered(F("product__identifier"), is_asc, nulls_last=True),
                _ordered(F("sequence_id"), is_asc),
                *fallback_ordering,
            )
        return queryset.order_by(_ordered(F("sequence_id"), is_asc), *fallback_ordering)

    if raw_key == "source_display_id":
        source_code_subquery = Requirement.all_objects.filter(
            library_id=OuterRef("source_library_id"),
            sequence_id=OuterRef("source_sequence_id"),
        ).values("code")[:1]
        queryset = queryset.annotate(
            _sort_value=_non_empty_text(
                Subquery(source_code_subquery, output_field=TextField())
            )
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "title":
        queryset = queryset.annotate(_sort_value=_non_empty_text(F("title")))
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "module":
        queryset = queryset.annotate(_sort_value=_non_empty_text(F("module__name")))
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "description_html":
        queryset = queryset.annotate(_sort_value=_strip_html(F("description_html")))
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key in ("approval", "approval_state"):
        queryset = queryset.annotate(_sort_value=_approval_rank_expr())
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "status":
        queryset = queryset.annotate(_sort_value=_status_rank_expr())
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "priority":
        queryset = queryset.annotate(_sort_value=_priority_rank_expr())
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key in ("assignee_id", "assignee"):
        queryset = queryset.annotate(
            _sort_value=Coalesce(
                _non_empty_text(F("assignee__display_name")),
                _non_empty_text(F("assignee__email")),
                output_field=TextField(),
            )
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "start_date":
        return queryset.order_by(_ordered(F("start_date"), is_asc), *fallback_ordering)

    if raw_key == "target_date":
        return queryset.order_by(_ordered(F("target_date"), is_asc), *fallback_ordering)

    if raw_key in ("parent_id", "parent"):
        queryset = queryset.annotate(_sort_value=_non_empty_text(F("parent__title")))
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "requirement_type":
        queryset = queryset.annotate(
            _sort_value=_non_empty_text(F("requirement_type__name"))
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "product" and scope == "project":
        queryset = queryset.annotate(_sort_value=_non_empty_text(F("product__name")))
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key == "issues" and scope == "project":
        return queryset.order_by(_ordered(F("issue_count"), is_asc), *fallback_ordering)

    if raw_key == "source" and scope == "product" and owner_product_id is not None:
        queryset = queryset.annotate(
            _sort_value=Case(
                When(product_id=owner_product_id, then=Value(0)),
                default=Value(1),
                output_field=IntegerField(),
            )
        )
        return queryset.order_by(_ordered(F("_sort_value"), is_asc), *fallback_ordering)

    if raw_key in ("created_at", "updated_at"):
        return queryset.order_by(_ordered(F(raw_key), is_asc), *fallback_ordering)

    # 自定义根字段（排除子表单与子字段）
    for field in fields or ():
        if getattr(field, "parent_field_id", None) is not None:
            continue
        if str(getattr(field, "id", "")) == raw_key:
            return _apply_custom_field_sort(queryset, field, is_asc, fallback_ordering)

    return queryset
