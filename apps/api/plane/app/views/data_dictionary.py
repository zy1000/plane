import io
import re
from urllib.parse import quote

from django.db import transaction
from django.db.models import ProtectedError, RestrictedError
from django.http import FileResponse
from django.utils import timezone
from openpyxl import Workbook
from openpyxl.styles import Font
from rest_framework import serializers as drf_serializers
from rest_framework import status
from rest_framework.response import Response

from plane.app.serializers.data_dictionary import (
    DataDictionaryCategorySerializer,
    DataDictionaryItemSerializer,
    DataDictionarySerializer,
)
from plane.app.views.base import BaseViewSet
from plane.app.permissions import PermissionKey, has_workspace_permission
from plane.app.views.requirement.type import is_workspace_member
from plane.db.models import DataDictionary, DataDictionaryCategory, DataDictionaryItem, Workspace
from plane.utils.data_dictionary import (
    SORT_ORDER_STEP,
    bulk_create_items,
    classify_labels,
    dictionary_item_usage,
    ensure_system_dictionaries,
    is_dictionary_in_use,
    is_item_in_use,
)
from plane.utils.requirement_excel import _put as put_cell
from plane.utils.job_role import JOB_ROLE_DICTIONARY_KEY
from plane.utils.dictionary_field import (
    dictionary_field_references,
    is_dictionary_bound,
    release_inactive_references,
    sync_dictionary_fields,
)

# 一次批量新增最多接收的行数（前端粘贴多行）
BULK_LABELS_MAX = 1000
# 导出表「引用」列的表头，按引用方区分
USAGE_COLUMN_TITLES = {"product": "引用产品数", "project": "引用项目数", "member": "引用成员数"}


def _forbidden():
    return Response(
        {"error": "You do not have permission to maintain data dictionaries."},
        status=status.HTTP_403_FORBIDDEN,
    )


def _not_found(message):
    return Response({"error": message}, status=status.HTTP_404_NOT_FOUND)


def _conflict(message, code):
    return Response({"error": message, "code": code}, status=status.HTTP_409_CONFLICT)


def _write_items_sheet(worksheet, dictionary):
    """把一个字典的值写进工作表：按手动顺序，列同设置页表格（序号 / 值 / 分类 / 引用 / 添加时间）。
    dictionary 要带 items / categories 的 prefetch（get_queryset 已带）。"""
    usage = dictionary_item_usage(dictionary)
    usage_title = USAGE_COLUMN_TITLES.get(usage["entity"])
    counts = {entry["item_id"]: entry["count"] for entry in usage["items"]}
    headers = ["序号", "字典值", "分类"] + ([usage_title] if usage_title else []) + ["添加时间"]
    category_names = {category.id: category.name for category in dictionary.categories.all()}
    for column, title in enumerate(headers, start=1):
        put_cell(worksheet, 1, column, title).font = Font(bold=True)
    # prefetch 的 items 已按模型 ordering（sort_order）排好
    for index, item in enumerate(dictionary.items.all(), start=1):
        row = [index, item.label, category_names.get(item.category_id, "")]
        if usage_title:
            row.append(counts.get(str(item.id), 0))
        # BaseViewSet 已按用户时区 activate，localtime 与页面上显示的日期一致
        row.append(timezone.localtime(item.created_at).strftime("%Y-%m-%d"))
        # 逐格走 put_cell：值是用户填的，`=` 开头不能被当成公式，控制字符不能让整个导出 500
        for column, value in enumerate(row, start=1):
            put_cell(worksheet, index + 1, column, value)
    for column, width in zip("ABCDE", [8, 40, 16, 14, 14] if usage_title else [8, 40, 16, 14]):
        worksheet.column_dimensions[column].width = width


# Excel 工作表名：不能含 [ ] : * ? / \ 和控制字符，最长 31 个字符，不区分大小写地不能重名
_SHEET_TITLE_INVALID = re.compile(r"[\[\]:*?/\\\x00-\x1f]")
_SHEET_TITLE_MAX = 31


def _sheet_title(name, used_titles):
    """字典名 → 合法且不重名的工作表名；重名（含截断后撞名）时补「(2)」「(3)」…，used_titles 存小写形式。"""
    base = _SHEET_TITLE_INVALID.sub("_", name).strip().strip("'")[:_SHEET_TITLE_MAX] or "字典"
    title, suffix_number = base, 2
    while title.lower() in used_titles:
        suffix = f"({suffix_number})"
        title = base[: _SHEET_TITLE_MAX - len(suffix)] + suffix
        suffix_number += 1
    used_titles.add(title.lower())
    return title


def _xlsx_response(workbook, name):
    output = io.BytesIO()
    workbook.save(output)
    output.seek(0)
    filename = f"{name}-{timezone.localdate().strftime('%Y%m%d')}.xlsx"
    response = FileResponse(
        output,
        as_attachment=True,
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    response["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(filename)}"
    return response


class DataDictionaryViewSet(BaseViewSet):
    """数据字典：工作区级，读写都要求活跃工作区成员（与需求类型同口径）。"""

    model = DataDictionary
    serializer_class = DataDictionarySerializer
    search_fields = ["key", "name"]
    filterset_fields = {"is_system": ["exact"]}

    def get_queryset(self):
        # items / categories 走模型 ordering（sort_order），前端直接按返回顺序渲染
        return (
            DataDictionary.objects.filter(workspace__slug=self.workspace_slug)
            .select_related("workspace")
            .prefetch_related("items", "categories")
        )

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["workspace"] = Workspace.objects.filter(slug=self.workspace_slug).first()
        return context

    def _get_workspace(self):
        return Workspace.objects.filter(slug=self.workspace_slug).first()

    def _get_dictionary(self, pk):
        return self.get_queryset().filter(pk=pk).first()

    def list(self, request, slug):
        if not is_workspace_member(request.user, slug):
            return _forbidden()
        workspace = self._get_workspace()
        if workspace is None:
            return _not_found("Workspace not found.")
        # 覆盖新建工作区：不做 signal，读一次就把缺的系统字典补上
        ensure_system_dictionaries(workspace)
        serializer = self.get_serializer(
            self.filter_queryset(self.get_queryset()), many=True
        )
        return Response(serializer.data, status=status.HTTP_200_OK)

    def retrieve(self, request, slug, pk):
        if not is_workspace_member(request.user, slug):
            return _forbidden()
        dictionary = self._get_dictionary(pk)
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        return Response(self.get_serializer(dictionary).data, status=status.HTTP_200_OK)

    def create(self, request, slug):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        workspace = self._get_workspace()
        if workspace is None:
            return _not_found("Workspace not found.")
        # 先补齐系统字典，保留 key 才会走 KEY_ALREADY_EXISTS，而不是先建出一个同 key 的自定义字典
        ensure_system_dictionaries(workspace)
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        dictionary = serializer.save(workspace=workspace, is_system=False)
        return Response(
            self.get_serializer(dictionary).data, status=status.HTTP_201_CREATED
        )

    def partial_update(self, request, slug, pk):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        dictionary = self._get_dictionary(pk)
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        serializer = self.get_serializer(dictionary, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data, status=status.HTTP_200_OK)

    def destroy(self, request, slug, pk):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        dictionary = self._get_dictionary(pk)
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        if dictionary.is_system:
            return _conflict(
                "System dictionaries cannot be deleted.",
                "DATA_DICTIONARY_SYSTEM_PROTECTED",
            )
        if is_dictionary_in_use(dictionary):
            return _conflict(
                "This dictionary has values still in use.",
                "DATA_DICTIONARY_ITEM_IN_USE",
            )
        if is_dictionary_bound(dictionary.id):
            # 选择字段把它当选项来源：先到字段上改回手动维护或换字典
            return _conflict(
                "This dictionary is used as the option source of work item fields.",
                "DATA_DICTIONARY_FIELD_BOUND",
            )
        try:
            # 硬删（模型 delete 已强制 soft=False），级联硬删 items；Product FK 的 RESTRICT 兜并发
            with transaction.atomic():
                release_inactive_references(dictionary.id)
                dictionary.delete()
        except (ProtectedError, RestrictedError):
            return _conflict(
                "This dictionary has values still in use.",
                "DATA_DICTIONARY_ITEM_IN_USE",
            )
        return Response(status=status.HTTP_204_NO_CONTENT)

    def usage(self, request, slug, pk):
        """设置页「引用」列：每个值被多少活跃产品 / 项目引用，以及是否会挡住删除。"""
        if not is_workspace_member(request.user, slug):
            return _forbidden()
        dictionary = self._get_dictionary(pk)
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        data = dictionary_item_usage(dictionary)
        # 「引用字段」：把这个字典当选项来源的选择字段
        data["fields"] = dictionary_field_references(dictionary)
        return Response(data, status=status.HTTP_200_OK)

    def export(self, request, slug, pk):
        """导出字典值为 Excel：按手动顺序，列同设置页表格（序号 / 值 / 分类 / 引用 / 添加时间）。"""
        if not is_workspace_member(request.user, slug):
            return _forbidden()
        dictionary = self._get_dictionary(pk)
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        workbook = Workbook()
        worksheet = workbook.active
        worksheet.title = "字典值"
        _write_items_sheet(worksheet, dictionary)
        return _xlsx_response(workbook, dictionary.name)

    def export_all(self, request, slug):
        """一次导出全部字典：一个字典一个工作表（列同单个导出），顺序同设置页左栏（系统字典在前）。
        「角色」字典在 设置 › 角色 维护、数据字典页不露出，这里也不导。"""
        if not is_workspace_member(request.user, slug):
            return _forbidden()
        # sorted 是稳定排序：组内保持模型 ordering（sort_order），与左栏一致
        dictionaries = sorted(
            self.get_queryset().exclude(key=JOB_ROLE_DICTIONARY_KEY),
            key=lambda dictionary: not dictionary.is_system,
        )
        workbook = Workbook()
        workbook.remove(workbook.active)
        used_titles = set()
        for dictionary in dictionaries:
            _write_items_sheet(workbook.create_sheet(_sheet_title(dictionary.name, used_titles)), dictionary)
        if not workbook.worksheets:
            workbook.create_sheet("数据字典")
        return _xlsx_response(workbook, "数据字典")


class DataDictionaryItemViewSet(BaseViewSet):
    model = DataDictionaryItem
    serializer_class = DataDictionaryItemSerializer

    def _get_dictionary(self):
        return DataDictionary.objects.filter(
            workspace__slug=self.workspace_slug, pk=self.kwargs.get("dictionary_id")
        ).first()

    def get_queryset(self):
        return DataDictionaryItem.objects.filter(
            workspace__slug=self.workspace_slug,
            dictionary_id=self.kwargs.get("dictionary_id"),
        ).select_related("dictionary")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["dictionary"] = self._get_dictionary()
        return context

    def _resolve_category(self, raw):
        """批量接口里的 category_id → (分类, 错误响应)。空 = 未分类；必须是本字典的分类。"""
        if raw in (None, ""):
            return None, None
        error = Response({"category_id": ["DATA_DICTIONARY_CATEGORY_NOT_FOUND"]}, status=status.HTTP_400_BAD_REQUEST)
        try:
            category_id = drf_serializers.UUIDField().run_validation(raw)
        except drf_serializers.ValidationError:
            return None, error
        category = DataDictionaryCategory.objects.filter(
            workspace__slug=self.workspace_slug, dictionary_id=self.kwargs.get("dictionary_id"), pk=category_id
        ).first()
        return (category, None) if category else (None, error)

    def _reject_if_job_role(self, dictionary):
        if dictionary is not None and dictionary.key == JOB_ROLE_DICTIONARY_KEY:
            return Response(
                {"error": "岗位角色请通过工作区「岗位角色」管理接口维护。"},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def create(self, request, slug, dictionary_id):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        dictionary = self._get_dictionary()
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        denied = self._reject_if_job_role(dictionary)
        if denied is not None:
            return denied
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            item = serializer.save(dictionary=dictionary, workspace=dictionary.workspace)
            sync_dictionary_fields(dictionary.id)
        return Response(self.get_serializer(item).data, status=status.HTTP_201_CREATED)

    def bulk_create(self, request, slug, dictionary_id):
        """多行粘贴批量新增：归一化后只写不存在的值；重名走 skipped 而不是报错。带 category_id 时新值都归到该分类。"""
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        field = drf_serializers.ListField(
            child=drf_serializers.CharField(allow_blank=True, trim_whitespace=False, max_length=10000),
            allow_empty=False,
            max_length=BULK_LABELS_MAX,
        )
        raw_labels = request.data.get("labels")
        if isinstance(raw_labels, list):
            # DRF 的 CharField 直接拒绝 NUL 字符；粘贴进来的脏字节先剥掉，别让一行废掉整批
            raw_labels = [value.replace("\x00", "") if isinstance(value, str) else value for value in raw_labels]
        try:
            raw_labels = field.run_validation(raw_labels)
        except drf_serializers.ValidationError as exc:
            return Response({"labels": exc.detail}, status=status.HTTP_400_BAD_REQUEST)
        labels, skipped = classify_labels(raw_labels)
        category, category_error = self._resolve_category(request.data.get("category_id"))
        if category_error is not None:
            return category_error
        with transaction.atomic():
            # 行锁把并发的批量 / 单条新增串行化，created 才能按差集精确计数；of=self 只锁字典行不锁 workspace
            dictionary = (
                DataDictionary.objects.select_for_update(of=("self",))
                .filter(workspace__slug=slug, pk=dictionary_id)
                .first()
            )
            if dictionary is None:
                return _not_found("Data dictionary not found.")
            denied = self._reject_if_job_role(dictionary)
            if denied is not None:
                return denied
            created, existing = bulk_create_items(dictionary, labels, actor=request.user, category=category)
        skipped.extend({"label": label, "reason": "existing"} for label in existing)
        blank = sum(1 for entry in skipped if entry["reason"] == "blank")
        too_long = sum(1 for entry in skipped if entry["reason"] == "too_long")
        return Response(
            {
                "created": DataDictionaryItemSerializer(created, many=True).data,
                "skipped": skipped,
                "summary": {
                    "requested": len(raw_labels),
                    "created": len(created),
                    "skipped_existing": len(existing),
                    "skipped_blank": blank,
                    "skipped_too_long": too_long,
                },
            },
            status=status.HTTP_201_CREATED,
        )

    def partial_update(self, request, slug, dictionary_id, pk):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        item = self.get_queryset().filter(pk=pk).first()
        if item is None:
            return _not_found("Data dictionary item not found.")
        denied = self._reject_if_job_role(item.dictionary)
        if denied is not None:
            return denied
        serializer = self.get_serializer(item, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        old_label = item.label
        with transaction.atomic():
            item = serializer.save()
            # 改名 / 调顺序 / 改分类要同步到引用该字典的选择字段；只改颜色不用
            if {"label", "sort_order", "category"} & set(serializer.validated_data):
                sync_dictionary_fields(item.dictionary_id, renames={old_label: item.label})
        return Response(serializer.data, status=status.HTTP_200_OK)

    def bulk_set_category(self, request, slug, dictionary_id):
        """批量设置分类：category_id 为空 = 设为未分类；字段同步只做一次。"""
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        field = drf_serializers.ListField(child=drf_serializers.UUIDField(), allow_empty=False)
        try:
            item_ids = field.run_validation(request.data.get("item_ids"))
        except drf_serializers.ValidationError as exc:
            return Response({"item_ids": exc.detail}, status=status.HTTP_400_BAD_REQUEST)
        dictionary = self._get_dictionary()
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        denied = self._reject_if_job_role(dictionary)
        if denied is not None:
            return denied
        category, category_error = self._resolve_category(request.data.get("category_id"))
        if category_error is not None:
            return category_error
        with transaction.atomic():
            items = self.get_queryset().filter(pk__in=item_ids)
            updated_ids = [str(item_id) for item_id in items.values_list("id", flat=True)]
            items.update(category=category, updated_at=timezone.now(), updated_by=request.user)
            sync_dictionary_fields(dictionary.id)
        return Response(
            {"updated": updated_ids, "category_id": str(category.id) if category else None},
            status=status.HTTP_200_OK,
        )

    def bulk_destroy(self, request, slug, dictionary_id):
        """批量删除：仍被引用的值跳过（与单条删除同口径），其余一次删掉；字段同步只做一次。"""
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        # 不设上限：只会删到本字典里的值，最大的字典（项目代号）也就两千多个
        field = drf_serializers.ListField(child=drf_serializers.UUIDField(), allow_empty=False)
        try:
            item_ids = field.run_validation(request.data.get("item_ids"))
        except drf_serializers.ValidationError as exc:
            return Response({"item_ids": exc.detail}, status=status.HTTP_400_BAD_REQUEST)
        dictionary = self._get_dictionary()
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        denied = self._reject_if_job_role(dictionary)
        if denied is not None:
            return denied
        items = list(self.get_queryset().filter(pk__in=item_ids))
        blocking = {entry["item_id"] for entry in dictionary_item_usage(dictionary)["items"] if entry["blocking"]}
        deleted_ids = [str(item.id) for item in items if str(item.id) not in blocking]
        skipped = [
            {"id": str(item.id), "label": item.label, "reason": "in_use"}
            for item in items
            if str(item.id) in blocking
        ]
        try:
            # 一条语句批量硬删（逐条删 500 个要十几秒）；必须硬删，理由同 destroy。
            # 并发下被新引用的由 RESTRICT 兜住，整批回滚
            with transaction.atomic():
                if deleted_ids:
                    self.get_queryset().filter(pk__in=deleted_ids).delete(soft=False)
                    sync_dictionary_fields(dictionary.id)
        except (ProtectedError, RestrictedError):
            return _conflict(
                "Some dictionary values are still in use.",
                "DATA_DICTIONARY_ITEM_IN_USE",
            )
        return Response(
            {"deleted": deleted_ids, "skipped": skipped},
            status=status.HTTP_200_OK,
        )

    def destroy(self, request, slug, dictionary_id, pk):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        item = self.get_queryset().filter(pk=pk).first()
        if item is None:
            return _not_found("Data dictionary item not found.")
        denied = self._reject_if_job_role(item.dictionary)
        if denied is not None:
            return denied
        if is_item_in_use(item):
            return _conflict(
                "This dictionary value is still in use.",
                "DATA_DICTIONARY_ITEM_IN_USE",
            )
        try:
            # 必须硬删：软删会被 deletion_task 当 CASCADE，把引用它的产品一起软删掉
            with transaction.atomic():
                item.delete()
                # 引用该字典的选择字段不再提供这个值；已填在工作项上的原值不动
                sync_dictionary_fields(item.dictionary_id)
        except (ProtectedError, RestrictedError):
            return _conflict(
                "This dictionary value is still in use.",
                "DATA_DICTIONARY_ITEM_IN_USE",
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class DataDictionaryCategoryViewSet(BaseViewSet):
    """字典值的分类：每个字典自己一份清单。分类变了之后同步到引用该字典的选择字段（联动规则可以按分类选）。"""

    model = DataDictionaryCategory
    serializer_class = DataDictionaryCategorySerializer

    def _get_dictionary(self):
        return DataDictionary.objects.filter(
            workspace__slug=self.workspace_slug, pk=self.kwargs.get("dictionary_id")
        ).first()

    def get_queryset(self):
        return DataDictionaryCategory.objects.filter(
            workspace__slug=self.workspace_slug,
            dictionary_id=self.kwargs.get("dictionary_id"),
        ).select_related("dictionary")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["dictionary"] = self._get_dictionary()
        return context

    def _reject_if_job_role(self, dictionary):
        if dictionary is not None and dictionary.key == JOB_ROLE_DICTIONARY_KEY:
            return Response(
                {"error": "岗位角色请通过工作区「岗位角色」管理接口维护。"},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def create(self, request, slug, dictionary_id):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        dictionary = self._get_dictionary()
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        denied = self._reject_if_job_role(dictionary)
        if denied is not None:
            return denied
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            category = serializer.save(dictionary=dictionary, workspace=dictionary.workspace)
            sync_dictionary_fields(dictionary.id)
        return Response(self.get_serializer(category).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request, slug, dictionary_id, pk):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        category = self.get_queryset().filter(pk=pk).first()
        if category is None:
            return _not_found("Data dictionary category not found.")
        serializer = self.get_serializer(category, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        old_name = category.name
        with transaction.atomic():
            category = serializer.save()
            # 联动规则里按分类选的地方存的是分类名，改名要跟着改
            sync_dictionary_fields(category.dictionary_id, category_renames={old_name: category.name})
        return Response(serializer.data, status=status.HTTP_200_OK)

    def destroy(self, request, slug, dictionary_id, pk):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        category = self.get_queryset().filter(pk=pk).first()
        if category is None:
            return _not_found("Data dictionary category not found.")
        with transaction.atomic():
            # 硬删：外键 SET_NULL 把分类下的值放回未分类；联动规则里按该分类选的可选项由同步一并移除
            category.delete()
            sync_dictionary_fields(category.dictionary_id)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def reorder(self, request, slug, dictionary_id):
        """「调整顺序」保存：category_ids 是该字典全部分类调整后的顺序。"""
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_DATA_DICTIONARY_MANAGE):
            return _forbidden()
        field = drf_serializers.ListField(child=drf_serializers.UUIDField(), allow_empty=False)
        try:
            category_ids = field.run_validation(request.data.get("category_ids"))
        except drf_serializers.ValidationError as exc:
            return Response({"category_ids": exc.detail}, status=status.HTTP_400_BAD_REQUEST)
        dictionary = self._get_dictionary()
        if dictionary is None:
            return _not_found("Data dictionary not found.")
        with transaction.atomic():
            categories = {category.id: category for category in self.get_queryset().select_for_update(of=("self",))}
            # 期间有人增删了分类：列表对不上就不存，让前端重新拉
            if len(set(category_ids)) != len(category_ids) or set(category_ids) != set(categories):
                return _conflict("Categories have changed, please reload.", "DATA_DICTIONARY_CATEGORY_CHANGED")
            for index, category_id in enumerate(category_ids):
                categories[category_id].sort_order = (index + 1) * SORT_ORDER_STEP
            DataDictionaryCategory.objects.bulk_update(categories.values(), ["sort_order"])
            sync_dictionary_fields(dictionary.id)
        ordered = self.get_queryset()
        return Response(self.get_serializer(ordered, many=True).data, status=status.HTTP_200_OK)
