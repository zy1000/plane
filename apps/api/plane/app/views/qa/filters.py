# filters.py
import uuid

from django.db.models import Q
from django_filters import rest_framework as filters

from plane.db.models import (
    TestCase,
    TestPlan,
    PlanModule,
    PlanCase,
    CaseReview,
    CaseReviewModule,
    TestReport,
    ReportModule,
)
from plane.app.views.qa.utils import UNASSIGNED_MODULE_ID, build_module_filter_q

QA_EMPTY_TOKENS = ("__empty__", UNASSIGNED_MODULE_ID)


def _is_truthy(value):
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in ("1", "true", "yes")


def _parse_qa_csv(raw):
    values = raw if isinstance(raw, (list, tuple, set)) else [raw]
    result = []
    for item in values:
        if item is None:
            continue
        for part in str(item).split(","):
            part = part.strip()
            if part:
                result.append(part)
    return list(dict.fromkeys(result))


def apply_nullable_in_filter(queryset, field, raw, *, exclude=False, is_uuid=False, is_int=False, is_m2m=False):
    """通用 QA 多选筛选：支持 `__empty__`/`none` 空值哨兵与 `not_in` 取反。"""
    tokens = _parse_qa_csv(raw)
    if not tokens:
        return queryset

    values = []
    include_empty = False
    for token in tokens:
        if token in QA_EMPTY_TOKENS:
            include_empty = True
            continue
        if is_uuid:
            try:
                values.append(str(uuid.UUID(token)))
            except ValueError:
                continue
        elif is_int:
            try:
                values.append(int(token))
            except ValueError:
                continue
        else:
            values.append(token)

    if not values and not include_empty:
        return queryset if exclude else queryset.none()

    q = Q()
    if values:
        q |= Q(**{f"{field}__in": values})
    if include_empty:
        q |= Q(**{f"{field}__isnull": True})
        if not is_uuid and not is_int and not is_m2m:
            q |= Q(**{field: ""})

    if is_m2m:
        matched_pks = queryset.model.objects.filter(q).values("pk")
        return queryset.exclude(pk__in=matched_pks) if exclude else queryset.filter(pk__in=matched_pks)
    return queryset.exclude(q) if exclude else queryset.filter(q)


class TestCaseFilter(filters.FilterSet):
    """测试用例列表过滤（项目用例库与模板用例库共用）。"""

    assignee__in = filters.CharFilter(method="filter_assignee_in")
    assignee__not_in = filters.CharFilter(method="filter_assignee_not_in")
    type__in = filters.CharFilter(method="filter_type_in")
    type__not_in = filters.CharFilter(method="filter_type_not_in")
    priority__in = filters.CharFilter(method="filter_priority_in")
    priority__not_in = filters.CharFilter(method="filter_priority_not_in")
    labels__name__not_icontains = filters.CharFilter(method="filter_labels_not_icontains")
    labels__is_empty = filters.CharFilter(method="filter_labels_is_empty")
    labels__is_not_empty = filters.CharFilter(method="filter_labels_is_not_empty")

    def filter_assignee_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "assignee_id", value, is_uuid=True)

    def filter_assignee_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "assignee_id", value, exclude=True, is_uuid=True)

    def filter_type_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "type", value, is_int=True)

    def filter_type_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "type", value, exclude=True, is_int=True)

    def filter_priority_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "priority", value, is_int=True)

    def filter_priority_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "priority", value, exclude=True, is_int=True)

    def filter_labels_not_icontains(self, queryset, name, value):
        keyword = str(value or "").strip()
        if not keyword:
            return queryset
        matched_pks = TestCase.objects.filter(labels__name__icontains=keyword).values("pk")
        return queryset.exclude(pk__in=matched_pks)

    def filter_labels_is_empty(self, queryset, name, value):
        if not _is_truthy(value):
            return queryset
        return queryset.filter(labels__isnull=True)

    def filter_labels_is_not_empty(self, queryset, name, value):
        if not _is_truthy(value):
            return queryset
        matched_pks = TestCase.objects.filter(labels__isnull=False).values("pk")
        return queryset.filter(pk__in=matched_pks)

    class Meta:
        model = TestCase
        fields = {
            "name": ["exact", "icontains", "in"],
            "code": ["exact", "icontains", "in"],
            "labels__name": ["exact", "icontains"],
            "repository_id": ["exact"],
            "type": ["exact"],
            "priority": ["exact"],
            "assignee": ["exact"],
            "id": ["exact", "in"],
            "plan_cases__plan__id": ["exact", "in"],
        }


class TestReportFilter(filters.FilterSet):
    """测试报告列表过滤：module_id 递归包含子模块，口径与模块树计数一致；"none" = 未归类。"""

    module_id = filters.CharFilter(method="filter_module_id")

    def filter_module_id(self, queryset, name, value):
        q = build_module_filter_q(value, model=ReportModule)
        return queryset if q is None else queryset.filter(q)

    class Meta:
        model = TestReport
        fields = {
            "project_id": ["exact", "in"],
            "report_type": ["exact", "in"],
            "name": ["exact", "icontains", "in"],
        }


class TestPlanFilter(filters.FilterSet):
    assignee_display_name = filters.CharFilter(field_name='plan_cases__assignee__display_name', lookup_expr='icontains')
    # 递归包含子模块；"none" = 未归类（module 为空）
    module_id = filters.CharFilter(method="filter_module_id")

    def filter_module_id(self, queryset, name, value):
        q = build_module_filter_q(value, model=PlanModule)
        return queryset if q is None else queryset.filter(q)

    class Meta:
        model = TestPlan
        fields = {
            'name': ['exact', 'icontains', 'in'],
            'id': ['exact', 'in'],
            'state': ['in'],
            'project_id': ['exact'],
        }


class PlanCaseFilter(filters.FilterSet):
    # 前端历史参数名是 assignee_isnull（无双下划线），保留别名
    assignee_isnull = filters.BooleanFilter(field_name="assignee", lookup_expr="isnull")
    assignee_id__in = filters.CharFilter(method="filter_assignee_in")
    assignee_id__not_in = filters.CharFilter(method="filter_assignee_not_in")
    # 逗号分隔的模块 id（前端已展开子树）；"none"/"__empty__" = 未归类（用例 module 为空）
    case__module_id__in = filters.CharFilter(method="filter_case_module_in")
    case__module_id__not_in = filters.CharFilter(method="filter_case_module_not_in")
    case__repository_id__not_in = filters.CharFilter(method="filter_repository_not_in")
    case__type__in = filters.CharFilter(method="filter_case_type_in")
    case__type__not_in = filters.CharFilter(method="filter_case_type_not_in")
    case__priority__in = filters.CharFilter(method="filter_case_priority_in")
    case__priority__not_in = filters.CharFilter(method="filter_case_priority_not_in")
    result__in = filters.CharFilter(method="filter_result_in")
    result__not_in = filters.CharFilter(method="filter_result_not_in")
    review_status__in = filters.CharFilter(method="filter_review_status_in")
    review_status__not_in = filters.CharFilter(method="filter_review_status_not_in")

    def filter_assignee_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "assignee_id", value, is_uuid=True)

    def filter_assignee_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "assignee_id", value, exclude=True, is_uuid=True)

    def filter_case_module_in(self, queryset, name, value):
        q = build_module_filter_q(value, field="case__module_id")
        return queryset if q is None else queryset.filter(q)

    def filter_case_module_not_in(self, queryset, name, value):
        q = build_module_filter_q(value, field="case__module_id")
        return queryset if q is None else queryset.exclude(q)

    def filter_repository_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "case__repository_id", value, exclude=True, is_uuid=True)

    def filter_case_type_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "case__type", value, is_int=True)

    def filter_case_type_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "case__type", value, exclude=True, is_int=True)

    def filter_case_priority_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "case__priority", value, is_int=True)

    def filter_case_priority_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "case__priority", value, exclude=True, is_int=True)

    def filter_result_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "result", value)

    def filter_result_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "result", value, exclude=True)

    def filter_review_status_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "review_status", value)

    def filter_review_status_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "review_status", value, exclude=True)

    class Meta:
        model = PlanCase
        fields = {
            "plan_id": ["exact", "in"],
            "assignee_id": ["exact", "isnull"],
            "case__repository_id": ["exact", "in"],
            "case__module_id": ["exact"],
            "case__type": ["exact"],
            "case__priority": ["exact"],
            "result": ["exact"],
            "review_status": ["exact"],
        }


class CaseReviewFilter(filters.FilterSet):
    assignee__in = filters.CharFilter(method="filter_assignee_in")
    assignee__not_in = filters.CharFilter(method="filter_assignee_not_in")
    state__not_in = filters.CharFilter(method="filter_state_not_in")
    mode__not_in = filters.CharFilter(method="filter_mode_not_in")
    started_at__lte = filters.DateFilter(field_name="started_at", lookup_expr="lte")
    ended_at__gte = filters.DateFilter(field_name="ended_at", lookup_expr="gte")
    period__is_empty = filters.CharFilter(method="filter_period_is_empty")
    period__is_not_empty = filters.CharFilter(method="filter_period_is_not_empty")
    # 递归包含子模块；"none" = 未归类（module 为空）
    module_id = filters.CharFilter(method="filter_module_id")

    def filter_assignee_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "assignees__id", value, is_uuid=True, is_m2m=True)

    def filter_assignee_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "assignees__id", value, exclude=True, is_uuid=True, is_m2m=True)

    def filter_state_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "state", value, exclude=True)

    def filter_mode_not_in(self, queryset, name, value):
        return apply_nullable_in_filter(queryset, "mode", value, exclude=True)

    def filter_period_is_empty(self, queryset, name, value):
        if not _is_truthy(value):
            return queryset
        return queryset.filter(started_at__isnull=True, ended_at__isnull=True)

    def filter_period_is_not_empty(self, queryset, name, value):
        if not _is_truthy(value):
            return queryset
        return queryset.filter(Q(started_at__isnull=False) | Q(ended_at__isnull=False))

    def filter_module_id(self, queryset, name, value):
        q = build_module_filter_q(value, model=CaseReviewModule)
        return queryset if q is None else queryset.filter(q)

    class Meta:
        model = CaseReview
        fields = {
            'name': ['exact', 'icontains', 'in'],
            'product_id': ['exact', 'in'],
            'state': ['exact', 'in'],
            'mode': ['exact', 'in'],
        }
