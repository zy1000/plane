"""测试用例与测试计划用例的 Excel（.xlsx）导出、模板生成与导入解析。

产品测试用例、项目测试用例、标准用例库（模板库）共用同一套导出 / 模板 / 导入格式，
确保任意用例库导出的 `.xlsx` 文件无需手工改造即可直接重新导入：

1. 导出与导入使用同一套中文表头，导入端同时向下兼容历史 V1.0 导入模板与旧表头。
2. 步骤与预期结果拆分为「测试步骤」「预期结果」两列，按 `1. ...` 行首编号往返；
   同时完整支持「文本描述」模式用例（`mode` / `text_description` / `text_result`）。
3. 模块列输出从库根开始的 `/` 分隔完整路径（如 `登录/异常场景`），不再截断为叶子名。
4. 富文本字段导出时转为纯文本（空 `<p></p>` 输出空单元格），导入时逐行转回 `<p>` HTML。
5. 每行记录 `present_fields`（本次文件实际包含的列），按编号更新已有用例时仅覆盖
   文件中出现过的列，未导出的列保持原值不清空。
"""

from __future__ import annotations

import datetime
import json
import os
import re
import zipfile
from html import escape as html_escape
from io import BytesIO
from typing import Any, Callable, Iterable, Optional

from django.core.files.uploadedfile import InMemoryUploadedFile
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

from plane.db.models import CaseLabel, CaseModule, TestCase
from plane.utils.requirement_excel import html_to_text, normalize_header

# ---------------------------------------------------------------------------
# 安全与格式常量
# ---------------------------------------------------------------------------

XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

MAX_IMPORT_FILE_SIZE = 10 * 1024 * 1024  # 10 MB
MAX_IMPORT_UNCOMPRESSED_SIZE = 48 * 1024 * 1024  # 48 MB（防 zip 炸弹）
MAX_IMPORT_ROWS = 5000

MODULE_PATH_SEPARATOR = "/"
LABEL_JOINER = "、"
_LABEL_SPLIT_RE = re.compile(r"[、,，;；\n\r]+")

CASE_EXPORT_SHEET_NAME = "测试用例"
PLAN_EXPORT_SHEET_NAME = "计划用例"

_HEADER_FILL = PatternFill("solid", fgColor="F1F3F5")
_HEADER_FONT = Font(bold=True)
_HEADER_ALIGNMENT = Alignment(horizontal="center", vertical="center", wrap_text=True)
_BODY_ALIGNMENT = Alignment(vertical="top", wrap_text=True)

_EXCEL_MAX_ROW = 1048576

# ---------------------------------------------------------------------------
# 导出列定义（前后端保持一致，按固定顺序排列）
# ---------------------------------------------------------------------------

CASE_EXPORT_FIELDS: dict[str, str] = {
    "code": "用例编号",
    "name": "用例名称",
    "module_name": "功能模块",
    "priority": "优先级",
    "type": "类型",
    "test_type": "测试类型",
    "mode": "步骤类型",
    "precondition": "前置条件",
    "step_description": "测试步骤",
    "step_result": "预期结果",
    "text_description": "文本描述",
    "text_result": "文本结果",
    "remark": "备注",
    "labels": "标签",
    "product_name": "所属产品",
    "repository_name": "所属测试库",
    "issues": "关联缺陷",
    "assignee": "维护人",
    "created_at": "创建时间",
    "updated_at": "更新时间",
}

# 测试计划用例导出额外包含执行态字段
PLAN_EXPORT_FIELDS: dict[str, str] = {
    "code": "用例编号",
    "name": "用例名称",
    "product_name": "所属产品",
    "repository_name": "所属测试库",
    "module_name": "功能模块",
    "type": "类型",
    "priority": "优先级",
    "test_type": "测试类型",
    "result": "执行结果",
    "plan_assignee": "执行人",
    "review_status": "复核状态",
    "mode": "步骤类型",
    "precondition": "前置条件",
    "step_description": "测试步骤",
    "step_result": "预期结果",
    "text_description": "文本描述",
    "text_result": "文本结果",
    "remark": "备注",
    "labels": "标签",
    "issues": "关联缺陷",
    "assignee": "维护人",
    "created_at": "创建时间",
    "updated_at": "更新时间",
}

# 导出列宽度建议（按内容形态区分）
_COLUMN_WIDTHS: dict[str, int] = {
    "code": 18,
    "name": 32,
    "module_name": 24,
    "priority": 12,
    "type": 14,
    "test_type": 12,
    "mode": 14,
    "precondition": 30,
    "step_description": 38,
    "step_result": 38,
    "text_description": 36,
    "text_result": 36,
    "remark": 28,
    "labels": 20,
    "product_name": 20,
    "repository_name": 22,
    "issues": 22,
    "assignee": 16,
    "created_at": 20,
    "updated_at": 20,
    "result": 14,
    "plan_assignee": 16,
    "review_status": 14,
}

# 预设文本格式的列，防止 Excel 改写 `0012`、`4.10`、`1/2` 等输入
_TEXT_FORMAT_FIELDS = frozenset(
    {
        "code",
        "name",
        "module_name",
        "priority",
        "type",
        "test_type",
        "mode",
        "precondition",
        "step_description",
        "step_result",
        "text_description",
        "text_result",
        "remark",
        "labels",
        "product_name",
        "repository_name",
        "issues",
        "assignee",
        "result",
        "plan_assignee",
        "review_status",
    }
)

# ---------------------------------------------------------------------------
# 枚举双向映射（导出用标准中文/代号，导入宽进严出）
# ---------------------------------------------------------------------------

STEP_MODE_LABELS: dict[int, str] = {
    TestCase.StepType.STEP.value: "步骤描述",
    TestCase.StepType.TEXT.value: "文本描述",
}

PRIORITY_ALIASES: dict[str, str] = {
    "l": "LOW",
    "low": "LOW",
    "低": "LOW",
    "0": "LOW",
    "m": "MEDIUM",
    "medium": "MEDIUM",
    "中": "MEDIUM",
    "1": "MEDIUM",
    "h": "HIGH",
    "high": "HIGH",
    "高": "HIGH",
    "2": "HIGH",
}

CASE_TYPE_ALIASES: dict[str, int] = {}
for _choice in TestCase.Type:
    CASE_TYPE_ALIASES[_choice.label.strip().lower()] = _choice.value
    CASE_TYPE_ALIASES[_choice.name.strip().lower()] = _choice.value
    CASE_TYPE_ALIASES[str(_choice.value)] = _choice.value

TEST_TYPE_ALIASES: dict[str, int] = {}
for _choice in TestCase.TestType:
    TEST_TYPE_ALIASES[_choice.label.strip().lower()] = _choice.value
    TEST_TYPE_ALIASES[_choice.name.strip().lower()] = _choice.value
    TEST_TYPE_ALIASES[str(_choice.value)] = _choice.value
# 常见中文别名兼容
TEST_TYPE_ALIASES["手工"] = TestCase.TestType.MANUAL.value
TEST_TYPE_ALIASES["自动化"] = TestCase.TestType.AUTO.value

STEP_MODE_ALIASES: dict[str, int] = {
    "步骤描述": TestCase.StepType.STEP.value,
    "步骤": TestCase.StepType.STEP.value,
    "step": TestCase.StepType.STEP.value,
    "0": TestCase.StepType.STEP.value,
    "文本描述": TestCase.StepType.TEXT.value,
    "文本": TestCase.StepType.TEXT.value,
    "text": TestCase.StepType.TEXT.value,
    "1": TestCase.StepType.TEXT.value,
}

# ---------------------------------------------------------------------------
# 表头别名映射（同时兼容新导出、旧版 V1.0 模板与历史 mapping1）
#
# 注意：旧版 V1.0 模板里的「测试项」「自动化状态」「测试用例类型」列历史上被忽略且常填
# 自由文本（例如「测试项」内容常超 20 字），此处刻意不映射它们，保证老模板 100% 兼容。
# ---------------------------------------------------------------------------

HEADER_ALIASES: dict[str, str] = {
    # 编号
    "用例编号": "code",
    "编号": "code",
    "脚本编号": "code",
    "code": "code",
    # 标题 / 名称
    "用例名称": "name",
    "标题": "name",
    "测试内容": "name",
    "名称": "name",
    "name": "name",
    # 模块路径
    "功能模块": "module",
    "模块": "module",
    "module": "module",
    "module_name": "module",
    # 优先级
    "优先级": "priority",
    "重要级别": "priority",
    "用例等级": "priority",
    "priority": "priority",
    # 用例类型
    "类型": "type",
    "用例类型": "type",
    "type": "type",
    # 测试类型（手动/自动）
    "测试类型": "test_type",
    "test_type": "test_type",
    # 步骤类型（步骤描述/文本描述）
    "步骤类型": "mode",
    "mode": "mode",
    # 前置条件
    "前置条件": "precondition",
    "预置条件": "precondition",
    "测试数据及准备": "precondition",
    "precondition": "precondition",
    # 步骤与预期结果
    "测试步骤": "description",
    "测试执行步骤": "description",
    "step_description": "description",
    "description": "description",
    "预期结果": "result",
    "step_result": "result",
    "result": "result",
    # 文本模式内容
    "文本描述": "text_description",
    "text_description": "text_description",
    "文本结果": "text_result",
    "text_result": "text_result",
    # 备注
    "备注": "remark",
    "测试目的": "remark",
    "remark": "remark",
    # 标签
    "标签": "labels",
    "labels": "labels",
    # 目标库路由
    "所属产品": "product",
    "product": "product",
    "product_name": "product",
    "所属测试库": "repository",
    "用例库": "repository",
    "repository": "repository",
    "repository_name": "repository",
}

# 用例库一键导出的标准字段（全部为可编辑/可导入核心字段，不含创建时间/维护人等系统只读列）
DEFAULT_CASE_EXPORT_FIELDS: list[str] = [
    "code",
    "name",
    "module_name",
    "priority",
    "type",
    "test_type",
    "mode",
    "precondition",
    "step_description",
    "step_result",
    "text_description",
    "text_result",
    "remark",
    "labels",
]

# 导出的只读列：若用户原样导回，静默忽略且不视为无效表头
READONLY_IGNORED_HEADERS = frozenset(
    {
        "关联缺陷",
        "维护人",
        "创建时间",
        "更新时间",
        "创建人",
        "更新人",
        "状态",
        "执行结果",
        "执行人",
        "复核状态",
        "issues",
        "assignee",
        "created_at",
        "updated_at",
        "created_by",
        "updated_by",
        "state",
        "plan_assignee",
        "review_status",
    }
)


# ---------------------------------------------------------------------------
# 基础读写辅助
# ---------------------------------------------------------------------------


def parse_bool_flag(raw: Any) -> bool:
    if isinstance(raw, bool):
        return raw
    if raw is None:
        return False
    return str(raw).strip().lower() in {"1", "true", "yes", "on"}


def cell_to_text(value: Any) -> str:
    """将 Excel 单元格值安全转为字符串（纯数字/浮点数不产生 `.0` 或类型报错）。"""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value))
        return str(value)
    if isinstance(value, datetime.datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(value, datetime.date):
        return value.strftime("%Y-%m-%d")
    return str(value).replace("\r\n", "\n").replace("\r", "\n").strip()


def text_to_case_html(value: Any) -> str:
    """将 Excel 纯文本转为 TestCase 富文本 HTML；空值返回 `<p></p>`。"""
    text = cell_to_text(value)
    if not text:
        return "<p></p>"
    lines = text.split("\n")
    paragraphs = [f"<p>{html_escape(line)}</p>" for line in lines if line.strip()]
    return "".join(paragraphs) if paragraphs else "<p></p>"


def _put(worksheet, row: int, column: int, value: Any):
    """安全写入单元格：防 `=` 公式注入并清除 openpyxl 非法控制字符。"""
    if isinstance(value, str):
        value = ILLEGAL_CHARACTERS_RE.sub("", value)
        if not value:
            value = None
    cell = worksheet.cell(row=row, column=column, value=value)
    if isinstance(value, str) and cell.data_type != "s":
        cell.data_type = "s"
    return cell


def _strip_possible_html(value: Any) -> str:
    text = cell_to_text(value)
    if not text:
        return ""
    if "<" in text and ">" in text:
        return html_to_text(text)
    return text


# ---------------------------------------------------------------------------
# 步骤序列化与反序列化
# ---------------------------------------------------------------------------

_NUMBERING_MARKER = r"(?:[（(]\s*\d+\s*[）)]|\d+\s*[.。、])"
_NUMBERING_CAPTURE = r"(?:[（(]\s*(\d+)\s*[）)]|(\d+)\s*[.。、])"
_NUMBERING_PATTERN = re.compile(
    r"^[ \t]*" + _NUMBERING_CAPTURE + r"[ \t]*(.*?)(?=^[ \t]*" + _NUMBERING_MARKER + r"|\Z)",
    re.MULTILINE | re.DOTALL,
)


def split_by_numbering(text: Any) -> dict[int, str]:
    """按行首编号（`1.` / `1。` / `1、` / `(1)` / `（1）`）拆分多步文本。

    若文本非空但不含任何行首编号，则将整段文本视为第 1 步，避免单步无编号内容静默丢失。
    """
    cleaned = cell_to_text(text)
    if not cleaned:
        return {}
    result: dict[int, str] = {}
    for match in _NUMBERING_PATTERN.finditer(cleaned):
        number = match.group(1) or match.group(2)
        result[int(number)] = match.group(3).strip()
    if not result:
        return {1: cleaned}
    return result


def parse_steps_columns(description: Any, result: Any) -> list[dict[str, str]]:
    """将「测试步骤」和「预期结果」两列文本合并为 `[{"description": ..., "result": ...}]`。"""
    desc_dict = split_by_numbering(description)
    res_dict = split_by_numbering(result)
    keys = sorted(set(desc_dict.keys()) | set(res_dict.keys()))
    return [
        {
            "description": desc_dict.get(key, ""),
            "result": res_dict.get(key, ""),
        }
        for key in keys
    ]


def format_steps_columns(steps: Any) -> tuple[str, str]:
    """将 `TestCase.steps` 格式化为 `(测试步骤文本, 预期结果文本)`，按 `1. ...` 编号输出。"""
    if not isinstance(steps, list) or not steps:
        return "", ""
    desc_lines: list[str] = []
    res_lines: list[str] = []
    index = 0
    has_any_desc = False
    has_any_res = False
    for item in steps:
        if not isinstance(item, dict):
            continue
        desc = _strip_possible_html(item.get("description"))
        res = _strip_possible_html(item.get("result"))
        if not desc and not res:
            continue
        index += 1
        if desc:
            has_any_desc = True
        if res:
            has_any_res = True
        desc_lines.append(f"{index}. {desc}" if desc else f"{index}.")
        res_lines.append(f"{index}. {res}" if res else f"{index}.")
    return (
        "\n".join(desc_lines) if has_any_desc else "",
        "\n".join(res_lines) if has_any_res else "",
    )


# ---------------------------------------------------------------------------
# 模块路径 & 字段格式化
# ---------------------------------------------------------------------------


def build_module_path_lookup(repository_ids: Iterable[Any]) -> Callable[[Any], str]:
    """一次查询相关库的模块树，返回 `module_id -> '一级/二级'` 完整路径解析函数。"""
    repo_id_list = [rid for rid in set(repository_ids) if rid]
    if not repo_id_list:
        return lambda _module_id: ""

    module_map = {
        str(m["id"]): (m["name"], str(m["parent_id"]) if m["parent_id"] else None)
        for m in CaseModule.objects.filter(repository_id__in=repo_id_list).values(
            "id", "name", "parent_id"
        )
    }
    memo: dict[str, str] = {}

    def resolve_path(module_id: Any) -> str:
        if not module_id:
            return ""
        key = str(module_id)
        if key in memo:
            return memo[key]
        names: list[str] = []
        visited: set[str] = set()
        current: Optional[str] = key
        while current is not None and current in module_map and current not in visited:
            visited.add(current)
            name, parent_id = module_map[current]
            names.append(name)
            current = parent_id
        names.reverse()
        path = MODULE_PATH_SEPARATOR.join(names)
        memo[key] = path
        return path

    return resolve_path


def _format_issues(case: TestCase) -> str:
    items: list[str] = []
    for issue in case.issues.all():
        identifier = getattr(getattr(issue, "project", None), "identifier", None)
        sequence_id = getattr(issue, "sequence_id", None)
        if identifier and sequence_id is not None:
            items.append(f"{identifier}-{sequence_id}")
        else:
            items.append(str(issue.id))
    return LABEL_JOINER.join(items)


def _format_case_field(
    case: TestCase,
    key: str,
    module_path_of: Callable[[Any], str],
    steps_cache: dict[str, tuple[str, str]],
) -> str:
    if key == "code":
        return case.code or ""
    if key == "name":
        return case.name or ""
    if key == "product_name":
        repo = getattr(case, "repository", None)
        product = getattr(repo, "product", None) if repo else None
        return getattr(product, "name", "") or ""
    if key == "repository_name":
        return getattr(getattr(case, "repository", None), "name", "") or ""
    if key == "module_name":
        return module_path_of(case.module_id)
    if key == "type":
        return case.get_type_display() if hasattr(case, "get_type_display") else ""
    if key == "priority":
        return case.get_priority_display() if hasattr(case, "get_priority_display") else ""
    if key == "test_type":
        return case.get_test_type_display() if hasattr(case, "get_test_type_display") else ""
    if key == "mode":
        return STEP_MODE_LABELS.get(case.mode, "步骤描述")
    if key == "precondition":
        return html_to_text(case.precondition)
    if key in ("step_description", "step_result"):
        if case.mode == TestCase.StepType.TEXT.value:
            return ""
        cache_key = str(case.id)
        if cache_key not in steps_cache:
            steps_cache[cache_key] = format_steps_columns(case.steps)
        return steps_cache[cache_key][0 if key == "step_description" else 1]
    if key == "text_description":
        if case.mode != TestCase.StepType.TEXT.value:
            return ""
        return html_to_text(case.text_description)
    if key == "text_result":
        if case.mode != TestCase.StepType.TEXT.value:
            return ""
        return html_to_text(case.text_result)
    if key == "remark":
        return html_to_text(case.remark)
    if key == "labels":
        return LABEL_JOINER.join(label.name for label in case.labels.all() if label.name)
    if key == "issues":
        return _format_issues(case)
    if key == "assignee":
        return getattr(getattr(case, "assignee", None), "display_name", "") or ""
    if key == "created_at":
        return timezone.localtime(case.created_at).strftime("%Y-%m-%d %H:%M:%S") if case.created_at else ""
    if key == "updated_at":
        return timezone.localtime(case.updated_at).strftime("%Y-%m-%d %H:%M:%S") if case.updated_at else ""
    return ""


def normalize_export_fields(raw_fields: list[Any], allowed_fields: dict[str, str]) -> list[str]:
    """规整导出字段：兼容旧 key `steps`（展开为测试步骤+预期结果），并去重保持有效顺序。"""
    result: list[str] = []
    seen: set[str] = set()
    for field in raw_fields:
        if field == "steps":
            for expanded in ("step_description", "step_result"):
                if expanded in allowed_fields and expanded not in seen:
                    seen.add(expanded)
                    result.append(expanded)
            continue
        if field in allowed_fields and field not in seen:
            seen.add(field)
            result.append(field)
    return result


def _setup_export_sheet(worksheet, fields: list[str], labels_map: dict[str, str]):
    worksheet.freeze_panes = "A2"
    worksheet.row_dimensions[1].height = 24
    for col_idx, field in enumerate(fields, start=1):
        label = labels_map[field]
        cell = _put(worksheet, 1, col_idx, label)
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        cell.alignment = _HEADER_ALIGNMENT
        width = _COLUMN_WIDTHS.get(field, min(max(len(label) * 2 + 6, 14), 40))
        worksheet.column_dimensions[get_column_letter(col_idx)].width = width


def workbook_to_bytes(workbook: Workbook) -> BytesIO:
    output = BytesIO()
    workbook.save(output)
    output.seek(0)
    return output


# ---------------------------------------------------------------------------
# 用例库 & 测试计划导出工作簿构建
# ---------------------------------------------------------------------------


def build_case_export_workbook(
    cases: Iterable[TestCase],
    fields: list[str],
    module_path_of: Callable[[Any], str],
) -> BytesIO:
    """构建用例库导出的 `.xlsx` 工作簿（与导入格式完全对齐）。"""
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = CASE_EXPORT_SHEET_NAME
    _setup_export_sheet(worksheet, fields, CASE_EXPORT_FIELDS)

    steps_cache: dict[str, tuple[str, str]] = {}
    for row_idx, case in enumerate(cases, start=2):
        for col_idx, field in enumerate(fields, start=1):
            value = _format_case_field(case, field, module_path_of, steps_cache)
            cell = _put(worksheet, row_idx, col_idx, value)
            cell.alignment = _BODY_ALIGNMENT
            if field in _TEXT_FORMAT_FIELDS:
                cell.number_format = "@"

    return workbook_to_bytes(workbook)


def build_plan_case_export_workbook(
    plan_cases: Iterable[Any],
    fields: list[str],
    module_path_of: Callable[[Any], str],
) -> BytesIO:
    """构建测试计划用例导出的 `.xlsx` 工作簿。"""
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = PLAN_EXPORT_SHEET_NAME
    _setup_export_sheet(worksheet, fields, PLAN_EXPORT_FIELDS)

    steps_cache: dict[str, tuple[str, str]] = {}
    for row_idx, plan_case in enumerate(plan_cases, start=2):
        case = plan_case.case
        for col_idx, field in enumerate(fields, start=1):
            if field == "result":
                value = plan_case.result or ""
            elif field == "plan_assignee":
                value = getattr(getattr(plan_case, "assignee", None), "display_name", "") or ""
            elif field == "review_status":
                value = plan_case.review_status or ""
            else:
                value = _format_case_field(case, field, module_path_of, steps_cache)
            cell = _put(worksheet, row_idx, col_idx, value)
            cell.alignment = _BODY_ALIGNMENT
            if field in _TEXT_FORMAT_FIELDS:
                cell.number_format = "@"

    return workbook_to_bytes(workbook)


# ---------------------------------------------------------------------------
# 动态生成标准导入模板
# ---------------------------------------------------------------------------

_TEMPLATE_BASE_FIELDS = [
    "code",
    "name",
    "module_name",
    "priority",
    "type",
    "test_type",
    "mode",
    "precondition",
    "step_description",
    "step_result",
    "text_description",
    "text_result",
    "remark",
    "labels",
]

_TEMPLATE_COMMENTS: dict[str, str] = {
    "code": "选填。新增请留空（由系统自动生成编号）；填写目标测试库已有编号表示更新该用例；填写不存在的编号将被拒绝导入。",
    "name": "必填，最长 255 个字符。",
    "module_name": "选填。多级模块用 / 分隔（如「登录/异常场景」），不存在时自动创建；留空则归入导入弹窗当前选中的模块。",
    "priority": "选填。可选 H / M / L（或 高 / 中 / 低），默认 M。",
    "type": "选填。可选：功能测试、性能测试、安全测试、兼容测试、回归测试、集成测试、其他；默认「功能测试」。",
    "test_type": "选填。可选：手动、自动。",
    "mode": "选填。可选：步骤描述、文本描述；默认「步骤描述」。\n选「文本描述」时请填写「文本描述」「文本结果」两列。",
    "precondition": "选填，支持单元格内换行。",
    "step_description": "步骤描述模式填写。多步按行首编号换行，例如：\n1. 打开登录页\n2. 输入正确账号密码并点击登录",
    "step_result": "步骤描述模式填写，与测试步骤编号对应，例如：\n1. 页面正常展示登录表单\n2. 登录成功并跳转到首页",
    "text_description": "步骤类型为「文本描述」时填写。",
    "text_result": "步骤类型为「文本描述」时填写。",
    "remark": "选填。",
    "labels": "选填。多个标签用「、」或逗号分隔，单个标签最长 20 字。",
    "product_name": "选填。产品名称或产品标识。\n留空 = 导入弹窗所在的产品。\n填了产品时「所属测试库」必填。",
    "repository_name": "选填。该产品下的测试库名称。\n两列都留空 = 导入到当前测试库。",
}

_TEMPLATE_DROPDOWNS: dict[str, list[str]] = {
    "priority": ["H", "M", "L"],
    "type": [choice.label for choice in TestCase.Type],
    "test_type": [choice.label for choice in TestCase.TestType],
    "mode": ["步骤描述", "文本描述"],
}

_TEMPLATE_SAMPLE_ROWS: list[dict[str, str]] = [
    {
        "code": "",
        "name": "正常账号密码登录成功",
        "module_name": "登录/基础功能",
        "priority": "H",
        "type": "功能测试",
        "test_type": "手动",
        "mode": "步骤描述",
        "precondition": "1. 已存在有效测试账号\n2. 网络连接正常",
        "step_description": "1. 打开系统登录页面\n2. 输入正确账号与密码，点击「登录」按钮",
        "step_result": "1. 登录页面正常展示\n2. 登录成功并跳转至工作台首页",
        "text_description": "",
        "text_result": "",
        "remark": "冒烟必测示例（导入前可替换为实际用例）",
        "labels": "冒烟、登录",
        "product_name": "",
        "repository_name": "",
    },
    {
        "code": "",
        "name": "文本模式用例示例",
        "module_name": "登录/异常场景",
        "priority": "M",
        "type": "安全测试",
        "test_type": "自动",
        "mode": "文本描述",
        "precondition": "账号已连续输错 5 次密码",
        "step_description": "",
        "step_result": "",
        "text_description": "使用被锁定账号再次尝试登录系统",
        "text_result": "提示账号已临时锁定并给出解锁倒计时",
        "remark": "文本描述模式示例",
        "labels": "安全",
        "product_name": "",
        "repository_name": "",
    },
]


def build_case_import_template_workbook(*, template_mode: bool = False) -> BytesIO:
    """动态生成标准用例导入 `.xlsx` 模板（与导出表头 100% 一致）。"""
    fields = list(_TEMPLATE_BASE_FIELDS)
    if not template_mode:
        fields.extend(["product_name", "repository_name"])

    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = CASE_EXPORT_SHEET_NAME
    _setup_export_sheet(worksheet, fields, CASE_EXPORT_FIELDS)

    for col_idx, field in enumerate(fields, start=1):
        comment_text = _TEMPLATE_COMMENTS.get(field)
        if comment_text:
            worksheet.cell(row=1, column=col_idx).comment = Comment(
                comment_text, "PMS", width=320, height=120
            )
        choices = _TEMPLATE_DROPDOWNS.get(field)
        if choices:
            col_letter = get_column_letter(col_idx)
            dv = DataValidation(
                type="list",
                formula1=f'"{",".join(choices)}"',
                allow_blank=True,
            )
            worksheet.add_data_validation(dv)
            dv.add(f"{col_letter}2:{col_letter}{_EXCEL_MAX_ROW}")

    for row_idx, sample in enumerate(_TEMPLATE_SAMPLE_ROWS, start=2):
        for col_idx, field in enumerate(fields, start=1):
            cell = _put(worksheet, row_idx, col_idx, sample.get(field, ""))
            cell.alignment = _BODY_ALIGNMENT
            if field in _TEXT_FORMAT_FIELDS:
                cell.number_format = "@"

    return workbook_to_bytes(workbook)


# ---------------------------------------------------------------------------
# 文件导入解析（支持新导出 .xlsx、老 V1.0 模板 .xlsx、以及 .json）
# ---------------------------------------------------------------------------


def _get_extension(filename: str) -> str:
    _, ext = os.path.splitext(filename or "")
    return ext[1:].lower() if ext else ""


def _validate_xlsx_zip(raw_bytes: bytes) -> None:
    if len(raw_bytes) > MAX_IMPORT_FILE_SIZE:
        raise ValueError(f"文件大小不能超过 {MAX_IMPORT_FILE_SIZE // (1024 * 1024)} MB")
    try:
        with zipfile.ZipFile(BytesIO(raw_bytes)) as zf:
            total_size = sum(info.file_size for info in zf.infolist())
            if total_size > MAX_IMPORT_UNCOMPRESSED_SIZE:
                raise ValueError("文件内容过大，请拆分后分批导入")
    except zipfile.BadZipFile as exc:
        raise ValueError("文件不是有效的 .xlsx 格式，请使用系统导出文件或标准模板") from exc


def _parse_labels_text(raw: Any) -> list[str]:
    text = cell_to_text(raw)
    if not text:
        return []
    result: list[str] = []
    seen: set[str] = set()
    for part in _LABEL_SPLIT_RE.split(text):
        item = part.strip()
        if item and item not in seen:
            seen.add(item)
            result.append(item)
    return result


def _parse_excel_rows(raw_bytes: bytes) -> tuple[list[dict[str, Any]], list[str]]:
    _validate_xlsx_zip(raw_bytes)
    try:
        workbook = load_workbook(BytesIO(raw_bytes), data_only=True)
    except Exception as exc:
        raise ValueError("无法读取 .xlsx 文件，请确认文件未损坏或加密") from exc

    if "case" in workbook.sheetnames:
        worksheet = workbook["case"]
    elif CASE_EXPORT_SHEET_NAME in workbook.sheetnames:
        worksheet = workbook[CASE_EXPORT_SHEET_NAME]
    else:
        worksheet = workbook.active

    raw_headers = [normalize_header(cell.value) for cell in worksheet[1]]
    col_mappings: list[tuple[int, str, str]] = []
    ignored_readonly: list[str] = []
    ignored_seen: set[str] = set()
    for idx, header in enumerate(raw_headers):
        if not header:
            continue
        mapped = HEADER_ALIASES.get(header) or HEADER_ALIASES.get(header.lower())
        if mapped:
            col_mappings.append((idx, mapped, header))
        elif header in READONLY_IGNORED_HEADERS or header.lower() in READONLY_IGNORED_HEADERS:
            if header not in ignored_seen:
                ignored_seen.add(header)
                ignored_readonly.append(header)

    if not col_mappings:
        if ignored_readonly:
            raise ValueError("Excel 表头缺少可导入的用例列（至少需要「用例名称」/「标题」列）")
        raise ValueError("未识别到有效的测试用例表头，请下载模板或使用系统导出的 .xlsx 文件")

    # 识别出的列集合（用于更新已有用例时实现部分列安全更新）
    header_fields = {mapped for _, mapped, _ in col_mappings}

    rows: list[dict[str, Any]] = []
    for excel_row_idx, row_values in enumerate(
        worksheet.iter_rows(min_row=2, values_only=True), start=2
    ):
        if not any(cell is not None and str(cell).strip() != "" for cell in row_values):
            continue
        if len(rows) >= MAX_IMPORT_ROWS:
            raise ValueError(f"单次最多支持导入 {MAX_IMPORT_ROWS} 条用例，请拆分文件后分批导入")

        # 合并同义列：若同一字段命中多列（如旧模板里同时有「测试目的」和「备注」），优先保留非空值
        raw_fields: dict[str, str] = {}
        for col_idx, field_key, _header_text in col_mappings:
            raw_val = row_values[col_idx] if col_idx < len(row_values) else None
            text_val = cell_to_text(raw_val)
            if field_key not in raw_fields:
                raw_fields[field_key] = text_val
            elif text_val:
                existing_val = raw_fields[field_key]
                if not existing_val:
                    raw_fields[field_key] = text_val
                elif field_key == "remark" and text_val != existing_val:
                    raw_fields[field_key] = f"{existing_val}\n{text_val}"

        rows.append(_normalize_parsed_row(excel_row_idx, raw_fields, header_fields))

    return rows, ignored_readonly


def _normalize_parsed_row(
    row_number: int,
    raw_fields: dict[str, Any],
    header_fields: set[str],
) -> dict[str, Any]:
    """将一行原始字段归一为统一内部结构，不静默丢行，解析错误收集在 `parse_errors` 中。"""
    parse_errors: list[str] = []
    present_fields: set[str] = set()
    record: dict[str, Any] = {
        "row_number": row_number,
        "present_fields": present_fields,
        "parse_errors": parse_errors,
        "is_plain_text": True,
    }

    if "code" in header_fields:
        present_fields.add("code")
        record["code"] = cell_to_text(raw_fields.get("code"))

    if "name" in header_fields:
        present_fields.add("name")
        record["name"] = cell_to_text(raw_fields.get("name"))

    if "module" in header_fields:
        present_fields.add("module")
        record["module"] = cell_to_text(raw_fields.get("module"))

    if "product" in header_fields:
        present_fields.add("product")
        record["product"] = cell_to_text(raw_fields.get("product"))

    if "repository" in header_fields:
        present_fields.add("repository")
        record["repository"] = cell_to_text(raw_fields.get("repository"))

    if "priority" in header_fields:
        present_fields.add("priority")
        priority_raw = cell_to_text(raw_fields.get("priority"))
        if priority_raw:
            mapped_priority = PRIORITY_ALIASES.get(priority_raw.lower())
            if mapped_priority is None:
                parse_errors.append(f"优先级不合法：{priority_raw}（可选 H / M / L）")
                record["priority"] = priority_raw
            else:
                record["priority"] = mapped_priority
        else:
            record["priority"] = ""

    if "type" in header_fields:
        present_fields.add("type")
        type_raw = cell_to_text(raw_fields.get("type"))
        if type_raw:
            mapped_type = CASE_TYPE_ALIASES.get(type_raw.lower())
            if mapped_type is None:
                parse_errors.append(f"类型不合法：{type_raw}")
            else:
                record["type"] = mapped_type
        else:
            record["type"] = None

    if "test_type" in header_fields:
        present_fields.add("test_type")
        test_type_raw = cell_to_text(raw_fields.get("test_type"))
        if test_type_raw:
            mapped_test_type = TEST_TYPE_ALIASES.get(test_type_raw.lower())
            if mapped_test_type is None:
                parse_errors.append(f"测试类型不合法：{test_type_raw}（可选 手动 / 自动）")
            else:
                record["test_type"] = mapped_test_type
        else:
            record["test_type"] = None

    has_step_cols = "description" in header_fields or "result" in header_fields
    if has_step_cols:
        present_fields.add("steps")
        record["steps"] = parse_steps_columns(
            raw_fields.get("description"), raw_fields.get("result")
        )

    if "precondition" in header_fields:
        present_fields.add("precondition")
        record["precondition"] = cell_to_text(raw_fields.get("precondition"))

    if "text_description" in header_fields:
        present_fields.add("text_description")
        record["text_description"] = cell_to_text(raw_fields.get("text_description"))

    if "text_result" in header_fields:
        present_fields.add("text_result")
        record["text_result"] = cell_to_text(raw_fields.get("text_result"))

    if "remark" in header_fields:
        present_fields.add("remark")
        record["remark"] = cell_to_text(raw_fields.get("remark"))

    if "labels" in header_fields:
        present_fields.add("labels")
        record["labels"] = _parse_labels_text(raw_fields.get("labels"))

    if "mode" in header_fields:
        present_fields.add("mode")
        mode_raw = cell_to_text(raw_fields.get("mode"))
        if mode_raw:
            mapped_mode = STEP_MODE_ALIASES.get(mode_raw.lower())
            if mapped_mode is None:
                parse_errors.append(f"步骤类型不合法：{mode_raw}（可选 步骤描述 / 文本描述）")
            else:
                record["mode"] = mapped_mode
        else:
            record["mode"] = None
    else:
        # 未显式给「步骤类型」列时，若填了文本描述/文本结果且无步骤，自动切为文本模式
        has_text_content = bool(
            record.get("text_description") or record.get("text_result")
        )
        has_steps_content = bool(record.get("steps"))
        if has_text_content and not has_steps_content:
            present_fields.add("mode")
            record["mode"] = TestCase.StepType.TEXT.value

    return record


def _normalize_json_row(row_number: int, item: Any) -> dict[str, Any]:
    """兼容历史 `.json` 导入格式。"""
    if not isinstance(item, dict):
        return {
            "row_number": row_number,
            "present_fields": set(),
            "parse_errors": ["行数据格式错误"],
        }
    present_fields: set[str] = set()
    parse_errors: list[str] = []
    record: dict[str, Any] = {
        "row_number": row_number,
        "present_fields": present_fields,
        "parse_errors": parse_errors,
        "is_plain_text": False,
    }
    for key in (
        "code",
        "name",
        "module",
        "product",
        "repository",
        "precondition",
        "text_description",
        "text_result",
        "remark",
    ):
        if key in item:
            present_fields.add(key)
            record[key] = cell_to_text(item.get(key))

    if "priority" in item:
        present_fields.add("priority")
        raw_p = cell_to_text(item.get("priority"))
        if raw_p:
            mapped = PRIORITY_ALIASES.get(raw_p.lower())
            if mapped is None:
                parse_errors.append(f"优先级不合法：{raw_p}")
            else:
                record["priority"] = mapped
        else:
            record["priority"] = ""

    if "type" in item:
        present_fields.add("type")
        raw_t = cell_to_text(item.get("type"))
        if raw_t:
            mapped = CASE_TYPE_ALIASES.get(raw_t.lower())
            if mapped is None:
                parse_errors.append(f"类型不合法：{raw_t}")
            else:
                record["type"] = mapped
        else:
            record["type"] = None

    if "test_type" in item:
        present_fields.add("test_type")
        raw_tt = cell_to_text(item.get("test_type"))
        if raw_tt:
            mapped = TEST_TYPE_ALIASES.get(raw_tt.lower())
            if mapped is None:
                parse_errors.append(f"测试类型不合法：{raw_tt}")
            else:
                record["test_type"] = mapped
        else:
            record["test_type"] = None

    if "mode" in item:
        present_fields.add("mode")
        raw_m = cell_to_text(item.get("mode"))
        if raw_m:
            mapped = STEP_MODE_ALIASES.get(raw_m.lower())
            if mapped is None:
                parse_errors.append(f"步骤类型不合法：{raw_m}")
            else:
                record["mode"] = mapped
        else:
            record["mode"] = None

    if "steps" in item:
        present_fields.add("steps")
        record["steps"] = item.get("steps")

    if "labels" in item:
        present_fields.add("labels")
        raw_labels = item.get("labels")
        if isinstance(raw_labels, list):
            record["labels"] = [cell_to_text(x) for x in raw_labels if cell_to_text(x)]
        else:
            record["labels"] = _parse_labels_text(raw_labels)

    return record


def parse_case_import_files_with_meta(
    files: list[InMemoryUploadedFile],
) -> tuple[list[dict[str, Any]], list[str]]:
    """解析上传的测试用例文件，同时返回被自动忽略的只读列名列表。"""
    rows: list[dict[str, Any]] = []
    ignored_readonly_headers: list[str] = []
    ignored_seen: set[str] = set()
    multi_file = len(files) > 1
    for file in files:
        suffix = _get_extension(file.name)
        if suffix == "xlsx":
            file_rows, file_ignored = _parse_excel_rows(file.read())
            rows.extend(file_rows)
            for h in file_ignored:
                if h not in ignored_seen:
                    ignored_seen.add(h)
                    ignored_readonly_headers.append(h)
        elif suffix == "json":
            raw = file.read()
            if len(raw) > MAX_IMPORT_FILE_SIZE:
                raise ValueError(f"文件大小不能超过 {MAX_IMPORT_FILE_SIZE // (1024 * 1024)} MB")
            try:
                loaded = json.loads(raw.decode("utf-8"))
            except Exception as exc:
                raise ValueError("JSON 文件解析失败") from exc
            if not isinstance(loaded, list):
                raise ValueError("JSON 文件内容须为用例数组")
            for idx, item in enumerate(loaded, start=1):
                rows.append(_normalize_json_row(idx, item))
        else:
            raise ValueError("仅支持 .xlsx 文件，请使用系统导出的 .xlsx 或标准导入模板")
    if multi_file:
        for seq, row in enumerate(rows, start=1):
            row["row_number"] = seq
    return rows, ignored_readonly_headers


def parse_case_import_files(files: list[InMemoryUploadedFile]) -> list[dict[str, Any]]:
    """解析上传的测试用例文件（支持 `.xlsx` 与 `.json`，不支持 `.csv` / `.xls`）。"""
    rows, _ = parse_case_import_files_with_meta(files)
    return rows


def normalize_steps_for_compare(steps: Any) -> list[dict[str, str]]:
    """将步骤列表规整为可比较形态，用于判断导入更新时步骤是否真的发生变化。"""
    if not isinstance(steps, list):
        return []
    normalized: list[dict[str, str]] = []
    for item in steps:
        if not isinstance(item, dict):
            continue
        desc = _strip_possible_html(item.get("description"))
        res = _strip_possible_html(item.get("result"))
        if not desc and not res:
            continue
        normalized.append({"description": desc, "result": res})
    return normalized


def is_rich_text_unchanged(existing_html: Any, incoming_raw: Any, *, is_plain_text: bool) -> bool:
    """判断导入的富文本单元格与库内原值是否实质一致（避免把带格式/图片的未改动单元格拍平）。"""
    if is_plain_text:
        return html_to_text(existing_html) == cell_to_text(incoming_raw)
    existing_norm = existing_html if existing_html not in (None, "") else "<p></p>"
    incoming_norm = incoming_raw if incoming_raw not in (None, "") else "<p></p>"
    return existing_norm == incoming_norm


def sync_case_labels_from_names(
    case: TestCase, target_repository_id: Any, label_names: list[str]
) -> None:
    """按标签名将标签列表同步到指定用例（目标库已有则复用，缺失则新建）。"""
    if not label_names:
        case.labels.clear()
        return
    existing = CaseLabel.objects.filter(
        repository_id=target_repository_id,
        name__in=label_names,
        deleted_at__isnull=True,
    )
    existing_by_name = {label.name: label for label in existing}
    label_objects = []
    for name in label_names:
        label_obj = existing_by_name.get(name)
        if label_obj is None:
            label_obj = CaseLabel.objects.create(
                repository_id=target_repository_id, name=name
            )
            existing_by_name[name] = label_obj
        label_objects.append(label_obj)
    case.labels.set(label_objects)
