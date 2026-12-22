"""需求澄清 Excel 模板下载、数据导出、上传校验与确认导入视图。"""

import json
from urllib.parse import quote

from django.http import FileResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response

from plane.app.permissions.base import PROJECT_DENIED, PRODUCT_DENIED
from plane.app.views.base import BaseAPIView
from plane.db.models import Requirement, RequirementProject
from plane.utils.requirement_clarification import (
    BEIJING_TZ,
    RequirementClarificationError,
    with_clarification_relations,
)
from plane.utils.requirement_clarification_excel import (
    ClarificationExcelError,
    build_export_workbook,
    build_template_workbook,
    build_tracking_list_workbook,
    execute_excel_import,
    parse_and_validate_excel,
    summarize_validation,
)
from plane.utils.visibility import visible_product_ids
from .base import CREATE, EDIT, EXPORT, VIEW, ClarificationScopeMixin, error_response


def _extract_row_keys(request):
    raw = request.data.get("row_keys")
    if not raw:
        return None
    if isinstance(raw, list):
        return [str(x) for x in raw if x]
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [str(x) for x in parsed if x]
        except json.JSONDecodeError:
            return None
    return None


def _xlsx_response(buf, filename):
    resp = FileResponse(
        buf,
        as_attachment=True,
        filename=filename,
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    quoted = quote(filename)
    resp["Content-Disposition"] = f"attachment; filename=\"{quoted}\"; filename*=UTF-8''{quoted}"
    return resp


class RequirementClarificationExcelExportEndpoint(ClarificationScopeMixin, BaseAPIView):
    """GET: ?template=1 下载空白模板（VIEW 权限）；
    ?export_format=tracking_list 按 PMS-78 简道云样表（Requirement Tracking List）导出（EXPORT 权限）；
    默认导出标准 13 列数据（EXPORT 权限，可直接再导入修改）。
    （注意：DRF 将 ?format= 保留作内容协商参数，这里使用 export_format 避让。）
    """

    def get(self, request, slug, project_id=None, product_id=None):
        is_template = str(request.query_params.get("template", "")).lower() in ("1", "true", "yes")
        export_format = str(request.query_params.get("export_format", "standard")).lower()
        needed = (VIEW,) if is_template else (EXPORT,)
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=needed)
        if err:
            return err

        stem = scope["project"].name if scope["kind"] == "project" else scope["product"].name
        if is_template:
            buf = build_template_workbook()
            return _xlsx_response(buf, f"{stem}-需求澄清导入模板.xlsx")

        stamp = timezone.now().astimezone(BEIJING_TZ).strftime("%Y%m%d%H%M%S")
        if export_format == "tracking_list":
            qs = with_clarification_relations(self._scope_queryset(scope)).order_by("created_at", "id")
            rows = list(qs)
            if scope["kind"] == "project":
                project_code = (scope["project"].rd_project_no or "").strip() or (scope["project"].identifier or "").strip()
            else:
                project_code = (scope["product"].identifier or "").strip()
            buf = build_tracking_list_workbook(
                rows,
                title_name=stem,
                project_code=project_code,
                workspace=scope["workspace"],
                request=request,
            )
            return _xlsx_response(buf, f"{stem}_RequirementTrackingList-{stamp}.xlsx")

        qs = with_clarification_relations(self._scope_queryset(scope)).order_by("-created_at")
        rows = list(qs)
        if scope["kind"] == "product":
            vis_proj_ids = set()
            scoped_dev_ids = set(
                Requirement.objects.filter(
                    workspace=scope["workspace"],
                    product=scope["product"],
                    deleted_at__isnull=True,
                ).values_list("id", flat=True)
            )
        else:
            vis_proj_ids = self._visible_customer_req_project_ids(request, scope, rows)
            scoped_dev_ids = set(
                RequirementProject.objects.filter(
                    workspace=scope["workspace"],
                    project=scope["project"],
                    deleted_at__isnull=True,
                ).values_list("requirement_id", flat=True)
            )
        buf = build_export_workbook(
            rows,
            visible_project_ids=vis_proj_ids,
            scoped_dev_requirement_ids=scoped_dev_ids,
        )
        return _xlsx_response(buf, f"{stem}-需求澄清-{stamp}.xlsx")


class RequirementClarificationExcelValidateEndpoint(ClarificationScopeMixin, BaseAPIView):
    """POST: 解析上传的 .xlsx 并返回校验预览结果（与 TRequirementExcelValidation 同构）。"""

    parser_classes = (MultiPartParser, FormParser)

    def post(self, request, slug, project_id=None, product_id=None):
        scope, err = self._resolve_scope(
            request, slug, project_id=project_id, product_id=product_id, required_keys=(CREATE, EDIT)
        )
        if err:
            return err
        file_obj = request.FILES.get("file")
        if file_obj is None:
            return Response({"error": "请上传 .xlsx 文件。"}, status=status.HTTP_400_BAD_REQUEST)

        scope_qs = self._scope_queryset(scope)
        vis_proj_ids = {scope["project"].id} if scope["kind"] == "project" else set()
        vis_prod_ids = visible_product_ids(request.user, scope["workspace"])
        try:
            parsed = parse_and_validate_excel(
                file_obj,
                workspace=scope["workspace"],
                actor=request.user,
                scope_qs=scope_qs,
                project=scope["project"],
                product=scope["product"],
                visible_project_ids=vis_proj_ids,
                visible_product_ids=vis_prod_ids,
            )
        except ClarificationExcelError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)

        return Response(summarize_validation(parsed), status=status.HTTP_200_OK)


class RequirementClarificationExcelImportEndpoint(ClarificationScopeMixin, BaseAPIView):
    """POST: 按勾选的 row_keys 执行事务导入（按新增/更新分别校验 CREATE / EDIT 权限）。"""

    parser_classes = (MultiPartParser, FormParser)

    def post(self, request, slug, project_id=None, product_id=None):
        scope, err = self._resolve_scope(
            request, slug, project_id=project_id, product_id=product_id, required_keys=(CREATE, EDIT)
        )
        if err:
            return err
        file_obj = request.FILES.get("file")
        if file_obj is None:
            return Response({"error": "请上传 .xlsx 文件。"}, status=status.HTTP_400_BAD_REQUEST)

        selected_keys = _extract_row_keys(request)
        scope_qs = self._scope_queryset(scope)
        vis_proj_ids = {scope["project"].id} if scope["kind"] == "project" else set()
        vis_prod_ids = visible_product_ids(request.user, scope["workspace"])
        try:
            parsed = parse_and_validate_excel(
                file_obj,
                workspace=scope["workspace"],
                actor=request.user,
                scope_qs=scope_qs,
                project=scope["project"],
                product=scope["product"],
                visible_project_ids=vis_proj_ids,
                visible_product_ids=vis_prod_ids,
            )
        except ClarificationExcelError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)

        selected_set = set(selected_keys) if selected_keys else None
        actionable = [
            r
            for r in parsed["parsed_rows"]
            if r["passed"]
            and r["action"] in ("create", "update")
            and (selected_set is None or r["row_key"] in selected_set)
        ]
        if not actionable:
            return Response(
                {"error": "没有可导入的有效数据行。", **summarize_validation(parsed)},
                status=status.HTTP_400_BAD_REQUEST,
            )

        keys = scope["permission_keys"]
        denied_msg = PROJECT_DENIED if scope["kind"] == "project" else PRODUCT_DENIED
        if any(r["action"] == "create" for r in actionable) and CREATE.value not in keys:
            return Response({"error": denied_msg}, status=status.HTTP_403_FORBIDDEN)
        if any(r["action"] == "update" for r in actionable) and EDIT.value not in keys:
            return Response({"error": denied_msg}, status=status.HTTP_403_FORBIDDEN)

        try:
            result = execute_excel_import(
                parsed,
                workspace=scope["workspace"],
                actor=request.user,
                project=scope["project"],
                product=scope["product"],
                visible_project_ids=vis_proj_ids,
                selected_row_keys=selected_keys,
            )
        except RequirementClarificationError as exc:
            return error_response(exc)
        return Response(result, status=status.HTTP_200_OK)
