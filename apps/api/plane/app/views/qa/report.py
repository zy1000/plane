from collections import defaultdict

from rest_framework import status
from rest_framework.decorators import action
from rest_framework.response import Response

from django.db.models import Count, F, Q
from django.shortcuts import get_object_or_404

from plane.app.serializers.qa import (
    TestReportListSerializer,
    build_report_stats_map,
)
from plane.app.serializers.qa.report import (
    ReportModuleCreateUpdateSerializer,
    ReportModuleListSerializer,
    TestReportCreateUpdateSerializer,
    TestReportDetailSerializer,
    build_report_plan_stats,
)
from plane.app.views import ActionOnlyViewSet, BaseAPIView
from plane.app.views.qa.case_scope import project_scope_error
from plane.app.views.qa.filters import TestReportFilter
from plane.app.permissions import allow_fine_permission, PermissionKey
from plane.app.permissions.base import DEFECT_CATEGORY_NAME
from plane.db.models import TestReport, PlanCase, ReportModule
from plane.utils.paginator import CustomPaginator
from plane.utils.response import list_response


def _project_report_modules(slug, project_id):
    return ReportModule.objects.filter(
        project_id=project_id,
        project__workspace__slug=slug,
        deleted_at__isnull=True,
    )


def _direct_report_counts(modules_qs):
    """每个模块直属（未软删）报告数：{module_id: count}。"""
    return dict(
        modules_qs.annotate(
            report_count=Count("reports", filter=Q(reports__deleted_at__isnull=True))
        ).values_list("id", "report_count")
    )


class ReportModuleAPIView(BaseAPIView):
    """报告模块树：列表 / 新建 / 批量删除（项目作用域）。"""

    model = ReportModule
    serializer_class = ReportModuleListSerializer

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_VIEW)
    def get(self, request, slug, project_id):
        modules = list(_project_report_modules(slug, project_id).order_by("created_at"))
        children_map = defaultdict(list)
        for module in modules:
            if module.parent_id:
                children_map[module.parent_id].append(module)
        count_map = _direct_report_counts(_project_report_modules(slug, project_id))
        roots = [m for m in modules if not m.parent_id]
        serializer = self.serializer_class(
            instance=roots,
            many=True,
            context={"children_map": children_map, "count_map": count_map},
        )
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_CREATE)
    def post(self, request, slug, project_id):
        data = request.data.copy()
        data["project"] = str(project_id)
        serializer = ReportModuleCreateUpdateSerializer(data=data)
        serializer.is_valid(raise_exception=True)
        module = serializer.save()
        return Response(
            ReportModuleListSerializer(instance=module).data,
            status=status.HTTP_201_CREATED,
        )

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_DELETE)
    def delete(self, request, slug, project_id):
        module_ids = request.data.get("ids") or []
        # 硬删：子模块随 CASCADE 一起删，报告的 module 由 SET_NULL 置空
        _project_report_modules(slug, project_id).filter(id__in=module_ids).delete(
            soft=False
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class ReportModuleDetailAPIView(BaseAPIView):
    """报告模块改名 / 换父。"""

    model = ReportModule
    serializer_class = ReportModuleCreateUpdateSerializer

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_EDIT)
    def patch(self, request, slug, project_id, module_id):
        module = get_object_or_404(_project_report_modules(slug, project_id), id=module_id)
        serializer = self.serializer_class(instance=module, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        module.refresh_from_db()
        return Response(
            ReportModuleListSerializer(instance=module).data, status=status.HTTP_200_OK
        )


class ReportModuleCountAPIView(BaseAPIView):
    """{total: 项目报告总数, none: 未归类数, <module_id>: 子树累计报告数}，与列表按模块递归过滤同口径。"""

    model = ReportModule

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_VIEW)
    def get(self, request, slug, project_id):
        modules_qs = _project_report_modules(slug, project_id)
        direct_counts = {}
        children_map = defaultdict(list)
        for mid, parent_id, count in modules_qs.annotate(
            report_count=Count("reports", filter=Q(reports__deleted_at__isnull=True))
        ).values_list("id", "parent_id", "report_count"):
            direct_counts[str(mid)] = int(count or 0)
            if parent_id:
                children_map[str(parent_id)].append(str(mid))

        memo = {}

        def subtree_count(mid):
            if mid in memo:
                return memo[mid]
            total = direct_counts.get(mid, 0)
            for child in children_map.get(mid, []):
                total += subtree_count(child)
            memo[mid] = total
            return total

        project_reports = TestReport.objects.filter(
            project_id=project_id,
            project__workspace__slug=slug,
            deleted_at__isnull=True,
        )
        # none：未归类（module 为空）的报告数，与 total 同口径，供树末尾「未归类」节点
        result = {
            "total": project_reports.count(),
            "none": project_reports.filter(module__isnull=True).count(),
        }
        for mid in direct_counts:
            result[mid] = subtree_count(mid)
        return Response(result, status=status.HTTP_200_OK)


class TestReportAPIView(BaseAPIView):
    """测试报告 CRUD（项目作用域）。"""

    model = TestReport
    queryset = TestReport.objects.all()
    serializer_class = TestReportCreateUpdateSerializer
    pagination_class = CustomPaginator
    filterset_class = TestReportFilter

    def _project_queryset(self, slug, project_id):
        return self.queryset.filter(
            project_id=project_id,
            project__workspace__slug=slug,
            deleted_at__isnull=True,
        ).select_related("module")

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_CREATE)
    def post(self, request, slug, project_id):
        data = request.data.copy()
        data["project"] = project_id
        serializer = self.serializer_class(
            data=data,
            context={"project_id": project_id, "workspace_slug": slug},
        )
        serializer.is_valid(raise_exception=True)
        report = serializer.save()
        report = TestReportDetailSerializer(instance=report).data
        return Response(report, status=status.HTTP_201_CREATED)

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_VIEW)
    def get(self, request, slug, project_id):
        report_id = request.query_params.get("id")
        base = self.filter_queryset(self._project_queryset(slug, project_id)).distinct()
        if report_id:
            report = get_object_or_404(base, id=report_id)
            return Response(TestReportDetailSerializer(instance=report).data, status=status.HTTP_200_OK)

        paginator = self.pagination_class()
        page_reports = list(paginator.paginate_queryset(base, request) or [])
        report_stats = build_report_stats_map([r.id for r in page_reports])
        serializer = TestReportListSerializer(
            instance=page_reports,
            many=True,
            context={"report_stats": report_stats},
        )
        paginator_count = getattr(getattr(paginator, "page", None), "paginator", None)
        count = getattr(paginator_count, "count", None)
        return list_response(
            data=serializer.data, count=count if count is not None else base.count()
        )

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_EDIT)
    def put(self, request, slug, project_id):
        report_id = request.data.get("id")
        report = get_object_or_404(self._project_queryset(slug, project_id), id=report_id)
        data = request.data.copy()
        data["project"] = project_id
        update_serializer = self.serializer_class(
            instance=report,
            data=data,
            partial=True,
            context={"project_id": project_id, "workspace_slug": slug},
        )
        update_serializer.is_valid(raise_exception=True)
        update_serializer.save()
        return Response(TestReportDetailSerializer(instance=report).data, status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_DELETE)
    def delete(self, request, slug, project_id):
        report_ids = request.data.get("ids") or []
        self._project_queryset(slug, project_id).filter(id__in=report_ids).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ReportView(ActionOnlyViewSet):
    """测试报告子资源：分析与执行明细。"""

    pagination_class = CustomPaginator

    def _get_report_or_error(self, request, slug):
        report_id = request.query_params.get("report_id")
        if not report_id:
            return None, Response(
                {"error": "report_id is required"}, status=status.HTTP_400_BAD_REQUEST
            )
        # 无论装饰器从 query_params 还是 data 取的 project_id，都必须与报告真实归属一致，
        # 并对报告实际 project_id 再校验一次查看权限，杜绝跨项目 IDOR。
        project_id = (
            request.query_params.get("project_id")
            or request.data.get("project_id")
            or request.data.get("project")
        )
        qs = TestReport.objects.filter(
            id=report_id,
            deleted_at__isnull=True,
            project__workspace__slug=slug,
        )
        if project_id:
            qs = qs.filter(project_id=project_id)
        report = get_object_or_404(qs)
        error = project_scope_error(
            request,
            slug,
            [report.project_id],
            keys=(PermissionKey.PROJECT_TEST_REPORT_VIEW,),
        )
        if error is not None:
            return None, error
        return report, None

    @action(detail=False, methods=["get"], url_path="analysis")
    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_VIEW)
    def analysis(self, request, slug):
        report, error = self._get_report_or_error(request, slug)
        if error is not None:
            return error
        stats = build_report_stats_map([report.id]).get(report.id, {})
        plan_count = stats.get("plan_count", 0)
        case_count = stats.get("case_count", 0)
        success_count = stats.get("success_count", 0)
        pass_rate = stats.get("pass_rate", {})
        not_start = pass_rate.get(PlanCase.Result.NOT_START, 0)
        overall_pass_rate = round((success_count / case_count) * 100, 2) if case_count else 0.0
        completion_rate = round(((case_count - not_start) / case_count) * 100, 2) if case_count else 0.0
        return Response(
            {
                "report_id": str(report.id),
                "plan_count": plan_count,
                "case_count": case_count,
                "success_count": success_count,
                "pass_rate": dict(pass_rate),
                "overall_pass_rate": overall_pass_rate,
                "completion_rate": completion_rate,
                **build_report_plan_stats(report),
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="case-list")
    @allow_fine_permission(PermissionKey.PROJECT_TEST_REPORT_VIEW)
    def case_list(self, request, slug):
        report, error = self._get_report_or_error(request, slug)
        if error is not None:
            return error
        plan_ids = list(report.plans.filter(deleted_at__isnull=True).values_list("id", flat=True))
        query = (
            PlanCase.objects.select_related("case", "plan", "case__module", "assignee")
            .filter(plan_id__in=plan_ids, deleted_at__isnull=True, plan__deleted_at__isnull=True)
            .annotate(
                # 这条用例上的缺陷：来源测试计划是本行计划的，或没填来源计划的老缺陷
                defect_count=Count(
                    "case__issues",
                    filter=Q(
                        case__issues__deleted_at__isnull=True,
                        case__issues__type__category__name=DEFECT_CATEGORY_NAME,
                    )
                    & (Q(case__issues__test_plan_id=F("plan_id")) | Q(case__issues__test_plan__isnull=True)),
                    distinct=True,
                )
            )
        )
        if name := request.query_params.get("name__icontains"):
            query = query.filter(Q(case__name__icontains=name) | Q(case__code__icontains=name))
        if module := request.query_params.get("module_id"):
            query = query.filter(case__module_id=module)
        if result := request.query_params.get("result"):
            query = query.filter(result=result)

        all_param = str(request.query_params.get("all", "")).strip().lower()
        if all_param in {"1", "true", "yes"}:
            data = [self._serialize_case_row(pc) for pc in query]
            return list_response(data=data, count=query.count())

        paginator = self.pagination_class()
        paginated = paginator.paginate_queryset(query, request) or []
        data = [self._serialize_case_row(pc) for pc in paginated]
        return list_response(data=data, count=query.count())

    def _serialize_case_row(self, plan_case):
        case = plan_case.case
        assignee = plan_case.assignee
        return {
            "id": str(plan_case.id),
            "case_id": str(case.id) if case else None,
            "code": case.code if case else "",
            "name": case.name if case else "",
            "priority": case.priority if case else None,
            "result": plan_case.result,
            "module": case.module.name if case and case.module else "",
            "assignee_id": str(assignee.id) if assignee else None,
            "assignee_name": (assignee.display_name or assignee.email) if assignee else None,
            "defect_count": getattr(plan_case, "defect_count", 0) if case else 0,
            "plan_name": plan_case.plan.name if plan_case.plan else "",
            "created_at": plan_case.created_at,
            "updated_at": plan_case.updated_at,
        }
