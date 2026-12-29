import json

from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.fields import DateTimeField
from rest_framework.filters import OrderingFilter, SearchFilter
from rest_framework.response import Response
from yaml import serialize

from collections import defaultdict

from django.db import IntegrityError, connection, transaction
from django.db.models import (
    Case,
    CharField,
    Count,
    F,
    Func,
    IntegerField,
    OuterRef,
    Prefetch,
    Q,
    Subquery,
    Value,
    When,
)
from django.db.models.functions import Cast, Coalesce
from django.shortcuts import get_object_or_404
from plane.app.serializers.qa import (
    TestPlanDetailSerializer,
    TestPlanListSerializer,
    CaseModuleCreateUpdateSerializer,
    CaseModuleListSerializer,
    CaseLabelListSerializer,
    CaseLabelCreateSerializer,
    CaseCreateUpdateSerializer,
    CaseListSerializer,
    CaseTableLiteSerializer,
    CaseAttachmentSerializer,
    ReviewCaseRecordsSerializer,
    PlanListSerializer,
    build_plan_stats_map,
)
from plane.app.serializers.qa.plan import (
    PlanModuleCreateUpdateSerializer,
    PlanModuleListSerializer,
    PlanCaseListSerializer,
    PlanCaseCardSerializer,
    PlanCaseRecordSerializer,
    PlanCaseCopySerializer,
    PlanCaseReviewSerializer,
    PlanCaseReviewRecordSerializer,
)
from plane.app.views.qa.filters import TestCaseFilter, TestPlanFilter, PlanCaseFilter
from plane.app.views.qa.utils import (
    build_case_activity_snapshot,
    build_module_filter_q,
)
from plane.db.models import (
    TestPlan,
    TestCaseRepository,
    TestCase,
    CaseModule,
    CaseRepositoryModule,
    CaseLabel,
    FileAsset,
    Workspace,
    ReviewApprovalType,
    PlanModule,
    PlanCase,
    PlanCaseRecord,
    PlanCaseReviewRecord,
    Issue,
    Cycle,
    CycleIssue,
    WorkspaceMember,
    ModuleIssue,
    ReleaseIssue,
    CaseReviewRecord,
    CaseReviewThrough,
    TestCaseVersion,
    Product,
)
from plane.utils.case_product_scope import (
    reference_repository,
    referenced_case_counts,
    referenced_case_q,
    referenced_cases,
    referenced_repository_ids,
    scope_product_ids_map,
)
from plane.utils.notify import emit
from plane.utils.paginator import CustomPaginator
from plane.utils.qa import (
    project_case_repository_ids,
    invalid_workspace_member_ids as _invalid_workspace_member_ids,
    invalidate_plan_case_review_records,
    recompute_plan_case_review_statuses,
    sync_plan_states,
)
from plane.utils.response import list_response
from plane.app.views import ActionOnlyViewSet, BaseAPIView
from plane.app.serializers import (
    TestPlanCreateUpdateSerializer,
    TestCaseRepositorySerializer,
    TestCaseRepositoryDetailSerializer,
    CycleSerializer,
)
from plane.app.permissions import (
    allow_project_member,
    allow_creator_or,
    allow_fine_permission,
    allow_workspace_member,
    is_real_project_member,
    PermissionKey,
)
from plane.app.views.qa.product_scope import allow_product_scope
from plane.app.views.qa.case_scope import (
    CASE_CREATE,
    CASE_DELETE,
    CASE_EDIT,
    CASE_MODULE_MANAGE,
    CASE_REPOSITORY_MANAGE,
    CASE_VIEW,
    TEMPLATE_MANAGE,
    TEMPLATE_READ,
    as_id_list,
    case_scope_error,
    issue_scope_error,
    plan_scope_error,
    product_scope_error,
    project_scope_error,
    readable_repository_q,
)
from plane.app.views.qa.template_permissions import template_permission_error
from plane.settings.storage import S3Storage
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, can_download_asset
from plane.utils.asset_upload import presigned_post_for_asset
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.bgtasks.test_case_activities_task import test_case_activity
from django.conf import settings
from django.http import HttpResponseRedirect, FileResponse, StreamingHttpResponse
import csv
import io

from urllib.parse import quote
import uuid
from django.utils import timezone


class NumericSuffixCodeOrderingFilter(OrderingFilter):
    @staticmethod
    def _with_tiebreaker(ordering):
        # 排序值相同的行（批量改过属性的用例 updated_at 完全一样）在列表分页查询和执行页全量查询里
        # 可能被数据库排出不同顺序，补 id 兜底让两边一致
        if any(field.lstrip("-") in ("id", "pk") for field in ordering):
            return list(ordering)
        return [*ordering, "id"]

    def filter_queryset(self, request, queryset, view):
        ordering = self.get_ordering(request, queryset, view)
        if not ordering:
            return queryset

        if connection.vendor != "postgresql":
            return queryset.order_by(*self._with_tiebreaker(ordering))

        needs_code = any(
            field.lstrip("-") in ("code", "case__code") for field in ordering
        )
        if not needs_code:
            return queryset.order_by(*self._with_tiebreaker(ordering))

        code_field = (
            "case__code"
            if any(field.lstrip("-") == "case__code" for field in ordering)
            else "code"
        )

        queryset = queryset.annotate(
            _code_sort_group=Case(
                When(**{f"{code_field}__regex": r".*-[0-9]+$"}, then=Value(0)),
                default=Value(1),
                output_field=IntegerField(),
            ),
            _code_prefix=Case(
                When(
                    **{f"{code_field}__regex": r".*-[0-9]+$"},
                    then=Func(
                        F(code_field),
                        function="regexp_replace",
                        template="regexp_replace(%(expressions)s, '-[0-9]+$', '')",
                    ),
                ),
                default=Value(""),
                output_field=CharField(),
            ),
            _code_num=Case(
                When(
                    **{f"{code_field}__regex": r".*-[0-9]+$"},
                    then=Cast(
                        Func(
                            F(code_field),
                            function="substring",
                            template="substring(%(expressions)s from '-([0-9]+)$')",
                        ),
                        IntegerField(),
                    ),
                ),
                default=Value(None),
                output_field=IntegerField(),
            ),
        )

        new_ordering = []
        for field in ordering:
            if field.lstrip("-") not in ("code", "case__code"):
                new_ordering.append(field)
                continue

            desc = field.startswith("-")
            new_ordering.append("_code_sort_group")
            new_ordering.append("-_code_prefix" if desc else "_code_prefix")
            new_ordering.append("-_code_num" if desc else "_code_num")
            new_ordering.append(f"-{code_field}" if desc else code_field)

        return queryset.order_by(*self._with_tiebreaker(new_ordering))


class RepositoryAPIView(BaseAPIView):
    model = TestCaseRepository
    queryset = TestCaseRepository.objects.all()
    serializer_class = TestCaseRepositorySerializer
    filter_backends = (DjangoFilterBackend, SearchFilter)
    filterset_fields = {
        "product_id": ["exact", "in"],
        "product__name": ["exact", "icontains", "in"],
        "id": ["exact", "in"],
        "workspace__slug": ["exact", "icontains", "in"],
        "name": ["exact", "icontains", "in"],
        "is_template": ["exact"],
        # 产品「从模板导入」只列与产品同模板的模板库
        "product_category_id": ["exact"],
    }
    # search 参数在用例库名称与所属产品名称间做 OR 匹配
    search_fields = ["name", "product__name"]
    pagination_class = CustomPaginator

    def get_queryset(self):
        # 一切读写都锁定在 URL slug 对应的工作区内，杜绝跨工作区读改删
        return TestCaseRepository.objects.filter(workspace__slug=self.workspace_slug)

    @allow_workspace_member
    def post(self, request, slug):
        workspace = get_object_or_404(Workspace, slug=slug)
        serializer = self.serializer_class(
            data=request.data, context={"workspace": workspace}
        )
        serializer.is_valid(raise_exception=True)
        # 模板库（is_template=True）走工作区级模板权限；产品库查产品上的新建用例权限
        if serializer.validated_data.get("is_template"):
            error = template_permission_error(
                request, slug, PermissionKey.WORKSPACE_CASE_TEMPLATE_MANAGE
            )
            if error is not None:
                return error
        product = serializer.validated_data.get("product")
        if product is not None and product.workspace_id != workspace.id:
            return Response(
                {"error": "Product does not belong to this workspace"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # 产品库：要能看到这个产品，且在产品上有用例库管理权限
        if product is not None:
            error = product_scope_error(
                request, slug, [product.id], keys=CASE_REPOSITORY_MANAGE
            )
            if error is not None:
                return error
        # workspace 由服务端按 URL slug 决定，覆盖客户端传值
        repository = serializer.save(workspace=workspace)
        serializer = TestCaseRepositoryDetailSerializer(instance=repository)

        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def put(self, request, slug):
        repository_id = request.data.pop("id")
        # is_template 创建后不可变；workspace / 产品不允许改挂
        request.data.pop("is_template", None)
        request.data.pop("workspace", None)
        request.data.pop("product", None)
        request.data.pop("project", None)
        error = case_scope_error(
            request,
            slug,
            keys=CASE_REPOSITORY_MANAGE,
            template_keys=TEMPLATE_MANAGE,
            repository_ids=as_id_list(repository_id),
        )
        if error is not None:
            return error
        repository = get_object_or_404(self.get_queryset(), id=repository_id)
        update_serializer = self.serializer_class(
            instance=repository,
            data=request.data,
            partial=True,
            # 产品模板只能选本工作区的，序列化器按它校验
            context={"workspace": repository.workspace},
        )
        update_serializer.is_valid(raise_exception=True)
        update_serializer.save()
        serializer = TestCaseRepositoryDetailSerializer(instance=repository)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def get(self, request, slug):
        # 详情序列化器是 depth=1，每个外键都展开成整行：一次连出来，不逐行反查
        queryset = self.get_queryset().select_related(
            "product_category",
            "workspace",
            "project",
            "product",
            "created_by",
            "created_by__avatar_asset",
            "updated_by",
            "updated_by__avatar_asset",
        )
        # 未显式查询 is_template 时默认排除模板库，
        # 让产品侧列表、库下拉、复制弹窗等存量消费方都看不到模板库
        if "is_template" not in request.query_params:
            queryset = queryset.filter(is_template=False)
        params = request.query_params
        repository_ids = as_id_list(params.get("id")) + as_id_list(params.get("id__in"))
        product_ids = as_id_list(params.get("product_id")) + as_id_list(params.get("product_id__in"))
        # 集内产品的「测试用例」页：reference_product_id = 本产品，列「自有 ∪ 引用了用例的产品集库」
        # （utils/case_product_scope.py）。不和 product_id 一起传：product_id 会被 filterset 收窄成只剩自有
        reference_ids = as_id_list(params.get("reference_product_id"))
        # 指定了库 → 逐库查看权限（模板库查模板 key）；没指定库时只校验成员身份
        error = case_scope_error(
            request,
            slug,
            keys=CASE_VIEW,
            template_keys=TEMPLATE_READ,
            repository_ids=repository_ids,
            require_target=False,
            # 库记录不含用例内容：引用库的实体栏凭集内产品权限可读
            allow_reference_repository=True,
        )
        if error is None and (product_ids or reference_ids):
            error = product_scope_error(request, slug, product_ids or reference_ids, keys=CASE_VIEW)
        if error is not None:
            return error
        reference_product = None
        if reference_ids and not product_ids:
            reference_product = Product.objects.filter(id=reference_ids[0], workspace__slug=slug).first()
            if reference_product is None:
                return Response({"error": "Product not found."}, status=status.HTTP_404_NOT_FOUND)
            reference_q = Q(product_id=reference_product.id) | Q(id__in=referenced_repository_ids(reference_product))
            if repository_ids and reference_product.product_set_id:
                # 按 id 取库记录（库内页实体栏）：引用全转走之后这个库也还要取得到
                reference_q |= Q(id__in=repository_ids, product_id=reference_product.product_set_id)
            queryset = queryset.filter(reference_q)
        elif not repository_ids and not product_ids:
            # 都没指定：只列这个人能读的库
            queryset = queryset.filter(readable_repository_q(request, slug, field="id"))
        # 产品「测试用例」页左侧的用例库模块树：选中模块含子模块，none = 未归类。
        # 引用的库挂在产品集的模块下，不属于本产品的任何模块（也不算「未归类」）
        module_q = build_module_filter_q(params.get("module_id"), CaseRepositoryModule, "module_id")
        if module_q is not None:
            queryset = queryset.filter(module_q)
            if reference_product is not None:
                queryset = queryset.filter(product_id=reference_product.id)
        # 每个库的用例数（项目里切换产品 / 用例库的下拉要显示）。
        # 用子查询而不是 Count("cases")：聚合会带上 GROUP BY，模型默认的 -created_at 排序就丢了
        case_counts = (
            TestCase.objects.filter(repository=OuterRef("pk"))
            .order_by()
            .values("repository")
            .annotate(total=Count("id"))
            .values("total")
        )
        # 模块数：模板中心「测试用例库」列表要显示，写法同上
        module_counts = (
            CaseModule.objects.filter(repository=OuterRef("pk"))
            .order_by()
            .values("repository")
            .annotate(total=Count("id"))
            .values("total")
        )
        case_count = Coalesce(Subquery(case_counts, output_field=IntegerField()), 0)
        if reference_product is not None:
            # 引用的库只数本产品引用了的用例
            referenced_counts = (
                referenced_cases(reference_product)
                .filter(repository=OuterRef("pk"))
                .order_by()
                .values("repository")
                .annotate(total=Count("id"))
                .values("total")
            )
            case_count = Case(
                When(product_id=reference_product.id, then=case_count),
                default=Coalesce(Subquery(referenced_counts, output_field=IntegerField()), 0),
                output_field=IntegerField(),
            )
        queryset = queryset.annotate(
            case_count=case_count,
            module_count=Coalesce(Subquery(module_counts, output_field=IntegerField()), 0),
        )
        repositories = self.filter_queryset(queryset)
        extra = {}
        if reference_product is not None:
            own_count = repositories.filter(product_id=reference_product.id).count()
            extra["source_counts"] = {"own": own_count, "referenced": repositories.count() - own_count}
            # 不受搜索 / 模块 / 分段影响的引用总数：页头「用例库 / 用例」统计要加上它们
            referenced_counts = referenced_case_counts(reference_product)
            extra["reference_totals"] = {
                "repositories": len(referenced_counts),
                "cases": sum(referenced_counts.values()),
            }
            source = params.get("source")
            if source == "own":
                repositories = repositories.filter(product_id=reference_product.id)
            elif source == "referenced":
                repositories = repositories.exclude(product_id=reference_product.id)
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(repositories, request)
        serializer = TestCaseRepositoryDetailSerializer(
            instance=paginated_queryset, many=True
        )
        data = serializer.data
        if reference_product is not None:
            for row in data:
                product = row.get("product")
                product_id = product.get("id") if isinstance(product, dict) else product
                row["is_reference"] = str(product_id) != str(reference_product.id)
        return list_response(data=data, count=paginator.page.paginator.count, **extra)

    def delete(self, request, slug):
        plan_ids = request.data.pop("ids")
        error = case_scope_error(
            request,
            slug,
            keys=CASE_REPOSITORY_MANAGE,
            template_keys=TEMPLATE_MANAGE,
            repository_ids=as_id_list(plan_ids),
        )
        if error is not None:
            return error
        targets = self.get_queryset().filter(id__in=plan_ids)
        targets.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlanAPIView(BaseAPIView):
    model = TestPlan
    queryset = TestPlan.objects.all()
    pagination_class = CustomPaginator
    serializer_class = TestPlanCreateUpdateSerializer
    filterset_class = TestPlanFilter

    def get_queryset(self):
        # reviewers / releases 是 M2M，列表逐行取会 N+1；cycle / product 供列表显示名称
        return (
            TestPlan.objects.filter(
                project_id=self.kwargs["project_id"],
                project__workspace__slug=self.kwargs["slug"],
            )
            .select_related("cycle", "product")
            .prefetch_related("reviewers", "releases")
        )

    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_CREATE)
    def post(self, request, slug, project_id):
        data = request.data.copy()
        data["project"] = str(project_id)
        serializer = self.serializer_class(
            data=data,
            context={"workspace_slug": slug, "request": request},
        )
        serializer.is_valid(raise_exception=True)
        test_plan = serializer.save()
        serializer = TestPlanDetailSerializer(instance=test_plan)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_VIEW)
    def get(self, request, slug, project_id):
        planes = self.filter_queryset(self.get_queryset()).distinct()
        paginator = self.pagination_class()
        page_plans = list(paginator.paginate_queryset(planes, request) or [])
        plan_stats = build_plan_stats_map([plan.id for plan in page_plans])
        serializer = TestPlanListSerializer(
            instance=page_plans,
            many=True,
            context={"plan_stats": plan_stats},
        )
        paginator_count = getattr(getattr(paginator, "page", None), "paginator", None)
        count = getattr(paginator_count, "count", None)
        return list_response(
            data=serializer.data, count=count if count is not None else planes.count()
        )

    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_EDIT)
    def put(self, request, slug, project_id):
        data = request.data.copy()
        plan_id = data.pop("id", None)
        if isinstance(plan_id, list):
            plan_id = plan_id[0] if plan_id else None
        data.pop("project", None)
        plan = self.get_queryset().filter(id=plan_id).first()
        if plan is None:
            return Response({"error": "测试计划不存在。"}, status=status.HTTP_404_NOT_FOUND)
        update_serializer = self.serializer_class(
            instance=plan,
            data=data,
            partial=True,
            context={"workspace_slug": slug},
        )
        update_serializer.is_valid(raise_exception=True)
        updated_plan = update_serializer.save()
        serializer = TestPlanDetailSerializer(instance=updated_plan)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_DELETE)
    def delete(self, request, slug, project_id):
        plan_ids = request.data.get("ids") or []
        if not isinstance(plan_ids, list):
            plan_ids = [plan_ids]
        owned_qs = self.get_queryset().filter(id__in=plan_ids)
        owned_ids = list(owned_qs.values_list("id", flat=True))
        if owned_ids:
            owned_qs.delete()
            # 计划是软删，库级 SET_NULL 不会触发：同步清掉缺陷上的来源计划（含已归档）
            Issue.all_objects.filter(project_id=project_id, test_plan_id__in=owned_ids).update(
                test_plan=None
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlanListAPIView(BaseAPIView):
    model = TestPlan
    queryset = TestPlan.objects.all()
    serializer_class = PlanListSerializer
    filterset_fields = {
        "project_id": ["exact", "in"],
    }

    @allow_workspace_member
    def get(self, request, slug):
        from plane.utils.visibility import visible_projects_q

        queryset = (
            self.filter_queryset(
                self.queryset.filter(project__workspace__slug=slug).filter(
                    visible_projects_q(request.user, slug, "project")
                )
            )
            .select_related("product")
            .prefetch_related("reviewers")
            .distinct()
        )
        # 一次查出工作区内全部计划模块，序列化时在内存中回溯祖先链，避免逐计划查询
        module_map = {
            mid: (name, parent_id)
            for mid, name, parent_id in PlanModule.objects.filter(
                project__workspace__slug=slug, deleted_at__isnull=True
            ).values_list("id", "name", "parent_id")
        }
        serializer = self.serializer_class(
            queryset, many=True, context={"module_map": module_map}
        )
        return Response(serializer.data, status=status.HTTP_200_OK)


class PlanCaseAPIView(BaseAPIView):
    queryset = PlanCase.objects.all()
    pagination_class = CustomPaginator
    filterset_class = PlanCaseFilter
    serializer_class = PlanCaseListSerializer
    filter_backends = (
        DjangoFilterBackend,
        SearchFilter,
        NumericSuffixCodeOrderingFilter,
    )
    search_fields = ["case__name", "case__code"]
    ordering_fields = ["case__updated_at", "case__code"]

    def get_queryset(self, slug=None):
        queryset = PlanCase.objects.select_related(
            "case",
            "case__repository",
            "case__repository__product",
            "case__module",
        )
        if slug:
            queryset = queryset.filter(plan__project__workspace__slug=slug)

        return queryset.only(
            "id",
            "plan_id",
            "case_id",
            "assignee_id",
            "result",
            "review_status",
            "created_at",
            "updated_at",
            "case__id",
            "case__code",
            "case__name",
            "case__type",
            "case__priority",
            "case__updated_at",
            "case__repository_id",
            "case__repository__id",
            "case__repository__name",
            "case__repository__product_id",
            "case__repository__product__id",
            "case__repository__product__name",
            "case__module_id",
            "case__module__id",
            "case__module__name",
            "case__assignee_id",
        )

    @allow_workspace_member
    def get(self, request, slug):
        plan_ids = []
        raw_plan_id = request.query_params.get("plan_id")
        if raw_plan_id:
            plan_ids.append(raw_plan_id)
        raw_plan_ids = request.query_params.get("plan_id__in")
        if raw_plan_ids:
            plan_ids.extend(value.strip() for value in raw_plan_ids.split(",") if value.strip())

        base_qs = self.get_queryset(slug=slug)
        if plan_ids:
            error = plan_scope_error(
                request,
                slug,
                plan_ids,
                keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW, PermissionKey.PROJECT_TEST_PLAN_EDIT),
            )
            if error is not None:
                return error
        else:
            from plane.app.permissions.base import bulk_project_permission_keys
            from plane.utils.visibility import visible_project_ids

            workspace = Workspace.objects.filter(slug=slug).first()
            vis_ids = visible_project_ids(request.user, workspace) if workspace else frozenset()
            perm_map = (
                bulk_project_permission_keys(
                    request.user,
                    workspace,
                    vis_ids,
                    (
                        PermissionKey.PROJECT_TEST_PLAN_VIEW.value,
                        PermissionKey.PROJECT_TEST_PLAN_EDIT.value,
                    ),
                )
                if workspace and vis_ids
                else {}
            )
            allowed_project_ids = [pid for pid, keys in perm_map.items() if keys]
            base_qs = base_qs.filter(plan__project_id__in=allowed_project_ids)

        plans = self.filter_queryset(base_qs)
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(plans, request)
        serializer = self.serializer_class(instance=paginated_queryset, many=True)
        count = (
            getattr(
                getattr(getattr(paginator, "page", None), "paginator", None),
                "count",
                None,
            )
            if paginated_queryset is not None
            else None
        )
        return list_response(
            data=serializer.data, count=count if count is not None else plans.count()
        )


class PlanModuleAPIView(BaseAPIView):
    model = PlanModule
    serializer_class = PlanModuleListSerializer
    filterset_fields = {
        "name": ["exact", "icontains", "in"],
        "project_id": ["exact", "in"],
        "id": ["exact"],
    }

    def get_queryset(self):
        return PlanModule.objects.filter(project__workspace__slug=self.workspace_slug)

    def post(self, request, slug):
        error = project_scope_error(
            request,
            slug,
            as_id_list(request.data.get("project")),
            keys=(
                PermissionKey.PROJECT_TEST_PLAN_CREATE,
                PermissionKey.PROJECT_TEST_PLAN_EDIT,
            ),
        )
        if error is not None:
            return error
        serializer = PlanModuleCreateUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        plan_module = serializer.save()
        serializer = PlanModuleListSerializer(instance=plan_module)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def get(self, request, slug):
        project_ids = as_id_list(request.query_params.get("project_id")) + as_id_list(
            request.query_params.get("project_id__in")
        )
        error = project_scope_error(
            request,
            slug,
            project_ids,
            keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,),
        )
        if error is not None:
            return error
        scoped_modules = self.get_queryset().filter(
            project_id__in=project_ids, deleted_at__isnull=True
        )
        query = self.filter_queryset(scoped_modules.filter(parent=None)).order_by(
            "created_at"
        )

        # 一次性取出目标项目下全部未删除模块，在内存中构建父子关系，避免序列化时逐节点查询子节点
        all_modules = list(scoped_modules.order_by("created_at"))
        children_map = defaultdict(list)
        for module in all_modules:
            if module.parent_id:
                children_map[module.parent_id].append(module)

        # 一次聚合查出每个模块的计划数量，避免逐节点 COUNT 查询
        count_map = dict(
            scoped_modules.annotate(
                plan_count=Count("plans", filter=Q(plans__deleted_at__isnull=True))
            ).values_list("id", "plan_count")
        )

        serializer = self.serializer_class(
            instance=query,
            many=True,
            context={"children_map": children_map, "count_map": count_map},
        )
        return Response(serializer.data, status=status.HTTP_200_OK)

    def delete(self, request, slug):
        module_ids = as_id_list(request.data.get("ids"))
        if not module_ids:
            return Response(status=status.HTTP_204_NO_CONTENT)
        targets = self.get_queryset().filter(id__in=module_ids)
        project_ids = {str(pid) for pid in targets.values_list("project_id", flat=True)}
        if not project_ids:
            return Response(status=status.HTTP_204_NO_CONTENT)
        error = project_scope_error(
            request,
            slug,
            project_ids,
            keys=(
                PermissionKey.PROJECT_TEST_PLAN_DELETE,
                PermissionKey.PROJECT_TEST_PLAN_EDIT,
            ),
        )
        if error is not None:
            return error
        targets.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlanModuleDetailAPIView(BaseAPIView):
    model = PlanModule
    queryset = PlanModule.objects.all()
    serializer_class = PlanModuleCreateUpdateSerializer

    def patch(self, request, slug, module_id):
        module = get_object_or_404(
            self.queryset,
            id=module_id,
            deleted_at__isnull=True,
            project__workspace__slug=slug,
        )
        error = project_scope_error(
            request,
            slug,
            [module.project_id],
            keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,),
        )
        if error is not None:
            return error
        payload = request.data.copy()
        payload.pop("project", None)
        serializer = self.serializer_class(
            instance=module, data=payload, partial=True
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        module.refresh_from_db()
        return Response(
            PlanModuleListSerializer(instance=module).data, status=status.HTTP_200_OK
        )


class PlanModuleCountAPIView(BaseAPIView):
    model = PlanModule
    queryset = PlanModule.objects.all()
    filterset_fields = {
        "name": ["exact", "icontains", "in"],
        "project_id": ["exact", "in"],
    }

    def get(self, request, slug):
        project_id = request.query_params.get("project_id")
        error = project_scope_error(
            request,
            slug,
            as_id_list(project_id),
            keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,),
        )
        if error is not None:
            return error

        modules = (
            self.filter_queryset(
                self.queryset.filter(project__workspace__slug=slug)
            )
            .annotate(
                plan_count=Count("plans", filter=Q(plans__deleted_at__isnull=True))
            )
            .values("id", "parent_id", "plan_count")
        )

        # 每个模块的直属计划数，以及父子关系，用于把子模块的计划数累加到父模块上，
        # 与计划列表按模块过滤（递归包含子模块）的口径保持一致。
        direct_counts = {}
        children_map = defaultdict(list)
        for module in modules:
            mid = str(module["id"])
            direct_counts[mid] = int(module["plan_count"] or 0)
            pid = str(module["parent_id"]) if module["parent_id"] else None
            if pid:
                children_map[pid].append(mid)

        memo = {}

        def subtree_count(mid):
            if mid in memo:
                return memo[mid]
            total = direct_counts.get(mid, 0)
            for child in children_map.get(mid, []):
                total += subtree_count(child)
            memo[mid] = total
            return total

        project_plans = TestPlan.objects.filter(
            project_id=project_id,
            project__workspace__slug=slug,
            deleted_at__isnull=True,
        )
        # none：未归类（module 为空）的计划数，与 total 同口径，供树末尾「未归类」节点
        result = dict(
            total=project_plans.count(),
            none=project_plans.filter(module__isnull=True).count(),
        )
        for mid in direct_counts:
            result[mid] = subtree_count(mid)

        return Response(data=result)


# 计划用例枚举分组维度 → (PlanCase 上的查询字段, 有序的 (值, 展示名) 列表)
PLAN_CASE_ENUM_GROUPS = {
    "type": ("case__type", list(TestCase.Type.choices)),
    # 高 → 中 → 低
    "priority": ("case__priority", list(reversed(TestCase.Priority.choices))),
    # Result 的 value 即中文，label 位存的是颜色，所以展示名直接用 value
    "result": ("result", [(v, v) for v in PlanCase.Result.values]),
    "review_status": (
        "review_status",
        [(v, v) for v in PlanCase.ReviewStatus.values],
    ),
}


class PlanView(ActionOnlyViewSet):
    pagination_class = CustomPaginator
    # case-list 的 ordering 白名单，与计划用例列表页（PlanCaseAPIView）保持一致，执行页才能沿用列表页的顺序
    ordering_fields = ["case__updated_at", "case__code"]

    @staticmethod
    def _authed_project_id(request):
        """提取装饰器鉴权使用的 project_id（query_params / data 任一来源），用于封堵跨项目 IDOR。"""
        data = request.data if isinstance(request.data, dict) else {}
        return (
            request.query_params.get("project_id")
            or data.get("project_id")
            or data.get("project")
        )

    def _filtered_plan_case_qs(self, request, slug):
        query = PlanCase.objects.select_related("case", "assignee").filter(
            plan_id=request.query_params["plan_id"],
            plan__project__workspace__slug=slug,
        )
        if name := request.query_params.get("name__icontains"):
            query = query.filter(case__name__icontains=name)

        # getlist 对单值也返回 [x]
        assignee_ids = request.query_params.getlist("assignee_id")
        if assignee_ids:
            query = query.filter(assignee_id__in=assignee_ids)

        # 执行页分组树「未分配」：没有执行人
        assignee_isnull = str(request.query_params.get("assignee_isnull", "")).strip().lower()
        if assignee_isnull in {"1", "true", "yes"}:
            query = query.filter(assignee_id__isnull=True)

        # 执行页分组树 类型/优先级/执行结果/复核状态 的 exact 过滤；非法值直接忽略，不让手写过滤抛 500
        for param, cast in (
            ("result", str),
            ("review_status", str),
            ("case__type", int),
            ("case__priority", int),
        ):
            raw = request.query_params.get(param)
            if raw in (None, ""):
                continue
            try:
                value = cast(raw)
            except ValueError:
                continue
            query = query.filter(**{param: value})

        repository_ids = (
            request.query_params.getlist("repository_id")
            or request.query_params.getlist("repository_ids")
            or request.query_params.getlist("case__repository_id")
        )
        if repository_ids:
            query = query.filter(case__repository_id__in=repository_ids)
        else:
            repository_id = request.query_params.get(
                "repository_id"
            ) or request.query_params.get("case__repository_id")
            if repository_id:
                query = query.filter(case__repository_id=repository_id)

        # 递归包含子模块；"none" = 未归类（用例 module 为空），配合 repository 参数即「某用例库下未归类」
        module_q = build_module_filter_q(
            request.query_params.getlist("module_id") or request.query_params.getlist("module_ids"),
            field="case__module_id",
        )
        if module_q is not None:
            query = query.filter(module_q)
        return query

    @action(detail=False, methods=["post"], url_path="cancel")
    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_EDIT)
    def cancel(self, request, slug):
        project_id = self._authed_project_id(request)
        qs = PlanCase.objects.filter(
            id__in=request.data["id"],
            plan__project__workspace__slug=slug,
        )
        if project_id:
            qs = qs.filter(plan__project_id=project_id)
        # 作废后计划下可能不再有未执行用例，要重算状态；plan_id 得在删前取
        plan_ids = set(qs.values_list("plan_id", flat=True))
        if plan_ids:
            error = plan_scope_error(
                request,
                slug,
                plan_ids,
                keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,),
            )
            if error is not None:
                return error
        qs.delete(soft=False)
        sync_plan_states(plan_ids)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=["get"], url_path="case-list")
    def case_list(self, request, slug):
        error = plan_scope_error(
            request,
            slug,
            as_id_list(request.query_params.get("plan_id")),
            keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,),
        )
        if error is not None:
            return error
        query = NumericSuffixCodeOrderingFilter().filter_queryset(
            request, self._filtered_plan_case_qs(request, slug), self
        )
        all_param = str(request.query_params.get("all", "")).strip().lower()
        if all_param in {"1", "true", "yes"}:
            serializer = PlanCaseCardSerializer(instance=query, many=True)
            # 已经把整份数据取到内存了，不用再跑一次 COUNT
            return list_response(data=serializer.data, count=len(serializer.data))
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(query, request)
        serializer = PlanCaseCardSerializer(instance=paginated_queryset, many=True)
        return list_response(data=serializer.data, count=query.count())

    @action(detail=False, methods=["get"], url_path="assignee-tree")
    def assignee_tree(self, request, slug):
        """计划用例按执行人分组的统计树：全部 / 各执行人 / 未分配（含数量）"""
        plan_id = request.query_params.get("plan_id")
        if not plan_id:
            return Response(
                {"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST
            )
        error = plan_scope_error(
            request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,)
        )
        if error is not None:
            return error

        base = PlanCase.objects.filter(
            plan_id=plan_id,
            plan__project__workspace__slug=slug,
            case__deleted_at__isnull=True,
        )
        rows = (
            base.filter(assignee_id__isnull=False)
            .values("assignee_id", "assignee__display_name", "assignee__email")
            .annotate(count=Count("id"))
            .order_by()
        )
        assignees = [
            {
                "id": str(r["assignee_id"]),
                "name": r["assignee__display_name"]
                or r["assignee__email"]
                or str(r["assignee_id"]),
                "kind": "assignee",
                "count": r["count"],
            }
            for r in rows
        ]
        assignees.sort(key=lambda x: x["name"].lower())
        unassigned_count = base.filter(assignee_id__isnull=True).count()
        children = assignees + [
            {"id": "unassigned", "name": "未分配", "kind": "unassigned", "count": unassigned_count}
        ]
        return Response(
            {
                "id": "all",
                "name": "全部",
                "kind": "root",
                "count": base.count(),
                "children": children,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="group-tree")
    def group_tree(self, request, slug):
        """计划用例按 类型/优先级/执行结果 分组的统计树：全部 / 各枚举值（含数量，零填充）"""
        plan_id = request.query_params.get("plan_id")
        group_by = request.query_params.get("group_by")
        if not plan_id:
            return Response(
                {"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST
            )
        if group_by not in PLAN_CASE_ENUM_GROUPS:
            return Response(
                {"error": f"group_by must be one of {', '.join(PLAN_CASE_ENUM_GROUPS)}"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        error = plan_scope_error(
            request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,)
        )
        if error is not None:
            return error

        base = PlanCase.objects.filter(
            plan_id=plan_id,
            plan__project__workspace__slug=slug,
            case__deleted_at__isnull=True,
        )
        field, choices = PLAN_CASE_ENUM_GROUPS[group_by]
        counts = {
            row[field]: row["count"]
            for row in base.values(field).annotate(count=Count("id"))
        }
        children = [
            {
                "id": str(value),
                "name": label,
                "kind": group_by,
                "count": counts.get(value, 0),
            }
            for value, label in choices
        ]
        return Response(
            {
                "id": "all",
                "name": "全部",
                "kind": "root",
                "count": base.count(),
                "children": children,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["patch"], url_path="case-assignee")
    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_EDIT)
    def case_assignee(self, request, slug):
        plan_case_id = request.data.get("plan_case_id")
        if not plan_case_id:
            return Response(
                {"error": "plan_case_id is required"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        project_id = self._authed_project_id(request)
        queryset = PlanCase.objects.select_related("plan").filter(
            id=plan_case_id,
            deleted_at__isnull=True,
            plan__deleted_at__isnull=True,
            plan__project__workspace__slug=slug,
        )
        if project_id:
            queryset = queryset.filter(plan__project_id=project_id)
        plan_case = get_object_or_404(queryset)
        error = plan_scope_error(
            request,
            slug,
            [plan_case.plan_id],
            keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,),
        )
        if error is not None:
            return error

        # 覆盖执行人；传 null 即清空
        assignee_id = request.data.get("assignee")
        if assignee_id and _invalid_workspace_member_ids(slug, [assignee_id]):
            return Response(
                {"error": "assignee is invalid"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        plan_case.assignee_id = assignee_id or None
        plan_case.save(update_fields=["assignee", "updated_at"])
        return Response(PlanCaseCardSerializer(plan_case).data, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="execute")
    def execute(self, request, slug):
        plan_id = request.data.get("plan_id")
        case_ids = request.data.get("case_id")
        result = request.data.get("result")
        reason = request.data.get("reason")
        steps = request.data.get("steps")
        if not plan_id or not case_ids or not result:
            return Response(
                {"error": "plan_id, case_id and result are required"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        plan = get_object_or_404(
            TestPlan.objects.filter(
                id=plan_id,
                deleted_at__isnull=True,
                project__workspace__slug=slug,
            )
        )
        if not is_real_project_member(request.user, slug, str(plan.project_id)):
            return Response(
                {"error": "您不是该项目的活跃成员，无法执行测试计划。"},
                status=status.HTTP_403_FORBIDDEN,
            )

        if isinstance(case_ids, str):
            case_ids = [case_ids]
        created_records = []
        for case_id in case_ids:
            plan_case = get_object_or_404(
                PlanCase.objects.select_related("case"),
                plan_id=plan.id,
                case_id=case_id,
                deleted_at__isnull=True,
            )
            # 只有执行人本人可提交；结果按最后一次执行覆盖（见下方 plan_case.result = result）
            if not plan_case.assignee_id:
                return Response(
                    status=status.HTTP_403_FORBIDDEN,
                    data={"msg": f'用例"{plan_case.case.name}"尚未设置执行人'},
                )
            if str(request.user.id) != str(plan_case.assignee_id):
                return Response(
                    status=status.HTTP_403_FORBIDDEN,
                    data={"msg": f'你没有权限执行"{plan_case.case.name}"'},
                )

            old_result = plan_case.result

            # 创建执行记录
            pcr = PlanCaseRecord.objects.create(
                result=result,
                reason=reason,
                steps=steps if steps else plan_case.case.steps,
                assignee_id=request.user.id,
                plan_case=plan_case,
            )
            created_records.append(
                {"case_id": str(case_id), "record_id": str(pcr.id)}
            )
            plan_case.result = result
            # 重新执行后结果变了，此前的复核结论作废，回到未复核
            plan_case.review_status = PlanCase.ReviewStatus.NOT_START
            plan_case.save(update_fields=["result", "review_status", "updated_at"])
            invalidate_plan_case_review_records([plan_case.id])

            # 触发执行情况活动
            if old_result != result:
                test_case_activity.delay(
                    type="case_execution.activity.updated",
                    requested_data=json.dumps({
                        "old_result": old_result,
                        "new_result": result,
                    }),
                    current_instance=None,
                    case_id=str(case_id),
                    actor_id=str(request.user.id),
                    epoch=int(timezone.now().timestamp()),
                )

        # 计划状态按用例结果派生（规则见 utils/qa.py::sync_plan_states）
        sync_plan_states([plan.id])
        # 邮件：执行完的用例待复核人复核。按「人 × 计划」发，同一计划当天后续的执行进第二天摘要
        if created_records:
            emit(
                "planreview.requested",
                "test_plan",
                plan.id,
                actor_id=request.user.id,
                summary=f"{len(created_records)} 条用例已执行，待你复核",
                dedupe_key=f"planreview.requested:{plan.id}",
            )
        return Response(
            status=status.HTTP_201_CREATED,
            data={"records": created_records},
        )

    @action(detail=False, methods=["post"], url_path="review")
    def review(self, request, slug):
        """复核人对一批计划用例的执行结果给出复核结论。

        只有计划的复核人可以复核；未执行的用例会被跳过（进 skipped_ids）。
        多人复核时本次投票只是一票，最终状态由计划的通过规则折算（见 utils/qa.py）。
        复核状态不参与计划状态与通过率计算，只做展示与筛选。
        """
        serializer = PlanCaseReviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        plan = get_object_or_404(
            TestPlan.objects.filter(
                id=data["plan_id"],
                deleted_at__isnull=True,
                project__workspace__slug=slug,
            )
        )
        if not is_real_project_member(request.user, slug, str(plan.project_id)):
            return Response(
                {"error": "您不是该项目的活跃成员，无法复核测试计划。"},
                status=status.HTTP_403_FORBIDDEN,
            )
        if not plan.reviewers.exists():
            return Response(
                status=status.HTTP_403_FORBIDDEN,
                data={"msg": "该计划尚未设置复核人"},
            )
        if not plan.reviewers.filter(id=request.user.id).exists():
            return Response(
                status=status.HTTP_403_FORBIDDEN,
                data={"msg": "你不是该计划的复核人，无法复核"},
            )

        result = data["result"]
        reason = (data.get("reason") or "").strip() or None
        plan_cases = list(
            PlanCase.objects.filter(
                plan_id=plan.id,
                id__in=data["plan_case_ids"],
                deleted_at__isnull=True,
            )
        )

        # 复核针对的是最近一次执行，记录下来才能把结论挂到对应的执行记录上
        latest_record_id_by_plan_case = dict(
            PlanCaseRecord.objects.filter(plan_case__in=plan_cases)
            .order_by("plan_case_id", "-created_at")
            .distinct("plan_case_id")
            .values_list("plan_case_id", "id")
        )

        updated_ids, skipped_ids = [], []
        records = []
        for plan_case in plan_cases:
            # 复核对象是执行结果，没执行过就没有可复核的内容
            if plan_case.result == PlanCase.Result.NOT_START:
                skipped_ids.append(str(plan_case.id))
                continue
            records.append(
                PlanCaseReviewRecord(
                    plan_case=plan_case,
                    plan_case_record_id=latest_record_id_by_plan_case.get(plan_case.id),
                    reviewer_id=request.user.id,
                    result=result,
                    reason=reason,
                    # bulk_create 不走 BaseModel.save，审计字段要显式带上
                    created_by_id=request.user.id,
                    updated_by_id=request.user.id,
                )
            )
            updated_ids.append(plan_case.id)

        statuses = {}
        if records:
            PlanCaseReviewRecord.objects.bulk_create(records, batch_size=1000)
            # 本次投票未必就是最终状态：多人复核要按通过规则折算
            statuses = recompute_plan_case_review_statuses(plan, updated_ids)
            PlanCase.objects.filter(id__in=updated_ids).update(updated_at=timezone.now())
            # 邮件：复核不通过的，告诉这些用例的执行人（按计划合并，当天只即时发一次）
            if result == PlanCaseReviewRecord.Result.FAIL:
                executor_ids = {
                    plan_case.assignee_id for plan_case in plan_cases if plan_case.id in updated_ids and plan_case.assignee_id
                }
                emit(
                    "planreview.rejected",
                    "test_plan",
                    plan.id,
                    actor_id=request.user.id,
                    summary="有用例复核不通过，请重新执行",
                    extra_roles={"executor": list(executor_ids)},
                    dedupe_key=f"planreview.rejected:{plan.id}",
                )

        return Response(
            status=status.HTTP_200_OK,
            data={
                "updated_ids": [str(pk) for pk in updated_ids],
                "skipped_ids": skipped_ids,
                "statuses": statuses,
            },
        )

    @action(detail=False, methods=["get"], url_path="review-records")
    def review_records(self, request, slug):
        """某条计划用例的复核记录，按时间倒序。"""
        plan_case_id = request.query_params.get("plan_case_id")
        if not plan_case_id:
            return Response(
                {"error": "plan_case_id is required"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        plan_case = get_object_or_404(
            PlanCase.objects.filter(
                id=plan_case_id,
                deleted_at__isnull=True,
                plan__project__workspace__slug=slug,
            )
        )
        error = plan_scope_error(
            request,
            slug,
            [plan_case.plan_id],
            keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,),
        )
        if error is not None:
            return error

        records = PlanCaseReviewRecord.objects.select_related("reviewer").filter(
            plan_case_id=plan_case_id,
            deleted_at__isnull=True,
            plan_case__plan__project__workspace__slug=slug,
        )
        return Response(
            PlanCaseReviewRecordSerializer(records, many=True).data,
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="export")
    def export(self, request, slug):
        plan_id = request.data.get("plan_id")
        if not plan_id:
            return Response(
                {"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST
            )
        error = plan_scope_error(
            request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,)
        )
        if error is not None:
            return error

        fields = request.data.get("fields") or []
        if not isinstance(fields, list) or not fields:
            return Response(
                {"error": "fields must be a non-empty list"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        ids = request.data.get("ids") or []
        repository_id = request.data.get("repository_id")
        module_id = request.data.get("module_id")

        allowed = {
            "code": "用例编号",
            "name": "用例名称",
            "repository_name": "用例库",
            "module_name": "模块",
            "type": "类型",
            "priority": "优先级",
            "test_type": "测试类型",
            "state": "状态",
            "precondition": "前置条件",
            "steps": "步骤",
            "text_description": "文本描述",
            "text_result": "文本结果",
            "remark": "备注",
            "labels": "标签",
            "issues": "关联缺陷",
            "assignee": "维护人",
            "created_at": "创建时间",
            "updated_at": "更新时间",
            "result": "执行结果",
            "plan_assignee": "执行人",
            "review_status": "复核状态",
        }
        fields = [f for f in fields if f in allowed.keys()]
        if not fields:
            return Response(
                {"error": "no valid fields selected"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        qs = (
            PlanCase.objects.select_related(
                "case",
                "case__repository",
                "case__module",
                "case__assignee",
                "assignee",
            )
            .prefetch_related("case__labels", "case__issues")
            .filter(
                plan_id=plan_id,
                plan__project__workspace__slug=slug,
                deleted_at__isnull=True,
            )
        )
        if ids:
            qs = qs.filter(id__in=ids)
        if repository_id:
            qs = qs.filter(case__repository_id=repository_id)
        # 递归包含子模块；"none" = 未归类（用例 module 为空）
        module_q = build_module_filter_q(module_id, field="case__module_id") if module_id else None
        if module_q is not None:
            qs = qs.filter(module_q)

        header = [allowed[f] for f in fields]
        buffer = io.StringIO()
        writer = csv.writer(buffer, delimiter=",", quoting=csv.QUOTE_ALL)
        writer.writerow(header)

        def val(pc, key):
            c = pc.case
            if key == "code":
                return c.code or ""
            if key == "name":
                return c.name or ""
            if key == "repository_name":
                return getattr(getattr(c, "repository", None), "name", "") or ""
            if key == "module_name":
                return getattr(getattr(c, "module", None), "name", "") or ""
            if key == "type":
                return c.get_type_display() if hasattr(c, "get_type_display") else ""
            if key == "priority":
                return (
                    c.get_priority_display()
                    if hasattr(c, "get_priority_display")
                    else ""
                )
            if key == "test_type":
                return (
                    c.get_test_type_display()
                    if hasattr(c, "get_test_type_display")
                    else ""
                )
            if key == "state":
                return c.get_state_display() if hasattr(c, "get_state_display") else ""
            if key == "precondition":
                return c.precondition or ""
            if key == "steps":
                return c.steps or ""
            if key == "text_description":
                return c.text_description or ""
            if key == "text_result":
                return c.text_result or ""
            if key == "remark":
                return c.remark or ""
            if key == "labels":
                return (
                    ",".join([l.name for l in c.labels.all()])
                    if hasattr(c, "labels")
                    else ""
                )
            if key == "issues":
                return (
                    ",".join([str(i.id) for i in c.issues.all()])
                    if hasattr(c, "issues")
                    else ""
                )
            if key == "assignee":
                return getattr(getattr(c, "assignee", None), "display_name", "") or ""
            if key == "created_at":
                return (
                    timezone.localtime(c.created_at).strftime("%Y-%m-%d %H:%M:%S")
                    if c.created_at
                    else ""
                )
            if key == "updated_at":
                return (
                    timezone.localtime(c.updated_at).strftime("%Y-%m-%d %H:%M:%S")
                    if c.updated_at
                    else ""
                )
            if key == "result":
                return pc.result or ""
            if key == "plan_assignee":
                return getattr(getattr(pc, "assignee", None), "display_name", "") or ""
            if key == "review_status":
                return pc.review_status or ""
            return ""

        for pc in qs.iterator():
            row = [val(pc, f) for f in fields]
            writer.writerow(row)

        content = "\ufeff" + buffer.getvalue()
        resp = FileResponse(
            io.BytesIO(content.encode("utf-8")), content_type="text/csv; charset=utf-8"
        )
        filename = f"plan-cases-export-{timezone.now().strftime('%Y%m%d%H%M%S')}.csv"
        resp["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(filename)}"
        return resp

    @action(detail=False, methods=["get"], url_path="case-detail")
    def case_detail(self, request, slug):
        plan_id = request.query_params["plan_id"]
        case_id = request.query_params["case_id"]
        error = plan_scope_error(
            request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,)
        )
        if error is not None:
            return error

        # 用例必须在这个计划里，否则 404（DoesNotExist 由 handle_exception 转 404）
        plan_case = PlanCase.objects.get(
            plan_id=plan_id,
            case_id=case_id,
            plan__project__workspace__slug=slug,
        )
        # 与 CaseAPIView 同口径：裸对象会让 CaseListSerializer 逐个关联字段回查，
        # 且 versions 不加 only 会把整份快照拉出来
        case = (
            TestCase.objects.select_related("repository", "module", "assignee")
            .prefetch_related(
                Prefetch(
                    "versions",
                    queryset=TestCaseVersion.objects.only(
                        "id", "case", "version", "updated_at"
                    ),
                )
            )
            .get(pk=case_id, repository__workspace__slug=slug)
        )
        case_data = CaseListSerializer(case).data

        latest_record = plan_case.plan_case_records.first()
        case_data["execute_steps"] = latest_record.steps if latest_record else None
        return Response(case_data, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="add-bug")
    def add_bug(self, request, slug):
        case_id = request.data["case_id"]
        issue_id = request.data["issue_id"]
        plan_id = request.data.get("plan_id")
        error = issue_scope_error(request, slug, [issue_id], action="edit")
        if error is None:
            error = case_scope_error(
                request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id]
            )
        if error is None and plan_id:
            # 持有 PROJECT_TEST_PLAN_EDIT 放行；否则要求是该计划项目的真实活跃成员且为本用例执行人
            plan_error = plan_scope_error(
                request,
                slug,
                [plan_id],
                keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,),
            )
            if plan_error is not None:
                plan = TestPlan.objects.filter(
                    id=plan_id,
                    deleted_at__isnull=True,
                    project__workspace__slug=slug,
                ).first()
                if plan is None:
                    return Response(
                        {"error": "测试计划不存在。"},
                        status=status.HTTP_404_NOT_FOUND,
                    )
                is_assigned_executor = (
                    is_real_project_member(request.user, slug, str(plan.project_id))
                    and PlanCase.objects.filter(
                        plan_id=plan.id,
                        case_id=case_id,
                        assignee_id=request.user.id,
                        deleted_at__isnull=True,
                    ).exists()
                )
                if not is_assigned_executor:
                    error = plan_error
        if error is not None:
            return error
        case = TestCase.objects.get(pk=case_id, repository__workspace__slug=slug)
        issue = Issue.objects.get(pk=issue_id, workspace__slug=slug)
        case.issues.add(issue)
        return Response(status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"], url_path="records")
    def get_records(self, request, slug):
        plan_id = request.query_params["plan_id"]
        case_id = request.query_params["case_id"]
        error = plan_scope_error(
            request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,)
        )
        if error is not None:
            return error
        plan_case = PlanCase.objects.get(
            plan_id=plan_id,
            case_id=case_id,
            plan__project__workspace__slug=slug,
        )
        records = (
            PlanCaseRecord.objects.filter(plan_case=plan_case)
            .annotate(
                file_count=Count(
                    "assets",
                    filter=Q(
                        assets__is_deleted=False,
                        assets__is_uploaded=True,
                        assets__entity_type=FileAsset.EntityTypeContext.PLAN_CASE_RECORD_FILE,
                    ),
                )
            )
            .prefetch_related(
                Prefetch(
                    "review_records",
                    queryset=PlanCaseReviewRecord.objects.filter(
                        deleted_at__isnull=True
                    ).select_related("reviewer"),
                ),
                # 执行附件直接随记录下发，执行页签与附件页签不用再逐条拉
                Prefetch(
                    "assets",
                    queryset=FileAsset.objects.filter(
                        is_deleted=False,
                        is_uploaded=True,
                        entity_type=FileAsset.EntityTypeContext.PLAN_CASE_RECORD_FILE,
                    ).select_related("created_by").order_by("created_at"),
                    to_attr="uploaded_assets",
                ),
            )
            # 带 Count 聚合时 Django 不再套用 Meta.ordering，必须显式排序，前端按位置算「第 N 次执行」
            .order_by("-created_at")
        )
        serializer = PlanCaseRecordSerializer(
            instance=records, many=True, context={"request": request}
        )
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="associate-cycle")
    def associate_cycle(self, request, slug):
        plan_id = request.data["plan_id"]
        cycle_ids: list = request.data["cycle_id"]
        error = plan_scope_error(
            request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,)
        )
        if error is not None:
            return error

        # 1. 获取 Plan 对象
        plan = get_object_or_404(
            TestPlan, pk=plan_id, deleted_at__isnull=True, project__workspace__slug=slug
        )

        # 2. 批量关联 Cycle
        # 使用 set 运算找出需要新增的 cycle_id，减少数据库查询
        # existing_cycle_ids = set(plan.cycles.filter(id__in=cycle_ids).values_list('id', flat=True))
        # new_cycle_ids = set(cycle_ids) - existing_cycle_ids
        #
        # if new_cycle_ids:
        #     # 批量查询并添加
        #     new_cycles = Cycle.objects.filter(pk__in=new_cycle_ids)
        #     plan.cycles.add(*new_cycles)

        # 3. 批量导入关联的用例
        # 获取所有选中 Cycle 下 Issue 关联的 Case ID
        # 通过连表查询一次性获取所有相关的 case_id
        related_case_ids = (
            CycleIssue.objects.filter(
                cycle_id__in=cycle_ids, project_id=plan.project_id
            )
            .values_list("issue__cases__id", flat=True)
            .distinct()
        )

        # 排除无效的 None 值（如果某些 Issue 没有关联 Case）
        # 只收项目用例池（项目已关联产品）里的用例
        valid_case_ids = list(
            TestCase.objects.filter(
                id__in=[cid for cid in related_case_ids if cid],
                repository_id__in=project_case_repository_ids(plan.project_id),
            ).values_list("id", flat=True)
        )

        if not valid_case_ids:
            return Response(status=status.HTTP_200_OK)

        # 4. 批量创建 PlanCase
        # 获取该 Plan 已存在的 case_id，避免重复创建
        existing_plan_case_ids = set(
            PlanCase.objects.filter(plan=plan, case_id__in=valid_case_ids).values_list(
                "case_id", flat=True
            )
        )

        # 计算需要新创建的 case_id
        new_case_ids = set(valid_case_ids) - existing_plan_case_ids

        if new_case_ids:
            new_plan_cases = [
                PlanCase(plan=plan, case_id=case_id) for case_id in new_case_ids
            ]
            PlanCase.objects.bulk_create(new_plan_cases, batch_size=1000)
            sync_plan_states([plan.id])

        return Response(status=status.HTTP_200_OK)

    @transaction.atomic
    @action(detail=False, methods=["post"], url_path="add-cases")
    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_EDIT)
    def add_cases(self, request, slug):
        plan_id = request.data.get("plan_id")
        raw_case_ids = request.data.get("case_ids")
        assignee_id = request.data.get("assignee") or None

        if not plan_id:
            return Response(
                {"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST
            )

        if not isinstance(raw_case_ids, list) or len(raw_case_ids) == 0:
            return Response(
                {"error": "case_ids must be a non-empty list"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            case_ids = [uuid.UUID(str(i)) for i in raw_case_ids if i]
        except Exception:
            return Response(
                {"error": "Invalid case_ids"}, status=status.HTTP_400_BAD_REQUEST
            )

        if not case_ids:
            return Response(
                {"error": "case_ids must be a non-empty list"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        project_id = self._authed_project_id(request)
        plan_lookup = {
            "id": plan_id,
            "deleted_at__isnull": True,
            "project__workspace__slug": slug,
        }
        if project_id:
            plan_lookup["project_id"] = project_id
        plan = get_object_or_404(TestPlan, **plan_lookup)
        error = plan_scope_error(
            request, slug, [plan.id], keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,)
        )
        if error is not None:
            return error

        if assignee_id and _invalid_workspace_member_ids(slug, [assignee_id]):
            return Response(
                {"error": "assignee is invalid"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # 只能加项目用例池（项目已关联产品）里的用例
        repo_ids = list(project_case_repository_ids(plan.project_id))

        found_case_ids = set(
            TestCase.objects.filter(
                id__in=case_ids, repository_id__in=repo_ids, deleted_at__isnull=True
            ).values_list("id", flat=True)
        )
        missing_case_ids = set(case_ids) - found_case_ids
        if missing_case_ids:
            missing_str = ",".join(sorted([str(i) for i in missing_case_ids]))
            return Response(
                {"error": f"TestCase not found: {missing_str}"},
                status=status.HTTP_404_NOT_FOUND,
            )

        existing_case_ids = set(
            PlanCase.objects.filter(
                plan=plan, case_id__in=list(found_case_ids)
            ).values_list("case_id", flat=True)
        )

        soft_deleted_qs = PlanCase.all_objects.filter(
            plan=plan, case_id__in=list(found_case_ids)
        ).exclude(deleted_at__isnull=True)
        soft_deleted_rows = list(soft_deleted_qs.values_list("id", "case_id"))
        soft_deleted_case_ids = {case_id for _, case_id in soft_deleted_rows}
        if soft_deleted_rows:
            # 复活行会残留旧执行人与旧复核结论，一并覆盖
            soft_deleted_qs.update(
                deleted_at=None,
                result=PlanCase.Result.NOT_START,
                review_status=PlanCase.ReviewStatus.NOT_START,
                assignee_id=assignee_id,
            )
            invalidate_plan_case_review_records(
                [plan_case_id for plan_case_id, _ in soft_deleted_rows]
            )

        to_create_case_ids = found_case_ids - existing_case_ids - soft_deleted_case_ids
        if to_create_case_ids:
            PlanCase.objects.bulk_create(
                [
                    PlanCase(plan=plan, case_id=case_id, assignee_id=assignee_id)
                    for case_id in to_create_case_ids
                ],
                batch_size=1000,
            )
            # 已完成的计划加了新用例要回到进行中
            sync_plan_states([plan.id])

        return Response(status=status.HTTP_200_OK)

    @transaction.atomic
    @action(detail=False, methods=["post"], url_path="copy-cases")
    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_EDIT)
    def copy_cases(self, request, slug):
        """将源计划中选中的计划用例复制到目标计划（同项目），执行结果重置为未执行。

        不复制执行记录 / 缺陷关联；默认沿用各用例原执行人，传 assignee 则统一覆盖。
        """
        serializer = PlanCaseCopySerializer(data=request.data)
        if not serializer.is_valid():
            non_field_errors = serializer.errors.get("non_field_errors")
            message = non_field_errors[0] if non_field_errors else "参数不合法"
            return Response(
                {"error": str(message), "errors": serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data = serializer.validated_data
        plan_case_ids = data["plan_case_ids"]
        # 字段缺省 = 沿用源执行人；显式传 null = 清空；传 id = 统一覆盖
        has_override_assignee = "assignee" in data
        override_assignee_id = data.get("assignee")

        project_id = self._authed_project_id(request)
        plan_lookup = {"deleted_at__isnull": True, "project__workspace__slug": slug}
        if project_id:
            plan_lookup["project_id"] = project_id
        source_plan = get_object_or_404(TestPlan, id=data["source_plan_id"], **plan_lookup)
        target_plan = get_object_or_404(TestPlan, id=data["target_plan_id"], **plan_lookup)
        error = plan_scope_error(
            request,
            slug,
            [source_plan.id, target_plan.id],
            keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,),
        )
        if error is not None:
            return error
        if source_plan.project_id != target_plan.project_id:
            return Response(
                {"error": "只能复制到同一项目下的测试计划"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if override_assignee_id and _invalid_workspace_member_ids(
            slug, [override_assignee_id]
        ):
            return Response(
                {"error": "assignee is invalid"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        source_rows = list(
            PlanCase.objects.filter(plan=source_plan, id__in=plan_case_ids).values_list(
                "id", "case_id", "case__deleted_at", "assignee_id"
            )
        )
        missing_ids = set(plan_case_ids) - {row[0] for row in source_rows}
        if missing_ids:
            missing_str = ",".join(sorted(str(i) for i in missing_ids))
            return Response(
                {"error": f"PlanCase not found: {missing_str}"},
                status=status.HTTP_404_NOT_FOUND,
            )

        # case_id -> 目标执行人；同一用例多行取首行，用例已删除的跳过
        case_assignee_map = {}
        deleted_case_count = 0
        for _plan_case_id, case_id, case_deleted_at, source_assignee_id in source_rows:
            if case_deleted_at is not None:
                deleted_case_count += 1
                continue
            if case_id not in case_assignee_map:
                case_assignee_map[case_id] = (
                    override_assignee_id if has_override_assignee else source_assignee_id
                )
        case_ids = list(case_assignee_map.keys())

        existing_case_ids = set(
            PlanCase.objects.filter(plan=target_plan, case_id__in=case_ids).values_list(
                "case_id", flat=True
            )
        )

        # 目标计划中已软删的行：复活并重置结果与复核结论，按执行人分组批量覆盖
        soft_deleted_rows = list(
            PlanCase.all_objects.filter(plan=target_plan, case_id__in=case_ids)
            .exclude(deleted_at__isnull=True)
            .exclude(case_id__in=existing_case_ids)
            .values_list("id", "case_id")
        )
        soft_deleted_case_ids = {case_id for _, case_id in soft_deleted_rows}
        if soft_deleted_rows:
            revive_groups = defaultdict(list)
            for plan_case_id, case_id in soft_deleted_rows:
                revive_groups[case_assignee_map[case_id]].append(plan_case_id)
            for group_assignee_id, group_plan_case_ids in revive_groups.items():
                PlanCase.all_objects.filter(id__in=group_plan_case_ids).update(
                    deleted_at=None,
                    result=PlanCase.Result.NOT_START,
                    review_status=PlanCase.ReviewStatus.NOT_START,
                    assignee_id=group_assignee_id,
                )
            invalidate_plan_case_review_records(
                [plan_case_id for plan_case_id, _ in soft_deleted_rows]
            )

        # 其余新建；不传 result 走模型默认（未执行），不复制 issue / 执行记录
        to_create_case_ids = [
            case_id
            for case_id in case_ids
            if case_id not in existing_case_ids and case_id not in soft_deleted_case_ids
        ]
        if to_create_case_ids:
            PlanCase.objects.bulk_create(
                [
                    PlanCase(
                        plan=target_plan,
                        case_id=case_id,
                        assignee_id=case_assignee_map[case_id],
                    )
                    for case_id in to_create_case_ids
                ],
                batch_size=1000,
            )
            sync_plan_states([target_plan.id])

        return Response(
            {
                "copied": len(to_create_case_ids) + len(soft_deleted_case_ids),
                "skipped": len(existing_case_ids) + deleted_case_count,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="associate-modules")
    def associate_modules(self, request, slug):
        plan_id = request.data.get("plan_id")
        module_ids = request.data.get("module_ids", [])

        if not plan_id:
            return Response(
                {"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST
            )
        if not isinstance(module_ids, list) or len(module_ids) == 0:
            return Response(
                {"error": "module_ids must be a non-empty list"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        error = plan_scope_error(
            request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,)
        )
        if error is not None:
            return error
        plan = get_object_or_404(
            TestPlan, pk=plan_id, deleted_at__isnull=True, project__workspace__slug=slug
        )

        related_case_ids = (
            ModuleIssue.objects.filter(
                module_id__in=module_ids,
                project_id=plan.project_id,
                deleted_at__isnull=True,
            )
            .values_list("issue__cases__id", flat=True)
            .distinct()
        )

        # 只收项目用例池（项目已关联产品）里的用例
        valid_case_ids = list(
            TestCase.objects.filter(
                id__in=[cid for cid in related_case_ids if cid],
                repository_id__in=project_case_repository_ids(plan.project_id),
            ).values_list("id", flat=True)
        )

        if not valid_case_ids:
            plan.modules.add(*module_ids)
            return Response(status=status.HTTP_200_OK)

        existing_plan_case_ids = set(
            PlanCase.objects.filter(
                plan=plan,
                case_id__in=valid_case_ids,
            ).values_list("case_id", flat=True)
        )

        soft_deleted_qs = PlanCase.all_objects.filter(
            plan=plan,
            case_id__in=valid_case_ids,
        ).exclude(deleted_at__isnull=True)
        soft_deleted_case_ids = set(soft_deleted_qs.values_list("case_id", flat=True))
        if soft_deleted_case_ids:
            soft_deleted_qs.update(deleted_at=None)

        new_case_ids = (
            set(valid_case_ids) - existing_plan_case_ids - soft_deleted_case_ids
        )
        if new_case_ids:
            PlanCase.objects.bulk_create(
                [PlanCase(plan=plan, case_id=case_id) for case_id in new_case_ids],
                batch_size=1000,
            )
            sync_plan_states([plan.id])

        plan.modules.add(*module_ids)
        return Response(status=status.HTTP_200_OK)

    @transaction.atomic
    @action(detail=False, methods=["post"], url_path="associate-releases")
    @allow_fine_permission(PermissionKey.PROJECT_TEST_PLAN_EDIT)
    def associate_releases(self, request, slug):
        plan_id = request.data.get("plan_id")
        release_ids = request.data.get("release_ids", [])

        if not plan_id:
            return Response(
                {"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST
            )
        if not isinstance(release_ids, list) or len(release_ids) == 0:
            return Response(
                {"error": "release_ids must be a non-empty list"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        project_id = self._authed_project_id(request)
        plan_lookup = {
            "pk": plan_id,
            "deleted_at__isnull": True,
            "project__workspace__slug": slug,
        }
        if project_id:
            plan_lookup["project_id"] = project_id
        plan = get_object_or_404(TestPlan, **plan_lookup)
        error = plan_scope_error(
            request, slug, [plan.id], keys=(PermissionKey.PROJECT_TEST_PLAN_EDIT,)
        )
        if error is not None:
            return error

        related_case_ids = (
            ReleaseIssue.objects.filter(
                release_id__in=release_ids,
                project_id=plan.project_id,
                deleted_at__isnull=True,
            )
            .values_list("issue__cases__id", flat=True)
            .distinct()
        )

        # 只收项目用例池（项目已关联产品）里的用例
        valid_case_ids = list(
            TestCase.objects.filter(
                id__in=[cid for cid in related_case_ids if cid],
                repository_id__in=project_case_repository_ids(plan.project_id),
            ).values_list("id", flat=True)
        )

        if not valid_case_ids:
            plan.releases.add(*release_ids)
            return Response(status=status.HTTP_200_OK)

        existing_plan_case_ids = set(
            PlanCase.objects.filter(
                plan=plan,
                case_id__in=valid_case_ids,
            ).values_list("case_id", flat=True)
        )

        soft_deleted_qs = PlanCase.all_objects.filter(
            plan=plan,
            case_id__in=valid_case_ids,
        ).exclude(deleted_at__isnull=True)
        soft_deleted_case_ids = set(soft_deleted_qs.values_list("case_id", flat=True))
        if soft_deleted_case_ids:
            soft_deleted_qs.update(deleted_at=None)

        new_case_ids = (
            set(valid_case_ids) - existing_plan_case_ids - soft_deleted_case_ids
        )
        if new_case_ids:
            PlanCase.objects.bulk_create(
                [PlanCase(plan=plan, case_id=case_id) for case_id in new_case_ids],
                batch_size=1000,
            )
            sync_plan_states([plan.id])

        plan.releases.add(*release_ids)
        return Response(status=status.HTTP_200_OK)


class CaseAPIView(BaseAPIView):
    model = TestCase
    queryset = TestCase.objects.select_related(
        "repository", "module", "assignee", "assignee__avatar_asset"
    ).prefetch_related(
        "labels",
        "issues",
        # CaseListSerializer.get_version 只看版本号与更新时间，不拉整份快照
        Prefetch(
            "versions",
            queryset=TestCaseVersion.objects.only("id", "case", "version", "updated_at"),
        ),
    )
    lite_queryset = TestCase.objects.select_related(
        "repository", "module", "assignee", "assignee__avatar_asset"
    ).defer(
        "precondition", "steps", "text_description", "text_result", "remark"
    ).prefetch_related(
        "labels",
        Prefetch(
            "versions",
            queryset=TestCaseVersion.objects.only("id", "case", "version", "updated_at"),
        ),
    )
    pagination_class = CustomPaginator
    serializer_class = CaseListSerializer
    filter_backends = (
        DjangoFilterBackend,
        SearchFilter,
        NumericSuffixCodeOrderingFilter,
    )
    search_fields = ["name", "code"]
    filterset_class = TestCaseFilter
    ordering_fields = ["updated_at", "created_at", "code", "priority"]

    def product_queryset(self, slug, product_id, base_queryset=None):
        qs = self.queryset if base_queryset is None else base_queryset
        return qs.filter(
            repository__workspace__slug=slug, repository__product_id=product_id
        )

    @allow_product_scope(PermissionKey.PROJECT_TEST_CASE_VIEW)
    def get(self, request, slug, product_id):
        product = Product.objects.get(id=product_id, workspace__slug=slug)
        only_ids = request.query_params.get("only_ids") == "true"
        is_lite = request.query_params.get("fields") == "lite"
        if only_ids:
            base_qs = TestCase.objects.all()
        elif is_lite:
            base_qs = self.lite_queryset
        else:
            base_qs = self.queryset
        # 集内产品打开产品集的用例库（引用，utils/case_product_scope.py）：只列使用范围含本产品的用例，
        # 行上带 is_reference。只在显式指定了这个库时并入，产品级的其他列表不受影响
        reference_repo = reference_repository(product, request.query_params.get("repository_id"))
        if reference_repo is not None:
            queryset = base_qs.filter(repository__workspace__slug=slug).filter(referenced_case_q(product))
        else:
            queryset = self.product_queryset(slug, product_id, base_queryset=base_qs)
        # 按模块过滤时递归包含所有子模块，与模块树上的计数口径保持一致；"none" = 未归类。
        # module_id 是树上选中的节点，module_ids 是筛选器里选的模块，两者取交集。
        for param in ("module_id", "module_ids"):
            module_q = build_module_filter_q(request.query_params.get(param))
            if module_q is not None:
                queryset = queryset.filter(module_q)
        module_not_q = build_module_filter_q(request.query_params.get("module_ids__not_in"))
        if module_not_q is not None:
            queryset = queryset.exclude(module_not_q)

        review_values: list[str] = []
        for raw in request.query_params.getlist("review__in"):
            if raw is None:
                continue
            for part in str(raw).split(","):
                value = part.strip()
                if value:
                    review_values.append(value)

        review_not_values: list[str] = []
        for raw in request.query_params.getlist("review__not_in"):
            if raw is None:
                continue
            for part in str(raw).split(","):
                value = part.strip()
                if value:
                    review_not_values.append(value)

        if not only_ids or review_values or review_not_values:
            review_record_result_subquery = (
                CaseReviewRecord.objects.filter(crt__case_id=OuterRef("pk"))
                .order_by("-created_at")
                .values("crt__result")[:1]
            )
            review_through_result_subquery = (
                CaseReviewThrough.objects.filter(case_id=OuterRef("pk"))
                .order_by("-created_at")
                .values("result")[:1]
            )
            queryset = queryset.annotate(
                _review_result=Coalesce(
                    Subquery(review_record_result_subquery, output_field=CharField()),
                    Subquery(review_through_result_subquery, output_field=CharField()),
                    Value(CaseReviewThrough.Result.NOT_START, output_field=CharField()),
                    output_field=CharField(),
                ),
            )
        if not only_ids:
            # 用例归产品后，「最近一次执行」取所有项目的计划
            latest_execution_subquery = (
                PlanCase.objects.filter(
                    case_id=OuterRef("pk"),
                    deleted_at__isnull=True,
                    plan__deleted_at__isnull=True,
                )
                .order_by("-updated_at", "-created_at")
            )
            queryset = queryset.annotate(
                _latest_execution_result=Coalesce(
                    Subquery(
                        latest_execution_subquery.values("result")[:1],
                        output_field=CharField(),
                    ),
                    Value(PlanCase.Result.NOT_START, output_field=CharField()),
                    output_field=CharField(),
                ),
                _latest_execution_plan_id=Subquery(
                    latest_execution_subquery.values("plan_id")[:1]
                ),
                _latest_execution_project_id=Subquery(
                    latest_execution_subquery.values("plan__project_id")[:1]
                ),
            )

        if review_values:
            queryset = queryset.filter(_review_result__in=list(dict.fromkeys(review_values)))
        if review_not_values:
            queryset = queryset.exclude(_review_result__in=list(dict.fromkeys(review_not_values)))

        cases = self.filter_queryset(queryset)
        # 「选择全部 N 条」：按当前模块与筛选返回全部 id，不分页
        if only_ids:
            ids = list(dict.fromkeys(str(i) for i in cases.values_list("id", flat=True)))
            return list_response(data=ids, count=len(ids))
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(cases, request)
        serializer_cls = CaseTableLiteSerializer if is_lite else self.serializer_class
        serializer = serializer_cls(instance=paginated_queryset, many=True)
        data = serializer.data
        if reference_repo is not None:
            for row in data:
                row["is_reference"] = True
        elif product.is_set:
            # 产品集的用例：「使用范围」列（只含当前用户看得到的集内产品）
            scopes = scope_product_ids_map([row["id"] for row in data], product, request.user)
            scopes = {str(case_id): [str(pid) for pid in pids] for case_id, pids in scopes.items()}
            for row in data:
                row["scope_product_ids"] = scopes.get(str(row["id"]), [])

        return list_response(data=data, count=paginator.page.paginator.count)

    @allow_product_scope(PermissionKey.PROJECT_TEST_CASE_CREATE)
    def post(self, request, slug, product_id):
        serializer = CaseCreateUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        repository = serializer.validated_data.get("repository")
        if (
            repository is None
            or str(repository.product_id) != str(product_id)
            or repository.workspace.slug != slug
        ):
            return Response(
                {"error": "Repository does not belong to this product."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        test_case = serializer.save()
        test_case_activity.delay(
            type="case.activity.created",
            requested_data=None,
            current_instance=None,
            case_id=str(test_case.id),
            actor_id=str(request.user.id),
            epoch=int(timezone.now().timestamp()),
        )
        serializer = self.serializer_class(instance=test_case)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @allow_product_scope(PermissionKey.PROJECT_TEST_CASE_EDIT)
    def put(self, request, slug, product_id):
        case_id = request.data.pop("id")
        case = get_object_or_404(self.product_queryset(slug, product_id), id=case_id)
        # 换库只能换到同一产品下的库
        target_repository_id = request.data.get("repository")
        if target_repository_id and not TestCaseRepository.objects.filter(
            id=target_repository_id, product_id=product_id, workspace__slug=slug
        ).exists():
            return Response(
                {"error": "Repository does not belong to this product."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # 改模块只能改到用例（换库时为目标库）所在用例库的模块；null = 未归类
        target_module_id = request.data.get("module")
        if target_module_id and not CaseModule.objects.filter(
            id=target_module_id,
            repository_id=target_repository_id or case.repository_id,
        ).exists():
            return Response(
                {"error": "模块不属于该用例所在的用例库"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # 在更新前抓快照，用于活动比对
        current_snapshot = build_case_activity_snapshot(case)
        update_serializer = CaseCreateUpdateSerializer(
            instance=case, data=request.data, partial=True
        )
        update_serializer.is_valid(raise_exception=True)
        update_serializer.save()
        test_case_activity.delay(
            type="case.activity.updated",
            requested_data=json.dumps(request.data),
            current_instance=current_snapshot,
            case_id=str(case_id),
            actor_id=str(request.user.id),
            epoch=int(timezone.now().timestamp()),
        )
        serializer = self.serializer_class(instance=case)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_product_scope(PermissionKey.PROJECT_TEST_CASE_DELETE)
    def delete(self, request, slug, product_id):
        cases = self.filter_queryset(self.product_queryset(slug, product_id))
        # 硬删用例会级联删掉计划用例，受影响的计划状态要重算；plan_id 得在删前取
        plan_ids = set(
            PlanCase.objects.filter(case__in=cases).values_list("plan_id", flat=True)
        )
        # Deletion activities cannot outlive a physically deleted case because
        # their foreign key cascades. Queuing them here also races with the
        # cascade and can surface as an IntegrityError during bulk deletion.
        cases.delete(soft=False)
        sync_plan_states(plan_ids)
        return Response(status=status.HTTP_204_NO_CONTENT)


class CaseDetailAPIView(BaseAPIView):
    model = TestCase
    queryset = TestCase.objects.all()
    pagination_class = CustomPaginator
    serializer_class = CaseListSerializer

    def get(self, request, slug, case_id):
        error = case_scope_error(
            request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id]
        )
        if error is not None:
            return error
        case = get_object_or_404(
            self.queryset, id=case_id, repository__workspace__slug=slug
        )
        serializer = self.serializer_class(instance=case)
        return Response(serializer.data, status=status.HTTP_200_OK)


class CaseMindmapAPIView(BaseAPIView):
    def get(self, request, slug):
        repository_id = request.query_params.get("repository_id")
        module_ids_raw = (
            request.query_params.getlist("module_id")
            or request.query_params.getlist("module_id[]")
            or (
                []
                if request.query_params.get("module_id") is None
                else [request.query_params.get("module_id")]
            )
        )

        if not repository_id:
            return Response(
                {"error": "repository_id is required"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # module_id 下面会校验必须属于这个库，只查库即可
        error = case_scope_error(
            request,
            slug,
            keys=CASE_VIEW,
            template_keys=TEMPLATE_READ,
            repository_ids=[repository_id],
        )
        if error is not None:
            return error

        modules = list(
            CaseModule.objects.filter(
                repository_id=repository_id,
                repository__workspace__slug=slug,
                deleted_at__isnull=True,
            )
            .values("id", "name", "parent_id", "sort_order")
            .order_by("sort_order", "created_at")
        )
        module_map = {str(m["id"]): m for m in modules}
        children_map = {}
        roots = []
        for m in modules:
            mid = str(m["id"])
            pid = str(m["parent_id"]) if m["parent_id"] else None
            if pid and pid in module_map:
                children_map.setdefault(pid, []).append(mid)
            else:
                roots.append(mid)

        def collect_descendants(root_id: str) -> set[str]:
            stack = [root_id]
            collected: set[str] = set()
            while stack:
                cur = stack.pop()
                if cur in collected:
                    continue
                collected.add(cur)
                for child_id in children_map.get(cur, []):
                    stack.append(child_id)
            return collected

        selected_module_ids: list[str] = []
        for raw in module_ids_raw:
            if raw is None:
                continue
            for part in str(raw).split(","):
                mid = part.strip()
                if not mid or mid == "all":
                    continue
                selected_module_ids.append(mid)
        selected_module_ids = list(dict.fromkeys(selected_module_ids))

        for mid in selected_module_ids:
            if mid not in module_map:
                return Response(
                    {"error": "module not found"}, status=status.HTTP_404_NOT_FOUND
                )

        allowed_module_ids: set[str] | None = None
        if selected_module_ids:
            allowed_module_ids = set()
            for mid in selected_module_ids:
                allowed_module_ids |= collect_descendants(mid)

        cases_qs = TestCase.objects.filter(
            repository_id=repository_id,
            repository__workspace__slug=slug,
            deleted_at__isnull=True,
        )
        if allowed_module_ids is not None:
            cases_qs = cases_qs.filter(module_id__in=list(allowed_module_ids))

        cases = list(
            cases_qs.values(
                "id",
                "code",
                "name",
                "module_id",
                "mode",
                "precondition",
                "steps",
                "remark",
                "text_description",
                "text_result",
            ).order_by("created_at")
        )

        cases_by_module: dict[str | None, list[dict]] = {}
        for c in cases:
            mid = str(c["module_id"]) if c.get("module_id") else None
            steps = c.get("steps")
            if not isinstance(steps, list):
                c["steps"] = []
            cases_by_module.setdefault(mid, []).append(c)

        def build_module_node(mid: str) -> dict:
            meta = module_map[mid]
            child_ids = children_map.get(mid, [])
            child_ids = sorted(
                child_ids,
                key=lambda x: (
                    module_map[x].get("sort_order") or 0,
                    module_map[x].get("name") or "",
                ),
            )
            return {
                "id": mid,
                "name": meta.get("name") or "",
                "children": [build_module_node(cid) for cid in child_ids],
                "cases": cases_by_module.get(mid, []),
            }

        if selected_module_ids:
            selected_children = sorted(
                selected_module_ids,
                key=lambda x: (
                    module_map[x].get("sort_order") or 0,
                    module_map[x].get("name") or "",
                ),
            )
            root_children_nodes = [build_module_node(mid) for mid in selected_children]
        else:
            root_children = sorted(
                roots,
                key=lambda x: (
                    module_map[x].get("sort_order") or 0,
                    module_map[x].get("name") or "",
                ),
            )
            root_children_nodes = [build_module_node(mid) for mid in root_children]

        root = {
            "id": "all",
            "name": "全部用例",
            "children": root_children_nodes,
            "cases": cases_by_module.get(None, []),
        }

        return Response({"root": root}, status=status.HTTP_200_OK)


class CaseModuleAPIView(BaseAPIView):
    model = CaseModule
    queryset = CaseModule.objects.all()
    serializer_class = CaseModuleCreateUpdateSerializer
    filterset_fields = {
        "name": ["exact", "icontains", "in"],
        "repository_id": ["exact"],
        "id": ["exact"],
    }

    def get_queryset(self):
        # 锁定在 URL slug 对应的工作区内，杜绝跨工作区读删
        return CaseModule.objects.filter(repository__workspace__slug=self.workspace_slug)

    def get(self, request, slug):
        repository_ids_raw = request.query_params.get("repository_id__in")
        repository_ids = as_id_list(repository_ids_raw) + as_id_list(
            request.query_params.get("repository_id")
        )
        # 指定了库 → 每个库都要能看；都没指定时只校验成员身份，下面按可读库过滤
        error = case_scope_error(
            request,
            slug,
            keys=CASE_VIEW,
            template_keys=TEMPLATE_READ,
            repository_ids=repository_ids,
            require_target=False,
            # 模块树只有模块名，不含用例：引用库凭集内产品权限可读
            allow_reference_repository=True,
        )
        if error is not None:
            return error
        # 单次 flat 查询 + 内存建树，取代 CaseModuleListSerializer 逐节点递归 N+1
        fields = ("id", "name", "sort_order", "created_at", "updated_at", "repository_id", "parent_id")
        has_root_attr_filter = any(
            k in request.query_params for k in ("name", "name__icontains", "name__in", "id")
        )
        if repository_ids_raw:
            ids = [r.strip() for r in repository_ids_raw.split(",") if r.strip()]
            all_rows = list(
                self.get_queryset()
                .filter(repository_id__in=ids)
                .order_by("sort_order", "-created_at")
                .values(*fields)
            )
            root_rows = [row for row in all_rows if row["parent_id"] is None]
        elif not has_root_attr_filter:
            queryset = self.get_queryset()
            if repository_ids:
                queryset = queryset.filter(repository_id__in=repository_ids)
            else:
                queryset = queryset.filter(
                    readable_repository_q(request, slug, field="repository_id")
                )
            all_rows = list(queryset.order_by("sort_order", "-created_at").values(*fields))
            root_rows = [row for row in all_rows if row["parent_id"] is None]
        else:
            queryset = self.get_queryset().filter(parent=None)
            if not repository_ids:
                queryset = queryset.filter(
                    readable_repository_q(request, slug, field="repository_id")
                )
            root_rows = list(
                self.filter_queryset(queryset)
                .order_by("sort_order", "-created_at")
                .values(*fields)
            )
            repo_ids_needed = {row["repository_id"] for row in root_rows}
            all_rows = (
                list(
                    self.get_queryset()
                    .filter(repository_id__in=repo_ids_needed)
                    .order_by("sort_order", "-created_at")
                    .values(*fields)
                )
                if repo_ids_needed
                else []
            )

        children_by_parent = defaultdict(list)
        for row in all_rows:
            if row["parent_id"] is not None:
                children_by_parent[row["parent_id"]].append(row)

        dt_field = DateTimeField()

        def serialize_node(row):
            return {
                "id": str(row["id"]),
                "name": row["name"],
                "sort_order": row["sort_order"],
                "created_at": dt_field.to_representation(row["created_at"]) if row["created_at"] else None,
                "updated_at": dt_field.to_representation(row["updated_at"]) if row["updated_at"] else None,
                "children": [serialize_node(child) for child in children_by_parent.get(row["id"], ())],
                "repository": str(row["repository_id"]),
            }

        return Response(data=[serialize_node(row) for row in root_rows])

    def post(self, request, slug):
        error = case_scope_error(
            request,
            slug,
            keys=CASE_MODULE_MANAGE,
            template_keys=TEMPLATE_MANAGE,
            repository_ids=as_id_list(request.data.get("repository")),
            module_ids=as_id_list(request.data.get("parent")),
        )
        if error is not None:
            return error
        serializer = self.serializer_class(data=request.data)
        serializer.is_valid(raise_exception=True)
        repository = serializer.validated_data.get("repository")
        if repository is not None and repository.workspace.slug != slug:
            return Response(
                {"error": "Repository does not belong to this workspace"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            test_plan = serializer.save()
        except IntegrityError:
            return Response({"error": "同级模块名称已存在"}, status=status.HTTP_400_BAD_REQUEST)
        serializer = CaseModuleListSerializer(instance=test_plan)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def delete(self, request, slug):
        module_ids = as_id_list(request.query_params.get("id"))
        repository_ids = as_id_list(request.query_params.get("repository_id"))
        # 不带 id / repository_id 时过滤条件为空，会删掉全工作区的模块
        if not module_ids and not repository_ids:
            return Response(
                {"error": "id or repository_id is required"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        error = case_scope_error(
            request,
            slug,
            keys=CASE_MODULE_MANAGE,
            template_keys=TEMPLATE_MANAGE,
            repository_ids=repository_ids,
            module_ids=module_ids,
        )
        if error is not None:
            return error
        # get_queryset 已限本工作区
        targets = self.filter_queryset(self.get_queryset()).all()
        targets.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class LabelAPIView(BaseAPIView):
    model = CaseLabel
    queryset = CaseLabel.objects.all()
    serializer_class = CaseLabelListSerializer
    filterset_fields = {
        "name": ["exact", "icontains", "in"],
        "repository_id": ["exact"],
    }

    def get_queryset(self):
        # 锁定在 URL slug 对应的工作区内，杜绝跨工作区读改删
        return CaseLabel.objects.filter(repository__workspace__slug=self.workspace_slug)

    def get(self, request, slug):
        repository_ids = as_id_list(request.query_params.get("repository_id"))
        error = case_scope_error(
            request,
            slug,
            keys=CASE_VIEW,
            template_keys=TEMPLATE_READ,
            repository_ids=repository_ids,
            require_target=False,
        )
        if error is not None:
            return error
        queryset = self.get_queryset()
        if not repository_ids:
            # 没指定库：只列这个人能读的库里的标签
            queryset = queryset.filter(
                readable_repository_q(request, slug, field="repository_id")
            )
        labels = self.filter_queryset(queryset).all()
        serializer = self.serializer_class(instance=labels, many=True)
        return Response(data=serializer.data)

    def post(self, request, slug):
        name = request.data["name"]
        case_id = request.data.get("case_id")
        repository_id = request.data["repository_id"]
        error = case_scope_error(
            request,
            slug,
            keys=CASE_EDIT,
            template_keys=TEMPLATE_MANAGE,
            repository_ids=as_id_list(repository_id),
            case_ids=as_id_list(case_id),
        )
        if error is not None:
            return error
        get_object_or_404(
            TestCaseRepository, id=repository_id, workspace__slug=slug
        )
        label, _ = CaseLabel.objects.get_or_create(
            name=name, repository_id=repository_id
        )
        if case_id:
            case = TestCase.objects.get(
                id=case_id, repository__workspace__slug=slug
            )
            case.labels.add(label)
            case.save()
        serializer = self.serializer_class(instance=label)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def delete(self, request, slug):
        case_id = request.data.get("case_id")
        label_id = request.data["id"]
        error = case_scope_error(
            request,
            slug,
            keys=CASE_EDIT,
            template_keys=TEMPLATE_MANAGE,
            label_ids=as_id_list(label_id),
            case_ids=as_id_list(case_id),
        )
        if error is not None:
            return error
        label = get_object_or_404(self.get_queryset(), id=label_id)
        if case_id:
            case = TestCase.objects.get(
                id=case_id, repository__workspace__slug=slug
            )
            case.labels.remove(label)
            case.save()
        if not label.cases.exists():
            label.delete(soft=False)

        return Response(status=status.HTTP_204_NO_CONTENT)


class EnumDataAPIView(BaseAPIView):

    def get(self, request, slug):
        plan_state = dict(TestPlan.State.choices)
        case_state = dict(TestCase.State.choices)
        case_type = dict(TestCase.Type.choices)
        case_priority = dict(TestCase.Priority.choices)
        case_test_type = dict(TestCase.TestType.choices)
        plan_case_result = dict(PlanCase.Result.choices)
        plan_case_review_status = dict(PlanCase.ReviewStatus.choices)
        plan_review_approval_type = dict(ReviewApprovalType.choices)
        return Response(
            dict(
                plan_state=plan_state,
                case_state=case_state,
                case_type=case_type,
                case_priority=case_priority,
                case_test_type=case_test_type,
                plan_case_result=plan_case_result,
                plan_case_review_status=plan_case_review_status,
                plan_review_approval_type=plan_review_approval_type,
            )
        )


# 新增：测试用例附件 V2 端点，复用 Issue 附件逻辑
class CaseAttachmentV2Endpoint(BaseAPIView):
    """用例附件下载端点。

    ⚠️ 本类只有 GET（带 pk 的下载分支）有 URL 注册（urls/qa.py 的
    ``workspaces/<slug>/cases/<case_id>/attachments/<pk>/``）。
    post/patch/delete 以及 GET 的 pk=None 列表分支均无路由、前端也未调用，
    属遗留死代码，仅作三段式上传的参考实现保留。真实上传链路走
    /api/assets/v2 的 workspace/project 端点（见 views/asset/v2.py）。
    """

    serializer_class = CaseAttachmentSerializer
    model = FileAsset

    @allow_project_member
    def post(self, request, slug, project_id, case_id):
        name = request.data.get("name")
        type = request.data.get("type") or "application/octet-stream"
        size = int(request.data.get("size", settings.FILE_SIZE_LIMIT))

        # 注：测试用例附件不再限制 MIME 类型。

        workspace = Workspace.objects.get(slug=slug)
        size_limit = min(size, settings.FILE_SIZE_LIMIT)

        asset = FileAsset.objects.create(
            attributes={"name": name, "type": type, "size": size_limit},
            size=size_limit,
            workspace_id=workspace.id,
            created_by=request.user,
            case_id=case_id,
            project_id=project_id,
            entity_type=FileAsset.EntityTypeContext.CASE_ATTACHMENT,
        )

        presigned_url = presigned_post_for_asset(
            request=request, asset=asset, file_type=type, file_size=size_limit
        )

        return Response(
            {
                "upload_data": presigned_url,
                "asset_id": str(asset.id),
                "attachment": CaseAttachmentSerializer(asset).data,
                "asset_url": asset.asset_url,
            },
            status=status.HTTP_200_OK,
        )

    @allow_creator_or(PermissionKey.PROJECT_TEST_CASE_EDIT, model=FileAsset)
    def delete(self, request, slug, project_id, case_id, pk):
        case_attachment = FileAsset.objects.get(
            pk=pk, workspace__slug=slug, project_id=project_id
        )
        case_attachment.is_deleted = True
        case_attachment.deleted_at = timezone.now()
        case_attachment.save()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def get(self, request, slug, case_id, pk=None):
        error = case_scope_error(
            request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id]
        )
        if error is not None:
            return error
        if pk:
            # 附件必须挂在路径里的这个用例上
            asset = FileAsset.objects.get(id=pk, case_id=case_id, workspace__slug=slug)
            if not asset.is_uploaded:
                return Response(
                    {"error": "The asset is not uploaded.", "status": False},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if not can_download_asset(request, asset):
                return Response(
                    {"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN
                )

            storage = S3Storage(request=request)
            s3_resp = storage.s3_client.get_object(
                Bucket=storage.aws_storage_bucket_name, Key=asset.storage_key
            )
            body = s3_resp.get("Body")
            content_type = (
                s3_resp.get("ContentType")
                or asset.attributes.get("type")
                or "application/octet-stream"
            )
            resp = StreamingHttpResponse(body, content_type=content_type)
            filename = asset.attributes.get("name")
            if filename:
                resp["Content-Disposition"] = (
                    f"attachment; filename*=UTF-8''{quote(filename)}"
                )
            content_length = s3_resp.get("ContentLength")
            if content_length:
                resp["Content-Length"] = str(content_length)
            return resp

        case_attachments = FileAsset.objects.filter(
            case_id=case_id,
            entity_type=FileAsset.EntityTypeContext.CASE_ATTACHMENT,
            workspace__slug=slug,
            is_uploaded=True,
            is_deleted=False,
        )
        case_attachments = list(case_attachments)
        data = CaseAttachmentSerializer(case_attachments, many=True).data
        for item, asset in zip(data, case_attachments):
            item["can_download"] = can_download_asset(request, asset)
        return Response(data, status=status.HTTP_200_OK)

    @allow_project_member
    def patch(self, request, slug, project_id, case_id, pk):
        case_attachment = FileAsset.objects.get(
            pk=pk, workspace__slug=slug, project_id=project_id
        )
        # 首次标记为已上传
        if not case_attachment.is_uploaded:
            case_attachment.is_uploaded = True
            case_attachment.created_by = request.user

        if not case_attachment.storage_metadata:
            get_asset_object_metadata.delay(str(case_attachment.id))

        # 可选：更新 attributes（与 UserAssetsV2Endpoint 同步风格）
        case_attachment.attributes = request.data.get(
            "attributes", case_attachment.attributes
        )
        case_attachment.save(update_fields=["is_uploaded", "attributes"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class UserCaseModuleTreeAPIView(BaseAPIView):
    """
    返回当前用户所有工作区的完整用例库模块树，仅需一次请求。
    响应结构：
    [
      { id, slug, name, products: [
          { id, name,                              # id=null 表示"未关联产品"（模板库）
            repositories: [
              { id, name,
                modules: [ { id, name, sort_order, repository, children: [...] } ]
              }
            ]
          }
        ]
      }
    ]
    """

    def get(self, request):
        # 1. 获取用户所在的所有工作区 ID
        memberships = list(
            WorkspaceMember.objects.filter(
                member=request.user,
                is_active=True,
                deleted_at__isnull=True,
            ).values_list("workspace_id", "workspace__slug")
        )
        workspace_ids = [workspace_id for workspace_id, _ in memberships]
        if not workspace_ids:
            return Response([])

        # 每个工作区只留下这个人能读的用例库（产品可见 + 用例查看；模板库查模板 key）
        readable_q = Q(pk__in=[])
        for _, workspace_slug in memberships:
            readable_q |= readable_repository_q(request, workspace_slug, field="id")

        # 2. 获取这些工作区下所有用例库（含 workspace、product 关联，用于分组）
        repository_queryset = TestCaseRepository.objects.filter(
            readable_q,
            workspace_id__in=workspace_ids,
            deleted_at__isnull=True,
        )
        # 与 RepositoryAPIView 口径一致：未显式查询 is_template 时默认排除模板库
        is_template_raw = request.query_params.get("is_template")
        if is_template_raw is None:
            repository_queryset = repository_queryset.filter(is_template=False)
        else:
            repository_queryset = repository_queryset.filter(
                is_template=str(is_template_raw).lower() in ("true", "1")
            )
        repositories = list(
            repository_queryset
            .select_related("workspace", "product")
            .order_by("workspace_id", "product_id", "-created_at")
        )
        if not repositories:
            return Response([])

        repo_ids = [str(r.id) for r in repositories]

        # 3. 一次性拉取所有层级的模块（flat），避免 N+1
        all_modules = list(
            CaseModule.objects.filter(
                repository_id__in=repo_ids,
                deleted_at__isnull=True,
            ).order_by("sort_order", "-created_at")
        )

        # 4. 在 Python 侧构建父子关系（O(n)）
        children_map: dict = defaultdict(list)
        repo_roots_map: dict = defaultdict(list)
        for m in all_modules:
            if m.parent_id:
                children_map[str(m.parent_id)].append(m)
            else:
                repo_roots_map[str(m.repository_id)].append(m)

        def _build_node(module) -> dict:
            return {
                "id": str(module.id),
                "name": module.name,
                "sort_order": module.sort_order,
                "repository": str(module.repository_id),
                "children": [
                    _build_node(c) for c in children_map.get(str(module.id), [])
                ],
            }

        # 5. 按工作区 → 产品 → 用例库 三层分组
        # workspace_map[ws_id] = { ..., _product_map: { key: { id, name, repos: [] } } }
        workspace_map: dict = {}
        for repo in repositories:
            ws = repo.workspace
            ws_id = str(ws.id)
            if ws_id not in workspace_map:
                workspace_map[ws_id] = {
                    "id": ws_id,
                    "slug": ws.slug,
                    "name": ws.name,
                    "_product_map": {},
                }

            product = repo.product
            product_key = str(product.id) if product else "__no_product__"
            product_map = workspace_map[ws_id]["_product_map"]
            if product_key not in product_map:
                product_map[product_key] = {
                    "id": str(product.id) if product else None,
                    "name": product.name if product else "未关联产品",
                    "short_name": product.short_name if product else None,
                    "repositories": [],
                }
            product_map[product_key]["repositories"].append(
                {
                    "id": str(repo.id),
                    "name": repo.name,
                    "modules": [
                        _build_node(m) for m in repo_roots_map.get(str(repo.id), [])
                    ],
                }
            )

        # 6. 整理最终结构（去掉内部 _product_map 辅助键）
        result = []
        for ws_data in workspace_map.values():
            products = list(ws_data.pop("_product_map").values())
            result.append({**ws_data, "products": products})

        return Response(result)
