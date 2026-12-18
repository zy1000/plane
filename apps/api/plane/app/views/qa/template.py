import json

from django.db import transaction
from django.db.models import CharField, Prefetch, Q, UUIDField, Value
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import status
from rest_framework.filters import SearchFilter
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission, allow_workspace_member
from plane.app.serializers.qa import CaseCreateUpdateSerializer, CaseListSerializer, CaseTableLiteSerializer
from plane.app.views import BaseAPIView
from plane.app.views.qa.case import (
    build_source_module_path_resolver,
    enqueue_case_asset_copy,
    get_or_create_case_module,
    sync_case_labels_by_name,
)
from plane.app.views.qa.case_import_target import default_module_for
from plane.app.views.qa.case_scope import CASE_IMPORT, TEMPLATE_MANAGE, case_scope_error
from plane.app.views.qa.plan import NumericSuffixCodeOrderingFilter
from plane.app.views.qa.template_permissions import FORBIDDEN_MESSAGE, can_read_case_templates
from plane.app.views.qa.utils import build_case_activity_snapshot, build_module_filter_q
from plane.bgtasks.test_case_activities_task import test_case_activity
from plane.db.models import CaseReviewThrough, PlanCase, TestCase, TestCaseRepository, TestCaseVersion
from plane.utils.paginator import CustomPaginator
from plane.utils.product_category import TEMPLATE_MISMATCH_CODE, libraries_template_mismatch
from plane.utils.response import list_response


class TemplateCaseAPIView(BaseAPIView):
    """模板用例 CRUD：workspace 级，只作用于 is_template=True 的模板库。

    项目侧用例主 CRUD（CaseAPIView）挂项目级 URL 与 QA 细粒度权限，
    模板库不挂项目走不通，故独立一个 workspace 级入口；
    序列化、过滤、排序配置复用项目侧，权限走 workspace.case_template.*。
    """

    model = TestCase
    pagination_class = CustomPaginator
    serializer_class = CaseListSerializer
    filter_backends = (
        DjangoFilterBackend,
        SearchFilter,
        NumericSuffixCodeOrderingFilter,
    )
    search_fields = ["name", "code"]
    # 与 CaseAPIView 一致，去掉执行语境的 plan_cases__plan__id
    filterset_fields = {
        "name": ["exact", "icontains", "in"],
        "code": ["exact", "icontains", "in"],
        "labels__name": ["exact", "icontains"],
        "repository_id": ["exact"],
        "type": ["exact", "in"],
        "priority": ["exact", "in"],
        "assignee": ["exact", "in"],
        "id": ["exact", "in"],
    }
    ordering_fields = ["updated_at", "created_at", "code", "priority"]

    def get_queryset(self, *, is_lite=False, only_ids=False):
        qs = TestCase.objects.filter(
            repository__workspace__slug=self.workspace_slug,
            repository__is_template=True,
        )
        if only_ids:
            return qs
        qs = qs.select_related("repository", "module", "assignee", "assignee__avatar_asset")
        if is_lite:
            return qs.defer(
                "precondition", "steps", "text_description", "text_result", "remark"
            ).prefetch_related(
                "labels",
                Prefetch(
                    "versions",
                    queryset=TestCaseVersion.objects.only("id", "case", "version", "updated_at"),
                ),
            )
        return qs.prefetch_related(
            "labels",
            "issues",
            Prefetch(
                "versions",
                queryset=TestCaseVersion.objects.only("id", "case", "version", "updated_at"),
            ),
        )

    def _get_template_repository(self, slug, repository_id):
        return get_object_or_404(
            TestCaseRepository,
            id=repository_id,
            workspace__slug=slug,
            is_template=True,
        )

    @allow_workspace_member
    def get(self, request, slug):
        if not can_read_case_templates(request.user, slug):
            return Response({"error": FORBIDDEN_MESSAGE}, status=status.HTTP_403_FORBIDDEN)
        repository_id = request.query_params.get("repository_id")
        if not repository_id:
            return Response(
                {"error": "repository_id is required"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        only_ids = request.query_params.get("only_ids") == "true"
        is_lite = request.query_params.get("fields") == "lite"
        queryset = self.get_queryset(is_lite=is_lite, only_ids=only_ids)
        # 按模块过滤时递归包含所有子模块，与模块树计数口径一致；"none" = 未归类。
        # module_id 是树上选中的节点，module_ids 是筛选器里选的模块，两者取交集
        for param in ("module_id", "module_ids"):
            module_q = build_module_filter_q(request.query_params.get(param))
            if module_q is not None:
                queryset = queryset.filter(module_q)

        if not only_ids:
            # 模板用例没有评审/执行语境，注解常量短路 serializer 的逐行评审与执行回查
            queryset = queryset.annotate(
                _latest_execution_result=Value(
                    PlanCase.Result.NOT_START, output_field=CharField()
                ),
                _latest_execution_plan_id=Value(None, output_field=UUIDField()),
                _latest_execution_project_id=Value(None, output_field=UUIDField()),
                _review_result=Value(
                    CaseReviewThrough.Result.NOT_START, output_field=CharField()
                ),
            )

        cases = self.filter_queryset(queryset)
        # 「选择全部 N 条」：按当前模块与筛选返回全部 id，不分页
        if only_ids:
            ids = list(dict.fromkeys(str(i) for i in cases.values_list("id", flat=True)))
            return list_response(data=ids, count=len(ids))
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(cases, request)
        serializer_cls = CaseTableLiteSerializer if is_lite else self.serializer_class
        serializer = serializer_cls(instance=paginated_queryset, many=True)
        return list_response(data=serializer.data, count=paginator.page.paginator.count)

    @allow_fine_permission(PermissionKey.WORKSPACE_CASE_TEMPLATE_MANAGE, level="WORKSPACE")
    def post(self, request, slug):
        self._get_template_repository(slug, request.data.get("repository"))
        serializer = CaseCreateUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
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

    @allow_fine_permission(PermissionKey.WORKSPACE_CASE_TEMPLATE_MANAGE, level="WORKSPACE")
    def put(self, request, slug):
        case_id = request.data.pop("id")
        case = get_object_or_404(self.get_queryset(), id=case_id)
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

    @allow_fine_permission(PermissionKey.WORKSPACE_CASE_TEMPLATE_MANAGE, level="WORKSPACE")
    def delete(self, request, slug):
        # 防呆：必须显式指定要删的用例，避免无参请求清空全工作区模板用例
        if not request.query_params.get("id__in"):
            return Response(
                {"error": "id__in is required"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        cases = self.filter_queryset(self.get_queryset())
        # 与项目侧一致：物理删除，且不入队活动（外键级联会让活动行无法存活，
        # 入队还会与级联赛跑导致 IntegrityError，见 CaseAPIView.delete）
        cases.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TemplateCaseIdsAPIView(BaseAPIView):
    """模板用例 id 清单：返回某模板库（可按模块子树收窄）下全部用例的 {id, module_id}。

    供「从模板导入」弹窗的树勾选一次性拉全量用（module_id 用于前端半选归属统计），
    故不分页（绕开 CustomPaginator 的 max_page_size=100）。
    """

    model = TestCase

    @allow_workspace_member
    def get(self, request, slug):
        if not can_read_case_templates(request.user, slug):
            return Response({"error": FORBIDDEN_MESSAGE}, status=status.HTTP_403_FORBIDDEN)
        repository_id = request.query_params.get("repository_id")
        if not repository_id:
            return Response(
                {"error": "repository_id is required"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        get_object_or_404(
            TestCaseRepository,
            id=repository_id,
            workspace__slug=slug,
            is_template=True,
        )

        queryset = TestCase.objects.filter(
            repository_id=repository_id,
            repository__workspace__slug=slug,
            repository__is_template=True,
        )
        module_q = build_module_filter_q(request.query_params.get("module_id"))
        if module_q is not None:
            queryset = queryset.filter(module_q)

        data = list(queryset.values("id", "module_id"))
        return list_response(data=data, count=len(data))


class TemplateCaseImportAPIView(BaseAPIView):
    """从模板导入：把模板用例复制进目标库，落入指定 module_id（可选带入完整源目录结构）。

    - 源用例必须属于本工作区的模板库；目标库属于本工作区（通常是产品下的用例库）。
    - 导入到产品下的用例库时，只能从产品模板与该产品相同的模板库导入（2026-12-03 起）。
    - module_id 为空时落入未归类；module_id 非空且 include_submodules=True 时，将源模板库的
      完整模块路径挂载到目标模块下（已有同名子模块直接复用，缺失则自动创建；源用例无模块时直入目标模块）；
      include_submodules=False 时全部平铺落到 module_id。
    - 复制语义与 copy_case / 模块复制一致：code 重新生成、标签按名同步、
      维护人改为当前用户、不复制评审/执行记录、不建版本不入活动流；
      附件与富文本图片由 copy_case_assets 任务异步跟随（on_commit 派发）。
    """

    model = TestCase

    @allow_workspace_member
    def post(self, request, slug):
        cases_id = request.data.get("cases_id") or []
        target_repository_id = request.data.get("repository_id")
        include_submodules = bool(request.data.get("include_submodules", False))

        if not target_repository_id:
            return Response(
                {"error": "repository_id is required"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not isinstance(cases_id, list) or len(cases_id) == 0:
            return Response(
                {"error": "cases_id must be a non-empty list"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # 目标只能是产品用例库或模板库（还没迁到产品的旧库不再接收新用例）
        target_repository = get_object_or_404(
            TestCaseRepository.objects.filter(Q(product__isnull=False) | Q(is_template=True)),
            id=target_repository_id,
            workspace__slug=slug,
        )
        # 写入目标库：产品库要导入用例权限，模板库要模板维护权限（源模板库的读权限由装饰器查）
        error = case_scope_error(
            request,
            slug,
            keys=CASE_IMPORT,
            template_keys=TEMPLATE_MANAGE,
            repository_ids=[target_repository.id],
        )
        if error is not None:
            return error
        default_module, module_error = default_module_for(target_repository, request.data.get("module_id"))
        if module_error:
            return Response({"error": module_error}, status=status.HTTP_400_BAD_REQUEST)

        source_cases = list(
            TestCase.objects.filter(
                id__in=cases_id,
                repository__workspace__slug=slug,
                repository__is_template=True,
            )
            .select_related("repository")
            .prefetch_related("labels", "issues")
        )
        found_ids = {str(c.id) for c in source_cases}
        missing_ids = [str(i) for i in cases_id if str(i) not in found_ids]
        if missing_ids:
            return Response(
                {"error": f"TestCase not found: {','.join(missing_ids)}"},
                status=status.HTTP_404_NOT_FOUND,
            )

        # 导入到产品下的用例库：源模板库的产品模板必须与该产品相同
        if target_repository.product_id:
            for category_id in {c.repository.product_category_id for c in source_cases}:
                mismatch = libraries_template_mismatch(target_repository.product, category_id)
                if mismatch is not None:
                    return Response(
                        {"error": mismatch, "code": TEMPLATE_MISMATCH_CODE},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        created_ids = []
        copied_pairs = []

        source_path_of = (
            build_source_module_path_resolver({c.repository_id for c in source_cases})
            if include_submodules and default_module is not None
            else None
        )
        submodule_cache = {(): default_module}

        def resolve_target_module(source_case):
            if source_path_of is None or default_module is None:
                return default_module
            sub_path = tuple(source_path_of(source_case.module_id))
            if sub_path in submodule_cache:
                return submodule_cache[sub_path]
            parent = default_module
            for idx, seg_name in enumerate(sub_path, start=1):
                prefix = sub_path[:idx]
                if prefix in submodule_cache:
                    parent = submodule_cache[prefix]
                else:
                    parent = get_or_create_case_module(
                        target_repository.id,
                        seg_name,
                        parent,
                        repository=target_repository,
                    )
                    submodule_cache[prefix] = parent
            return parent

        with transaction.atomic():
            for source_case in source_cases:
                target_module = resolve_target_module(source_case)
                base_fields = dict(
                    name=source_case.name,
                    precondition=source_case.precondition,
                    steps=source_case.steps,
                    mode=source_case.mode,
                    text_description=source_case.text_description,
                    text_result=source_case.text_result,
                    remark=source_case.remark,
                    state=getattr(source_case, "state", None),
                    type=source_case.type,
                    priority=source_case.priority,
                    test_type=getattr(source_case, "test_type", None),
                    repository_id=target_repository.id,
                    module_id=target_module.id if target_module else None,
                    assignee_id=getattr(request.user, "id", None),
                )
                base_fields = {k: v for k, v in base_fields.items() if v is not None}

                new_case = TestCase.objects.create(code="", **base_fields)
                sync_case_labels_by_name(source_case, new_case, target_repository.id)
                new_case.issues.set(list(source_case.issues.all()))

                created_ids.append(str(new_case.id))
                copied_pairs.append((str(source_case.id), str(new_case.id)))

            # on_commit 保证 worker 读到的是已提交的新用例行
            transaction.on_commit(
                lambda: enqueue_case_asset_copy(list(copied_pairs), str(request.user.id))
            )

        return list_response(data=created_ids, count=len(created_ids))
