from pathlib import Path

from collections import defaultdict
import csv
import io
import json
from urllib.parse import quote

from django.core.files.uploadedfile import InMemoryUploadedFile
from django.http import FileResponse
from django.db.models import Count, Prefetch, Q
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework import status
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.db.utils import IntegrityError
from django.core.exceptions import ValidationError
from django.utils import timezone

from plane.app.permissions import (
    allow_fine_permission,
    allow_workspace_member,
    is_workspace_member,
    PermissionKey,
)
from plane.app.views.qa.case_scope import (
    CASE_CREATE,
    CASE_EDIT,
    CASE_EXPORT,
    CASE_IMPORT,
    CASE_VIEW,
    TEMPLATE_MANAGE,
    TEMPLATE_READ,
    as_id_list,
    case_scope_error,
    issue_scope_error,
    plan_scope_error,
    product_scope_error,
    project_scope_error,
    review_scope_error,
)
from plane.app.serializers.qa import CaseAttachmentSerializer, IssueListSerializer, CaseIssueSerializer, \
    TestCaseCommentSerializer, TestCaseActivitySerializer, PlanCaseRecordSerializer, CaseListSerializer, \
    CaseLabelListSerializer, IssueUnselectSerializer, ReviewCaseRecordsSerializer, ProjectCaseListSerializer, \
    ProjectCasePoolSerializer
from plane.app.serializers.qa.case import CaseExecuteRecordSerializer
from plane.app.views import ActionOnlyViewSet, BaseAPIView, BaseViewSet
from plane.app.views.qa.utils import UNASSIGNED_MODULE_ID, build_module_filter_q, expand_module_subtree_ids
from plane.app.views.qa.case_import_target import CaseImportTargetResolver, default_module_for, repository_label
from plane.utils.import_export import parser_case_file
from plane.db.models import TestCase, FileAsset, TestCaseComment, TestCaseActivity, PlanCase, Issue, CaseModule, \
    CaseLabel, CaseReview, CaseReviewThrough, CaseReviewRecord, TestCaseRepository, TestPlan, TestCaseVersion, \
    PlanCaseRecord, PlanCaseReviewRecord, ProductProject
from plane.bgtasks.copy_case_assets_task import copy_case_assets
from plane.bgtasks.test_case_activities_task import test_case_activity
from plane.utils.exception_logger import log_exception
from plane.utils.paginator import CustomPaginator
from plane.utils.product_category import (
    CaseModuleRootLocked,
    case_locked_root_names,
    case_repository_template,
    case_root_lock_message,
    case_root_missing_message,
)
from plane.utils.qa import project_case_repository_ids
from plane.utils.response import list_response


def sync_case_labels_by_name(source_case, new_case, target_repository_id):
    """把源用例的标签按名称同步到目标库：已有同名标签复用，缺失则在目标库新建。

    供 copy_case / 模块复制 / 从模板导入三处复制路径共用。
    """
    label_names = list(source_case.labels.values_list("name", flat=True))
    if not label_names:
        return
    existing = CaseLabel.objects.filter(
        repository_id=target_repository_id, name__in=label_names, deleted_at__isnull=True
    )
    existing_by_name = {lb.name: lb for lb in existing}
    labels = list(existing_by_name.values())
    for name in label_names:
        if name not in existing_by_name:
            labels.append(CaseLabel.objects.create(repository_id=target_repository_id, name=name))
    new_case.labels.set(labels)


def get_or_create_case_module(repository_id, name, parent, repository=None):
    lookup = {
        "repository_id": repository_id,
        "name": name,
        "parent": parent,
        "deleted_at__isnull": True,
    }
    if parent is None:
        # 受产品模板控制的用例库（所属产品设置了产品模板）：第一层只能命中已有的一级模块，
        # 不能新建（导入 / 复制共用这道关）
        if repository is None:
            repository = (
                TestCaseRepository.objects.select_related("product__product_template")
                .filter(pk=repository_id)
                .first()
            )
        if case_repository_template(repository) is not None:
            module = CaseModule.objects.filter(**lookup).order_by("created_at", "id").first()
            if module is None:
                raise CaseModuleRootLocked(case_root_missing_message(repository, name))
            return module
    try:
        module, _ = CaseModule.objects.get_or_create(**lookup)
        return module
    except CaseModule.MultipleObjectsReturned:
        return CaseModule.objects.filter(**lookup).order_by("created_at", "id").first()


def build_source_module_path_resolver(source_repo_ids):
    """返回 module_id -> 源模块名称路径（自顶向下元组）的解析函数。

    源模块 parent 链一次性载入内存，免逐级查库；模块为 None / 已软删 / 查不到视为无模块（空元组）。
    供 copy_case（复制到用例库）/ 从模板导入共用。
    """
    module_map = {
        str(m["id"]): (m["name"], str(m["parent_id"]) if m["parent_id"] else None)
        for m in CaseModule.objects.filter(repository_id__in=source_repo_ids).values("id", "name", "parent_id")
    }
    path_memo: dict = {}

    def source_module_path(module_id):
        if module_id is None:
            return ()
        key = str(module_id)
        if key in path_memo:
            return path_memo[key]
        names = []
        visited = set()
        current = key
        while current is not None and current in module_map and current not in visited:
            visited.add(current)
            name, parent = module_map[current]
            names.append(name)
            current = parent
        path = tuple(reversed(names)) if key in module_map else ()
        path_memo[key] = path
        return path

    return source_module_path


def build_target_module_resolver(target_repository_id):
    """返回 名称路径元组 -> 目标库 CaseModule 的解析函数，逐级 get_or_create 同名模块链。

    每级前缀都缓存（A/B 与 A/C 共享 A）；空元组返回 None（落库根）。会写库，需在 transaction.atomic() 内调用。
    """
    target_module_cache: dict = {(): None}

    def resolve_target_module(path):
        if path in target_module_cache:
            return target_module_cache[path]
        parent = resolve_target_module(path[:-1])
        module = get_or_create_case_module(str(target_repository_id), path[-1], parent)
        target_module_cache[path] = module
        return module

    return resolve_target_module


def enqueue_case_asset_copy(pairs, actor_id):
    """按 (源用例 id, 新用例 id) 派发附件与富文本图片的异步复制；broker 不可用时降级为“复制成功但资产不跟随”。"""
    try:
        for src_id, new_id in pairs:
            copy_case_assets.delay(src_id, new_id, actor_id)
    except Exception as e:
        log_exception(e)


def copy_cases_to_module(
    source_cases, target_module, target_repository_id, copied_pairs, *, assignee_id=None, keep_assignee=False
):
    """把一批源用例逐条复制到目标库的 target_module 下（None = 库根）。

    复制语义与 copy_case / 从模板导入一致：code 重新生成、标签按名同步、关联工作项照搬，
    不带评审 / 执行 / 版本 / 活动流。维护人默认改为 assignee_id；keep_assignee=True 时保留源用例维护人
    （存量数据迁移用）。附件与富文本图片由调用方在事务提交后按 copied_pairs 派发复制。
    """
    for sc in source_cases:
        new_case = TestCase.objects.create(
            code="",
            name=sc.name,
            precondition=sc.precondition,
            steps=sc.steps,
            mode=sc.mode,
            text_description=sc.text_description,
            text_result=sc.text_result,
            remark=sc.remark,
            type=sc.type,
            test_type=sc.test_type,
            priority=sc.priority,
            repository_id=target_repository_id,
            module=target_module,
            assignee_id=sc.assignee_id if keep_assignee else assignee_id,
        )
        sync_case_labels_by_name(sc, new_case, target_repository_id)
        new_case.issues.set(list(sc.issues.all()))
        copied_pairs.append((str(sc.id), str(new_case.id)))


def copy_module_subtree(
    source_module, target_parent, target_repository_id, copied_pairs, *, assignee_id=None, keep_assignee=False
):
    """把 source_module 整棵子树（模块 + 用例）复制到目标库的 target_parent 下（None = 根级），返回新建的根模块。

    不检查目标同级重名，由调用方保证；会写库，需在 transaction.atomic() 内调用。
    供模块复制接口 / 项目用例库迁移模板库命令共用。
    """
    new_module = CaseModule.objects.create(
        name=source_module.name,
        sort_order=source_module.sort_order,
        repository_id=target_repository_id,
        parent=target_parent,
    )
    source_cases = (
        TestCase.objects.filter(module=source_module, deleted_at__isnull=True)
        .prefetch_related("labels", "issues")
    )
    copy_cases_to_module(
        source_cases, new_module, target_repository_id, copied_pairs,
        assignee_id=assignee_id, keep_assignee=keep_assignee,
    )
    for child in source_module.children.filter(deleted_at__isnull=True).order_by("sort_order"):
        copy_module_subtree(
            child, new_module, target_repository_id, copied_pairs,
            assignee_id=assignee_id, keep_assignee=keep_assignee,
        )
    return new_module


def build_unassigned_children(repo_id, count, with_count=True):
    """计划 / 评审用例树里用例库下的「未归类」节点（用例 module 为空），排在「全部模块」之前；没有则不出。
    用例库下一个模块都没有时也出（同前端 prependUnassignedNode：有未归类数据就显示）。

    评审用例树的模块节点本来不带计数，with_count=False 时同样不带，免得只有这一行有数字。
    """
    if not count:
        return []
    node = {
        "id": f"{repo_id}:{UNASSIGNED_MODULE_ID}",
        "name": "未归类",
        "kind": "repository_unassigned",
        "repository_id": repo_id,
        "children": [],
    }
    if with_count:
        node["count"] = int(count)
    return [node]


class CaseAssetAPIView(BaseAPIView):
    model = FileAsset
    queryset = FileAsset.objects.all()
    serializer_class = CaseAttachmentSerializer

    def get(self, request, slug, case_id: str):
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id])
        if error is not None:
            return error
        # 锁 workspace + entity_type，排除软删；模板用例（无 project）同样适用
        case = self.queryset.filter(
            case_id=case_id,
            workspace__slug=slug,
            entity_type=FileAsset.EntityTypeContext.CASE_ATTACHMENT,
            is_uploaded=True,
            is_deleted=False,
        )
        serializer = self.serializer_class(instance=case, many=True)
        return Response(data=serializer.data)


class CaseIssueWithType(BaseAPIView):
    model = TestCase
    queryset = TestCase.objects.all()
    filterset_fields = {
        'issues__type__name': ['exact', 'icontains', 'in'],
        'id': ['exact'],
    }
    serializer_class = CaseIssueSerializer

    def get(self, request, slug):
        case_id = request.query_params.get('id')
        if not case_id:
            return Response({"error": "id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id])
        if error is not None:
            return error
        cases = self.filter_queryset(self.queryset.filter(repository__workspace__slug=slug)).distinct()
        serializer = self.serializer_class(instance=cases, many=True)
        return Response(data=serializer.data)


class CaseLabelAPIView(BaseAPIView):
    model = CaseLabel
    queryset = CaseLabel.objects.all()
    serializer_class = CaseLabelListSerializer
    filterset_fields = {
        'name': ['exact', 'icontains'],
        'repository_id': ['exact'],
        'id': ['exact']
    }

    def get(self, request, slug):
        repository_ids = as_id_list(request.query_params.get('repository_id'))
        label_ids = as_id_list(request.query_params.get('id'))
        error = case_scope_error(
            request,
            slug,
            keys=CASE_VIEW,
            template_keys=TEMPLATE_READ,
            repository_ids=repository_ids,
            label_ids=label_ids,
        )
        if error is not None:
            return error
        queryset = self.queryset.filter(repository__workspace__slug=slug)
        serializer = self.serializer_class(instance=self.filter_queryset(queryset), many=True)
        return Response(data=serializer.data)

    def post(self, request, slug):
        name = request.data['name']
        case_id = request.data['case_id']
        error = case_scope_error(
            request, slug, keys=CASE_EDIT, template_keys=TEMPLATE_MANAGE, case_ids=as_id_list(case_id)
        )
        if error is not None:
            return error

        case = get_object_or_404(TestCase, id=case_id, repository__workspace__slug=slug)
        label, _ = CaseLabel.objects.get_or_create(name=name, repository=case.repository)
        case.labels.add(label)
        case.save()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def delete(self, request, slug):
        repository_ids = as_id_list(request.query_params.get('repository_id'))
        label_ids = as_id_list(request.query_params.get('id'))
        error = case_scope_error(
            request,
            slug,
            keys=CASE_EDIT,
            template_keys=TEMPLATE_MANAGE,
            repository_ids=repository_ids,
            label_ids=label_ids,
        )
        if error is not None:
            return error
        queryset = self.queryset.filter(repository__workspace__slug=slug)
        self.filter_queryset(queryset).delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TestCaseCommentAPIView(BaseAPIView):
    model = TestCaseComment
    queryset = TestCaseComment.objects.all()
    serializer_class = TestCaseCommentSerializer
    pagination_class = CustomPaginator
    filterset_fields = {
        'case_id': ['exact'],
    }

    def get(self, request, slug):
        case_id = request.GET.get('case_id')
        max_depth = min(int(request.GET.get('max_depth', 5)), 5)
        if not case_id:
            return Response({"error": "case_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id])
        if error is not None:
            return error
        roots = self.queryset.filter(
            case_id=case_id, case__repository__workspace__slug=slug, parent__isnull=True
        ).order_by('created_at')
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(roots, request)
        serializer = TestCaseCommentSerializer(paginated_queryset, many=True,
                                               context={"current_depth": 1, "max_depth": max_depth})
        return list_response(data=serializer.data, count=roots.count())

    @transaction.atomic
    def post(self, request, slug):
        parent_id = request.data.get('parent')
        case_id = request.data.get('case') or request.data.get('case_id')
        comment_html = request.data.get('comment_html', '<p></p>')
        comment_json = request.data.get('comment_json', {})
        # 兼容旧纯文本字段
        content = request.data.get('content', '')
        if not case_id:
            return Response({"error": "case is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id])
        if error is not None:
            return error
        if not comment_html or comment_html.strip() in ('', '<p></p>'):
            if not content:
                return Response({"error": "comment_html is required"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            case = TestCase.objects.get(id=case_id, repository__workspace__slug=slug)
        except TestCase.DoesNotExist:
            return Response({"error": "TestCase not found"}, status=status.HTTP_404_NOT_FOUND)
        parent = None
        if parent_id:
            parent = self.queryset.filter(id=parent_id, case_id=case_id).first()
        comment = self.queryset.create(
            comment_html=comment_html,
            comment_json=comment_json,
            content=content,
            creator=request.user,
            case=case,
            parent=parent,
        )
        # 触发活动记录
        test_case_activity.delay(
            type="case_comment.activity.created",
            requested_data=json.dumps({"id": str(comment.id), "comment_html": comment_html}),
            current_instance=None,
            case_id=str(case_id),
            actor_id=str(request.user.id),
            epoch=int(timezone.now().timestamp()),
        )
        serializer = self.serializer_class(comment, context={"current_depth": 1})
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def put(self, request, slug, id):
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, comment_ids=[id])
        if error is not None:
            return error
        comment = self.queryset.filter(
            id=id, creator=request.user, case__repository__workspace__slug=slug
        ).first()
        if not comment:
            return Response({"error": "Comment not found or no permission"}, status=status.HTTP_404_NOT_FOUND)
        content = request.data.get('content')
        if content is None or str(content).strip() == "":
            return Response({"error": "content is required"}, status=status.HTTP_400_BAD_REQUEST)
        comment.content = content
        comment.save()
        serializer = self.serializer_class(comment, context={"current_depth": 1})
        return Response(serializer.data, status=status.HTTP_200_OK)

    @transaction.atomic
    def delete(self, request, slug, id):
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, comment_ids=[id])
        if error is not None:
            return error
        comment = self.queryset.filter(
            id=id, creator=request.user, case__repository__workspace__slug=slug
        ).first()
        if not comment:
            return Response({"error": "Comment not found or no permission"}, status=status.HTTP_404_NOT_FOUND)

        current_snapshot = json.dumps({"id": str(comment.id), "comment_html": comment.comment_html})
        case_id = str(comment.case_id)

        def delete_subtree(node_id):
            children = TestCaseComment.objects.filter(parent_id=node_id)
            for c in children:
                delete_subtree(c.id)
            TestCaseComment.objects.filter(id=node_id).delete(soft=False)

        delete_subtree(comment.id)

        test_case_activity.delay(
            type="case_comment.activity.deleted",
            requested_data=None,
            current_instance=current_snapshot,
            case_id=case_id,
            actor_id=str(request.user.id),
            epoch=int(timezone.now().timestamp()),
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class TestCaseActivityAPIView(BaseAPIView):
    """用例活动记录列表，按 case_id 过滤，支持 created_at__gt 增量拉取。"""

    def get(self, request, slug, case_id):
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id])
        if error is not None:
            return error
        created_at__gt = request.query_params.get("created_at__gt")
        qs = (
            TestCaseActivity.objects.filter(case_id=case_id, case__repository__workspace__slug=slug)
            .select_related("actor")
            .order_by("created_at")
        )
        if created_at__gt:
            qs = qs.filter(created_at__gt=created_at__gt)
        serializer = TestCaseActivitySerializer(qs, many=True)
        return list_response(data=serializer.data, count=qs.count())


def scoped_case_repositories(request, slug):
    """选用例接口的候选库。

    传 product_id = 该产品的用例库（产品页建评审时选用例）；传 project_id = 项目用例池
    （项目已关联产品的库，工时挂用例等用）。都没传返回 None。
    """
    queryset = TestCaseRepository.objects.filter(
        workspace__slug=slug, is_template=False, deleted_at__isnull=True
    )
    if product_id := request.query_params.get('product_id'):
        return queryset.filter(product_id=product_id)
    if project_id := request.query_params.get('project_id'):
        return queryset.filter(id__in=project_case_repository_ids(project_id))
    return None


#: 项目用例池（工时挂用例等）：测试计划 / 用例 / 工作项任一查看权即可
PROJECT_CASE_POOL_KEYS = (
    PermissionKey.PROJECT_TEST_PLAN_VIEW,
    PermissionKey.PROJECT_TEST_CASE_VIEW,
    PermissionKey.PROJECT_ISSUE_VIEW,
)


def scoped_case_repositories_error(request, slug):
    """scoped_case_repositories 的鉴权，取值顺序同它：product_id 查产品上的用例查看权，
    project_id 查项目用例池；都没传 400。放行返回 None。"""
    if product_id := request.query_params.get('product_id'):
        return product_scope_error(request, slug, [product_id], keys=CASE_VIEW)
    if project_id := request.query_params.get('project_id'):
        return project_scope_error(request, slug, [project_id], keys=PROJECT_CASE_POOL_KEYS)
    return Response({"error": "product_id or project_id is required"}, status=status.HTTP_400_BAD_REQUEST)


class CaseAPI(ActionOnlyViewSet):
    pagination_class = CustomPaginator

    @action(detail=False, methods=['get'], url_path='import-template')
    def import_template(self, request, slug):
        if not is_workspace_member(request.user, slug):
            return Response({"error": "You must be an active workspace member."}, status=status.HTTP_403_FORBIDDEN)
        template_path = Path(__file__).resolve().parents[4] / '测试用例导入模板-V1.0.xlsx'
        if not template_path.exists():
            return Response({'error': 'template file not found'}, status=status.HTTP_404_NOT_FOUND)
        return FileResponse(
            open(template_path, 'rb'),
            as_attachment=True,
            filename='测试用例导入模板-V1.0.xlsx',
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )

    @action(detail=False, methods=['get'], url_path='execute-record')
    def execute_record(self, request, slug):
        case_id = request.query_params.get('case_id')
        error = case_scope_error(
            request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=as_id_list(case_id)
        )
        if error is not None:
            return error
        result = []

        plan_cases = PlanCase.objects.filter(
            case_id=case_id, case__repository__workspace__slug=slug
        ).select_related("plan")
        records_prefetch = Prefetch(
            "plan_case_records",
            queryset=PlanCaseRecord.objects.prefetch_related(
                Prefetch(
                    "review_records",
                    queryset=PlanCaseReviewRecord.objects.filter(
                        deleted_at__isnull=True
                    ).select_related("reviewer"),
                )
            ),
        )
        for plan_case in plan_cases.prefetch_related(records_prefetch):
            records = list(plan_case.plan_case_records.all())
            if not records:
                continue
            # PlanCaseRecord.Meta.ordering 是 -created_at，第一条即最近一次执行
            serializer = CaseExecuteRecordSerializer(records[0])
            result.append(serializer.data)
        return list_response(data=result, count=len(result))

    @action(detail=False, methods=['post'], url_path='export')
    def export(self, request, slug):
        fields = request.data.get('fields') or []
        if not isinstance(fields, list) or not fields:
            return Response({"error": "fields must be a non-empty list"}, status=status.HTTP_400_BAD_REQUEST)

        ids = request.data.get('ids') or []
        repository_id = request.data.get('repository_id')
        module_id = request.data.get('module_id')
        # "none"（未归类）不是模块，不参与鉴权；下面的过滤同样把它当「模块为空」
        error = case_scope_error(
            request,
            slug,
            keys=CASE_EXPORT,
            template_keys=TEMPLATE_MANAGE,
            case_ids=as_id_list(ids),
            repository_ids=as_id_list(repository_id),
            module_ids=[mid for mid in as_id_list(module_id) if mid != UNASSIGNED_MODULE_ID],
        )
        if error is not None:
            return error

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
            "mode": "步骤类型",
            "text_description": "文本描述",
            "text_result": "文本结果",
            "remark": "备注",
            "labels": "标签",
            "issues": "关联缺陷",
            "assignee": "维护人",
            "created_at": "创建时间",
            "updated_at": "更新时间",
        }
        fields = [f for f in fields if f in allowed.keys()]
        if not fields:
            return Response({"error": "no valid fields selected"}, status=status.HTTP_400_BAD_REQUEST)

        qs = (
            TestCase.objects.filter(deleted_at__isnull=True, repository__workspace__slug=slug)
            .select_related("repository", "module", "assignee")
            .prefetch_related("labels", "issues")
        )
        if ids:
            qs = qs.filter(id__in=ids)
        if repository_id:
            qs = qs.filter(repository_id=repository_id)
        module_q = build_module_filter_q(module_id)
        if module_q is not None:
            qs = qs.filter(module_q)

        header = [allowed[f] for f in fields]
        buffer = io.StringIO()
        writer = csv.writer(buffer, delimiter=",", quoting=csv.QUOTE_ALL)
        writer.writerow(header)

        def val(c, key):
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
                return c.get_priority_display() if hasattr(c, "get_priority_display") else ""
            if key == "test_type":
                return c.get_test_type_display() if hasattr(c, "get_test_type_display") else ""
            if key == "state":
                return c.get_state_display() if hasattr(c, "get_state_display") else ""
            if key == "precondition":
                return c.precondition or ""
            if key == "steps":
                return c.steps or ""
            if key == "mode":
                return c.get_mode_display() if hasattr(c, "get_mode_display") else ""
            if key == "text_description":
                return c.text_description or ""
            if key == "text_result":
                return c.text_result or ""
            if key == "remark":
                return c.remark or ""
            if key == "labels":
                return ",".join([l.name for l in c.labels.all()]) if hasattr(c, "labels") else ""
            if key == "issues":
                return ",".join([str(i.id) for i in c.issues.all()]) if hasattr(c, "issues") else ""
            if key == "assignee":
                return getattr(getattr(c, "assignee", None), "display_name", "") or ""
            if key == "created_at":
                return timezone.localtime(c.created_at).strftime("%Y-%m-%d %H:%M:%S") if c.created_at else ""
            if key == "updated_at":
                return timezone.localtime(c.updated_at).strftime("%Y-%m-%d %H:%M:%S") if c.updated_at else ""
            return ""

        for c in qs.iterator():
            row = [val(c, f) for f in fields]
            writer.writerow(row)

        content = "\ufeff" + buffer.getvalue()
        resp = FileResponse(io.BytesIO(content.encode("utf-8")), content_type="text/csv; charset=utf-8")
        filename = f"test-cases-export-{timezone.now().strftime('%Y%m%d%H%M%S')}.csv"
        resp["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(filename)}"
        return resp

    @action(detail=False, methods=['get'], url_path='plan-case-tree')
    def plan_case_tree(self, request, slug):
        plan_id = request.query_params.get('plan_id')
        if not plan_id:
            return Response({"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = plan_scope_error(request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,))
        if error is not None:
            return error

        # 按 用例库 / 模块 聚合计划用例数，左栏每个节点都要带计数
        rows = (
            PlanCase.objects.filter(plan_id=plan_id, deleted_at__isnull=True, case__deleted_at__isnull=True,
                                    case__repository__workspace__slug=slug)
            .values('case__repository_id', 'case__repository__name', 'case__module_id')
            .annotate(count=Count('id'))
        )

        repo_ids: set[str] = set()
        repo_name_by_id: dict[str, str] = {}
        module_ids_by_repo: dict[str, set[str]] = defaultdict(set)
        repo_counts: dict[str, int] = defaultdict(int)
        base_module_counts: dict[str, int] = defaultdict(int)
        unassigned_counts: dict[str, int] = defaultdict(int)

        for r in rows:
            repo_id = r.get('case__repository_id')
            if not repo_id:
                continue
            repo_id = str(repo_id)
            count = int(r.get('count') or 0)
            repo_ids.add(repo_id)
            repo_name_by_id[repo_id] = r.get('case__repository__name') or repo_id
            repo_counts[repo_id] += count
            module_id = r.get('case__module_id')
            if module_id:
                module_ids_by_repo[repo_id].add(str(module_id))
                base_module_counts[str(module_id)] += count
            else:
                unassigned_counts[repo_id] += count

        if not repo_ids:
            return Response({"id": "all", "name": "全部用例", "kind": "root", "count": 0, "children": []},
                            status=status.HTTP_200_OK)

        expanded_ids_by_repo: dict[str, set[str]] = {rid: set(mids) for rid, mids in module_ids_by_repo.items()}
        for repo_id, mids in list(expanded_ids_by_repo.items()):
            frontier = set(mids)
            while frontier:
                parent_ids = set(
                    CaseModule.objects.filter(id__in=list(frontier), deleted_at__isnull=True, repository_id=repo_id)
                    .exclude(parent_id__isnull=True)
                    .values_list('parent_id', flat=True)
                )
                parent_ids = {str(pid) for pid in parent_ids if pid}
                new_parents = parent_ids - mids
                if not new_parents:
                    break
                mids.update(new_parents)
                frontier = new_parents
            expanded_ids_by_repo[repo_id] = mids

        all_module_ids: set[str] = set()
        for mids in expanded_ids_by_repo.values():
            all_module_ids.update(mids)

        module_rows_by_repo: dict[str, list[dict]] = defaultdict(list)
        if all_module_ids:
            for m in CaseModule.objects.filter(id__in=list(all_module_ids), deleted_at__isnull=True).values(
                    'id', 'name', 'parent_id', 'repository_id'
            ):
                module_rows_by_repo[str(m.get('repository_id'))].append(m)

        def build_module_tree(repo_id: str):
            items = module_rows_by_repo.get(repo_id, [])
            by_id = {str(m.get('id')): m for m in items if m.get('id')}
            children_map: dict[str, list[str]] = defaultdict(list)

            for m in items:
                mid = str(m.get('id'))
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if pid and pid in by_id:
                    children_map[pid].append(mid)

            roots: list[str] = []
            for mid, m in by_id.items():
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if not pid or pid not in by_id:
                    roots.append(mid)

            def name_key(mid: str):
                return (by_id.get(mid, {}).get('name') or '').lower()

            roots.sort(key=name_key)
            for pid in list(children_map.keys()):
                children_map[pid].sort(key=name_key)

            memo: dict[str, int] = {}

            def subtree_count(mid: str) -> int:
                if mid in memo:
                    return memo[mid]
                total = int(base_module_counts.get(mid, 0))
                for child in children_map.get(mid, []):
                    total += subtree_count(child)
                memo[mid] = total
                return total

            def build(mid: str):
                m = by_id.get(mid) or {}
                return {
                    "id": mid,
                    "name": m.get("name") or "-",
                    "kind": "module",
                    "repository_id": repo_id,
                    "count": subtree_count(mid),
                    "children": [build(child) for child in children_map.get(mid, [])],
                }

            return [build(mid) for mid in roots]

        repo_pairs = [(rid, repo_name_by_id.get(rid) or rid) for rid in repo_ids]
        repo_pairs.sort(key=lambda x: (x[1] or '').lower())

        children = []
        total = 0
        for repo_id, repo_name in repo_pairs:
            module_tree = build_module_tree(repo_id)
            repo_total = int(repo_counts.get(repo_id, 0))
            total += repo_total
            children.append(
                {
                    "id": repo_id,
                    "name": repo_name or "-",
                    "kind": "repository",
                    "repository_id": repo_id,
                    "count": repo_total,
                    "children": [
                        *build_unassigned_children(repo_id, unassigned_counts.get(repo_id, 0)),
                        {
                            "id": f"{repo_id}:all_modules",
                            "name": "全部模块",
                            "kind": "repository_modules_all",
                            "repository_id": repo_id,
                            "count": repo_total,
                            "children": module_tree,
                        },
                    ],
                }
            )

        return Response({"id": "all", "name": "全部用例", "kind": "root", "count": total, "children": children},
                        status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='review-case-tree')
    def review_case_tree(self, request, slug):
        review_id = request.query_params.get('review_id')
        if not review_id:
            return Response({"error": "review_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = review_scope_error(request, slug, [review_id], keys=(PermissionKey.PROJECT_CASE_REVIEW_VIEW,))
        if error is not None:
            return error

        rows = (
            CaseReviewThrough.objects.filter(
                review_id=review_id, case__deleted_at__isnull=True, case__repository__workspace__slug=slug
            )
            .values('case__repository_id', 'case__repository__name', 'case__module_id')
            .distinct()
        )

        repo_ids: set[str] = set()
        repo_name_by_id: dict[str, str] = {}
        module_ids_by_repo: dict[str, set[str]] = defaultdict(set)

        for r in rows:
            repo_id = r.get('case__repository_id')
            if not repo_id:
                continue
            repo_id = str(repo_id)
            repo_ids.add(repo_id)
            repo_name_by_id[repo_id] = r.get('case__repository__name') or repo_id
            module_id = r.get('case__module_id')
            if module_id:
                module_ids_by_repo[repo_id].add(str(module_id))

        if not repo_ids:
            return Response({"id": "all", "name": "全部用例库", "kind": "root", "children": []},
                            status=status.HTTP_200_OK)

        # 各用例库下未挂模块的评审用例数，给「未归类」节点用
        unassigned_counts = {
            str(r['case__repository_id']): r['count']
            for r in CaseReviewThrough.objects.filter(
                review_id=review_id, case__deleted_at__isnull=True, case__repository__workspace__slug=slug,
                case__module__isnull=True,
            )
            .values('case__repository_id')
            .annotate(count=Count('case_id', distinct=True))
        }

        expanded_ids_by_repo: dict[str, set[str]] = {rid: set(mids) for rid, mids in module_ids_by_repo.items()}
        for repo_id, mids in list(expanded_ids_by_repo.items()):
            frontier = set(mids)
            while frontier:
                parent_ids = set(
                    CaseModule.objects.filter(id__in=list(frontier), deleted_at__isnull=True, repository_id=repo_id)
                    .exclude(parent_id__isnull=True)
                    .values_list('parent_id', flat=True)
                )
                parent_ids = {str(pid) for pid in parent_ids if pid}
                new_parents = parent_ids - mids
                if not new_parents:
                    break
                mids.update(new_parents)
                frontier = new_parents
            expanded_ids_by_repo[repo_id] = mids

        all_module_ids: set[str] = set()
        for mids in expanded_ids_by_repo.values():
            all_module_ids.update(mids)

        module_rows_by_repo: dict[str, list[dict]] = defaultdict(list)
        if all_module_ids:
            for m in CaseModule.objects.filter(id__in=list(all_module_ids), deleted_at__isnull=True).values(
                    'id', 'name', 'parent_id', 'repository_id'
            ):
                module_rows_by_repo[str(m.get('repository_id'))].append(m)

        def build_module_tree(repo_id: str):
            items = module_rows_by_repo.get(repo_id, [])
            by_id = {str(m.get('id')): m for m in items if m.get('id')}
            children_map: dict[str, list[str]] = defaultdict(list)

            for m in items:
                mid = str(m.get('id'))
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if pid and pid in by_id:
                    children_map[pid].append(mid)

            roots: list[str] = []
            for mid, m in by_id.items():
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if not pid or pid not in by_id:
                    roots.append(mid)

            def name_key(mid: str):
                return (by_id.get(mid, {}).get('name') or '').lower()

            roots.sort(key=name_key)
            for pid in list(children_map.keys()):
                children_map[pid].sort(key=name_key)

            def build(mid: str):
                m = by_id.get(mid) or {}
                return {
                    "id": mid,
                    "name": m.get("name") or "-",
                    "kind": "module",
                    "repository_id": repo_id,
                    "children": [build(child) for child in children_map.get(mid, [])],
                }

            return [build(mid) for mid in roots]

        repo_pairs = [(rid, repo_name_by_id.get(rid) or rid) for rid in repo_ids]
        repo_pairs.sort(key=lambda x: (x[1] or '').lower())

        children = []
        for repo_id, repo_name in repo_pairs:
            module_tree = build_module_tree(repo_id)
            children.append(
                {
                    "id": repo_id,
                    "name": repo_name or "-",
                    "kind": "repository",
                    "repository_id": repo_id,
                    "children": [
                        *build_unassigned_children(repo_id, unassigned_counts.get(repo_id, 0), with_count=False),
                        {
                            "id": f"{repo_id}:all_modules",
                            "name": "全部模块",
                            "kind": "repository_modules_all",
                            "repository_id": repo_id,
                            "children": module_tree,
                        },
                    ],
                }
            )

        return Response({"id": "all", "name": "全部用例库", "kind": "root", "children": children},
                        status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='plan-unassociated-tree')
    def plan_unassociated_tree(self, request, slug):
        plan_id = request.query_params.get('plan_id')
        if not plan_id:
            return Response({"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = plan_scope_error(request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,))
        if error is not None:
            return error

        plan = get_object_or_404(TestPlan, id=plan_id, deleted_at__isnull=True, project__workspace__slug=slug)

        # 计划只能从项目已关联产品的用例里选；product_id 收窄到其中一个产品
        repositories = list(
            TestCaseRepository.objects.filter(
                id__in=project_case_repository_ids(
                    plan.project_id, product_id=request.query_params.get('product_id')
                ),
                workspace__slug=slug,
            )
            .values('id', 'name')
            .order_by('name')
        )
        repo_ids = [str(r['id']) for r in repositories]

        modules = list(
            CaseModule.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True)
            .values('id', 'name', 'parent_id', 'repository_id')
        )

        unassociated = (
            TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True)
            .exclude(plan_cases__plan__id=plan_id, plan_cases__deleted_at__isnull=True)
        )

        repo_counts = {
            str(r['repository_id']): int(r['count'])
            for r in unassociated.values('repository_id').annotate(count=Count('id'))
            if r.get('repository_id')
        }

        base_module_counts = {
            str(r['module_id']): int(r['count'])
            for r in unassociated.exclude(module_id__isnull=True).values('module_id').annotate(count=Count('id'))
            if r.get('module_id')
        }
        modules_by_repo: dict[str, list[dict]] = defaultdict(list)
        for m in modules:
            rid = m.get('repository_id')
            if rid:
                modules_by_repo[str(rid)].append(m)

        def build_module_tree_with_counts(repo_id: str):
            items = modules_by_repo.get(repo_id, [])
            by_id = {str(m['id']): m for m in items if m.get('id')}
            children_map: dict[str, list[str]] = defaultdict(list)

            for m in items:
                mid = str(m.get('id'))
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if pid and pid in by_id:
                    children_map[pid].append(mid)

            def name_key(mid: str):
                return (by_id.get(mid, {}).get('name') or '').lower()

            roots: list[str] = []
            for mid, m in by_id.items():
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if not pid or pid not in by_id:
                    roots.append(mid)
            roots.sort(key=name_key)
            for pid in list(children_map.keys()):
                children_map[pid].sort(key=name_key)

            memo: dict[str, int] = {}

            def subtree_count(mid: str) -> int:
                if mid in memo:
                    return memo[mid]
                total = int(base_module_counts.get(mid, 0))
                for child in children_map.get(mid, []):
                    total += subtree_count(child)
                memo[mid] = total
                return total

            def build(mid: str):
                m = by_id.get(mid) or {}
                return {
                    "id": mid,
                    "name": m.get("name") or "-",
                    "kind": "module",
                    "repository_id": repo_id,
                    "count": subtree_count(mid),
                    "children": [build(child) for child in children_map.get(mid, [])],
                }

            return [build(mid) for mid in roots]

        children = []
        total = 0
        for r in repositories:
            repo_id = str(r['id'])
            repo_name = r.get('name') or "-"
            repo_total = int(repo_counts.get(repo_id, 0))
            total += repo_total
            module_tree = build_module_tree_with_counts(repo_id)
            children.append(
                {
                    "id": repo_id,
                    "name": repo_name,
                    "kind": "repository",
                    "repository_id": repo_id,
                    "count": repo_total,
                    "children": [
                        {
                            "id": f"{repo_id}:all_modules",
                            "name": "全部模块",
                            "kind": "repository_modules_all",
                            "repository_id": repo_id,
                            "count": repo_total,
                            "children": module_tree,
                        }
                    ],
                }
            )

        return Response(
            {"id": "all", "name": "全部用例库", "kind": "root", "count": total, "children": children},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path='plan-unassociated-cases')
    def plan_unassociated_cases(self, request, slug):
        plan_id = request.query_params.get('plan_id')
        if not plan_id:
            return Response({"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = plan_scope_error(request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,))
        if error is not None:
            return error

        plan = get_object_or_404(TestPlan, id=plan_id, deleted_at__isnull=True, project__workspace__slug=slug)
        repo_ids = list(
            TestCaseRepository.objects.filter(
                id__in=project_case_repository_ids(
                    plan.project_id, product_id=request.query_params.get('product_id')
                ),
                workspace__slug=slug,
            ).values_list('id', flat=True)
        )

        repository_id = request.query_params.get('repository_id')
        module_id = request.query_params.get('module_id')
        name__icontains = request.query_params.get('name__icontains')
        case_type = request.query_params.get('type')
        case_priority = request.query_params.get('priority')

        cases = TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True).exclude(
            plan_cases__plan__id=plan_id, plan_cases__deleted_at__isnull=True
        )
        if repository_id:
            cases = cases.filter(repository_id=repository_id)
        if module_id:
            case_module = get_object_or_404(CaseModule, id=module_id, deleted_at__isnull=True,
                                            repository_id__in=repo_ids)
            cases = cases.filter(module_id__in=case_module.get_all_children)
        if name__icontains:
            # 规划用例弹窗的搜索框同时匹配编号与名称
            cases = cases.filter(Q(name__icontains=name__icontains) | Q(code__icontains=name__icontains))
        if case_type not in (None, ""):
            cases = cases.filter(type=case_type)
        if case_priority not in (None, ""):
            cases = cases.filter(priority=case_priority)

        cases = cases.order_by('-created_at')
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(cases, request)
        serializer = ProjectCaseListSerializer(paginated_queryset, many=True)
        return list_response(data=serializer.data, count=cases.count())

    @action(detail=False, methods=['get'], url_path='plan-unassociated-case-ids')
    def plan_unassociated_case_ids(self, request, slug):
        plan_id = request.query_params.get('plan_id')
        if not plan_id:
            return Response({"error": "plan_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = plan_scope_error(request, slug, [plan_id], keys=(PermissionKey.PROJECT_TEST_PLAN_VIEW,))
        if error is not None:
            return error

        plan = get_object_or_404(TestPlan, id=plan_id, deleted_at__isnull=True, project__workspace__slug=slug)
        repo_ids = list(
            TestCaseRepository.objects.filter(
                id__in=project_case_repository_ids(
                    plan.project_id, product_id=request.query_params.get('product_id')
                ),
                workspace__slug=slug,
            ).values_list('id', flat=True)
        )

        repository_id = request.query_params.get('repository_id')
        module_id = request.query_params.get('module_id')

        cases = TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True).exclude(
            plan_cases__plan__id=plan_id, plan_cases__deleted_at__isnull=True
        )

        if repository_id:
            cases = cases.filter(repository_id=repository_id)
        if module_id:
            case_module = get_object_or_404(CaseModule, id=module_id, deleted_at__isnull=True,
                                            repository_id__in=repo_ids)
            cases = cases.filter(module_id__in=case_module.get_all_children)

        ids = list(cases.values_list('id', flat=True))
        return list_response(data=ids, count=len(ids))

    @action(detail=False, methods=['get'], url_path='project-case-tree')
    def project_case_tree(self, request, slug):
        error = scoped_case_repositories_error(request, slug)
        if error is not None:
            return error
        scoped = scoped_case_repositories(request, slug)

        repositories = list(scoped.values('id', 'name').order_by('name'))
        repo_ids = [str(r['id']) for r in repositories]

        modules = list(
            CaseModule.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True)
            .values('id', 'name', 'parent_id', 'repository_id')
        )

        all_cases = TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True)

        repo_counts = {
            str(r['repository_id']): int(r['count'])
            for r in all_cases.values('repository_id').annotate(count=Count('id'))
            if r.get('repository_id')
        }

        base_module_counts = {
            str(r['module_id']): int(r['count'])
            for r in all_cases.exclude(module_id__isnull=True).values('module_id').annotate(count=Count('id'))
            if r.get('module_id')
        }

        modules_by_repo: dict[str, list[dict]] = defaultdict(list)
        for m in modules:
            rid = m.get('repository_id')
            if rid:
                modules_by_repo[str(rid)].append(m)

        def build_module_tree_with_counts(repo_id: str):
            items = modules_by_repo.get(repo_id, [])
            by_id = {str(m['id']): m for m in items if m.get('id')}
            children_map: dict[str, list[str]] = defaultdict(list)

            for m in items:
                mid = str(m.get('id'))
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if pid and pid in by_id:
                    children_map[pid].append(mid)

            def name_key(mid: str):
                return (by_id.get(mid, {}).get('name') or '').lower()

            roots: list[str] = []
            for mid, m in by_id.items():
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if not pid or pid not in by_id:
                    roots.append(mid)
            roots.sort(key=name_key)
            for pid in list(children_map.keys()):
                children_map[pid].sort(key=name_key)

            memo: dict[str, int] = {}

            def subtree_count(mid: str) -> int:
                if mid in memo:
                    return memo[mid]
                total = int(base_module_counts.get(mid, 0))
                for child in children_map.get(mid, []):
                    total += subtree_count(child)
                memo[mid] = total
                return total

            def build(mid: str):
                m = by_id.get(mid) or {}
                return {
                    "id": mid,
                    "name": m.get("name") or "-",
                    "kind": "module",
                    "repository_id": repo_id,
                    "count": subtree_count(mid),
                    "children": [build(child) for child in children_map.get(mid, [])],
                }

            return [build(mid) for mid in roots]

        children = []
        total = 0
        for r in repositories:
            repo_id = str(r['id'])
            repo_name = r.get('name') or "-"
            repo_total = int(repo_counts.get(repo_id, 0))
            total += repo_total
            module_tree = build_module_tree_with_counts(repo_id)
            children.append(
                {
                    "id": repo_id,
                    "name": repo_name,
                    "kind": "repository",
                    "repository_id": repo_id,
                    "count": repo_total,
                    "children": [
                        {
                            "id": f"{repo_id}:all_modules",
                            "name": "全部模块",
                            "kind": "repository_modules_all",
                            "repository_id": repo_id,
                            "count": repo_total,
                            "children": module_tree,
                        }
                    ],
                }
            )

        return Response(
            {"id": "all", "name": "全部用例库", "kind": "root", "count": total, "children": children},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path='project-cases')
    def project_cases(self, request, slug):
        error = scoped_case_repositories_error(request, slug)
        if error is not None:
            return error
        scoped = scoped_case_repositories(request, slug)

        repo_ids = list(scoped.values_list('id', flat=True))

        repository_id = request.query_params.get('repository_id')
        module_id = request.query_params.get('module_id')
        name__icontains = request.query_params.get('name__icontains')

        cases = TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True)
        if repository_id:
            cases = cases.filter(repository_id=repository_id)
        if module_id:
            case_module = get_object_or_404(CaseModule, id=module_id, deleted_at__isnull=True,
                                            repository_id__in=repo_ids)
            cases = cases.filter(module_id__in=case_module.get_all_children)
        if name__icontains:
            cases = cases.filter(name__icontains=name__icontains)

        # 工时「选择任务」：项目关联了多个产品时按产品收窄，并顺带各产品条数（按产品筛选前算）
        product_counts = None
        if request.query_params.get('with_product_counts') == 'true':
            product_counts = {
                str(row['repository__product_id']): row['count']
                for row in cases.order_by().values('repository__product_id').annotate(count=Count('id'))
                if row['repository__product_id']
            }
        if repository_product_id := request.query_params.get('repository_product_id'):
            cases = cases.filter(repository__product_id=repository_product_id)

        cases = cases.select_related('module', 'repository', 'repository__product').only(
            'id', 'name', 'code', 'type', 'priority', 'created_at',
            'repository_id', 'repository__name',
            'repository__product_id', 'repository__product__name',
            'module_id', 'module__name',
        ).order_by('-created_at')

        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(cases, request)
        serializer = ProjectCasePoolSerializer(paginated_queryset, many=True)
        if product_counts is not None:
            return list_response(
                data=serializer.data, count=paginator.page.paginator.count, product_counts=product_counts
            )
        return list_response(data=serializer.data, count=paginator.page.paginator.count)

    @action(detail=False, methods=['get'], url_path='project-case-ids')
    def project_case_ids(self, request, slug):
        error = scoped_case_repositories_error(request, slug)
        if error is not None:
            return error
        scoped = scoped_case_repositories(request, slug)

        repo_ids = list(scoped.values_list('id', flat=True))

        repository_id = request.query_params.get('repository_id')
        module_id = request.query_params.get('module_id')

        cases = TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True)
        if repository_id:
            cases = cases.filter(repository_id=repository_id)
        if module_id:
            case_module = get_object_or_404(CaseModule, id=module_id, deleted_at__isnull=True,
                                            repository_id__in=repo_ids)
            cases = cases.filter(module_id__in=case_module.get_all_children)

        ids = list(cases.values_list('id', flat=True))
        return list_response(data=ids, count=len(ids))

    @action(detail=False, methods=['get'], url_path='review-unassociated-tree')
    def review_unassociated_tree(self, request, slug):
        review_id = request.query_params.get('review_id')
        if not review_id:
            return Response({"error": "review_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = review_scope_error(request, slug, [review_id], keys=(PermissionKey.PROJECT_CASE_REVIEW_VIEW,))
        if error is not None:
            return error

        review = get_object_or_404(CaseReview, id=review_id, deleted_at__isnull=True, product__workspace__slug=slug)

        repositories = list(
            TestCaseRepository.objects.filter(product_id=review.product_id, workspace__slug=slug,
                                              is_template=False, deleted_at__isnull=True)
            .values('id', 'name')
            .order_by('name')
        )
        repo_ids = [str(r['id']) for r in repositories]

        modules = list(
            CaseModule.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True)
            .values('id', 'name', 'parent_id', 'repository_id')
        )

        unassociated = (
            TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True)
            .exclude(review_cases__review_id=review_id, review_cases__deleted_at__isnull=True)
        )

        repo_counts = {
            str(r['repository_id']): int(r['count'])
            for r in unassociated.values('repository_id').annotate(count=Count('id'))
            if r.get('repository_id')
        }

        base_module_counts = {
            str(r['module_id']): int(r['count'])
            for r in unassociated.exclude(module_id__isnull=True).values('module_id').annotate(count=Count('id'))
            if r.get('module_id')
        }

        modules_by_repo: dict[str, list[dict]] = defaultdict(list)
        for m in modules:
            rid = m.get('repository_id')
            if rid:
                modules_by_repo[str(rid)].append(m)

        def build_module_tree_with_counts(repo_id: str):
            items = modules_by_repo.get(repo_id, [])
            by_id = {str(m['id']): m for m in items if m.get('id')}
            children_map: dict[str, list[str]] = defaultdict(list)

            for m in items:
                mid = str(m.get('id'))
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if pid and pid in by_id:
                    children_map[pid].append(mid)

            def name_key(mid: str):
                return (by_id.get(mid, {}).get('name') or '').lower()

            roots: list[str] = []
            for mid, m in by_id.items():
                pid = str(m.get('parent_id')) if m.get('parent_id') else None
                if not pid or pid not in by_id:
                    roots.append(mid)
            roots.sort(key=name_key)
            for pid in list(children_map.keys()):
                children_map[pid].sort(key=name_key)

            memo: dict[str, int] = {}

            def subtree_count(mid: str) -> int:
                if mid in memo:
                    return memo[mid]
                total = int(base_module_counts.get(mid, 0))
                for child in children_map.get(mid, []):
                    total += subtree_count(child)
                memo[mid] = total
                return total

            def build(mid: str):
                m = by_id.get(mid) or {}
                return {
                    "id": mid,
                    "name": m.get("name") or "-",
                    "kind": "module",
                    "repository_id": repo_id,
                    "count": subtree_count(mid),
                    "children": [build(child) for child in children_map.get(mid, [])],
                }

            return [build(mid) for mid in roots]

        children = []
        total = 0
        for r in repositories:
            repo_id = str(r['id'])
            repo_name = r.get('name') or "-"
            repo_total = int(repo_counts.get(repo_id, 0))
            total += repo_total
            module_tree = build_module_tree_with_counts(repo_id)
            children.append(
                {
                    "id": repo_id,
                    "name": repo_name,
                    "kind": "repository",
                    "repository_id": repo_id,
                    "count": repo_total,
                    "children": [
                        {
                            "id": f"{repo_id}:all_modules",
                            "name": "全部模块",
                            "kind": "repository_modules_all",
                            "repository_id": repo_id,
                            "count": repo_total,
                            "children": module_tree,
                        }
                    ],
                }
            )

        return Response(
            {"id": "all", "name": "全部用例库", "kind": "root", "count": total, "children": children},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['get'], url_path='review-unassociated-cases')
    def review_unassociated_cases(self, request, slug):
        review_id = request.query_params.get('review_id')
        if not review_id:
            return Response({"error": "review_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = review_scope_error(request, slug, [review_id], keys=(PermissionKey.PROJECT_CASE_REVIEW_VIEW,))
        if error is not None:
            return error

        review = get_object_or_404(CaseReview, id=review_id, deleted_at__isnull=True, product__workspace__slug=slug)
        repo_ids = list(
            TestCaseRepository.objects.filter(product_id=review.product_id, workspace__slug=slug,
                                              is_template=False, deleted_at__isnull=True)
            .values_list('id', flat=True)
        )

        repository_id = request.query_params.get('repository_id')
        module_id = request.query_params.get('module_id')
        name__icontains = request.query_params.get('name__icontains')

        cases = TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True).exclude(
            review_cases__review_id=review_id, review_cases__deleted_at__isnull=True
        )
        if repository_id:
            cases = cases.filter(repository_id=repository_id)
        if module_id:
            case_module = get_object_or_404(CaseModule, id=module_id, deleted_at__isnull=True,
                                            repository_id__in=repo_ids)
            cases = cases.filter(module_id__in=case_module.get_all_children)
        if name__icontains:
            cases = cases.filter(name__icontains=name__icontains)

        cases = cases.order_by('-created_at')
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(cases, request)
        serializer = CaseListSerializer(paginated_queryset, many=True)
        return list_response(data=serializer.data, count=cases.count())

    @action(detail=False, methods=['get'], url_path='review-unassociated-case-ids')
    def review_unassociated_case_ids(self, request, slug):
        review_id = request.query_params.get('review_id')
        if not review_id:
            return Response({"error": "review_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        error = review_scope_error(request, slug, [review_id], keys=(PermissionKey.PROJECT_CASE_REVIEW_VIEW,))
        if error is not None:
            return error

        review = get_object_or_404(CaseReview, id=review_id, deleted_at__isnull=True, product__workspace__slug=slug)
        repo_ids = list(
            TestCaseRepository.objects.filter(product_id=review.product_id, workspace__slug=slug,
                                              is_template=False, deleted_at__isnull=True)
            .values_list('id', flat=True)
        )

        repository_id = request.query_params.get('repository_id')
        module_id = request.query_params.get('module_id')

        cases = TestCase.objects.filter(repository_id__in=repo_ids, deleted_at__isnull=True).exclude(
            review_cases__review_id=review_id, review_cases__deleted_at__isnull=True
        )
        if repository_id:
            cases = cases.filter(repository_id=repository_id)
        if module_id:
            case_module = get_object_or_404(CaseModule, id=module_id, deleted_at__isnull=True,
                                            repository_id__in=repo_ids)
            cases = cases.filter(module_id__in=case_module.get_all_children)

        ids = list(cases.values_list('id', flat=True))
        return list_response(data=ids, count=len(ids))

    @action(detail=False, methods=['get'], url_path='review-record')
    def review_record(self, request, slug):
        # 多个 case_id 参数或逗号分隔都认
        case_ids = [i for raw in request.query_params.getlist('case_id') for i in as_id_list(raw)]
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=case_ids)
        if error is not None:
            return error

        crts = CaseReviewThrough.objects.filter(
            case_id__in=case_ids, case__repository__workspace__slug=slug
        ).values_list('id', flat=True)
        query = CaseReviewRecord.objects.filter(crt_id__in=crts)
        serializer = ReviewCaseRecordsSerializer(instance=query, many=True)
        return list_response(data=serializer.data, count=query.count())

    @action(detail=False, methods=['get'], url_path='issues-list')
    def issue_list(self, request, slug):
        type_name = request.query_params.get('type_name').split(',')
        case_id = request.query_params.get('case_id')
        error = case_scope_error(
            request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=as_id_list(case_id)
        )
        if error is not None:
            return error

        issues = TestCase.objects.get(id=case_id, repository__workspace__slug=slug).issues.filter(
            type__category__name__in=type_name
        )
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(issues, request)
        serializer = IssueListSerializer(paginated_queryset, many=True)
        return list_response(data=serializer.data, count=issues.count())

    @action(detail=False, methods=['get'], url_path='unselect-issues')
    def unselect_issue_list(self, request, slug):
        type_name = request.query_params.get('type_name').split(',')
        case_id = request.query_params.get('case_id')
        project_id = request.query_params.get('project_id')
        error = case_scope_error(
            request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=as_id_list(case_id)
        )
        if error is not None:
            return error
        # 不带 project_id 是产品页打开用例：列「关联了用例所属产品」的项目里、自己有查看权限的那些（下面逐项目过滤）
        if project_id:
            error = project_scope_error(
                request, slug, [project_id],
                keys=(PermissionKey.PROJECT_ISSUE_VIEW, PermissionKey.PROJECT_DEFECT_VIEW),
            )
            if error is not None:
                return error

        case = get_object_or_404(TestCase, id=case_id, repository__workspace__slug=slug)
        select_issues = case.issues.filter(type__category__name__in=type_name).values_list('id', flat=True)
        # 只能关联「已关联该用例所属产品」的项目里的工作项；project_id 收窄到其中一个项目
        linked_project_ids = ProductProject.objects.filter(
            product_id=case.repository.product_id
        ).order_by().values_list('project_id', flat=True)
        issues = Issue.objects.filter(type__category__name__in=type_name, project_id__in=linked_project_ids)
        if project_id:
            issues = issues.filter(project_id=project_id)
        else:
            # 逐项目只留下自己能看工作项 / 缺陷的项目（按类型类别分开）
            from plane.app.permissions.base import DEFECT_CATEGORY_NAME, resolve_project_grant

            issue_projects, defect_projects = [], []
            for linked_id in linked_project_ids:
                keys = resolve_project_grant(request.user, slug, linked_id).keys
                if PermissionKey.PROJECT_ISSUE_VIEW.value in keys:
                    issue_projects.append(linked_id)
                if PermissionKey.PROJECT_DEFECT_VIEW.value in keys:
                    defect_projects.append(linked_id)
            issues = issues.filter(
                Q(project_id__in=issue_projects) & ~Q(type__category__name=DEFECT_CATEGORY_NAME)
                | Q(project_id__in=defect_projects, type__category__name=DEFECT_CATEGORY_NAME)
            )
        issues = issues.select_related('type').exclude(id__in=select_issues)
        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(issues, request)
        serializer = IssueUnselectSerializer(paginated_queryset, many=True)
        return list_response(data=serializer.data, count=issues.count())

    @action(detail=False, methods=['get'], url_path='issue-case')
    def get_issue_case(self, request, slug):
        issue_id = request.query_params.get('issue_id')
        error = issue_scope_error(request, slug, as_id_list(issue_id), action="view")
        if error is not None:
            return error
        issue = Issue.objects.get(id=issue_id, workspace__slug=slug)
        cases = issue.cases.all()
        serializer = CaseListSerializer(cases, many=True)
        return Response(data=serializer.data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='unselect-issue-case')
    def get_unselect_issue_case(self, request, slug):
        issue_id = request.query_params.get('issue_id')
        repository_id = request.query_params.get('repository_id')
        module_id = request.query_params.get('module_id')
        name__icontains = request.query_params.get('name__icontains')
        error = issue_scope_error(request, slug, as_id_list(issue_id), action="view")
        if error is not None:
            return error
        if repository_id or module_id:
            error = case_scope_error(
                request,
                slug,
                keys=CASE_VIEW,
                template_keys=TEMPLATE_READ,
                repository_ids=as_id_list(repository_id),
                module_ids=as_id_list(module_id),
            )
            if error is not None:
                return error

        issue = get_object_or_404(Issue, id=issue_id, workspace__slug=slug)
        case_id = issue.cases.values_list('id', flat=True)
        # 工作项只能关联项目用例池（项目已关联产品）里的用例
        cases = TestCase.objects.filter(
            repository__workspace__slug=slug,
            repository_id=repository_id,
            repository_id__in=project_case_repository_ids(issue.project_id),
        )
        if module_id:
            case_module = CaseModule.objects.get(id=module_id, repository__workspace__slug=slug)
            cases = cases.filter(module_id__in=case_module.get_all_children)
        if name__icontains:
            cases = cases.filter(name__icontains=name__icontains)
        cases = cases.exclude(id__in=case_id)
        cases = cases.order_by('-created_at')

        paginator = self.pagination_class()
        paginated_queryset = paginator.paginate_queryset(cases, request)
        serializer = CaseListSerializer(paginated_queryset, many=True)
        return list_response(data=serializer.data, count=cases.count())

    @action(detail=False, methods=['delete'], url_path='delete-issue-case')
    def delete_issue_case(self, request, slug):
        issue_id = request.data.get('issue_id')
        case_id = request.data.get('case_id')

        if not issue_id or not case_id:
            return Response({"error": "issue_id and case_id are required"}, status=status.HTTP_400_BAD_REQUEST)
        error = issue_scope_error(request, slug, [issue_id], action="edit")
        if error is not None:
            return error
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id])
        if error is not None:
            return error

        issue = get_object_or_404(Issue, id=issue_id, workspace__slug=slug)
        case = get_object_or_404(TestCase, id=case_id, repository__workspace__slug=slug)
        issue.cases.remove(case)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['post'], url_path='add-issue-case')
    def add_issue_case(self, request, slug):
        issue_id = request.data.get('issue_id')
        case_id = request.data.get('case_id')

        if not issue_id or not case_id:
            return Response({"error": "issue_id and case_id are required"}, status=status.HTTP_400_BAD_REQUEST)
        error = issue_scope_error(request, slug, [issue_id], action="edit")
        if error is not None:
            return error
        error = case_scope_error(request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=[case_id])
        if error is not None:
            return error

        issue = get_object_or_404(Issue, id=issue_id, workspace__slug=slug)
        case = get_object_or_404(TestCase, id=case_id, repository__workspace__slug=slug)
        if case.repository_id not in set(project_case_repository_ids(issue.project_id)):
            return Response(
                {"error": "用例所属产品未关联到该工作项的项目"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        issue.cases.add(case)
        return Response(status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'], url_path='import-case')
    def import_case(self, request, slug):
        repository_id = request.data.get('repository_id')
        if not repository_id:
            return Response({'error': 'repository_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        error = case_scope_error(
            request, slug, keys=CASE_IMPORT, template_keys=TEMPLATE_MANAGE, repository_ids=[repository_id]
        )
        if error is not None:
            return error
        repository = get_object_or_404(
            TestCaseRepository.objects.select_related('product__product_template'),
            id=repository_id, workspace__slug=slug, deleted_at__isnull=True,
        )
        # 逐行目标库与「模块列留空」的默认模块，规则见 case_import_target
        target_resolver = CaseImportTargetResolver(request, slug, repository)
        default_module, module_error = default_module_for(repository, request.data.get('module_id'))
        if module_error:
            return Response({'error': module_error}, status=status.HTTP_400_BAD_REQUEST)
        locked_names_cache = {}

        files: list[InMemoryUploadedFile] = request.FILES.getlist('file')
        if not files:
            return Response({'error': 'file is required'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            case_data = parser_case_file(files)
        except Exception as e:
            return Response({'error': f'用例导入失败:{str(e)}'}, status=status.HTTP_400_BAD_REQUEST)

        selected_row_numbers_raw = request.data.get('row_numbers')
        if selected_row_numbers_raw is not None:
            try:
                selected_row_numbers = json.loads(selected_row_numbers_raw)
                selected_set = set(selected_row_numbers)
                filtered = [
                    data for idx, data in enumerate(case_data, start=1)
                    if idx in selected_set
                ]
                if not filtered:
                    return Response(
                        {'error': '未选择任何有效行，请至少选择一行进行导入'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                case_data = filtered
            except (json.JSONDecodeError, TypeError):
                return Response(
                    {'error': 'row_numbers 参数格式错误'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        module_name_max_length = CaseModule._meta.get_field('name').max_length
        total_count = len(case_data)
        success_count = 0
        fail_list = []
        request_user_id = getattr(request.user, 'id', None)
        for data in case_data:
            try:
                target, target_error = target_resolver.resolve(data)
                if target_error:
                    raise ValueError(target_error)
                if target.id not in locked_names_cache:
                    locked_names_cache[target.id] = case_locked_root_names(target)
                locked_names = locked_names_cache[target.id]
                # 绑定产品模板的库：第一层须是产品模板的一级模块。在写用例之前判，免得「已入库却报失败」
                if locked_names is not None and data.get('module'):
                    first_name = str(data['module']).strip().strip("/").split("/")[0].strip()
                    if first_name and first_name not in locked_names:
                        raise ValueError(case_root_missing_message(target, first_name, column='模块'))
                code_key = data.get('code') or ''
                defaults = dict(
                    name=data['name'],
                    repository_id=target.id,
                )
                if request_user_id is not None:
                    defaults['assignee_id'] = request_user_id
                remark = data.get('remark')
                if remark not in (None, ''):
                    defaults['remark'] = remark

                precondition = data.get('precondition')
                if precondition not in (None, ''):
                    defaults['precondition'] = precondition

                steps = data.get('steps')
                if steps not in (None, ''):
                    defaults['steps'] = steps

                priority_key = data.get('priority')
                if priority_key not in (None, ''):
                    defaults['priority'] = TestCase.Priority[priority_key].value

                instance, _ = TestCase.objects.update_or_create(
                    code=code_key,
                    repository_id=target.id,
                    defaults=defaults
                )

                # 创建模块
                if data.get('module'):
                    module_path = str(data['module']).strip()
                    if module_path:
                        module_path = module_path.strip("/")
                        module_names = [name.strip() for name in module_path.split("/")]
                        if not module_names or any(not name for name in module_names):
                            raise ValueError(f"模块路径格式错误:{data['module']}")
                        if module_name_max_length and any(len(name) > module_name_max_length for name in module_names):
                            raise ValueError(f"模块名称长度不能超过{module_name_max_length}")

                        parent = None
                        for name in module_names:
                            module = get_or_create_case_module(target.id, name, parent, repository=target)
                            parent = module
                        instance.module = parent
                elif default_module is not None and target.id == repository.id:
                    instance.module = default_module
                # 创建标签
                # if data.get('label'):
                #     for label in data['label']:
                #         label_instance, _ = CaseLabel.objects.get_or_create(repository_id=repository_id, name=label)
                #         instance.labels.add(label_instance)
                instance.save()

                # 创建历史版本
                TestCaseVersion.create_from_case(instance)
            except IntegrityError as e:
                fail_list.append(dict(name=data['name'], error='case name already exists'))
                continue
            except Exception as e:
                fail_list.append(dict(name=data['name'], error=str(e).replace('\n', '')))
                continue
            success_count += 1

        return Response(data={'total_count': total_count, 'success_count': success_count, 'fail': fail_list},
                        status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='validate-import-case')
    def validate_import_case(self, request, slug):
        repository_id = request.data.get('repository_id')
        if not repository_id:
            return Response({'error': 'repository_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        error = case_scope_error(
            request, slug, keys=CASE_IMPORT, template_keys=TEMPLATE_MANAGE, repository_ids=[repository_id]
        )
        if error is not None:
            return error
        repository = get_object_or_404(
            TestCaseRepository.objects.select_related('product__product_template'),
            id=repository_id, workspace__slug=slug, deleted_at__isnull=True,
        )
        target_resolver = CaseImportTargetResolver(request, slug, repository)
        locked_names_cache = {}

        files: list[InMemoryUploadedFile] = request.FILES.getlist('file')
        if not files:
            return Response({'error': 'file is required'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            case_data = parser_case_file(files)
        except Exception as e:
            return Response({'error': f'用例校验失败:{str(e)}'}, status=status.HTTP_400_BAD_REQUEST)

        name_max_length = TestCase._meta.get_field('name').max_length
        module_max_length = CaseModule._meta.get_field('name').max_length
        code_max_length = TestCase._meta.get_field('code').max_length

        results = []
        passed_count = 0

        for row_number, data in enumerate(case_data, start=1):
            title = ""
            target_label = ""
            errors: list[str] = []

            if not isinstance(data, dict):
                errors.append('行数据格式错误')
            else:
                target, target_error = target_resolver.resolve(data)
                locked_names = None
                if target_error:
                    errors.append(target_error)
                else:
                    target_label = repository_label(target)
                    if target.id not in locked_names_cache:
                        locked_names_cache[target.id] = case_locked_root_names(target)
                    locked_names = locked_names_cache[target.id]

                name = data.get('name')
                if isinstance(name, str):
                    title = name
                if not name or not isinstance(name, str):
                    errors.append('标题不能为空')
                elif name_max_length and len(name) > name_max_length:
                    errors.append(f'标题长度不能超过{name_max_length}')

                code = data.get('code')
                if code not in (None, ''):
                    if not isinstance(code, str):
                        errors.append('编号格式错误')
                    elif code_max_length and len(code) > code_max_length:
                        errors.append(f'编号长度不能超过{code_max_length}')

                module = data.get('module')
                if module not in (None, ''):
                    if not isinstance(module, str):
                        errors.append('模块格式错误')
                    else:
                        module_path = module.strip().strip("/")
                        module_names = [name.strip() for name in module_path.split("/")] if module_path else []
                        if not module_names or any(not name for name in module_names):
                            errors.append('模块路径格式错误')
                        elif module_max_length and any(len(name) > module_max_length for name in module_names):
                            errors.append(f'模块名称长度不能超过{module_max_length}')
                        elif locked_names is not None and module_names[0] not in locked_names:
                            errors.append(case_root_missing_message(target, module_names[0], column='模块'))

                steps = data.get('steps')
                if steps not in (None, ''):
                    if not isinstance(steps, list):
                        errors.append('步骤格式错误')
                    else:
                        for idx, step in enumerate(steps, start=1):
                            if not isinstance(step, dict):
                                errors.append(f'步骤{idx}格式错误')
                                continue
                            if 'description' not in step:
                                errors.append(f'步骤{idx}缺少描述')
                            if 'result' not in step:
                                errors.append(f'步骤{idx}缺少预期结果')

                priority_key = data.get('priority')
                if priority_key not in (None, ''):
                    if not isinstance(priority_key, str):
                        errors.append('优先级格式错误')
                    elif priority_key not in TestCase.Priority.__members__:
                        errors.append(f'优先级不合法:{priority_key}')

            passed = len(errors) == 0
            if passed:
                passed_count += 1

            results.append(
                {
                    'row_number': row_number,
                    'title': title,
                    'target': target_label,
                    'passed': passed,
                    'error_reason': '; '.join(errors),
                }
            )

        return Response(
            data={
                'total_count': len(results),
                'passed_count': passed_count,
                'all_passed': passed_count == len(results),
                'results': results,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['post'], url_path='update-module')
    def update_module(self, request, slug):
        cases_id = request.data.get('cases_id')
        module_id = request.data.get('module_id')
        # 源用例与目标模块都要能改（module_id 为空 = 移到库根，只查源用例）
        error = case_scope_error(
            request,
            slug,
            keys=CASE_EDIT,
            template_keys=TEMPLATE_MANAGE,
            case_ids=as_id_list(cases_id),
            module_ids=as_id_list(module_id),
        )
        if error is not None:
            return error

        # 按 URL slug 收窄：原来是裸 pk__in，跨工作区也能改
        TestCase.objects.filter(
            pk__in=cases_id, repository__workspace__slug=slug
        ).update(module_id=module_id)
        return Response(status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='copy-case')
    def copy_case(self, request, slug):
        cases_id = request.data.get('cases_id') or []
        module_id = request.data.get('module_id')
        repository_id = request.data.get('repository_id')

        if not module_id and not repository_id:
            return Response(
                {"error": "module_id 和 repository_id 必须填写其中一个"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if module_id and repository_id:
            return Response(
                {"error": "module_id 和 repository_id 只能填写一个"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not isinstance(cases_id, list) or len(cases_id) == 0:
            return Response({"error": "cases_id must be a non-empty list"}, status=status.HTTP_400_BAD_REQUEST)

        # 源用例要能看，目标模块 / 用例库要能建
        error = case_scope_error(
            request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, case_ids=as_id_list(cases_id)
        )
        if error is not None:
            return error
        error = case_scope_error(
            request,
            slug,
            keys=CASE_CREATE,
            template_keys=TEMPLATE_MANAGE,
            module_ids=as_id_list(module_id),
            repository_ids=as_id_list(repository_id),
        )
        if error is not None:
            return error

        if module_id:
            # 复制到指定模块：所有用例平铺进该模块，目标库从模块推断
            target_module = get_object_or_404(CaseModule, id=module_id, repository__workspace__slug=slug)
            target_repository_id = target_module.repository_id
        else:
            # 复制到指定用例库：按源用例的模块名称路径在目标库匹配/创建同名模块链，无模块的落库根
            target_repository = get_object_or_404(TestCaseRepository, id=repository_id, workspace__slug=slug)
            target_repository_id = target_repository.id

        source_cases = list(
            TestCase.objects.filter(id__in=cases_id, repository__workspace__slug=slug, deleted_at__isnull=True)
            .select_related("repository", "module", "assignee")
            .prefetch_related("labels", "issues", "review_cases")
        )

        found_ids = {str(c.id) for c in source_cases}
        missing_ids = [str(i) for i in cases_id if str(i) not in found_ids]
        if missing_ids:
            return Response({"error": f"TestCase not found: {','.join(missing_ids)}"}, status=status.HTTP_404_NOT_FOUND)

        if any(c.repository_id is None for c in source_cases):
            return Response({"error": "Invalid source case repository"}, status=status.HTTP_400_BAD_REQUEST)

        created = []
        copied_pairs = []
        with transaction.atomic():
            if module_id:
                def target_module_for(source_case):
                    return target_module
            else:
                source_module_path = build_source_module_path_resolver({c.repository_id for c in source_cases})
                resolve_target_module = build_target_module_resolver(target_repository_id)

                def target_module_for(source_case):
                    return resolve_target_module(source_module_path(source_case.module_id))

            for source_case in source_cases:
                case_target_module = target_module_for(source_case)
                base_fields = dict(
                    name=source_case.name,
                    precondition=source_case.precondition,
                    steps=source_case.steps,
                    # 文本模式三件套必须一并复制，否则 mode=TEXT 的用例复制后丢正文
                    mode=source_case.mode,
                    text_description=source_case.text_description,
                    text_result=source_case.text_result,
                    remark=source_case.remark,
                    state=getattr(source_case, "state", None),
                    type=source_case.type,
                    priority=source_case.priority,
                    test_type=getattr(source_case, "test_type", None),
                    repository_id=target_repository_id,
                    module_id=case_target_module.id if case_target_module else None,
                    assignee_id=getattr(request.user, "id", None),
                )
                base_fields = {k: v for k, v in base_fields.items() if v is not None}

                new_case = TestCase.objects.create(code="", **base_fields)

                sync_case_labels_by_name(source_case, new_case, target_repository_id)
                # 不复制评审与执行记录；问题关联保持原样
                new_case.issues.set(list(source_case.issues.all()))

                created.append(new_case)
                copied_pairs.append((str(source_case.id), str(new_case.id)))

            # on_commit 保证 worker 读到的是已提交的新用例行
            transaction.on_commit(
                lambda: enqueue_case_asset_copy(list(copied_pairs), str(request.user.id))
            )

        serializer = CaseListSerializer(created, many=True)
        return list_response(data=serializer.data, count=len(created))


class CaseMindmapAPIView(BaseAPIView):
    model = TestCase

    def get(self, request, slug):
        repository_id = request.query_params.get("repository_id")
        module_id = request.query_params.get("module_id")

        if not repository_id:
            return Response(status=status.HTTP_400_BAD_REQUEST)

        modules = list(CaseModule.objects.filter(repository_id=repository_id, module_id=module_id).values("id", 'name',
                                                                                                          'parent_id',
                                                                                                          'sort_order'))
        module_map = {str(m['id']): m for m in modules}
        children_map = {}
        for module in modules:
            mid = str(module['id'])
            pid = str(module['parent_id'])


class CaseModuleView(BaseViewSet):

    def copy(self, request, slug):
        case_module_id = request.data.get('module_id')
        target_module_id = request.data.get('target_module_id')
        target_repository_id = request.data.get('repository_id')

        if not case_module_id:
            return Response({"error": "module_id 为必填项"}, status=status.HTTP_400_BAD_REQUEST)
        if not target_module_id and not target_repository_id:
            return Response(
                {"error": "target_module_id 和 repository_id 必须填写其中一个"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if target_module_id and target_repository_id:
            return Response(
                {"error": "target_module_id 和 repository_id 只能填写一个"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # 源模块要能看，目标模块 / 用例库要能建
        error = case_scope_error(
            request, slug, keys=CASE_VIEW, template_keys=TEMPLATE_READ, module_ids=[case_module_id]
        )
        if error is not None:
            return error
        error = case_scope_error(
            request,
            slug,
            keys=CASE_CREATE,
            template_keys=TEMPLATE_MANAGE,
            module_ids=as_id_list(target_module_id),
            repository_ids=as_id_list(target_repository_id),
        )
        if error is not None:
            return error

        source_module = get_object_or_404(
            CaseModule, id=case_module_id, repository__workspace__slug=slug, deleted_at__isnull=True
        )

        if target_module_id:
            # 复制到指定模块下作为子模块，目标库从该模块推断
            target_parent = get_object_or_404(
                CaseModule, id=target_module_id, repository__workspace__slug=slug, deleted_at__isnull=True
            )
            if str(target_parent.id) in expand_module_subtree_ids(source_module.id):
                return Response(
                    {"error": "不能复制到自身或其子模块下"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            target_repository = target_parent.repository
            target_repository_id = target_repository.id
        else:
            # 复制到目标库根级，无父模块
            target_parent = None
            target_repository = get_object_or_404(
                TestCaseRepository, id=target_repository_id, workspace__slug=slug
            )
            # 受产品模板控制的库：第一层由产品模板统一维护，不能复制成新的一级模块
            if case_repository_template(target_repository) is not None:
                raise CaseModuleRootLocked(case_root_lock_message(target_repository))

        # 检查目标库同级下是否已存在同名模板
        if CaseModule.objects.filter(
            repository=target_repository,
            name=source_module.name,
            parent=target_parent,
            deleted_at__isnull=True,
        ).exists():
            return Response(
                {"error": f"目标用例库中已存在同名模板「{source_module.name}」，请重命名后再复制"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        copied_pairs = []
        with transaction.atomic():
            new_root = copy_module_subtree(
                source_module,
                target_parent,
                str(target_repository_id),
                copied_pairs,
                assignee_id=getattr(request.user, "id", None),
            )
            # on_commit 保证 worker 读到的是已提交的新用例行
            transaction.on_commit(
                lambda: enqueue_case_asset_copy(list(copied_pairs), str(request.user.id))
            )

        return Response(
            {"id": str(new_root.id), "name": new_root.name},
            status=status.HTTP_201_CREATED,
        )

