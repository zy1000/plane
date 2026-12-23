"""用例库模块（产品下给用例库分组的树）的端点。

照产品需求模块（views/requirement/module.py）：树 GET 一次返回树 + 子树累加计数 + 「全部」总数 +
「未归类」数；新建 / 重命名 / 删除 / 拖拽移动。读要能看用例，写要有用例库管理权限。
"""

from collections import defaultdict

from django.db import IntegrityError, transaction
from django.db.models import Count
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions.base import bulk_product_permission_keys, workspace_context
from plane.app.serializers.qa.repository_module import (
    CaseRepositoryModuleMoveSerializer,
    CaseRepositoryModuleSerializer,
    CaseRepositoryModuleWriteSerializer,
)
from plane.app.views.base import BaseAPIView
from plane.app.views.qa.case_scope import CASE_MODULE_MANAGE, CASE_REPOSITORY_MANAGE, CASE_VIEW
from plane.app.views.qa.product_scope import allow_product_scope
from plane.db.models import (
    CaseModule,
    CaseRepositoryModule,
    Product,
    ProductCategoryModule,
    ProductProject,
    TestCase,
    TestCaseProductScope,
    TestCaseRepository,
)
from plane.db.models.product_category import MODULE_KIND_CASE
from plane.utils.case_repository_module import build_repository_module_tree_payload
from plane.utils.product_category import (
    CASE_REPO_ROOT_LOCKED_CODE,
    case_repo_root_lock_message,
    case_repo_root_lock_violation,
    case_repository_owner_template,
)
from plane.utils.visibility import visible_product_scope, visible_project_scope

DUPLICATE_NAME_MESSAGE = "同级模块名称已存在"
NOT_FOUND_MODULE = "用例库模块不存在。"
#: 同级重排后的序号步长，与 CaseRepositoryModule.sort_order 默认值一致
SORT_ORDER_STEP = 65535

MODULE_WRITE = CASE_REPOSITORY_MANAGE


def _get_product(slug, product_id):
    return Product.objects.select_related("product_template").get(id=product_id, workspace__slug=slug)


def _root_locked_response(product, **kwargs):
    """设置了产品模板的产品：用例库模块第一层受控，碰到就 400（规则在 utils.product_category）。"""
    message = case_repo_root_lock_violation(product, **kwargs)
    if message is None:
        return None
    return Response({"error": message, "code": CASE_REPO_ROOT_LOCKED_CODE}, status=status.HTTP_400_BAD_REQUEST)


class CaseRepositoryModuleAPIView(BaseAPIView):
    model = CaseRepositoryModule

    @allow_product_scope(*CASE_VIEW)
    def get(self, request, slug, product_id):
        return Response(build_repository_module_tree_payload(product_id), status=status.HTTP_200_OK)

    @allow_product_scope(*MODULE_WRITE)
    def post(self, request, slug, product_id):
        product = _get_product(slug, product_id)
        locked = _root_locked_response(product, data=request.data)
        if locked is not None:
            return locked
        serializer = CaseRepositoryModuleWriteSerializer(data=request.data, context={"product_id": product.id})
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                module = serializer.save(product=product, workspace_id=product.workspace_id)
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(CaseRepositoryModuleSerializer(module).data, status=status.HTTP_201_CREATED)


class CaseRepositoryModuleDetailAPIView(BaseAPIView):
    model = CaseRepositoryModule

    @allow_product_scope(*MODULE_WRITE)
    def patch(self, request, slug, product_id, module_id):
        product = _get_product(slug, product_id)
        module = CaseRepositoryModule.objects.filter(id=module_id, product_id=product.id).first()
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        locked = _root_locked_response(product, module=module, data=request.data)
        if locked is not None:
            return locked
        serializer = CaseRepositoryModuleWriteSerializer(
            instance=module, data=request.data, partial=True, context={"product_id": module.product_id}
        )
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                module = serializer.save()
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(CaseRepositoryModuleSerializer(module).data, status=status.HTTP_200_OK)

    @allow_product_scope(*MODULE_WRITE)
    def delete(self, request, slug, product_id, module_id):
        product = _get_product(slug, product_id)
        module = CaseRepositoryModule.objects.filter(id=module_id, product_id=product.id).first()
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        locked = _root_locked_response(product, module=module, deleting=True)
        if locked is not None:
            return locked
        # 硬删：collector 级联硬删子树（parent CASCADE），挂在上面的用例库走
        # TestCaseRepository.module 的 SET_NULL 回到「未归类」，库和用例都不动。
        module.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class CaseRepositoryModuleMoveAPIView(BaseAPIView):
    """拖拽移动模块：只改模块的 parent 与同级 sort_order，挂在上面的用例库不变。

    同级 sort_order 基本都是默认值，前端没法取中点排序，由这里把目标同级整组重编号
    （顺序口径与树接口一致：sort_order, created_at, id）。
    """

    model = CaseRepositoryModule

    @allow_product_scope(*MODULE_WRITE)
    def post(self, request, slug, product_id):
        product = _get_product(slug, product_id)
        serializer = CaseRepositoryModuleMoveSerializer(data=request.data, context={"product_id": product.id})
        serializer.is_valid(raise_exception=True)
        module = serializer.validated_data["module"]
        target_parent = serializer.validated_data["target_parent"]
        anchor = serializer.validated_data["anchor"]
        placement = serializer.validated_data["placement"]

        if case_repository_owner_template(product) is not None and (
            module.category_module_id or target_parent is None
        ):
            return Response(
                {"error": case_repo_root_lock_message(product), "code": CASE_REPO_ROOT_LOCKED_CODE},
                status=status.HTTP_400_BAD_REQUEST,
            )

        siblings = list(
            CaseRepositoryModule.objects.filter(parent=target_parent, product_id=product_id)
            .exclude(id=module.id)
            .order_by("sort_order", "created_at", "id")
        )
        if anchor is None:
            index = len(siblings)
        else:
            index = next(i for i, s in enumerate(siblings) if s.id == anchor.id)
            if placement == "after":
                index += 1
        siblings.insert(index, module)

        module.parent = target_parent
        for i, sibling in enumerate(siblings):
            sibling.sort_order = (i + 1) * SORT_ORDER_STEP

        try:
            with transaction.atomic():
                CaseRepositoryModule.objects.bulk_update(siblings, ["parent", "sort_order"])
        except IntegrityError:
            return Response({"error": "目标位置已存在同名模块"}, status=status.HTTP_400_BAD_REQUEST)
        module.refresh_from_db()
        return Response(CaseRepositoryModuleSerializer(module).data, status=status.HTTP_200_OK)


class ProjectCaseScopeAPIView(BaseAPIView):
    """项目「测试用例」左栏批量范围接口：一次返回所有关联产品的用例库与用例库模块树。

    权限与逐产品调用 GET /test/repository/?product_id=... + GET /products/<pid>/test/repository-modules/
    完全同口径：每个产品独立校验 can_view_product + CASE_VIEW，无权的产品返回 failed=True 不影响其余产品。
    """

    def get(self, request, slug, project_id):
        ctx = workspace_context(request.user, slug)
        if not ctx.is_member:
            return Response({"error": "您没有访问此工作区的权限。"}, status=status.HTTP_403_FORBIDDEN)
        if not visible_project_scope(request.user, slug).contains(project_id):
            return Response({"error": "您没有所需的项目权限。"}, status=status.HTTP_403_FORBIDDEN)

        links = list(
            ProductProject.objects.filter(
                workspace__slug=slug,
                project_id=project_id,
                product__deleted_at__isnull=True,
            ).select_related("product", "product__workspace", "product__product_set")
        )
        products = [link.product for link in links]
        if not products:
            return Response({"products": {}}, status=status.HTTP_200_OK)

        product_scope = visible_product_scope(request.user, slug)
        perm_map = bulk_product_permission_keys(request.user, products)
        wanted = {k.value if hasattr(k, "value") else str(k) for k in CASE_VIEW}
        wanted_repo_manage = {k.value if hasattr(k, "value") else str(k) for k in CASE_REPOSITORY_MANAGE}
        wanted_case_module_manage = {k.value if hasattr(k, "value") else str(k) for k in CASE_MODULE_MANAGE}

        template_ids = {p.product_template_id for p in products if p.product_template_id}
        locked_template_ids = (
            set(
                ProductCategoryModule.objects.filter(
                    category_id__in=template_ids,
                    kind=MODULE_KIND_CASE,
                )
                .values_list("category_id", flat=True)
                .distinct()
            )
            if template_ids
            else set()
        )

        readable_pids = []
        failed_pids = set()
        for product in products:
            if product_scope.contains(product.id) and bool(perm_map.get(product.id, frozenset()) & wanted):
                readable_pids.append(product.id)
            else:
                failed_pids.add(product.id)

        readable_pid_set = set(readable_pids)
        repos_by_product = defaultdict(list)
        direct_repo_count_by_mod = defaultdict(int)
        if readable_pids:
            repo_fields = (
                "id",
                "name",
                "description",
                "product_id",
                "module_id",
                "created_at",
                "created_by_id",
                "created_by__display_name",
            )
            repo_rows = list(
                TestCaseRepository.objects.filter(
                    workspace__slug=slug,
                    product_id__in=readable_pids,
                    is_template=False,
                )
                .order_by("-created_at")
                .values(*repo_fields)
            )
            repo_row_by_id = {row["id"]: row for row in repo_rows}
            own_repo_ids = [row["id"] for row in repo_rows]

            # 属于产品集的可读产品：并入其引用的产品集用例库（计数按该产品的引用用例数）
            set_by_member_pid = {
                p.id: p.product_set
                for p in products
                if p.id in readable_pid_set
                and p.product_set_id
                and p.product_set is not None
                and p.product_set.deleted_at is None
            }
            ref_entries_by_pid = defaultdict(list)
            ref_repo_ids = set()
            if set_by_member_pid:
                scope_rows = list(
                    TestCaseProductScope.objects.filter(
                        product_id__in=list(set_by_member_pid.keys()),
                        case__deleted_at__isnull=True,
                        case__repository__workspace__slug=slug,
                        case__repository__is_template=False,
                        case__repository__deleted_at__isnull=True,
                    )
                    .order_by()
                    .values("product_id", "case__repository_id", "case__repository__product_id")
                    .annotate(total=Count("case_id"))
                )
                for srow in scope_rows:
                    member_pid = srow["product_id"]
                    parent_set = set_by_member_pid.get(member_pid)
                    if not parent_set or srow["case__repository__product_id"] != parent_set.id or srow["total"] <= 0:
                        continue
                    rid = srow["case__repository_id"]
                    ref_repo_ids.add(rid)
                    ref_entries_by_pid[member_pid].append((rid, int(srow["total"]), parent_set))

                missing_ref_ids = [rid for rid in ref_repo_ids if rid not in repo_row_by_id]
                if missing_ref_ids:
                    for extra_row in TestCaseRepository.objects.filter(
                        id__in=missing_ref_ids,
                        is_template=False,
                    ).values(*repo_fields):
                        repo_row_by_id[extra_row["id"]] = extra_row

            case_counts = (
                dict(
                    TestCase.objects.filter(repository_id__in=own_repo_ids)
                    .order_by()
                    .values("repository_id")
                    .annotate(total=Count("id"))
                    .values_list("repository_id", "total")
                )
                if own_repo_ids
                else {}
            )
            all_target_repo_ids = list({*own_repo_ids, *ref_repo_ids})
            module_counts = (
                dict(
                    CaseModule.objects.filter(repository_id__in=all_target_repo_ids)
                    .order_by()
                    .values("repository_id")
                    .annotate(total=Count("id"))
                    .values_list("repository_id", "total")
                )
                if all_target_repo_ids
                else {}
            )

            def serialize_repo_row(row, *, case_count_val, is_reference=False, parent_set=None):
                return {
                    "id": str(row["id"]),
                    "name": row["name"] or "",
                    "description": row["description"] or "",
                    "module_id": None if is_reference else (str(row["module_id"]) if row["module_id"] else None),
                    "case_count": int(case_count_val),
                    "module_count": int(module_counts.get(row["id"], 0)),
                    "created_at": row["created_at"].isoformat() if row["created_at"] else None,
                    "created_by": (
                        {
                            "id": str(row["created_by_id"]),
                            "display_name": row["created_by__display_name"] or "",
                        }
                        if row["created_by_id"]
                        else None
                    ),
                    "is_reference": is_reference,
                    "source_set_id": str(parent_set.id) if is_reference and parent_set else None,
                    "source_set_name": (parent_set.name or "") if is_reference and parent_set else None,
                }

            raw_items_by_product = defaultdict(list)
            for row in repo_rows:
                if row["module_id"] is not None:
                    direct_repo_count_by_mod[row["module_id"]] += 1
                raw_items_by_product[row["product_id"]].append(
                    (
                        row["created_at"],
                        serialize_repo_row(row, case_count_val=case_counts.get(row["id"], 0)),
                    )
                )

            for member_pid, ref_list in ref_entries_by_pid.items():
                for rid, ref_total, parent_set in ref_list:
                    rrow = repo_row_by_id.get(rid)
                    if not rrow:
                        continue
                    raw_items_by_product[member_pid].append(
                        (
                            rrow["created_at"],
                            serialize_repo_row(
                                rrow,
                                case_count_val=ref_total,
                                is_reference=True,
                                parent_set=parent_set,
                            ),
                        )
                    )

            for pid, items in raw_items_by_product.items():
                items.sort(key=lambda pair: (pair[0] is not None, pair[0]), reverse=True)
                repos_by_product[pid] = [payload for _, payload in items]

            mod_rows = list(
                CaseRepositoryModule.objects.filter(product_id__in=readable_pids)
                .order_by("sort_order", "created_at", "id")
                .values("id", "name", "parent_id", "product_id", "sort_order", "category_module_id")
            )
        else:
            mod_rows = []

        mods_by_product = defaultdict(list)
        children_by_parent = defaultdict(list)
        for mod in mod_rows:
            mods_by_product[mod["product_id"]].append(mod)
            if mod["parent_id"] is not None:
                children_by_parent[mod["parent_id"]].append(mod)

        subtree_memo = {}

        def subtree_count(mod_id):
            if mod_id in subtree_memo:
                return subtree_memo[mod_id]
            total = int(direct_repo_count_by_mod.get(mod_id, 0))
            for child in children_by_parent.get(mod_id, ()):
                total += subtree_count(child["id"])
            subtree_memo[mod_id] = total
            return total

        def mod_payload(mod):
            return {
                "id": str(mod["id"]),
                "name": mod["name"],
                "parent": str(mod["parent_id"]) if mod["parent_id"] else None,
                "sort_order": mod["sort_order"],
                "locked": bool(mod["category_module_id"]),
                "count": subtree_count(mod["id"]),
                "children": [mod_payload(child) for child in children_by_parent.get(mod["id"], ())],
            }

        result = {}
        for product in products:
            pid = product.id
            if pid in failed_pids:
                result[str(pid)] = {
                    "failed": True,
                    "can_manage_repository_modules": False,
                    "can_manage_case_modules": False,
                    "root_locked": False,
                    "repositories": [],
                    "repository_modules": [],
                }
            else:
                product_keys = perm_map.get(pid, frozenset())
                result[str(pid)] = {
                    "failed": False,
                    "can_manage_repository_modules": bool(product_keys & wanted_repo_manage),
                    "can_manage_case_modules": bool(product_keys & wanted_case_module_manage),
                    "root_locked": bool(product.product_template_id and product.product_template_id in locked_template_ids),
                    "repositories": repos_by_product.get(pid, []),
                    "repository_modules": [
                        mod_payload(mod) for mod in mods_by_product.get(pid, ()) if mod["parent_id"] is None
                    ],
                }
        return Response({"products": result}, status=status.HTTP_200_OK)
