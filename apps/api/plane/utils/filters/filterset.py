# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import copy
from uuid import UUID

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import models
from django.db.models import Q
from django_filters import FilterSet, filters

from plane.db.models import (
    CycleIssue,
    Issue,
    IssueAssignee,
    IssueLabel,
    IssueMention,
    IssueProduct,
    IssueSubscriber,
    ModuleIssue,
    ReleaseIssue,
)

EMPTY_FILTER_TOKEN = "__empty__"


class UUIDInFilter(filters.BaseInFilter, filters.UUIDFilter):
    pass


class NullableUUIDInFilter(filters.BaseInFilter, filters.CharFilter):
    """允许列表里混入 __empty__ 空值哨兵，其余项按 UUID 严格校验。"""

    def filter(self, qs, value):
        if value:
            for item in value:
                if item == EMPTY_FILTER_TOKEN:
                    continue
                try:
                    UUID(str(item))
                except (ValueError, TypeError):
                    raise DjangoValidationError(f"Invalid UUID value: {item}")
        return super().filter(qs, value)


class NullableUUIDFilter(filters.CharFilter):
    """单值 UUID 或 __empty__ 哨兵。"""

    def filter(self, qs, value):
        if value and value != EMPTY_FILTER_TOKEN:
            try:
                UUID(str(value))
            except (ValueError, TypeError):
                raise DjangoValidationError(f"Invalid UUID value: {value}")
        return super().filter(qs, value)


class CharInFilter(filters.BaseInFilter, filters.CharFilter):
    pass


class DateRangeNotFilter(filters.DateFromToRangeFilter):
    pass


def _split_empty_token(value):
    if value is None:
        return [], False
    items = value if isinstance(value, (list, tuple)) else [value]
    real = []
    has_empty = False
    for item in items:
        text = str(item).strip()
        if not text:
            continue
        if text == EMPTY_FILTER_TOKEN:
            has_empty = True
        else:
            real.append(text)
    return real, has_empty


class BaseFilterSet(FilterSet):
    @classmethod
    def get_filters(cls):
        """
        Get all filters for the filterset, including dynamically created __exact filters.
        """
        # Get the standard filters first
        filters = super().get_filters()

        # Add __exact versions for filters that have 'exact' lookup
        exact_filters = {}
        for filter_name, filter_obj in filters.items():
            if hasattr(filter_obj, "lookup_expr") and filter_obj.lookup_expr == "exact":
                exact_field_name = f"{filter_name}__exact"
                if exact_field_name not in filters:
                    # Copy the filter object as-is and assign it to the new name
                    exact_filters[exact_field_name] = copy.deepcopy(filter_obj)

        # Add the exact filters to the main filters dict
        filters.update(exact_filters)
        return filters

    def build_combined_q(self):
        """
        Build a combined Q object from all bound filters.

        For filters with custom methods, we call them and expect Q objects (or wrap
        QuerySets as subqueries for backward compatibility).
        For standard field filters, we build Q objects directly from field lookups.

        Returns:
            Q object representing all filter conditions combined.
        """
        # Ensure form validation has occurred
        self.errors

        combined_q = Q()

        # Handle case where cleaned_data might be None or empty
        if not self.form.cleaned_data:
            return combined_q

        # Only process filters that were actually provided in the request data
        # This avoids processing all declared filters with None/empty default values
        provided_filters = set(self.data.keys()) if self.data else set()

        for name, value in self.form.cleaned_data.items():
            # Skip filters that weren't provided in the request
            if name not in provided_filters:
                continue

            f = self.filters[name]

            # Build the Q object for this filter
            if f.method is not None:
                # Custom filter method - call it to get Q object
                res = f.filter(self.queryset, value)
                if isinstance(res, Q):
                    q_piece = res
                elif isinstance(res, models.QuerySet):
                    # Backward compatibility: wrap QuerySet as subquery
                    q_piece = Q(pk__in=res.values("pk"))
                else:
                    raise TypeError(
                        f"Filter method '{name}' must return Q object or QuerySet, got {type(res).__name__}"
                    )
            else:
                # Standard field filter - build Q object directly
                lookup = f"{f.field_name}__{f.lookup_expr}"
                q_piece = Q(**{lookup: value})

            # Apply exclude/include logic
            if getattr(f, "exclude", False):
                combined_q &= ~q_piece
            else:
                combined_q &= q_piece

        return combined_q

    def filter_queryset(self, queryset):
        """
        Override to use Q-based filtering for compatibility with DjangoFilterBackend.

        This allows the same filterset to work with both ComplexFilterBackend
        (which calls build_combined_q directly) and DjangoFilterBackend
        (which calls this method).
        """
        # Ensure form validation
        self.errors

        # Build combined Q and apply to queryset
        combined_q = self.build_combined_q()
        qs = queryset.filter(combined_q)

        # Apply distinct if any filter requires it (typically for many-to-many relations)
        for f in self.filters.values():
            if getattr(f, "distinct", False):
                return qs.distinct()

        return qs


class IssueFilterSet(BaseFilterSet):
    # Custom filter methods to handle soft delete exclusion for relations,
    # __empty__ sentinel values, and subquery-safe __not_in / __not_exact negation.

    name = filters.CharFilter(field_name="name", lookup_expr="exact")
    name__not_exact = filters.CharFilter(method="filter_name_not_exact")
    name__contains = filters.CharFilter(field_name="name", lookup_expr="icontains")
    name__not_contains = filters.CharFilter(method="filter_name_not_contains")
    name__is_empty = filters.BooleanFilter(method="filter_name_is_empty")
    name__is_not_empty = filters.BooleanFilter(method="filter_name_is_not_empty")

    assignee_id = NullableUUIDFilter(method="filter_assignee_id")
    assignee_id__in = NullableUUIDInFilter(method="filter_assignee_id_in", lookup_expr="in")
    assignee_id__not_exact = NullableUUIDFilter(method="filter_assignee_id_not")
    assignee_id__not_in = NullableUUIDInFilter(method="filter_assignee_id_not", lookup_expr="in")

    cycle_id = NullableUUIDFilter(method="filter_cycle_id")
    cycle_id__in = NullableUUIDInFilter(method="filter_cycle_id_in", lookup_expr="in")
    cycle_id__not_exact = NullableUUIDFilter(method="filter_cycle_id_not")
    cycle_id__not_in = NullableUUIDInFilter(method="filter_cycle_id_not", lookup_expr="in")

    module_id = NullableUUIDFilter(method="filter_module_id")
    module_id__in = NullableUUIDInFilter(method="filter_module_id_in", lookup_expr="in")
    module_id__not_exact = NullableUUIDFilter(method="filter_module_id_not")
    module_id__not_in = NullableUUIDInFilter(method="filter_module_id_not", lookup_expr="in")

    release_id = NullableUUIDFilter(method="filter_release_id")
    release_id__in = NullableUUIDInFilter(method="filter_release_id_in", lookup_expr="in")
    release_id__not_exact = NullableUUIDFilter(method="filter_release_id_not")
    release_id__not_in = NullableUUIDInFilter(method="filter_release_id_not", lookup_expr="in")

    mention_id = NullableUUIDFilter(method="filter_mention_id")
    mention_id__in = NullableUUIDInFilter(method="filter_mention_id_in", lookup_expr="in")
    mention_id__not_exact = NullableUUIDFilter(method="filter_mention_id_not")
    mention_id__not_in = NullableUUIDInFilter(method="filter_mention_id_not", lookup_expr="in")

    label_id = NullableUUIDFilter(method="filter_label_id")
    label_id__in = NullableUUIDInFilter(method="filter_label_id_in", lookup_expr="in")
    label_id__not_exact = NullableUUIDFilter(method="filter_label_id_not")
    label_id__not_in = NullableUUIDInFilter(method="filter_label_id_not", lookup_expr="in")

    # Direct field lookups
    created_by_id = NullableUUIDFilter(method="filter_created_by_id")
    created_by_id__in = NullableUUIDInFilter(method="filter_created_by_id", lookup_expr="in")
    created_by_id__not_exact = NullableUUIDFilter(method="filter_created_by_id_not")
    created_by_id__not_in = NullableUUIDInFilter(method="filter_created_by_id_not", lookup_expr="in")

    is_archived = filters.BooleanFilter(method="filter_is_archived")

    state_group = filters.CharFilter(field_name="state__group")
    state_group__in = CharInFilter(field_name="state__group", lookup_expr="in")
    state_group__not_exact = filters.CharFilter(method="filter_state_group_not")
    state_group__not_in = CharInFilter(method="filter_state_group_not", lookup_expr="in")

    state_id = NullableUUIDFilter(method="filter_state_id")
    state_id__in = NullableUUIDInFilter(method="filter_state_id", lookup_expr="in")
    state_id__not_exact = NullableUUIDFilter(method="filter_state_id_not")
    state_id__not_in = NullableUUIDInFilter(method="filter_state_id_not", lookup_expr="in")

    project_id = NullableUUIDFilter(method="filter_project_id")
    project_id__in = NullableUUIDInFilter(method="filter_project_id", lookup_expr="in")
    project_id__not_exact = NullableUUIDFilter(method="filter_project_id_not")
    project_id__not_in = NullableUUIDInFilter(method="filter_project_id_not", lookup_expr="in")

    # 支持按 Issue.type 过滤（外键列为 type_id，允许 __empty__ 与取反）
    type_id = NullableUUIDFilter(method="filter_type_id")
    type_id__in = NullableUUIDInFilter(method="filter_type_id", lookup_expr="in")
    type_id__not_exact = NullableUUIDFilter(method="filter_type_id_not")
    type_id__not_in = NullableUUIDInFilter(method="filter_type_id_not", lookup_expr="in")

    # 产品 / 产品模块：按关联行（IssueProduct，缺陷可多个）任一命中，模块按精确 id 不展开子树
    product_id = NullableUUIDFilter(method="filter_product_id")
    product_id__in = NullableUUIDInFilter(method="filter_product_id_in", lookup_expr="in")
    product_id__not_exact = NullableUUIDFilter(method="filter_product_id_not")
    product_id__not_in = NullableUUIDInFilter(method="filter_product_id_not", lookup_expr="in")
    product_module_id = NullableUUIDFilter(method="filter_product_module_id")
    product_module_id__in = NullableUUIDInFilter(method="filter_product_module_id_in", lookup_expr="in")
    product_module_id__not_exact = NullableUUIDFilter(method="filter_product_module_id_not")
    product_module_id__not_in = NullableUUIDInFilter(method="filter_product_module_id_not", lookup_expr="in")

    # 项目阶段：Issue 上的单选外键列，父 / 子阶段按精确 id 不展开子树
    stage_id = NullableUUIDFilter(method="filter_stage_id")
    stage_id__in = NullableUUIDInFilter(method="filter_stage_id", lookup_expr="in")
    stage_id__not_exact = NullableUUIDFilter(method="filter_stage_id_not")
    stage_id__not_in = NullableUUIDInFilter(method="filter_stage_id_not", lookup_expr="in")

    # 优先级（支持 not_exact / not_in）
    priority__not_exact = filters.CharFilter(method="filter_priority_not")
    priority__not_in = CharInFilter(method="filter_priority_not", lookup_expr="in")

    type__name = filters.CharFilter(field_name="type__name")
    type__name__in = CharInFilter(field_name="type__name", lookup_expr="in")
    type__category__name = filters.CharFilter(field_name="type__category__name")
    type__category__name__in = CharInFilter(field_name="type__category__name", lookup_expr="in")

    subscriber_id = NullableUUIDFilter(method="filter_subscriber_id")
    subscriber_id__in = NullableUUIDInFilter(method="filter_subscriber_id_in", lookup_expr="in")
    subscriber_id__not_exact = NullableUUIDFilter(method="filter_subscriber_id_not")
    subscriber_id__not_in = NullableUUIDInFilter(method="filter_subscriber_id_not", lookup_expr="in")

    # 「没有 xx」：缺陷页左栏分组里「未指派 / 无产品」等项用，传 true 取没有值的工作项
    assignee_id__isnull = filters.BooleanFilter(method="filter_assignee_id_isnull")
    cycle_id__isnull = filters.BooleanFilter(method="filter_cycle_id_isnull")
    module_id__isnull = filters.BooleanFilter(method="filter_module_id_isnull")
    release_id__isnull = filters.BooleanFilter(method="filter_release_id_isnull")
    label_id__isnull = filters.BooleanFilter(method="filter_label_id_isnull")
    product_id__isnull = filters.BooleanFilter(method="filter_product_id_isnull")
    product_module_id__isnull = filters.BooleanFilter(method="filter_product_module_id_isnull")
    stage_id__isnull = filters.BooleanFilter(field_name="stage_id", lookup_expr="isnull")

    # 日期空/非空筛选
    start_date__is_empty = filters.BooleanFilter(method="filter_start_date_is_empty")
    start_date__is_not_empty = filters.BooleanFilter(method="filter_start_date_is_not_empty")
    target_date__is_empty = filters.BooleanFilter(method="filter_target_date_is_empty")
    target_date__is_not_empty = filters.BooleanFilter(method="filter_target_date_is_not_empty")
    created_at__is_empty = filters.BooleanFilter(method="filter_created_at_is_empty")
    created_at__is_not_empty = filters.BooleanFilter(method="filter_created_at_is_not_empty")
    updated_at__is_empty = filters.BooleanFilter(method="filter_updated_at_is_empty")
    updated_at__is_not_empty = filters.BooleanFilter(method="filter_updated_at_is_not_empty")

    class Meta:
        model = Issue
        fields = {
            "start_date": ["exact", "range"],
            "target_date": ["exact", "range"],
            "created_at": ["exact", "range"],
            "updated_at": ["exact", "range"],
            "is_draft": ["exact"],
            "priority": ["exact", "in"],
        }

    # --- 公共辅助：子查询安全的多对多与直接外键匹配（支持 __empty__ 与取反） ---

    @staticmethod
    def _relation_match_q(through_model, fk_field, raw_value, negate=False):
        real_ids, has_empty = _split_empty_token(raw_value)
        if not real_ids and not has_empty:
            return Q()
        matched = Q()
        if real_ids:
            matched |= Q(
                pk__in=through_model.objects.filter(
                    deleted_at__isnull=True,
                    **{f"{fk_field}__in": real_ids},
                ).values("issue_id")
            )
        if has_empty:
            matched |= ~Q(
                pk__in=through_model.objects.filter(deleted_at__isnull=True).values("issue_id")
            )
        return ~matched if negate else matched

    @staticmethod
    def _direct_match_q(field_name, raw_value, negate=False, empty_q=None):
        real_vals, has_empty = _split_empty_token(raw_value)
        if not real_vals and not has_empty:
            return Q()
        null_q = empty_q if empty_q is not None else Q(**{f"{field_name}__isnull": True})
        if not negate:
            q = Q()
            if real_vals:
                q |= Q(**{f"{field_name}__in": real_vals})
            if has_empty:
                q |= null_q
            return q
        # 否定：若未选 __empty__，保留 NULL 行；若选了 __empty__，排除 NULL 行
        q = Q()
        if real_vals:
            q &= ~Q(**{f"{field_name}__in": real_vals}) | Q(**{f"{field_name}__isnull": True})
        if has_empty:
            q &= ~null_q
        return q

    def filter_is_archived(self, queryset, name, value):
        """
        Convenience filter: archived=true -> archived_at is not null,
        archived=false -> archived_at is null
        """
        if value in (True, "true", "True", 1, "1"):
            return Q(archived_at__isnull=False)
        if value in (False, "false", "False", 0, "0"):
            return Q(archived_at__isnull=True)
        return Q()  # No filter

    # 文本 name 扩展
    def filter_name_not_exact(self, queryset, name, value):
        return ~Q(name=value) | Q(name__isnull=True)

    def filter_name_not_contains(self, queryset, name, value):
        return ~Q(name__icontains=value) | Q(name__isnull=True)

    def filter_name_is_empty(self, queryset, name, value):
        empty_q = Q(name__isnull=True) | Q(name="")
        return empty_q if value else ~empty_q

    def filter_name_is_not_empty(self, queryset, name, value):
        empty_q = Q(name__isnull=True) | Q(name="")
        return ~empty_q if value else empty_q

    # 日期空/非空
    def filter_start_date_is_empty(self, queryset, name, value):
        return Q(start_date__isnull=bool(value))

    def filter_start_date_is_not_empty(self, queryset, name, value):
        return Q(start_date__isnull=not bool(value))

    def filter_target_date_is_empty(self, queryset, name, value):
        return Q(target_date__isnull=bool(value))

    def filter_target_date_is_not_empty(self, queryset, name, value):
        return Q(target_date__isnull=not bool(value))

    def filter_created_at_is_empty(self, queryset, name, value):
        return Q(created_at__isnull=bool(value))

    def filter_created_at_is_not_empty(self, queryset, name, value):
        return Q(created_at__isnull=not bool(value))

    def filter_updated_at_is_empty(self, queryset, name, value):
        return Q(updated_at__isnull=bool(value))

    def filter_updated_at_is_not_empty(self, queryset, name, value):
        return Q(updated_at__isnull=not bool(value))

    # Filter methods with soft delete exclusion for relations

    def filter_assignee_id(self, queryset, name, value):
        return self._relation_match_q(IssueAssignee, "assignee_id", value, negate=False)

    def filter_assignee_id_in(self, queryset, name, value):
        return self._relation_match_q(IssueAssignee, "assignee_id", value, negate=False)

    def filter_assignee_id_not(self, queryset, name, value):
        return self._relation_match_q(IssueAssignee, "assignee_id", value, negate=True)

    def filter_cycle_id(self, queryset, name, value):
        return self._relation_match_q(CycleIssue, "cycle_id", value, negate=False)

    def filter_cycle_id_in(self, queryset, name, value):
        return self._relation_match_q(CycleIssue, "cycle_id", value, negate=False)

    def filter_cycle_id_not(self, queryset, name, value):
        return self._relation_match_q(CycleIssue, "cycle_id", value, negate=True)

    def filter_module_id(self, queryset, name, value):
        return self._relation_match_q(ModuleIssue, "module_id", value, negate=False)

    def filter_module_id_in(self, queryset, name, value):
        return self._relation_match_q(ModuleIssue, "module_id", value, negate=False)

    def filter_module_id_not(self, queryset, name, value):
        return self._relation_match_q(ModuleIssue, "module_id", value, negate=True)

    def filter_release_id(self, queryset, name, value):
        return self._relation_match_q(ReleaseIssue, "release_id", value, negate=False)

    def filter_release_id_in(self, queryset, name, value):
        return self._relation_match_q(ReleaseIssue, "release_id", value, negate=False)

    def filter_release_id_not(self, queryset, name, value):
        return self._relation_match_q(ReleaseIssue, "release_id", value, negate=True)

    def filter_mention_id(self, queryset, name, value):
        return self._relation_match_q(IssueMention, "mention_id", value, negate=False)

    def filter_mention_id_in(self, queryset, name, value):
        return self._relation_match_q(IssueMention, "mention_id", value, negate=False)

    def filter_mention_id_not(self, queryset, name, value):
        return self._relation_match_q(IssueMention, "mention_id", value, negate=True)

    def filter_label_id(self, queryset, name, value):
        return self._relation_match_q(IssueLabel, "label_id", value, negate=False)

    def filter_label_id_in(self, queryset, name, value):
        return self._relation_match_q(IssueLabel, "label_id", value, negate=False)

    def filter_label_id_not(self, queryset, name, value):
        return self._relation_match_q(IssueLabel, "label_id", value, negate=True)

    def filter_subscriber_id(self, queryset, name, value):
        return self._relation_match_q(IssueSubscriber, "subscriber_id", value, negate=False)

    def filter_subscriber_id_in(self, queryset, name, value):
        return self._relation_match_q(IssueSubscriber, "subscriber_id", value, negate=False)

    def filter_subscriber_id_not(self, queryset, name, value):
        return self._relation_match_q(IssueSubscriber, "subscriber_id", value, negate=True)

    # 直接外键 / 枚举列的空值与取反支持
    def filter_created_by_id(self, queryset, name, value):
        return self._direct_match_q("created_by_id", value, negate=False)

    def filter_created_by_id_not(self, queryset, name, value):
        return self._direct_match_q("created_by_id", value, negate=True)

    def filter_state_id(self, queryset, name, value):
        return self._direct_match_q("state_id", value, negate=False)

    def filter_state_id_not(self, queryset, name, value):
        return self._direct_match_q("state_id", value, negate=True)

    def filter_state_group_not(self, queryset, name, value):
        return self._direct_match_q("state__group", value, negate=True)

    def filter_project_id(self, queryset, name, value):
        return self._direct_match_q("project_id", value, negate=False)

    def filter_project_id_not(self, queryset, name, value):
        return self._direct_match_q("project_id", value, negate=True)

    def filter_type_id(self, queryset, name, value):
        return self._direct_match_q("type_id", value, negate=False)

    def filter_type_id_not(self, queryset, name, value):
        return self._direct_match_q("type_id", value, negate=True)

    def filter_stage_id(self, queryset, name, value):
        return self._direct_match_q("stage_id", value, negate=False)

    def filter_stage_id_not(self, queryset, name, value):
        return self._direct_match_q("stage_id", value, negate=True)

    def filter_priority_not(self, queryset, name, value):
        return self._direct_match_q(
            "priority",
            value,
            negate=True,
            empty_q=Q(priority__isnull=True) | Q(priority="") | Q(priority="none"),
        )

    # 多对多关系的「没有值」：没有一条未软删的关联行。和上面 *_id__in 的口径一致（只看关联行本身的 deleted_at）

    @staticmethod
    def _relation_isnull_q(through_model, value):
        has_relation = Q(pk__in=through_model.objects.filter(deleted_at__isnull=True).values("issue_id"))
        return ~has_relation if value else has_relation

    def filter_assignee_id_isnull(self, queryset, name, value):
        return self._relation_isnull_q(IssueAssignee, value)

    def filter_cycle_id_isnull(self, queryset, name, value):
        return self._relation_isnull_q(CycleIssue, value)

    def filter_module_id_isnull(self, queryset, name, value):
        return self._relation_isnull_q(ModuleIssue, value)

    def filter_release_id_isnull(self, queryset, name, value):
        return self._relation_isnull_q(ReleaseIssue, value)

    @staticmethod
    def _issue_product_q(**lookup):
        return Q(pk__in=IssueProduct.objects.filter(**lookup).values("issue_id"))

    def _issue_product_match_q(self, fk_field, raw_value, negate=False, has_any_lookup=None):
        real_ids, has_empty = _split_empty_token(raw_value)
        if not real_ids and not has_empty:
            return Q()
        matched = Q()
        if real_ids:
            matched |= self._issue_product_q(**{f"{fk_field}__in": real_ids})
        if has_empty:
            matched |= ~self._issue_product_q(**(has_any_lookup or {}))
        return ~matched if negate else matched

    def filter_product_id(self, queryset, name, value):
        return self._issue_product_match_q("product_id", value, negate=False)

    def filter_product_id_in(self, queryset, name, value):
        return self._issue_product_match_q("product_id", value, negate=False)

    def filter_product_id_not(self, queryset, name, value):
        return self._issue_product_match_q("product_id", value, negate=True)

    def filter_product_module_id(self, queryset, name, value):
        return self._issue_product_match_q(
            "product_module_id", value, negate=False, has_any_lookup={"product_module_id__isnull": False}
        )

    def filter_product_module_id_in(self, queryset, name, value):
        return self._issue_product_match_q(
            "product_module_id", value, negate=False, has_any_lookup={"product_module_id__isnull": False}
        )

    def filter_product_module_id_not(self, queryset, name, value):
        return self._issue_product_match_q(
            "product_module_id", value, negate=True, has_any_lookup={"product_module_id__isnull": False}
        )

    def filter_product_id_isnull(self, queryset, name, value):
        has = self._issue_product_q()
        return ~has if value else has

    def filter_product_module_id_isnull(self, queryset, name, value):
        has = self._issue_product_q(product_module_id__isnull=False)
        return ~has if value else has

    def filter_label_id_isnull(self, queryset, name, value):
        return self._relation_isnull_q(IssueLabel, value)
