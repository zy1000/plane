"""项目成员的 Excel 模板生成与导入校验。

落库直接复用现有的 `POST .../projects/<project_id>/members/`（`ProjectMemberViewSet.create`），
本模块只负责两件事：
1. 生成带填写说明与当前项目可选角色 / 权限组清单的 `.xlsx` 模板；
2. 解析上传的 `.xlsx` 并逐行校验（成员匹配、重名提示、已存在跳过、角色 / 权限组反查）。
"""

from __future__ import annotations

import re
import zipfile
from collections import defaultdict
from io import BytesIO
from urllib.parse import quote

from openpyxl import Workbook, load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from plane.db.models import ProjectMember, WorkspaceMember
from plane.utils.job_role import job_role_items, member_job_role_map
from plane.utils.permission_groups import project_group_rows


MAX_FILE_SIZE = 5 * 1024 * 1024
MAX_UNCOMPRESSED_SIZE = 20 * 1024 * 1024
MAX_ROWS = 1000
MAX_SHEET_ROWS = 20000
MAX_TRAILING_EMPTY_ROWS = 500
ALLOWED_EXTENSIONS = (".xlsx",)

IMPORT_SHEET_NAME = "成员导入"
GUIDE_SHEET_NAME = "填表说明与可选项"

_MULTI_VALUE_SPLIT_RE = re.compile(r"[、,，;；\n\r]+")

_HEADER_FILL = PatternFill("solid", fgColor="F1F3F5")
_SECTION_FILL = PatternFill("solid", fgColor="E4E8EC")
_HEADER_FONT = Font(bold=True)
_HEADER_ALIGNMENT = Alignment(horizontal="center", vertical="center", wrap_text=True)
_BODY_ALIGNMENT = Alignment(vertical="top", wrap_text=True)

# 表头归一化后的别名集合
_COMBINED_HEADERS = frozenset(
    {
        "成员(姓名或工号)",
        "成员",
        "姓名或工号",
        "姓名/工号",
        "工号或姓名",
        "工号/姓名",
        "成员姓名或工号",
        "成员姓名/工号",
        "成员姓名or工号",
        "姓名or工号",
    }
)
_EMPLOYEE_ID_HEADERS = frozenset({"工号", "员工工号", "成员工号", "employee_id", "employeeid"})
_NAME_HEADERS = frozenset({"姓名", "成员姓名", "名称", "display_name", "name"})
_JOB_ROLE_HEADERS = frozenset({"角色", "项目角色", "岗位角色", "job_role", "job_roles"})
_GROUP_HEADERS = frozenset({"权限组", "项目权限组", "权限", "role", "roles"})


class MemberImportError(Exception):
    """文件格式、表头或规模不符合要求时抛出，视图收成 422。"""


def validate_upload(file_obj) -> str | None:
    """上传文件的门槛校验，返回错误消息或 None。"""
    if file_obj is None:
        return "未上传文件。"
    if file_obj.size and file_obj.size > MAX_FILE_SIZE:
        return f"文件大小不能超过 {MAX_FILE_SIZE // 1024 // 1024} MB。"
    if not str(file_obj.name or "").lower().endswith(ALLOWED_EXTENSIONS):
        return "仅支持 .xlsx 文件，请另存为 .xlsx 后重试。"
    return None


def attach_download_filename(response, filename: str):
    """附带 UTF-8 中文下载文件名并暴露 Content-Disposition。"""
    response["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(filename)}"
    exposed = {
        item.strip()
        for item in (response.get("Access-Control-Expose-Headers") or "").split(",")
        if item.strip()
    }
    exposed.add("Content-Disposition")
    response["Access-Control-Expose-Headers"] = ", ".join(sorted(exposed))
    return response


def _put(worksheet, row: int, column: int, value):
    """写一个单元格，同时防止控制字符报错与公式注入。"""
    if isinstance(value, str):
        value = ILLEGAL_CHARACTERS_RE.sub("", value)
        if not value:
            value = None
    cell = worksheet.cell(row=row, column=column, value=value)
    if isinstance(value, str) and cell.data_type != "s":
        cell.data_type = "s"
    return cell


def _cell_to_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else str(value).strip()
    return str(value).strip()


def _normalize_header(text: str) -> str:
    return (
        text.strip()
        .replace("（", "(")
        .replace("）", ")")
        .replace(" ", "")
        .replace("\u3000", "")
        .lower()
    )


def _split_multi_values(raw: str) -> list[str]:
    if not raw:
        return []
    return list(dict.fromkeys(part.strip() for part in _MULTI_VALUE_SPLIT_RE.split(raw) if part.strip()))


def build_member_import_template(project) -> BytesIO:
    """生成项目成员导入模板：第 1 页填写成员，第 2 页列出填写说明与本项目可选项。"""
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = IMPORT_SHEET_NAME
    sheet.freeze_panes = "A2"

    headers = [
        (
            "成员（姓名或工号）",
            24,
            "必填。填写当前工作区活跃成员的姓名或工号（遇到重名时请填工号）；"
            "也支持在自定义表格中拆成「工号」「姓名」两列。",
        ),
        (
            "角色",
            26,
            "选填。填写工作区「角色」名称，多个角色用顿号「、」或逗号分隔；"
            "留空时自动带出该成员在工作区的默认角色。",
        ),
        (
            "权限组",
            28,
            "选填。填写本项目可用的权限组名称，多个权限组用顿号「、」或逗号分隔；"
            "经角色已自动获得的权限组无需重复填写。",
        ),
    ]

    sheet.row_dimensions[1].height = 28
    for col_index, (title, width, comment_text) in enumerate(headers, start=1):
        cell = _put(sheet, 1, col_index, title)
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        cell.alignment = _HEADER_ALIGNMENT
        cell.comment = Comment(comment_text, "Plane", width=280, height=90)
        sheet.column_dimensions[get_column_letter(col_index)].width = width

    # 成员列整列预设文本格式，避免前导零工号（如 00123）被 Excel 自动转为数字丢零
    sheet.column_dimensions["A"].number_format = "@"

    # 第 2 页：填表说明与当前项目的可选项清单
    guide = workbook.create_sheet(title=GUIDE_SHEET_NAME)
    guide.freeze_panes = "A2"

    guide_headers = [
        ("可选角色（工作区）", 24),
        ("可选权限组（本项目）", 26),
        ("权限组来源", 16),
        ("权限组绑定角色", 26),
        ("填表说明", 56),
    ]
    guide.row_dimensions[1].height = 26
    for col_index, (title, width) in enumerate(guide_headers, start=1):
        cell = _put(guide, 1, col_index, title)
        cell.fill = _SECTION_FILL
        cell.font = _HEADER_FONT
        cell.alignment = _HEADER_ALIGNMENT
        guide.column_dimensions[get_column_letter(col_index)].width = width

    job_roles = list(job_role_items(project.workspace_id))
    job_role_label_by_id = {str(item.id): item.label for item in job_roles}
    for row_index, item in enumerate(job_roles, start=2):
        cell = _put(guide, row_index, 1, item.label)
        cell.alignment = _BODY_ALIGNMENT

    groups = project_group_rows(project)
    for row_index, group in enumerate(groups, start=2):
        _put(guide, row_index, 2, group["name"]).alignment = _BODY_ALIGNMENT
        source_label = "标准权限组" if group["source"] == "template" else "本项目自定义"
        _put(guide, row_index, 3, source_label).alignment = _BODY_ALIGNMENT
        bound_labels = [
            job_role_label_by_id[role_id]
            for role_id in group.get("job_role_ids") or []
            if role_id in job_role_label_by_id
        ]
        _put(guide, row_index, 4, "、".join(bound_labels)).alignment = _BODY_ALIGNMENT

    rules = [
        "1. 仅支持导入当前工作区的活跃成员，系统不会自动创建新账号。",
        "2. 成员列支持填「工号」或「姓名」；若工作区存在同名人员，请改填工号以唯一确定。",
        "3. 已在当前项目中的成员导入时会自动跳过，不会覆盖其原有角色或权限组。",
        "4. 角色列留空时，会自动带出该成员在工作区的默认角色；多个角色请用「、」或逗号分隔。",
        "5. 权限组列填本项目可用权限组名称，多个请用「、」或逗号分隔；经角色已获得的权限组无需重复填写。",
        f"6. 单次导入上限 {MAX_ROWS} 行；上传后可先预览校验结果，只导入校验通过的行。",
    ]
    for row_index, text in enumerate(rules, start=2):
        _put(guide, row_index, 5, text).alignment = _BODY_ALIGNMENT

    buffer = BytesIO()
    workbook.save(buffer)
    buffer.seek(0)
    return buffer


def _open_workbook(file_obj):
    try:
        file_obj.seek(0)
        with zipfile.ZipFile(file_obj) as zf:
            total_size = sum(info.file_size for info in zf.infolist())
            if total_size > MAX_UNCOMPRESSED_SIZE:
                raise MemberImportError("文件内容过大，请拆分后重试。")
    except MemberImportError:
        raise
    except (zipfile.BadZipFile, zipfile.LargeZipFile, OSError, EOFError) as exc:
        raise MemberImportError("文件不是有效的 .xlsx 格式，请用 Excel 另存为 .xlsx 后重试。") from exc

    file_obj.seek(0)
    try:
        return load_workbook(file_obj, read_only=True, data_only=True)
    except Exception as exc:
        raise MemberImportError("无法读取该 Excel 文件，请检查文件是否损坏或加密。") from exc


def _pick_sheet(workbook):
    if IMPORT_SHEET_NAME in workbook.sheetnames:
        return workbook[IMPORT_SHEET_NAME]
    for name in workbook.sheetnames:
        if name != GUIDE_SHEET_NAME:
            return workbook[name]
    return workbook.active


def _parse_headers(header_row) -> tuple[dict[str, int], list[str]]:
    columns: dict[str, int] = {}
    ignored_headers: list[str] = []

    for index, raw_cell in enumerate(header_row):
        raw_title = _cell_to_text(raw_cell)
        if not raw_title:
            continue
        norm = _normalize_header(raw_title)
        target = None
        if norm in _COMBINED_HEADERS:
            target = "combined"
        elif norm in _EMPLOYEE_ID_HEADERS:
            target = "employee_id"
        elif norm in _NAME_HEADERS:
            target = "name"
        elif norm in _JOB_ROLE_HEADERS:
            target = "job_roles"
        elif norm in _GROUP_HEADERS:
            target = "groups"

        if target is None:
            ignored_headers.append(raw_title)
            continue
        if target in columns:
            raise MemberImportError(f"表头存在重复列「{raw_title}」，请清理后重试。")
        columns[target] = index

    if not any(key in columns for key in ("combined", "employee_id", "name")):
        raise MemberImportError("未找到成员列，请确保首行包含「成员（姓名或工号）」或「姓名」/「工号」列。")

    return columns, ignored_headers


def _user_extra(user):
    return getattr(user, "extra_info", None)


def _user_display_names(user) -> set[str]:
    names = set()
    if user.display_name and user.display_name.strip():
        names.add(user.display_name.strip().lower())
    extra = _user_extra(user)
    if extra and extra.cn and extra.cn.strip():
        names.add(extra.cn.strip().lower())
    return names


def _serialize_member(user) -> dict:
    extra = _user_extra(user)
    return {
        "id": str(user.id),
        "display_name": user.display_name or "",
        "employee_id": (extra.employee_id or "") if extra else "",
        "avatar_url": user.avatar_url,
        "department": (extra.department or "") if extra else "",
    }


def _duplicate_name_hints(users) -> str:
    hints = []
    for user in users[:5]:
        extra = _user_extra(user)
        tag = (
            (extra.employee_id if extra and extra.employee_id else None)
            or (extra.department if extra and extra.department else None)
            or str(user.id)[:8]
        )
        hints.append(tag)
    suffix = " 等" if len(users) > 5 else ""
    return " / ".join(hints) + suffix


def _resolve_member_for_row(
    *,
    raw_combined: str,
    raw_employee_id: str,
    raw_name: str,
    users_by_employee_id: dict[str, list],
    users_by_name: dict[str, list],
):
    """按工号优先、姓名其次匹配工作区活跃成员。返回 (user | None, errors)。"""
    # 分列优先（若表里填了工号或姓名列）
    if raw_employee_id or raw_name:
        if raw_employee_id:
            matches = users_by_employee_id.get(raw_employee_id.lower(), [])
            if not matches:
                return None, [f"未找到工号为「{raw_employee_id}」的工作区活跃成员"]
            if len(matches) > 1:
                return None, [f"工号「{raw_employee_id}」对应多位成员，请联系管理员核查"]
            user = matches[0]
            if raw_name and raw_name.lower() not in _user_display_names(user):
                return None, [
                    f"工号「{raw_employee_id}」对应成员为「{user.display_name}」，与填写的姓名「{raw_name}」不一致"
                ]
            return user, []

        matches = users_by_name.get(raw_name.lower(), [])
        if not matches:
            return None, [f"未找到姓名为「{raw_name}」的工作区活跃成员"]
        if len(matches) > 1:
            return None, [
                f"姓名「{raw_name}」存在 {len(matches)} 位同名成员（{_duplicate_name_hints(matches)}），请改填工号"
            ]
        return matches[0], []

    if raw_combined:
        key = raw_combined.lower()
        emp_matches = users_by_employee_id.get(key, [])
        if emp_matches:
            if len(emp_matches) > 1:
                return None, [f"工号「{raw_combined}」对应多位成员，请联系管理员核查"]
            return emp_matches[0], []

        name_matches = users_by_name.get(key, [])
        if name_matches:
            if len(name_matches) > 1:
                return None, [
                    f"姓名「{raw_combined}」存在 {len(name_matches)} 位同名成员"
                    f"（{_duplicate_name_hints(name_matches)}），请改填工号"
                ]
            return name_matches[0], []

        return None, [f"未找到成员「{raw_combined}」（请确认其为当前工作区活跃成员）"]

    return None, ["成员姓名或工号不能为空"]


def validate_member_import_workbook(project, file_obj) -> dict:
    """解析上传的 Excel 并逐行校验，返回预览结果（不写库）。"""
    workbook = _open_workbook(file_obj)
    try:
        sheet = _pick_sheet(workbook)
        if sheet is None or not hasattr(sheet, "iter_rows"):
            raise MemberImportError("工作簿中没有可读取的工作表。")

        if hasattr(sheet, "reset_dimensions"):
            sheet.reset_dimensions()

        row_iter = sheet.iter_rows(values_only=True)
        try:
            header_row = next(row_iter)
        except StopIteration as exc:
            raise MemberImportError("工作表为空，请先填写成员数据。") from exc

        columns, ignored_headers = _parse_headers(header_row)

        def cell(row_values, key: str) -> str:
            idx = columns.get(key)
            if idx is None or idx >= len(row_values):
                return ""
            return _cell_to_text(row_values[idx])

        raw_rows = []
        consecutive_empty = 0
        for physical_index, row_values in enumerate(row_iter, start=2):
            if physical_index > MAX_SHEET_ROWS + 1:
                raise MemberImportError(f"表格行数过多（超过 {MAX_SHEET_ROWS} 行），请清理多余空行后重试。")
            raw_combined = cell(row_values, "combined")
            raw_employee_id = cell(row_values, "employee_id")
            raw_name = cell(row_values, "name")
            raw_job_roles = cell(row_values, "job_roles")
            raw_groups = cell(row_values, "groups")
            if not any((raw_combined, raw_employee_id, raw_name, raw_job_roles, raw_groups)):
                if raw_rows:
                    consecutive_empty += 1
                    if consecutive_empty >= MAX_TRAILING_EMPTY_ROWS:
                        break
                continue
            consecutive_empty = 0
            raw_rows.append(
                {
                    "row_number": physical_index,
                    "raw_combined": raw_combined,
                    "raw_employee_id": raw_employee_id,
                    "raw_name": raw_name,
                    "raw_job_roles": raw_job_roles,
                    "raw_groups": raw_groups,
                }
            )
            if len(raw_rows) > MAX_ROWS:
                raise MemberImportError(f"单次最多导入 {MAX_ROWS} 条成员数据，请分批导入。")
    except MemberImportError:
        raise
    except Exception as exc:
        raise MemberImportError("无法读取该 Excel 文件，请检查文件是否损坏或格式异常。") from exc
    finally:
        workbook.close()

    if not raw_rows:
        raise MemberImportError("表格中没有可导入的数据行。")

    # 预加载当前工作区活跃成员及工作区默认角色
    ws_members = list(
        WorkspaceMember.objects.filter(
            workspace_id=project.workspace_id,
            is_active=True,
            deleted_at__isnull=True,
            member__is_bot=False,
        ).select_related("member", "member__avatar_asset", "member__extra_info")
    )
    ws_job_role_map = member_job_role_map([wm.id for wm in ws_members], project=False)
    ws_job_roles_by_user_id: dict[str, list[str]] = {}

    users_by_employee_id: dict[str, list] = defaultdict(list)
    users_by_name: dict[str, list] = defaultdict(list)
    seen_emp_pairs: set[tuple[str, str]] = set()
    seen_name_pairs: set[tuple[str, str]] = set()

    for wm in ws_members:
        user = wm.member
        uid = str(user.id)
        ws_job_roles_by_user_id[uid] = [str(role_id) for role_id in ws_job_role_map.get(wm.id, [])]

        extra = _user_extra(user)
        emp_id = (extra.employee_id or "").strip() if extra else ""
        if emp_id:
            emp_key = emp_id.lower()
            if (emp_key, uid) not in seen_emp_pairs:
                seen_emp_pairs.add((emp_key, uid))
                users_by_employee_id[emp_key].append(user)

        for name_key in _user_display_names(user):
            if (name_key, uid) not in seen_name_pairs:
                seen_name_pairs.add((name_key, uid))
                users_by_name[name_key].append(user)

    existing_project_user_ids = {
        str(uid)
        for uid in ProjectMember.objects.filter(
            project=project, is_active=True, deleted_at__isnull=True
        ).values_list("member_id", flat=True)
    }

    job_roles = list(job_role_items(project.workspace_id))
    job_role_by_id = {str(item.id): item for item in job_roles}
    job_role_by_label = {item.label.strip().lower(): item for item in job_roles if item.label and item.label.strip()}

    groups = project_group_rows(project)
    groups_by_name: dict[str, list[dict]] = defaultdict(list)
    for group in groups:
        key = (group["name"] or "").strip().lower()
        if key:
            groups_by_name[key].append(group)

    seen_user_rows: dict[str, int] = {}
    results = []
    valid_count = 0
    skip_count = 0
    error_count = 0

    for item in raw_rows:
        row_number = item["row_number"]
        raw_combined = item["raw_combined"]
        raw_employee_id = item["raw_employee_id"]
        raw_name = item["raw_name"]
        raw_job_roles = item["raw_job_roles"]
        raw_groups = item["raw_groups"]

        raw_identifier = raw_combined or " / ".join(part for part in (raw_name, raw_employee_id) if part)
        user, errors = _resolve_member_for_row(
            raw_combined=raw_combined,
            raw_employee_id=raw_employee_id,
            raw_name=raw_name,
            users_by_employee_id=users_by_employee_id,
            users_by_name=users_by_name,
        )

        member_payload = _serialize_member(user) if user is not None else None
        is_duplicate = False
        if user is not None:
            uid = str(user.id)
            if uid in seen_user_rows:
                is_duplicate = True
                errors.append(f"与第 {seen_user_rows[uid]} 行成员重复")
            else:
                seen_user_rows[uid] = row_number

        # 已在当前项目内的成员（且不是表格重复行）直接跳过，不覆盖原配置
        if user is not None and not is_duplicate and str(user.id) in existing_project_user_ids:
            skip_count += 1
            results.append(
                {
                    "row_number": row_number,
                    "status": "skip",
                    "raw_identifier": raw_identifier,
                    "raw_job_roles": raw_job_roles,
                    "raw_groups": raw_groups,
                    "member": member_payload,
                    "job_roles": [],
                    "job_roles_inherited": False,
                    "groups": [],
                    "errors": [],
                    "skip_reason": "已在项目中，自动跳过",
                }
            )
            continue

        # 校验角色列
        resolved_job_roles = []
        job_roles_inherited = False
        if raw_job_roles:
            missing_roles = []
            seen_role_ids = set()
            for label in _split_multi_values(raw_job_roles):
                role_item = job_role_by_label.get(label.lower())
                if role_item is None:
                    missing_roles.append(label)
                elif str(role_item.id) not in seen_role_ids:
                    seen_role_ids.add(str(role_item.id))
                    resolved_job_roles.append({"id": str(role_item.id), "label": role_item.label})
            if missing_roles:
                errors.append(f"角色不存在：{'、'.join(missing_roles)}")
        else:
            job_roles_inherited = True
            if user is not None:
                for role_id in ws_job_roles_by_user_id.get(str(user.id), []):
                    role_item = job_role_by_id.get(role_id)
                    if role_item is not None:
                        resolved_job_roles.append({"id": role_id, "label": role_item.label})

        # 校验权限组列
        resolved_groups = []
        if raw_groups:
            missing_groups = []
            ambiguous_groups = []
            seen_group_ids = set()
            for name in _split_multi_values(raw_groups):
                matched = groups_by_name.get(name.lower(), [])
                if not matched:
                    missing_groups.append(name)
                elif len(matched) > 1:
                    ambiguous_groups.append(name)
                else:
                    group = matched[0]
                    if group["id"] not in seen_group_ids:
                        seen_group_ids.add(group["id"])
                        resolved_groups.append({"id": group["id"], "name": group["name"], "source": group["source"]})
            if missing_groups:
                errors.append(f"权限组不存在：{'、'.join(missing_groups)}")
            if ambiguous_groups:
                errors.append(f"权限组名称存在重名：{'、'.join(ambiguous_groups)}")

        row_status = "error" if errors else "valid"
        if row_status == "valid":
            valid_count += 1
        else:
            error_count += 1

        results.append(
            {
                "row_number": row_number,
                "status": row_status,
                "raw_identifier": raw_identifier,
                "raw_job_roles": raw_job_roles,
                "raw_groups": raw_groups,
                "member": member_payload,
                "job_roles": resolved_job_roles,
                "job_roles_inherited": job_roles_inherited,
                "groups": resolved_groups,
                "errors": errors,
                "skip_reason": None,
            }
        )

    return {
        "total_count": len(results),
        "valid_count": valid_count,
        "skip_count": skip_count,
        "error_count": error_count,
        "ignored_headers": ignored_headers,
        "rows": results,
    }
