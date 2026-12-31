"""需求行读写的公共入口。

产品需求与标准库的条目落在同一张 Requirement 表上，分页、过滤、插入锚点、批量冲突
这些语义完全一致，区别只在三点：归属对象怎么解析、谁有权写、字段定义从哪来。所以把
这几个 handler 提到这里，子类只填这几个钩子。

**只读是行级的**：一条需求能不能写只看它自己在不在评审中
（Requirement.pending_change_item），不再有产品级的冻结闸门。这是「审批下沉到条目」
最直接的表现 —— A 提交了需求 A 的评审，B 照样可以改需求 B。
"""

import json
from typing import NamedTuple
from uuid import UUID

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import status
from rest_framework import serializers as drf_serializers
from rest_framework.response import Response

from plane.app.serializers.requirement import (
    RequirementBatchSaveSerializer,
    RequirementBulkUpdateSerializer,
    RequirementCreateSerializer,
    RequirementFilterSerializer,
    RequirementImportSerializer,
    RequirementSerializer,
    RequirementSetModuleSerializer,
    RequirementUpdateSerializer,
)
from plane.app.permissions.keys import PermissionKey
from plane.app.views.base import BaseViewSet
from plane.app.views.requirement.excel import RequirementExcelMixin
from plane.db.models import (
    DataDictionaryItem,
    FileAsset,
    Requirement,
    RequirementItemStatus,
    RequirementModule,
)
from plane.utils.requirement_project import set_requirements_status_bulk
from plane.bgtasks.notify_task import emit_bulk_notify_events
from plane.utils.asset_zip import build_assets_zip_response
from plane.utils.notify import emit
from plane.utils.network_zone import (
    ZONE_DOWNLOAD_DENIED,
    asset_zone_map,
    requester_restricted,
    split_downloadable,
)
from plane.utils.requirement import (
    ROW_WRITABLE_BUILTIN_COLUMNS,
    RequirementBatchConflict,
    field_attr,
    filter_requirement_row_ids,
    requirement_content_values,
    resync_approved_row_version,
    row_was_approved,
    soft_delete_requirement_references,
    source_display_id_map,
)
from plane.utils.adjacent import find_adjacent_objects
from plane.utils.product_category import TEMPLATE_MISMATCH_CODE
from plane.utils.requirement_scope import converted_display_id, origin_identifier_map
from plane.utils.requirement_sort import apply_requirement_sort
from plane.utils.requirement_module import (
    expand_requirement_module_subtree_ids,
    module_name_map,
    module_scope_filter,
    requirement_module_filter_q,
    set_requirement_module,
)

# 网格富筛选里「模块」条件的 field_id。它不是行上的字段（要按子树展开、要表达「未归类」），
# 不进 RequirementFilterSerializer / filter_requirement_row_ids，而是在 RowQuery 里直接转成 queryset 过滤
MODULE_FILTER_FIELD_ID = "module_id"


IN_REVIEW_MESSAGE = "This requirement is under review and is read-only."
CLOSED_MESSAGE = "This requirement is closed and is read-only. Reopen it to edit."
DELETE_NEEDS_APPROVAL_MESSAGE = (
    "Deleting an approved requirement needs approval. Submit a delete review instead."
)
ALREADY_IMPORTED_MESSAGE = (
    "One or more of these library items are already in this product. "
    "Reopen the import dialog to refresh the list."
)


def annotate_pending(queryset):
    """把待审变更项的两个标量拉平到行上。

    不用 select_related —— 变更项上挂着两份完整行快照，join 进来会让每页多拖几百 KB。
    """
    from django.db.models import F

    return queryset.annotate(
        pending_change_type=F("pending_change_item__change_type"),
        pending_change_request_id=F("pending_change_item__change_request_id"),
        pending_change_submitted_by=F("pending_change_item__change_request__created_by"),
    )


class RowQuery(NamedTuple):
    """列表的三个查询维度：按类型切视图、搜索、字段筛选。

    抽出来是因为 Excel 导出要跟随「当前视图看到的是什么」—— 所见即所得。两边共用同一份
    解析与应用逻辑，筛选语义就不可能漂。
    """

    requirement_type_ids: list
    search: str
    filters: list
    # 富筛选「模块」条件：每项为 (operator, values)，operator 支持 in/equals 与 not_in
    module_filters: list

    def apply(self, queryset, layer):
        if self.requirement_type_ids:
            queryset = queryset.filter(
                requirement_type_id__in=self.requirement_type_ids
            )
        queryset = self.apply_module_filter(queryset)
        return self.apply_search(queryset, layer)

    def apply_module_filter(self, queryset):
        for operator, values in self.module_filters:
            module_q = requirement_module_filter_q(values)
            if module_q is None:
                continue
            queryset = queryset.filter(~module_q if operator == "not_in" else module_q)
        return queryset

    def apply_search(self, queryset, layer, prepare_rows=None):
        """prepare_rows：逐行判定前对行做的加工（产品把引用行上本产品那一份状态 / 排期盖上去，
        筛选才按列表里看到的值算）。"""
        if not self.search.strip() and not self.filters:
            return queryset
        matching_ids = filter_requirement_row_ids(
            fields=layer.fields,
            rows=queryset if prepare_rows is None else prepare_rows(queryset),
            search=self.search,
            filters=self.filters,
            fields_by_requirement_type=layer.fields_by_requirement_type,
        )
        return queryset.filter(id__in=matching_ids)


class BaseRequirementRowViewSet(RequirementExcelMixin, BaseViewSet):
    model = Requirement
    serializer_class = RequirementSerializer

    # --- 子类必须实现 ---------------------------------------------------

    def resolve_owner(self, *, for_update=False):
        """返回这批需求行的归属对象（产品作用域句柄或标准库）；不存在或不可见时返回 None。"""
        raise NotImplementedError

    def can_write(self, owner, permission_key=None):
        raise NotImplementedError

    def can_read(self, owner):
        """读这批需求行的门槛；默认放行（标准库的读权限挂在装饰器上），产品需求要 view key。"""
        return True

    def resolve_layer(self, owner):
        """返回 RowLayer。不再有只读分支 —— 闸门下沉到了每一行。"""
        raise NotImplementedError

    # --- 公共流程 -------------------------------------------------------

    NOT_FOUND = "Requirement not found."
    FORBIDDEN = "You do not have permission to maintain these requirements."
    READ_FORBIDDEN = "您没有查看需求的权限。"

    # 权限动作映射：产品需求默认使用 PROJECT_REQUIREMENT_*，项目客户需求子类覆盖为 PROJECT_CUSTOMER_REQUIREMENT_*
    PERMISSION_KEYS = {
        "create": PermissionKey.PROJECT_REQUIREMENT_CREATE,
        "edit": PermissionKey.PROJECT_REQUIREMENT_EDIT,
        "delete": PermissionKey.PROJECT_REQUIREMENT_DELETE,
        "export": PermissionKey.PROJECT_REQUIREMENT_EXPORT,
        "module_manage": PermissionKey.PROJECT_REQUIREMENT_MODULE_MANAGE,
    }

    def permission_key_for(self, action):
        return self.PERMISSION_KEYS[action]

    def _owner_or_error(
        self, *, for_update=False, require_write=True, permission_key=None
    ):
        """返回 (owner, error_response)。permission_key 缺省是「编辑需求」。"""
        owner = self.resolve_owner(for_update=for_update)
        if owner is None:
            return None, Response(
                {"error": self.NOT_FOUND},
                status=status.HTTP_404_NOT_FOUND,
            )
        if not self.can_read(owner):
            return None, Response(
                {"error": self.READ_FORBIDDEN},
                status=status.HTTP_403_FORBIDDEN,
            )
        if require_write and not self.can_write(owner, permission_key):
            return None, Response(
                {"error": self.FORBIDDEN},
                status=status.HTTP_403_FORBIDDEN,
            )
        return owner, None

    def _batch_permission_error(self, owner, *, creates=(), updates=(), deletes=()):
        """批量保存 / Excel 导入是建、改、删混在一起的，按实际出现的操作分别查 key。"""
        required = []
        if creates:
            required.append(self.permission_key_for("create"))
        if updates:
            required.append(self.permission_key_for("edit"))
        if deletes:
            required.append(self.permission_key_for("delete"))
        for key in required:
            if not self.can_write(owner, key):
                return Response(
                    {"error": self.FORBIDDEN}, status=status.HTTP_403_FORBIDDEN
                )
        return None

    def _serializer_context(self, layer, owner):
        return {
            **layer.serializer_context,
            "request": self.request,
            "can_write": self.can_write(owner),
        }

    def _row_context(self, layer, owner, rows):
        """给一批行准备序列化 context：作用域前缀（来自 layer）+ 来源编号映射。

        任何要吐 RequirementSerializer 的地方都走这个方法，不要直接用
        _serializer_context —— 后者不含来源编号映射，source_display_id 会静默返回
        None（不报错，只是编号消失）。
        """
        # 大网 / 小网：大网用户才需要按批查附件归属，其余用户一律可下载
        zone_restricted = requester_restricted(self.request)
        rows = self.prepare_rows(owner, rows)
        dict_ids = set()
        user_ids = set()
        for row in rows:
            for attr in ("close_reason_id", "customer_category_id", "customer_source_id"):
                val = getattr(row, attr, None)
                if val:
                    dict_ids.add(val)
            for sid in getattr(row, "customer_stakeholder_ids", None) or []:
                if sid:
                    dict_ids.add(sid)
            if getattr(row, "assignee_id", None):
                user_ids.add(row.assignee_id)
            if getattr(row, "created_by_id", None):
                user_ids.add(row.created_by_id)
        dict_item_map = (
            {
                str(item.id): {
                    "id": str(item.id),
                    "label": item.label,
                    "color": item.color,
                }
                for item in DataDictionaryItem.objects.filter(
                    id__in=dict_ids
                ).only("id", "label", "color")
            }
            if dict_ids
            else {}
        )
        customer_workbench_metrics = {}
        if getattr(owner, "project_id", None):
            from plane.utils.customer_requirement_workbench import (
                prefetch_customer_workbench_metrics,
            )

            customer_workbench_metrics = prefetch_customer_workbench_metrics(rows)
            for m in customer_workbench_metrics.values():
                for uid in m.get("assignee_ids") or []:
                    user_ids.add(uid)

        user_lite_map = {}
        if user_ids and getattr(owner, "project_id", None):
            from plane.app.serializers.user import UserLiteSerializer
            from plane.db.models import User

            for u in User.objects.filter(id__in=user_ids):
                user_lite_map[str(u.id)] = UserLiteSerializer(u).data
        from plane.utils.attachment_field import prefetch_requirement_assets

        asset_zones = (
            asset_zone_map(
                ref.get("asset_id")
                for row in rows
                for ref in (row.attachments or [])
                if isinstance(ref, dict)
            )
            if zone_restricted
            else {}
        )
        return {
            **self._serializer_context(layer, owner),
            "source_display_ids": source_display_id_map(rows),
            "origin_identifiers": origin_identifier_map(rows),
            # 模块名按批解析：写路径返回的行是内存实例，逐行取 obj.module 会 N+1
            "module_names": module_name_map(rows),
            # 字典项按批解析：避免在 layer.queryset 加可空外键 select_related 导致 Postgres select_for_update 报错
            "close_reason_map": dict_item_map,
            "dict_item_map": dict_item_map,
            "user_lite_map": user_lite_map,
            "customer_workbench_metrics": customer_workbench_metrics,
            "zone_restricted": zone_restricted,
            "asset_zones": asset_zones,
            "assets_by_id": prefetch_requirement_assets(
                rows,
                request=self.request,
                zone_restricted=zone_restricted,
                asset_zones=asset_zones,
            ),
        }

    @staticmethod
    def _locked_response(row_ids, *, change_request_id=None):
        payload = {
            "error": IN_REVIEW_MESSAGE,
            "code": "REQUIREMENT_IN_REVIEW",
            "requirement_ids": [str(row_id) for row_id in row_ids],
        }
        if change_request_id:
            payload["pending_change_request_id"] = str(change_request_id)
        return Response(payload, status=status.HTTP_409_CONFLICT)

    @staticmethod
    def _closed_response(row_ids):
        return Response(
            {
                "error": CLOSED_MESSAGE,
                "code": "REQUIREMENT_CLOSED",
                "requirement_ids": [str(row_id) for row_id in row_ids],
            },
            status=status.HTTP_409_CONFLICT,
        )

    @staticmethod
    def _already_imported_response(item_ids):
        return Response(
            {
                "error": ALREADY_IMPORTED_MESSAGE,
                "code": "REQUIREMENT_ALREADY_IMPORTED",
                # 库条目的 ID，不是需求行的 ID —— 前端要拿它去标记候选列表里的行
                "item_ids": [str(item_id) for item_id in item_ids],
            },
            status=status.HTTP_409_CONFLICT,
        )

    @staticmethod
    def _delete_needs_approval_response(row_ids):
        return Response(
            {
                "error": DELETE_NEEDS_APPROVAL_MESSAGE,
                "code": "REQUIREMENT_DELETE_NEEDS_APPROVAL",
                "requirement_ids": [str(row_id) for row_id in row_ids],
            },
            status=status.HTTP_409_CONFLICT,
        )

    def _row_query(self, request, owner, layer):
        """解析列表/导出共用的三个查询维度，返回 (RowQuery, error_response)。"""
        raw_filters = request.query_params.get("filters", "[]")
        try:
            filter_payload = json.loads(raw_filters)
        except (TypeError, ValueError, json.JSONDecodeError):
            filter_payload = None
        if not isinstance(filter_payload, list):
            return None, Response(
                {"filters": "Filters must be a JSON array."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        module_filters = []
        field_filters = []
        for item in filter_payload:
            if isinstance(item, dict) and item.get("field_id") == MODULE_FILTER_FIELD_ID:
                value = item.get("value")
                op = item.get("operator") or "in"
                values = value if isinstance(value, list) else [value]
                module_filters.append((op, values))
            else:
                field_filters.append(item)
        filter_payload = field_filters

        filter_serializer = RequirementFilterSerializer(
            data=filter_payload,
            many=True,
            context={"owner": owner, "fields": layer.fields},
        )
        filter_serializer.is_valid(raise_exception=True)
        return (
            RowQuery(
                # 按需求类型切视图必须在服务端过滤 —— 条目是游标分页的，前端拿到的只是一页
                requirement_type_ids=[
                    item
                    for item in (
                        request.query_params.get("requirement_type_id") or ""
                    ).split(",")
                    if item
                ],
                search=request.query_params.get("search", ""),
                filters=[
                    {
                        "field_id": str(item["field_id"]),
                        "operator": item["operator"],
                        **({"value": item.get("value")} if "value" in item else {}),
                    }
                    for item in filter_serializer.validated_data
                ],
                module_filters=module_filters,
            ),
            None,
        )

    def list(self, request, *args, **kwargs):
        owner, error = self._owner_or_error(require_write=False)
        if error is not None:
            return error

        layer = self.resolve_layer(owner)
        query, error = self._row_query(request, owner, layer)
        if error is not None:
            return error

        queryset = self.list_base_queryset(owner, layer)
        if query.requirement_type_ids:
            queryset = queryset.filter(
                requirement_type_id__in=query.requirement_type_ids
            )

        # 按 id 直取：父项选择器要回显一个可能不在当前页、也不在搜索结果里的行，
        # 需求详情也走这条路（后端没有 retrieve 端点）。
        raw_ids = request.query_params.get("ids")
        if raw_ids:
            try:
                row_ids = drf_serializers.ListField(
                    child=drf_serializers.UUIDField()
                ).run_validation([item for item in raw_ids.split(",") if item])
            except drf_serializers.ValidationError as exc:
                return Response({"ids": exc.detail}, status=status.HTTP_400_BAD_REQUEST)
            queryset = queryset.filter(id__in=row_ids)
        elif request.query_params.get("exclude_closed") in ("true", "1"):
            # 关联选择器（父项下拉等）用：已关闭的需求不进任何选择器。
            # 主列表默认不带；?ids= 回显豁免 —— 已指向已关闭父项的行仍要显示父项标题
            queryset = queryset.exclude(status=RequirementItemStatus.CLOSED)

        raw_status = request.query_params.get("status")
        if raw_status:
            statuses = [item.strip() for item in raw_status.split(",") if item.strip()]
            if statuses:
                queryset = queryset.filter(status__in=statuses)

        # 按模块过滤（含子模块，与左侧模块树的计数口径一致）。库/产品两支共用；
        # queryset 已锁定本作用域，跨作用域的 module_id 展开后与本批行无交集，
        # 自然得到空集，不需要额外校验归属。
        raw_module_id = request.query_params.get("module_id")
        if raw_module_id == "none":
            # 「未归类」：没挂任何模块的行。导入弹窗的模块树要能单独选中这一堆，
            # 否则勾满所有模块也还差它们，且没有任何入口看到它们。
            queryset = queryset.filter(module_id__isnull=True)
        elif raw_module_id:
            try:
                module_id = drf_serializers.UUIDField().run_validation(raw_module_id)
            except drf_serializers.ValidationError as exc:
                return Response(
                    {"module_id": exc.detail}, status=status.HTTP_400_BAD_REQUEST
                )
            queryset = queryset.filter(
                module_id__in=expand_requirement_module_subtree_ids(module_id)
            )
        # 富筛选的「模块」条件与左树选中取交集
        queryset = query.apply_module_filter(queryset)

        # 必须排在 apply_search 之前：搜索/筛选走的是 filter_requirement_row_ids，
        # 它会把整个 queryset 拉进 Python 逐行判定，先缩小范围能直接省下那部分扫描
        queryset = self.apply_scope_filters(request, queryset)
        queryset = query.apply_search(
            queryset, layer, prepare_rows=lambda rows: self.prepare_rows(owner, rows)
        )

        # 只要命中的 id、不分页：导入弹窗「全选 N 条匹配结果」与列表底栏「选择全部 N 条」跨页勾选共用；
        # 顺带吐单表标量门控摘要（items），让跨页全选后的移动/删除/提审按钮无需拉整行也能判定门控
        if request.query_params.get("ids_only") in ("true", "1"):
            can_write = self.can_write(owner)
            owner_product_id = getattr(owner, "product_id", None)
            ids = []
            items = []
            for (
                row_id,
                product_id,
                library_id,
                module_id,
                requirement_type_id,
                version,
                approved_version,
                approved_row_version,
                pending_change_item_id,
                row_status,
            ) in queryset.values_list(
                "id",
                "product_id",
                "library_id",
                "module_id",
                "requirement_type_id",
                "version",
                "approved_version",
                "approved_row_version",
                "pending_change_item_id",
                "status",
            ):
                rid = str(row_id)
                is_reference = bool(
                    owner_product_id and product_id != owner_product_id
                )
                is_locked = pending_change_item_id is not None
                is_approved = (
                    not is_locked
                    and approved_version is not None
                    and version == approved_row_version
                )
                deletable = (
                    not is_locked and not is_reference and approved_version is None
                )
                can_submit_review = bool(
                    can_write
                    and not library_id
                    and not is_locked
                    and row_status != RequirementItemStatus.CLOSED
                    and not is_reference
                    and not is_approved
                )
                ids.append(rid)
                items.append(
                    {
                        "id": rid,
                        "version": version,
                        "is_reference": is_reference,
                        "deletable": deletable,
                        "can_submit_review": can_submit_review,
                        "module_id": str(module_id) if module_id else None,
                        "requirement_type_id": (
                            str(requirement_type_id) if requirement_type_id else None
                        ),
                    }
                )
            return Response({"ids": ids, "items": items}, status=status.HTTP_200_OK)

        queryset = self.annotate_extra(annotate_pending(queryset))
        owner_product_id = getattr(owner, "product_id", None)
        owner_project_id = getattr(owner, "project_id", None)
        if owner_product_id is not None:
            sort_scope = "product"
        elif owner_project_id is not None:
            sort_scope = "project_customer"
        else:
            sort_scope = "library"
        queryset = apply_requirement_sort(
            queryset,
            order_by=request.query_params.get("order_by"),
            order=request.query_params.get("order"),
            fields=layer.fields,
            scope=sort_scope,
            owner_product_id=owner_product_id,
            fallback_ordering=("sort_order", "created_at", "id"),
        )

        return self.paginate(
            request=request,
            queryset=queryset,
            on_results=lambda results: RequirementSerializer(
                results, many=True, context=self._row_context(layer, owner, results)
            ).data,
            default_per_page=20,
            max_per_page=100,
        )

    def list_base_queryset(self, owner, layer):
        """读路径（列表 / 导出 / 附件打包）读哪些行。默认就是 layer.queryset；产品需求会并上
        从产品集引用的行。写路径一律用 layer.queryset，引用行在那里查不到。"""
        return layer.queryset

    def row_scope_identifiers(self, owner):
        """{product_id: 编号前缀}：一批行混着多种前缀时逐行取（产品引用产品集需求）。默认 None。"""
        return None

    def prepare_rows(self, owner, rows):
        """行在筛选判定 / 序列化之前的加工，返回行列表。默认原样。"""
        return rows

    def apply_scope_filters(self, request, queryset):
        """列表的作用域专属过滤。默认什么也不过滤。

        三个作用域共用这一个 list()，但有些筛选只对其中一支有意义（标准库条目的
        「藏掉已导进某产品的条目」就是），塞进公共分支会让另外两支背上无关的查询参数。
        """
        return queryset

    #: 子类是否会在 annotate_extra 里加注解。为 True 时写操作的响应要重读一次补上，
    #: 见 reload_with_extra。
    has_extra_annotations = False

    def annotate_extra(self, queryset):
        """列表额外注解。默认什么也不加。

        标准库条目走的是同一个 list()，但库里的条目不可能被项目引用 —— 让它们也
        背上 project_ids 子查询是白花钱。产品需求那一支自己覆盖。
        """
        return queryset

    def reload_with_extra(self, rows):
        """把写操作返回的行重新读一遍，带上 annotate_extra 的注解。

        必须这么做，不能省：`project_ids` 是注解字段，序列化器拿不到注解时会吐 `[]`
        而不是「未知」。前端的详情抽屉把 PATCH 响应直接当作最新一行存下来
        （use-requirement-detail.ts 的 applyRow），于是改一次优先级就会把「所属项目」
        清空 —— 值是错的，而且看起来像是用户自己解除了关联。

        没有额外注解的子类（标准库）原样返回，不多打一次查询。
        """
        rows = list(rows)
        if not rows or not self.has_extra_annotations:
            return rows
        by_id = {
            row.id: row
            for row in self.annotate_extra(
                self.model.objects.filter(id__in=[row.id for row in rows])
            )
        }
        # 取不到就退回原行：这里只是补注解，不该让写操作因为读不到而失败
        return [by_id.get(row.id, row) for row in rows]

    def create(self, request, *args, **kwargs):
        """新增永不设闸门 —— 新行恒为草稿态，没有已批准内容需要保护。

        整个方法体在一个事务里，**第一件事**就是拿作用域写锁（产品是 Product 行，
        标准库是库行）：sequence_id 用 Max+1 取号，没有这把锁，两个并发的单条创建会
        拿到同一个号然后撞 req_unique_*_sequence。锁的顺序与 bulk_save /
        import_from_library 一致（owner 行 → requirements 行），所以不会与它们死锁。

        校验留在锁内是刻意的 —— 与 bulk_save 现有写法一致。挪到锁外要多跑一遍
        resolve_layer，代价更大，而且两次解析出的 owner 可能不一致。
        """
        try:
            with transaction.atomic():
                owner, error = self._owner_or_error(
                    for_update=True,
                    permission_key=self.permission_key_for("create"),
                )
                if error is not None:
                    return error
                layer = self.resolve_layer(owner)
                serializer = RequirementCreateSerializer(
                    data=request.data,
                    context={
                        "owner": owner,
                        "parent_queryset": layer.queryset,
                        "requirement_type_resolver": layer.requirement_type_resolver,
                        "default_requirement_type_id": layer.default_requirement_type_id,
                    },
                )
                serializer.is_valid(raise_exception=True)
                builtin = dict(serializer.validated_data["builtin"])
                # 新行一律从「未开始」开始，客户端传什么状态都不算数
                builtin["status"] = RequirementItemStatus.NOT_STARTED
                has_assignee_ids = "assignee_ids" in serializer.validated_data
                if getattr(owner, "project_id", None) and has_assignee_ids:
                    a_ids = serializer.validated_data["assignee_ids"]
                    builtin["assignee_id"] = a_ids[0] if a_ids else None
                row = layer.insert(
                    data=serializer.validated_data["data"],
                    builtin=builtin,
                    requirement_type_id=serializer.validated_data["requirement_type_id"],
                    actor=request.user,
                    before_id=serializer.validated_data.get("before_id"),
                    after_id=serializer.validated_data.get("after_id"),
                    # 左侧树选中模块后新建自动挂靠；serializer 已校验同作用域
                    module_id=serializer.validated_data.get("module_id"),
                    # 库条目手填编号（可不带，工厂补「库标识-序号」占位编号；产品路径无值）
                    code=serializer.validated_data.get("code"),
                )
                extra_fields = []
                if "attachments" in serializer.validated_data:
                    row.attachments = serializer.validated_data["attachments"]
                    extra_fields.append("attachments")
                if getattr(owner, "project_id", None):
                    for col in (
                        "customer_category_id",
                        "customer_source_id",
                        "customer_stakeholder_ids",
                        "origin_ref",
                    ):
                        if col in serializer.validated_data:
                            setattr(row, col, serializer.validated_data[col])
                            extra_fields.append(col)
                if extra_fields:
                    row.save(update_fields=[*extra_fields, "updated_at"])

                if getattr(owner, "project_id", None):
                    from plane.db.models import CustomerRequirementAcceptanceCriterion
                    from plane.utils.customer_requirement_workbench import (
                        record_customer_lifecycle_log,
                        sync_customer_requirement_assignees,
                    )

                    if has_assignee_ids:
                        sync_customer_requirement_assignees(
                            row,
                            serializer.validated_data["assignee_ids"],
                            actor=request.user,
                        )
                    elif row.assignee_id:
                        sync_customer_requirement_assignees(
                            row,
                            [row.assignee_id],
                            actor=request.user,
                        )

                    first_ac = (
                        serializer.validated_data.get("first_acceptance_criterion") or ""
                    ).strip()
                    if first_ac:
                        CustomerRequirementAcceptanceCriterion.objects.create(
                            workspace_id=row.workspace_id,
                            project_id=row.project_id,
                            requirement=row,
                            code="AC-1",
                            text=first_ac,
                            method="internal",
                            status="pending",
                            sort_order=1000,
                            created_by=request.user,
                            updated_by=request.user,
                        )
                    prefix = layer.serializer_context.get("scope_identifier") or "UR"
                    record_customer_lifecycle_log(
                        row,
                        actor=request.user,
                        action=f"录入客户需求 {prefix}-{row.sequence_id}：{row.title}",
                        tone="info",
                        verb="created",
                    )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            RequirementSerializer(
                row, context=self._row_context(layer, owner, [row])
            ).data,
            status=status.HTTP_201_CREATED,
        )

    def partial_update(self, request, *args, pk=None, **kwargs):
        owner, error = self._owner_or_error()
        if error is not None:
            return error
        layer = self.resolve_layer(owner)
        # 先取这一行绑定的需求类型 —— data 要按它自己的字段校验，而不是全部类型的并集
        row_requirement_type_id = (
            layer.queryset.filter(id=pk).values_list("requirement_type_id", flat=True).first()
        )
        if row_requirement_type_id is None:
            return Response(
                {"error": "Requirement not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        specs = layer.requirement_type_resolver.specs(row_requirement_type_id)
        try:
            return self._partial_update_locked(request, layer, owner, specs, pk)
        except IntegrityError:
            # 两个并发 PATCH 把不同行改成同一个编号：查重都通过、落库撞
            # req_unique_library_code_active。整个事务已回滚，这里翻译成
            # 与 serializer 同码的 400
            return Response(
                {
                    "error": "The code is already used by another item.",
                    "code": "REQUIREMENT_CODE_ALREADY_EXISTS",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

    def _partial_update_locked(self, request, layer, owner, specs, pk):
        with transaction.atomic():
            row = layer.queryset.select_for_update().filter(id=pk).first()
            if row is None:
                return Response(
                    {"error": "Requirement not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            # 闸门就放在已经锁住的这一行上，零额外查询。锁优先于 closed
            if row.pending_change_item_id:
                return self._locked_response(
                    [row.id],
                    change_request_id=row.pending_change_item.change_request_id,
                )
            # 已关闭的需求内容只读；状态本身走独立的 set_status 端点（重开）
            if row.status == RequirementItemStatus.CLOSED:
                return self._closed_response([row.id])

            serializer = RequirementUpdateSerializer(
                data=request.data,
                context={
                    "owner": owner,
                    "fields": specs,
                    "parent_queryset": layer.queryset,
                    "row_id": pk,
                    "current_row": row,
                },
            )
            serializer.is_valid(raise_exception=True)
            if row.version != serializer.validated_data["version"]:
                return Response(
                    {
                        "error": "The requirement was updated by another request.",
                        "code": "REQUIREMENT_VERSION_CONFLICT",
                        "current_version": row.version,
                    },
                    status=status.HTTP_409_CONFLICT,
                )
            # 前快照与 was_approved 都要在改动之前抓，且用这个 select_for_update 到的实例
            before = requirement_content_values(row)
            was_approved = row_was_approved(row)
            old_assignee_id = row.assignee_id
            old_assignee_ids = set()
            if getattr(owner, "project_id", None):
                from plane.db.models import CustomerRequirementAssignee

                old_assignee_ids = {
                    str(uid)
                    for uid in CustomerRequirementAssignee.objects.filter(
                        requirement_id=row.id
                    ).values_list("assignee_id", flat=True)
                }
                if not old_assignee_ids and old_assignee_id:
                    old_assignee_ids = {str(old_assignee_id)}

            for column, value in serializer.validated_data["builtin"].items():
                # status 不由内容路径写（见 ROW_WRITABLE_BUILTIN_COLUMNS）
                if column in ROW_WRITABLE_BUILTIN_COLUMNS:
                    setattr(row, column, value)
            has_assignee_ids = "assignee_ids" in serializer.validated_data
            if getattr(owner, "project_id", None) and has_assignee_ids:
                a_ids = serializer.validated_data["assignee_ids"]
                row.assignee_id = a_ids[0] if a_ids else None
            # 库条目手填编号；serializer 已 strip + 查重。单条 PATCH 只锁行不锁库，
            # 并发窗口由唯一约束兜底（IntegrityError 在 atomic 外转 400）
            code_touched = "code" in serializer.validated_data
            if code_touched:
                row.code = serializer.validated_data["code"]
            row.data = serializer.validated_data["data"]
            # 需求级附件：不带 = 不改（与 code 同语义）；它算内容，走这条闸门齐全的路径
            attachments_touched = "attachments" in serializer.validated_data
            if attachments_touched:
                row.attachments = serializer.validated_data["attachments"]

            customer_ext_fields = []
            if getattr(owner, "project_id", None):
                for col in (
                    "customer_category_id",
                    "customer_source_id",
                    "customer_stakeholder_ids",
                    "origin_ref",
                ):
                    if col in serializer.validated_data:
                        setattr(row, col, serializer.validated_data[col])
                        customer_ext_fields.append(col)

            row.version += 1
            row.updated_by = request.user
            content_unchanged = resync_approved_row_version(
                row, before=before, was_approved=was_approved
            )
            rejected_cleared = False
            if (
                getattr(owner, "project_id", None)
                and row.last_change_rejected
                and requirement_content_values(row) != before
            ):
                row.last_change_rejected = False
                rejected_cleared = True

            row.save(
                update_fields=[
                    *ROW_WRITABLE_BUILTIN_COLUMNS,
                    *(["code"] if code_touched else []),
                    "data",
                    *(["attachments"] if attachments_touched else []),
                    *customer_ext_fields,
                    *(["last_change_rejected"] if rejected_cleared else []),
                    "version",
                    "approved_row_version",
                    "updated_at",
                    "updated_by",
                ]
            )
            if getattr(owner, "project_id", None):
                from plane.utils.customer_requirement_workbench import (
                    record_customer_lifecycle_log,
                    sync_customer_requirement_assignees,
                )

                if has_assignee_ids:
                    sync_customer_requirement_assignees(
                        row,
                        serializer.validated_data["assignee_ids"],
                        actor=request.user,
                    )
                elif row.assignee_id != old_assignee_id:
                    sync_customer_requirement_assignees(
                        row,
                        [row.assignee_id] if row.assignee_id else [],
                        actor=request.user,
                    )

                if not content_unchanged and was_approved:
                    record_customer_lifecycle_log(
                        row,
                        actor=request.user,
                        action="修改了需求定义或核心属性，状态转为「变更中」",
                        tone="warn",
                        verb="updated",
                    )
                else:
                    record_customer_lifecycle_log(
                        row,
                        actor=request.user,
                        action="更新了需求定义或核心属性",
                        tone="info",
                        verb="updated",
                    )
        [row] = self.reload_with_extra([row])
        # 邮件：换了负责人，即时告诉新负责人（批量保存和 Excel 导入不发）
        if getattr(owner, "project_id", None) and has_assignee_ids:
            new_assigned = [
                uid
                for uid in (str(x) for x in serializer.validated_data["assignee_ids"])
                if uid not in old_assignee_ids
            ]
            if new_assigned:
                emit(
                    "requirement.assigned",
                    "requirement",
                    row.id,
                    actor_id=request.user.id,
                    summary=f"{request.user.display_name} 将需求指派给你",
                    extra_roles={"new_assignee": new_assigned},
                )
        elif row.assignee_id and row.assignee_id != old_assignee_id:
            emit(
                "requirement.assigned",
                "requirement",
                row.id,
                actor_id=request.user.id,
                summary=f"{request.user.display_name} 将需求指派给你",
                extra_roles={"new_assignee": [row.assignee_id]},
            )
        return Response(
            RequirementSerializer(
                row, context=self._row_context(layer, owner, [row])
            ).data,
            status=status.HTTP_200_OK,
        )

    def adjacent(self, request, *args, pk=None, **kwargs):
        """按默认排序（sort_order, created_at, id）返回当前需求条目的上一条与下一条。"""
        owner, error = self._owner_or_error(require_write=False)
        if error is not None:
            return error
        layer = self.resolve_layer(owner)
        base_qs = self.list_base_queryset(owner, layer)
        current = base_qs.filter(id=pk).only("id", "sort_order", "created_at").first()
        if current is None:
            return Response(
                {"error": "Requirement not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        prev_row, next_row = find_adjacent_objects(
            base_qs,
            current,
            [("sort_order", "asc"), ("created_at", "asc"), ("id", "asc")],
            only_fields=(
                "id",
                "title",
                "code",
                "sequence_id",
                "library_id",
                "product_id",
                "origin_product_id",
                "origin_sequence_id",
                "sub_sequence_id",
                "sort_order",
                "created_at",
            ),
        )

        neighbors = [r for r in (prev_row, next_row) if r is not None]
        origin_ids = origin_identifier_map(neighbors) if neighbors else {}
        row_scope_ids = self.row_scope_identifiers(owner) or {}
        scope_identifier = layer.serializer_context.get("scope_identifier")

        def _display_id(row):
            if row.library_id:
                return row.code or ""
            converted = converted_display_id(row, origin_ids)
            if converted:
                return converted
            prefix = row_scope_ids.get(row.product_id) or scope_identifier
            if not prefix or row.sequence_id is None:
                return ""
            return f"{prefix}-{row.sequence_id}"

        def _serialize(row):
            if row is None:
                return None
            return {
                "id": str(row.id),
                "identifier": _display_id(row),
                "title": row.title or "",
            }

        return Response(
            {"prev": _serialize(prev_row), "next": _serialize(next_row)},
            status=status.HTTP_200_OK,
        )

    def batch_download_attachments(self, request, *args, pk=None, **kwargs):
        """需求级附件多选打 ZIP。`?asset_ids=a,b`，只认这一行 attachments 里引用的资产。

        读路径：产品可见 / 库存在即可，与单个下载（工作区级资产端点）同口径。
        """
        owner, error = self._owner_or_error(require_write=False)
        if error is not None:
            return error
        layer = self.resolve_layer(owner)
        row = self.list_base_queryset(owner, layer).filter(id=pk).only("id", "attachments").first()
        if row is None:
            return Response(
                {"error": "Requirement not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        try:
            asset_ids = [
                UUID(item.strip())
                for item in (request.query_params.get("asset_ids") or "").split(",")
                if item.strip()
            ]
        except ValueError:
            return Response(
                {"error": "Invalid asset_ids"}, status=status.HTTP_400_BAD_REQUEST
            )
        if not asset_ids:
            return Response(
                {"error": "asset_ids is required"}, status=status.HTTP_400_BAD_REQUEST
            )
        referenced = {
            str(item.get("asset_id"))
            for item in (row.attachments or [])
            if isinstance(item, dict) and item.get("asset_id")
        }
        for val in (row.data or {}).values():
            if isinstance(val, list):
                for entry in val:
                    if isinstance(entry, dict):
                        if entry.get("asset_id"):
                            referenced.add(str(entry["asset_id"]))
                        elif isinstance(entry.get("values"), dict):
                            for sub_val in entry["values"].values():
                                if isinstance(sub_val, list):
                                    for sub_item in sub_val:
                                        if isinstance(sub_item, dict) and sub_item.get("asset_id"):
                                            referenced.add(str(sub_item["asset_id"]))
        if any(str(asset_id) not in referenced for asset_id in asset_ids):
            return Response(
                {"error": "Some assets do not belong to this requirement."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        assets = list(
            FileAsset.objects.filter(
                pk__in=asset_ids,
                workspace_id=owner.workspace_id,
                entity_type=FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT,
                is_deleted=False,
                is_uploaded=True,
            ).order_by("-created_at")
        )
        if not assets:
            return Response(
                {"error": "No downloadable files found"},
                status=status.HTTP_404_NOT_FOUND,
            )
        assets, skipped = split_downloadable(request, assets)
        if not assets:
            return Response(
                {"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN
            )
        name_overrides = {
            str(item.get("asset_id")): str(item.get("name") or "")
            for item in (row.attachments or [])
            if isinstance(item, dict) and item.get("asset_id") and item.get("name")
        }
        return build_assets_zip_response(
            request=request,
            assets=assets,
            zip_filename="requirement-attachments.zip",
            skipped=len(skipped),
            name_overrides=name_overrides,
        )

    def _check_deletable(self, rows):
        """返回 error_response 或 None。

        草稿直接删，已通过审批的要走评审 —— 从未通过审批的行没有任何已批准内容需要
        保护，为它拉一轮审批只会让人在录入阶段失去耐心。
        """
        locked = [row.id for row in rows if row.pending_change_item_id]
        if locked:
            return self._locked_response(locked)
        approved = [row.id for row in rows if row.approved_version is not None]
        if approved:
            return self._delete_needs_approval_response(approved)
        return None

    def destroy(self, request, *args, pk=None, **kwargs):
        owner, error = self._owner_or_error(
            permission_key=self.permission_key_for("delete")
        )
        if error is not None:
            return error
        layer = self.resolve_layer(owner)
        row = layer.queryset.filter(id=pk).first()
        if row is None:
            return Response(
                {"error": "Requirement not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        error = self._check_deletable([row])
        if error is not None:
            return error
        with transaction.atomic():
            row.delete()
            soft_delete_requirement_references([row.id])
        return Response(status=status.HTTP_204_NO_CONTENT)

    def bulk_destroy(self, request, *args, **kwargs):
        owner, error = self._owner_or_error(
            permission_key=self.permission_key_for("delete")
        )
        if error is not None:
            return error
        layer = self.resolve_layer(owner)
        ids_serializer = drf_serializers.ListField(
            child=drf_serializers.UUIDField(), allow_empty=False
        )
        try:
            row_ids = ids_serializer.run_validation(request.data.get("ids"))
        except drf_serializers.ValidationError as exc:
            return Response({"ids": exc.detail}, status=status.HTTP_400_BAD_REQUEST)
        rows = list(layer.queryset.filter(id__in=row_ids))
        if len(rows) != len(set(row_ids)):
            return Response(
                {"ids": "One or more requirements were not found."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # 全有或全无：批量端点的部分成功是前端不可恢复状态的来源
        error = self._check_deletable(rows)
        if error is not None:
            return error
        with transaction.atomic():
            layer.queryset.filter(id__in=row_ids).delete()
            soft_delete_requirement_references(row_ids)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def bulk_save(self, request, *args, **kwargs):
        with transaction.atomic():
            owner, error = self._owner_or_error(for_update=True)
            if error is not None:
                return error
            layer = self.resolve_layer(owner)

            rows_by_id = {row.id: row for row in layer.queryset}
            serializer = RequirementBatchSaveSerializer(
                data=request.data,
                context={
                    "owner": owner,
                    "parent_queryset": layer.queryset,
                    "requirement_type_resolver": layer.requirement_type_resolver,
                    "default_requirement_type_id": layer.default_requirement_type_id,
                    # 每行按自己绑定的需求类型校验
                    "row_requirement_types": {
                        row_id: row.requirement_type_id
                        for row_id, row in rows_by_id.items()
                    },
                    # 未提交的内置列沿用行上的当前值，见 validate_requirement_builtin_values
                    "rows_by_id": rows_by_id,
                },
            )
            serializer.is_valid(raise_exception=True)
            error = self._batch_permission_error(
                owner,
                creates=serializer.validated_data["creates"],
                deletes=serializer.validated_data["deletes"],
            )
            if error is not None:
                return error

            # 锁定 / 已关闭 / 「已确认不能直接删」折进现成的 conflicts 形状，
            # 前端不必学新的错误结构。已关闭只拦内容更新，不拦删除
            conflicts = []
            for update in serializer.validated_data["updates"]:
                row = rows_by_id.get(update["id"])
                if row is None:
                    continue
                if row.pending_change_item_id:
                    conflicts.append({"id": str(row.id), "reason": "in_review"})
                elif row.status == RequirementItemStatus.CLOSED:
                    conflicts.append({"id": str(row.id), "reason": "closed"})
            for delete in serializer.validated_data["deletes"]:
                row = rows_by_id.get(delete["id"])
                if row is None:
                    continue
                if row.pending_change_item_id:
                    conflicts.append({"id": str(row.id), "reason": "in_review"})
                elif row.approved_version is not None:
                    conflicts.append({"id": str(row.id), "reason": "needs_approval"})
            if conflicts:
                return Response(
                    {
                        "error": "One or more requirements cannot be saved right now.",
                        "code": "REQUIREMENT_BATCH_CONFLICT",
                        "conflicts": conflicts,
                    },
                    status=status.HTTP_409_CONFLICT,
                )

            creates = []
            for payload in serializer.validated_data["creates"]:
                payload = dict(payload)
                payload["builtin"] = {
                    **payload["builtin"],
                    "status": RequirementItemStatus.NOT_STARTED,
                }
                creates.append(payload)

            try:
                created, updated, deleted_ids = layer.save_batch(
                    creates=creates,
                    updates=serializer.validated_data["updates"],
                    deletes=serializer.validated_data["deletes"],
                    actor=request.user,
                )
            except RequirementBatchConflict as exc:
                return Response(
                    {
                        "error": "One or more requirements changed before the batch was saved.",
                        "code": "REQUIREMENT_BATCH_CONFLICT",
                        "conflicts": exc.conflicts,
                    },
                    status=status.HTTP_409_CONFLICT,
                )

        # 写路径同样要补注解，否则网格的 syncRequirements 会把空的 project_ids
        # 合并回当前页，抽屉再从那一页取种子行
        updated = self.reload_with_extra(updated)
        context = self._row_context(
            layer, owner, [row for _, row in created] + list(updated)
        )
        return Response(
            {
                "created": [
                    {
                        "client_id": str(client_id),
                        "requirement": RequirementSerializer(row, context=context).data,
                    }
                    for client_id, row in created
                ],
                "updated": RequirementSerializer(
                    updated, many=True, context=context
                ).data,
                "deleted_ids": [str(row_id) for row_id in deleted_ids],
            },
            status=status.HTTP_200_OK,
        )

    def set_module(self, request, *args, **kwargs):
        """批量挂靠 / 移动需求到模块（module_id 显式传 null = 移回「全部」）。

        旁路 `.update()` 写入：模块不是内容，不 bump version、不碰
        approved_row_version，也不判 locked / closed —— 模块轴与评审轴、状态轴
        正交（口径同项目侧的状态写入口 set_requirement_status）。
        """
        owner, error = self._owner_or_error()
        if error is not None:
            return error
        layer = self.resolve_layer(owner)

        serializer = RequirementSetModuleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        requirement_ids = serializer.validated_data["requirement_ids"]
        module_id = serializer.validated_data["module_id"]

        if module_id is not None:
            scope = module_scope_filter(owner)
            if scope is None or not RequirementModule.objects.filter(
                id=module_id, **scope
            ).exists():
                return Response(
                    {"module_id": "The module was not found."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        found_ids = set(
            layer.queryset.filter(id__in=requirement_ids).values_list("id", flat=True)
        )
        missing = [str(rid) for rid in requirement_ids if rid not in found_ids]
        if missing:
            return Response(
                {
                    "error": "One or more requirements were not found.",
                    "requirement_ids": missing,
                },
                status=status.HTTP_404_NOT_FOUND,
            )

        set_requirement_module(
            layer.queryset,
            requirement_ids,
            module_id=module_id,
            actor=request.user,
        )
        return Response(
            {"updated_ids": [str(rid) for rid in requirement_ids]},
            status=status.HTTP_200_OK,
        )

    def count_referenced_ids(self, owner, missing_ids):
        """写路径未命中的 ID 里有多少是产品集引用进本产品的只读行。默认 0。"""
        return 0

    def bulk_update_properties(self, request, *args, **kwargs):
        """勾选后的批量修改属性（支持整条需求级修改 + 按子表单记录行单独勾选精准修改/批量删除）。

        只读行（产品集引用 / 评审中 / 未同时重开的已关闭 / 单边日期冲突）自动跳过并计数返回：
        - 状态轴与评审轴正交：评审中、已关闭的行也能改状态；引用行整条只读跳过。
        - 已关闭的行若同时将状态改为非 closed 值（重开），排期与自定义字段一并放行写入。
        - 已通过（approved）的行只改状态或排期四列时经 resync_approved_row_version 保住 approved；
          改动根自定义字段或子表单记录实质值则自动进入 modified（已改动）。
        """
        owner, error = self._owner_or_error(
            permission_key=self.permission_key_for("edit")
        )
        if error is not None:
            return error
        layer = self.resolve_layer(owner)

        serializer = RequirementBulkUpdateSerializer(
            data=request.data,
            context={"owner": owner, "fields": layer.fields},
        )
        serializer.is_valid(raise_exception=True)
        validated = serializer.validated_data

        requirement_ids = validated["requirement_ids"]
        visible_id_set = set(validated.get("visible_ids") or [])
        subform_op = validated.get("subform_operation")
        has_status = "status" in validated
        target_status = validated.get("status")
        planning_keys = [
            key
            for key in ("priority", "assignee_id", "start_date", "target_date")
            if key in validated
        ]
        custom_changes = validated.get("custom_fields") or {}
        subform_changes = validated.get("subform_fields") or {}
        has_row_write = bool(
            planning_keys or custom_changes or subform_changes or subform_op
        )

        type_field_ids = {
            str(type_id): {
                str(field_attr(field, "id"))
                for field in type_fields
                if field_attr(field, "parent_field_id") is None
                and bool(field_attr(field, "is_active", True))
            }
            for type_id, type_fields in (layer.fields_by_requirement_type or {}).items()
        }

        now = timezone.now()
        actor_id = request.user.id
        status_labels = dict(RequirementItemStatus.choices)

        with transaction.atomic():
            rows = list(
                layer.queryset.select_for_update().filter(id__in=requirement_ids)
            )
            found_ids = {row.id for row in rows}
            missing_ids = [rid for rid in requirement_ids if rid not in found_ids]
            skipped_reference = (
                self.count_referenced_ids(owner, missing_ids) if missing_ids else 0
            )

            skipped_in_review = 0
            skipped_closed = 0
            skipped_date_conflict = 0
            skipped_empty_subform = 0
            updated_subrow_count = 0
            updated_ids = []
            status_only_ids = []
            status_changed_pairs = []
            rows_to_bulk_update = []

            if subform_op is not None:
                op_action = subform_op["action"]
                op_form_id = subform_op["form_id"]
                op_form_name = subform_op["form_name"]
                op_form_required = subform_op["form_is_required"]
                op_targets = subform_op["targets_by_req"]
                op_values = subform_op["values"]

                for row in rows:
                    if row.pending_change_item_id is not None:
                        skipped_in_review += 1
                        continue
                    if row.status == RequirementItemStatus.CLOSED:
                        skipped_closed += 1
                        continue
                    allowed_ids = type_field_ids.get(
                        str(row.requirement_type_id), set()
                    )
                    if op_form_id not in allowed_ids:
                        continue

                    target_sub_ids = op_targets.get(row.id, set())
                    if not target_sub_ids:
                        continue
                    existing_subrows = list((row.data or {}).get(op_form_id) or [])

                    if op_action == "delete":
                        kept_subrows = [
                            sub_row
                            for sub_row in existing_subrows
                            if not (
                                isinstance(sub_row, dict)
                                and str(sub_row.get("id")) in target_sub_ids
                            )
                        ]
                        removed_count = len(existing_subrows) - len(kept_subrows)
                        if removed_count == 0:
                            continue
                        if op_form_required and len(kept_subrows) == 0:
                            transaction.set_rollback(True)
                            return Response(
                                {
                                    "error": f"「{op_form_name}」为必填子表单，每条需求至少需保留 1 条子记录。"
                                },
                                status=status.HTTP_400_BAD_REQUEST,
                            )
                        before = requirement_content_values(row)
                        was_approved = row_was_approved(row)
                        next_data = dict(row.data or {})
                        next_data[op_form_id] = kept_subrows
                        row.data = next_data
                        updated_subrow_count += removed_count
                    else:
                        matched_count = 0
                        next_subrows = []
                        for sub_row in existing_subrows:
                            if (
                                isinstance(sub_row, dict)
                                and str(sub_row.get("id")) in target_sub_ids
                            ):
                                matched_count += 1
                                next_vals = dict(sub_row.get("values") or {})
                                for cid, next_val in op_values.items():
                                    cur_val = next_vals.get(cid)
                                    if cur_val in (None, "", []) and next_val in (
                                        None,
                                        "",
                                        [],
                                    ):
                                        continue
                                    next_vals[cid] = next_val
                                next_subrows.append(
                                    {**sub_row, "values": next_vals}
                                )
                            else:
                                next_subrows.append(sub_row)
                        if matched_count == 0:
                            continue
                        before = requirement_content_values(row)
                        was_approved = row_was_approved(row)
                        next_data = dict(row.data or {})
                        next_data[op_form_id] = next_subrows
                        row.data = next_data
                        updated_subrow_count += matched_count

                    row.version += 1
                    resync_approved_row_version(
                        row, before=before, was_approved=was_approved
                    )
                    row.updated_at = now
                    row.updated_by_id = actor_id
                    rows_to_bulk_update.append(row)
                    updated_ids.append(row.id)
            else:
                only_subform_requested = (
                    bool(subform_changes)
                    and not has_status
                    and not planning_keys
                    and not custom_changes
                )
                for row in rows:
                    is_in_review = row.pending_change_item_id is not None
                    was_closed = row.status == RequirementItemStatus.CLOSED
                    is_reopening = (
                        has_status and target_status != RequirementItemStatus.CLOSED
                    )

                    can_write_row = False
                    if has_row_write:
                        if is_in_review:
                            skipped_in_review += 1
                        elif was_closed and not is_reopening:
                            skipped_closed += 1
                        else:
                            next_start = (
                                validated["start_date"]
                                if "start_date" in validated
                                else row.start_date
                            )
                            next_target = (
                                validated["target_date"]
                                if "target_date" in validated
                                else row.target_date
                            )
                            if (
                                next_start
                                and next_target
                                and next_start > next_target
                            ):
                                skipped_date_conflict += 1
                            else:
                                can_write_row = True

                    if not can_write_row:
                        if has_status and row.status != target_status:
                            if (
                                target_status == RequirementItemStatus.CLOSED
                                and getattr(owner, "project_id", None)
                                and row.pending_change_item_id
                            ):
                                if not has_row_write:
                                    skipped_in_review += 1
                                continue
                            status_changed_pairs.append((row.id, row.status))
                            status_only_ids.append(row.id)
                            updated_ids.append(row.id)
                        continue

                    allowed_ids = type_field_ids.get(
                        str(row.requirement_type_id), set()
                    )
                    applicable_subforms = {
                        fid: cmap
                        for fid, cmap in subform_changes.items()
                        if fid in allowed_ids
                    }
                    if only_subform_requested:
                        has_any_subrows = any(
                            bool((row.data or {}).get(fid))
                            for fid in applicable_subforms
                        )
                        if not has_any_subrows:
                            skipped_empty_subform += 1
                            continue

                    before = requirement_content_values(row)
                    was_approved = row_was_approved(row)

                    if has_status:
                        if row.status != target_status:
                            status_changed_pairs.append((row.id, row.status))
                        row.status = target_status
                        if target_status == RequirementItemStatus.CLOSED:
                            row.close_reason_id = validated.get("close_reason_id")
                            row.close_reason_note = (
                                validated.get("close_reason_note") or ""
                            )
                            row.closed_at = now
                        else:
                            row.close_reason_id = None
                            row.close_reason_note = ""
                            row.closed_at = None

                    for key in planning_keys:
                        setattr(row, key, validated[key])

                    if custom_changes or applicable_subforms:
                        next_data = dict(row.data or {})
                        for fid, next_val in custom_changes.items():
                            if fid not in allowed_ids:
                                continue
                            cur_val = next_data.get(fid)
                            if cur_val in (None, "", []) and next_val in (
                                None,
                                "",
                                [],
                            ):
                                continue
                            next_data[fid] = next_val

                        for fid, child_map in applicable_subforms.items():
                            existing_subrows = list(next_data.get(fid) or [])
                            if not existing_subrows:
                                continue
                            next_subrows = []
                            for sub_row in existing_subrows:
                                if not isinstance(sub_row, dict):
                                    next_subrows.append(sub_row)
                                    continue
                                updated_subrow_count += 1
                                next_vals = dict(sub_row.get("values") or {})
                                for cid, next_val in child_map.items():
                                    cur_val = next_vals.get(cid)
                                    if cur_val in (None, "", []) and next_val in (
                                        None,
                                        "",
                                        [],
                                    ):
                                        continue
                                    next_vals[cid] = next_val
                                next_subrows.append({**sub_row, "values": next_vals})
                            next_data[fid] = next_subrows

                        row.data = next_data

                    row.version += 1
                    resync_approved_row_version(
                        row, before=before, was_approved=was_approved
                    )
                    row.updated_at = now
                    row.updated_by_id = actor_id
                    rows_to_bulk_update.append(row)
                    updated_ids.append(row.id)

            if status_only_ids:
                set_requirements_status_bulk(
                    status_only_ids,
                    status=target_status,
                    actor=request.user,
                    close_reason_id=validated.get("close_reason_id"),
                    close_reason_note=validated.get("close_reason_note") or "",
                )

            if rows_to_bulk_update:
                update_fields = list(
                    dict.fromkeys(
                        [
                            "version",
                            "approved_row_version",
                            "updated_at",
                            "updated_by_id",
                            *planning_keys,
                            *(
                                ["data"]
                                if (
                                    custom_changes
                                    or subform_changes
                                    or subform_op is not None
                                )
                                else []
                            ),
                            *(
                                [
                                    "status",
                                    "close_reason_id",
                                    "close_reason_note",
                                    "closed_at",
                                ]
                                if has_status
                                else []
                            ),
                        ]
                    )
                )
                Requirement.objects.bulk_update(
                    rows_to_bulk_update, update_fields, batch_size=500
                )

            if status_changed_pairs and (
                getattr(owner, "product_id", None) or getattr(owner, "project_id", None)
            ):
                origin = request.META.get("HTTP_ORIGIN") or ""
                notify_events = [
                    {
                        "event": "requirement.status_changed",
                        "entity_type": "requirement",
                        "entity_id": str(req_id),
                        "summary": (
                            f"状态 {status_labels.get(old_status, old_status)} → "
                            f"{status_labels.get(target_status, target_status)}"
                        ),
                    }
                    for req_id, old_status in status_changed_pairs
                ]
                transaction.on_commit(
                    lambda events=notify_events, actor=str(actor_id), req_origin=origin: (
                        emit_bulk_notify_events.delay(
                            events, actor_id=actor, origin=req_origin
                        )
                    )
                )

        updated_id_set = set(updated_ids)
        return_row_ids = (
            (updated_id_set & visible_id_set)
            if visible_id_set
            else (updated_id_set if len(updated_id_set) <= 100 else set())
        )
        serialized_rows = []
        if return_row_ids:
            refreshed = list(
                self.annotate_extra(annotate_pending(layer.queryset)).filter(
                    id__in=return_row_ids
                )
            )
            serialized_rows = RequirementSerializer(
                refreshed,
                many=True,
                context=self._row_context(layer, owner, refreshed),
            ).data

        return Response(
            {
                "updated_count": len(updated_ids),
                "updated_subrow_count": updated_subrow_count,
                "updated_ids": [str(rid) for rid in updated_ids],
                "updated_rows": serialized_rows,
                "skipped": {
                    "in_review": skipped_in_review,
                    "closed": skipped_closed,
                    "reference": skipped_reference,
                    "date_conflict": skipped_date_conflict,
                    "empty_subform": skipped_empty_subform,
                },
            },
            status=status.HTTP_200_OK,
        )

    def _already_imported_item_ids(self, layer, library, item_ids):
        """这一批里已经在本作用域、且还没被删掉的库条目，保持请求里的顺序。

        目标行指不回库条目的 UUID（一条库条目可以被导入无数次，反向指针没有单值可存），
        只留了 (source_library_id, source_sequence_id) 这对逻辑编号，所以要先把选中的
        条目翻成库内序号再比。软删的行不算数 —— 产品里删掉之后就该能重新导。
        """
        imported = set(
            layer.queryset.filter(source_library_id=library.id).values_list(
                "source_sequence_id", flat=True
            )
        )
        if not imported:
            return []
        sequence_by_item = dict(
            Requirement.objects.filter(library=library, id__in=item_ids).values_list(
                "id", "sequence_id"
            )
        )
        return [
            item_id
            for item_id in item_ids
            if sequence_by_item.get(item_id) in imported
        ]

    def import_from_library(self, request, *args, **kwargs):
        """把标准库里的条目导入成本作用域的需求行。只有新增。

        唯一的闸门是「不许重复导入」：本批里只要有一条已经在本作用域（且没被删掉），
        整个请求报 409，一条都不落库。全有或全无 —— 部分成功会让用户分不清哪些进了、
        哪些没进，而这个端点本来就是一次点击对应一批。

        闸门在拿到作用域写锁之后、落库之前判，所以两个人同时导同一批时后一个会看到
        前一个的结果，不会双双落库。弹窗侧的候选池过滤只是读时快照，挡不住并发。
        """
        with transaction.atomic():
            owner, error = self._owner_or_error(
                    for_update=True,
                    permission_key=PermissionKey.PROJECT_REQUIREMENT_CREATE,
                )
            if error is not None:
                return error
            layer = self.resolve_layer(owner)

            serializer = RequirementImportSerializer(
                data=request.data, context={"owner": owner}
            )
            serializer.is_valid(raise_exception=True)

            library = self.resolve_library(serializer.validated_data["library_id"])
            if library is None:
                return Response(
                    {"error": "Requirement library not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            mismatch = self.library_import_error(owner, library)
            if mismatch is not None:
                return Response(
                    {"error": mismatch, "code": TEMPLATE_MISMATCH_CODE},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            module_id = serializer.validated_data.get("module_id")
            module_filter = module_scope_filter(owner)
            if module_id and (
                module_filter is None
                or not RequirementModule.objects.filter(id=module_id, **module_filter).exists()
            ):
                return Response(
                    {"error": "目标模块不存在。"}, status=status.HTTP_400_BAD_REQUEST
                )

            duplicates = self._already_imported_item_ids(
                layer, library, serializer.validated_data["item_ids"]
            )
            if duplicates:
                return self._already_imported_response(duplicates)

            try:
                created, _, _ = layer.import_items(
                    library=library,
                    item_ids=serializer.validated_data["item_ids"],
                    actor=request.user,
                    before_id=serializer.validated_data.get("before_id"),
                    after_id=serializer.validated_data.get("after_id"),
                    module_id=module_id,
                    include_submodules=serializer.validated_data.get(
                        "include_submodules", False
                    ),
                    assignee_id=serializer.validated_data.get("assignee_id"),
                )
            except ValueError as exc:
                return Response(
                    {"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST
                )

        created_rows = [row for _, row in created]
        context = {
            **self._serializer_context(layer, owner),
            # 来源编号跟随库条目当前的手填 code，须按 (库, 序号) 对反查一次
            "source_display_ids": source_display_id_map(created_rows),
            "module_names": module_name_map(created_rows),
        }
        return Response(
            {
                "created": [
                    {
                        "client_id": str(client_id),
                        "requirement": RequirementSerializer(row, context=context).data,
                    }
                    for client_id, row in created
                ],
                "updated": [],
                "deleted_ids": [],
                # 引用的需求类型集合可能变大了，前端据此决定要不要重取 configuration
                "requirement_type_id": str(library.requirement_type_id),
            },
            status=status.HTTP_201_CREATED,
        )

    def resolve_library(self, library_id):
        """导入源标准库；只有产品需求的入口支持导入。"""
        return None

    def library_import_error(self, owner, library):
        """导入配对的闸门：不能导入时返回错误文案（产品需求入口按产品模板配对）。"""
        return None
