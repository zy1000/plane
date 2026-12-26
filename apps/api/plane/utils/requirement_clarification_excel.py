"""需求澄清 Excel 模板生成、标准导出、Tracking List 模板导出、校验预览与批量导入（新增 + 按编号修改）。

设计约定：
1. 标准模板 / 标准导出：14 列中英文表头（严格遵循 PMS-65/78 命名，含 Page / Section，附件不出列）。
   导入时同时兼容中英文表头、旧版纯中文表头及简道云双语表头，并自动探测前 5 行的表头行。
2. 「ID 编号」为空走新增（自动分配 RQYYMM001）；非空则在当前作用域互通可编辑集合内按编号更新。
3. 三个富文本字段（Original Requirement 原始需求 / Question 问题 / Reply 回复）：导出转为纯文本；
   按编号更新时，若规范化纯文本与数据库已有 HTML 提取出的纯文本完全一致，则视为未改动，原样保留
   库内 HTML 与内嵌图片/表格；仅在纯文本发生变化时转为段落 HTML 覆盖。其中 Original Requirement 与 Reply 为非必填。
4. 状态值导出为英文（Open / Pending / Closed），导入同时兼容英文（含 Close）与中文（待处理 / 待确认 / 已关闭等）。
5. 提出人支持多选（多项以「、」或「,」等分隔，导出以「、」或 Tracking List 中「, 」拼接）。
6. Tracking List 模板导出（format=tracking_list，参考 PMS-78 简道云样表）：
   - Sheet 名「Tracking List」，含 KAIFA Logo + 标题行 + 研发项目编号行 + 绿底 11 列双语表头；
   - 「Page / Section」列直接输出入库的页数/段落字段；
   - 最后一列「图片」将富文本内嵌图与图片附件从对象存储拉取并直接嵌入单元格（纯标准库解析尺寸，零 Pillow 依赖）。
7. 校验结果 JSON 结构与 ``TRequirementExcelValidation`` 完全同构，前端可直接复用校验对比组件。
"""

from __future__ import annotations

import datetime
import math
import os
import re
import struct
import uuid
import zipfile
from io import BytesIO

from django.conf import settings
from django.db import transaction
from openpyxl import Workbook, load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.comments import Comment
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.utils.units import pixels_to_EMU
from openpyxl.worksheet.datavalidation import DataValidation

from plane.db.models import (
    DataDictionary,
    DataDictionaryItem,
    FileAsset,
    Requirement,
    RequirementClarification,
    RequirementClarificationStatus,
    RequirementItemStatus,
    WorkspaceMember,
)
from plane.settings.storage import S3Storage
from plane.utils.data_dictionary import ensure_system_dictionaries
from plane.utils.network_zone import can_download_asset
from plane.utils.requirement_clarification import (
    STATUS_LABELS,
    beijing_today,
    create_clarification,
    get_clarification_proposers,
    is_html_blank,
    resolve_status_and_close_date,
    update_clarification,
)
from plane.utils.requirement_clarification_link import (
    link_customer_requirements,
    link_dev_requirements,
    requirement_display_code,
    unlink_customer_requirement,
    unlink_dev_requirement,
)
from plane.utils.requirement_excel import html_to_text, normalize_header, text_to_html

MAX_ROWS = 5000
MAX_FILE_SIZE = 5 * 1024 * 1024
MAX_UNCOMPRESSED_SIZE = 48 * 1024 * 1024
ALLOWED_EXTENSIONS = (".xlsx",)
SHEET_NAME = "需求澄清"
TRACKING_LIST_SHEET_NAME = "Tracking List"

MULTI_VALUE_JOINER = "、"
TRACKING_PROPOSER_JOINER = ", "
_MULTI_VALUE_SPLIT_RE = re.compile(r"[、,，;；\n\r]+")
_WHITESPACE_RE = re.compile(r"\s+")
_INLINE_ASSET_UUID_RE = re.compile(
    r"""<(?:image-component|img)\b[^>]*\bsrc=["']([^"']+)["']""",
    re.IGNORECASE,
)
_UUID_EXTRACT_RE = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
    re.IGNORECASE,
)

KAIFA_LOGO_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static", "logos", "kaifa-logo.png"
)

COLUMNS = (
    ("code", "ID 编号", 16, "留空为新增（自动生成 RQYYMM001）；填写已有编号则按编号修改。"),
    ("open_date", "Open Date 提出日期", 18, "格式 YYYY-MM-DD；新增留空默认当天。"),
    ("proposer", "Open By 提出人", 18, "填写成员姓名或邮箱，支持多人以「、」或「,」分隔；新增留空默认当前导入人。"),
    ("product_categories", "Product 产品", 24, "匹配系统数据字典「产品类别」，多项用「、」分隔。"),
    ("ref_doc", "Ref. Doc 参考文档", 24, "原始需求文档名称。"),
    ("page_section", "Page / Section 页数/段落", 18, "需求文档中的页码或章节段落，如 P12 / 3.4。"),
    ("original_requirement", "Original Requirement 原始需求", 36, "非必填；按编号修改时若纯文本未改动，将保留原富文本格式与图片。"),
    ("question", "Question 问题", 36, "必填；按编号修改时若纯文本未改动，将保留原富文本格式与图片。"),
    ("answer", "Reply 回复", 36, "非必填；按编号修改时若纯文本未改动，将保留原富文本格式与图片。"),
    ("assignee", "Assigned to 负责人", 18, "必填；填写成员姓名或邮箱。"),
    ("status", "Status 状态", 14, "Open / Pending / Closed（兼容中文及 Close）；新增留空默认 Open。"),
    ("close_date", "Close Date 关闭日期", 18, "格式 YYYY-MM-DD；状态改为 Closed 且留空时自动填当天。"),
    ("remark", "Comments 备注", 28, "多行文本。"),
    ("linked_requirements", "关联需求", 26, "研发需求编号（如 KF01A008-12）或客户需求编号（如 UR2612003），多项用「、」分隔。"),
)


def _normalize_col_header(value) -> str:
    base = normalize_header(value)
    if not base:
        return ""
    return _WHITESPACE_RE.sub(" ", base).lower()


# 兼容 PMS-65 中英文表头、旧版纯中文表头及 PMS-78 简道云双语表头（Item No. 刻意不映射，避免误判为 RQ 编号）
_RAW_HEADER_ALIASES = {
    "code": ("ID 编号", "编号", "ID"),
    "open_date": ("Open Date 提出日期", "提出日期", "Open Date 提出时间", "Open Date 问题提出时间", "提出时间", "问题提出时间"),
    "proposer": ("Open By 提出人", "提出人", "问题提出人", "Open By"),
    "product_categories": ("Product 产品", "产品类别", "产品"),
    "ref_doc": ("Ref. Doc 参考文档", "参考文档", "Ref. Doc"),
    "page_section": ("Page / Section 页数/段落", "Page / Section", "页数/段落", "页数/章节", "Page/Section"),
    "original_requirement": ("Original Requirement 原始需求", "原始需求", "Original Requirement"),
    "question": ("Question 问题", "问题", "Question"),
    "answer": ("Reply 回复", "回复", "Answer 回复", "Reply", "Answer"),
    "assignee": ("Assigned to 负责人", "负责人", "Assign to 分配至", "Assigned to 分配至", "Assign to", "Assigned to"),
    "status": ("Status 状态", "状态", "Status"),
    "close_date": ("Close Date 关闭日期", "关闭日期", "Close Date"),
    "remark": ("Comments 备注", "备注", "Comments"),
    "linked_requirements": ("关联需求",),
}

COLUMN_LABEL_TO_KEY = {}
for _key, _aliases in _RAW_HEADER_ALIASES.items():
    for _alias in _aliases:
        COLUMN_LABEL_TO_KEY[_normalize_col_header(_alias)] = _key

COLUMN_KEY_TO_LABEL = {key: label for key, label, _, _ in COLUMNS}

STATUS_ALIASES = {
    "open": RequirementClarificationStatus.OPEN.value,
    "待处理": RequirementClarificationStatus.OPEN.value,
    "开启": RequirementClarificationStatus.OPEN.value,
    "pending": RequirementClarificationStatus.PENDING.value,
    "待确认": RequirementClarificationStatus.PENDING.value,
    "待定": RequirementClarificationStatus.PENDING.value,
    "挂起": RequirementClarificationStatus.PENDING.value,
    "closed": RequirementClarificationStatus.CLOSED.value,
    "close": RequirementClarificationStatus.CLOSED.value,
    "已关闭": RequirementClarificationStatus.CLOSED.value,
    "关闭": RequirementClarificationStatus.CLOSED.value,
}


class ClarificationExcelError(Exception):
    """整份工作簿级别的格式/大小错误。"""


class _RawSpreadsheetImage(XLImage):
    """免 Pillow 的 openpyxl 图片包装器，直接传入 PNG / JPEG / GIF 字节与像素尺寸。"""

    def __init__(self, raw_bytes: bytes, *, width: int, height: int, img_format: str):
        self.ref = None
        self._raw_bytes = raw_bytes
        self.width = int(width)
        self.height = int(height)
        self.format = img_format.lower()

    def _data(self):
        return self._raw_bytes


def _probe_image_bytes(data: bytes) -> tuple[str, int, int] | None:
    """用纯标准库解析 PNG / JPEG / GIF 的格式和原始像素宽高，不支持时返回 None。"""
    if not data or len(data) < 24:
        return None
    # PNG
    if data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR":
        width, height = struct.unpack(">II", data[16:24])
        if width > 0 and height > 0:
            return "png", width, height
        return None
    # GIF
    if data[:6] in (b"GIF87a", b"GIF89a"):
        width, height = struct.unpack("<HH", data[6:10])
        if width > 0 and height > 0:
            return "gif", width, height
        return None
    # JPEG
    if data[:2] == b"\xff\xd8":
        i = 2
        n = len(data)
        sof_markers = {
            0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
            0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF,
        }
        while i + 3 < n:
            if data[i] != 0xFF:
                i += 1
                continue
            while i < n and data[i] == 0xFF:
                i += 1
            if i >= n:
                break
            marker = data[i]
            i += 1
            if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                continue
            if i + 2 > n:
                break
            seg_len = struct.unpack(">H", data[i : i + 2])[0]
            if seg_len < 2 or i + seg_len > n:
                break
            if marker in sof_markers and seg_len >= 7:
                height, width = struct.unpack(">HH", data[i + 3 : i + 7])
                if width > 0 and height > 0:
                    return "jpeg", width, height
                return None
            i += seg_len
    return None


def _safe_cell_text(value):
    text = "" if value is None else str(value)
    return ILLEGAL_CHARACTERS_RE.sub("", text)


def _cell_text(value):
    if value is None:
        return ""
    if isinstance(value, datetime.datetime):
        return value.date().isoformat()
    if isinstance(value, datetime.date):
        return value.isoformat()
    return str(value).strip()


def _parse_date(raw, field_label):
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None, None
    if isinstance(raw, datetime.datetime):
        return raw.date(), None
    if isinstance(raw, datetime.date):
        return raw, None
    text = str(raw).strip().replace("/", "-").replace(".", "-")
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.datetime.strptime(text, fmt).date(), None
        except ValueError:
            continue
    return None, f"{field_label}日期格式不正确（应为 YYYY-MM-DD）：{raw}"


def _split_multi(raw):
    text = _cell_text(raw)
    if not text:
        return []
    seen = set()
    items = []
    for part in _MULTI_VALUE_SPLIT_RE.split(text):
        val = part.strip()
        if val and val not in seen:
            seen.add(val)
            items.append(val)
    return items


def _normalize_plain(text):
    if not text:
        return ""
    lines = [line.strip() for line in str(text).replace("\r\n", "\n").split("\n")]
    collapsed = []
    for line in lines:
        if not line and (not collapsed or not collapsed[-1]):
            continue
        collapsed.append(line)
    return "\n".join(collapsed).strip()


def _user_display_name(user):
    if user is None:
        return ""
    return getattr(user, "display_name", "") or getattr(user, "email", "")


def _build_workbook(rows_data, *, include_comments=False):
    wb = Workbook()
    ws = wb.active
    ws.title = SHEET_NAME

    header_fill = PatternFill(start_color="F3F4F6", end_color="F3F4F6", fill_type="solid")
    header_font = Font(name="Microsoft YaHei", size=10, bold=True, color="111827")
    body_font = Font(name="Microsoft YaHei", size=10, color="111827")
    header_align = Alignment(horizontal="left", vertical="center", wrap_text=True)
    body_align = Alignment(horizontal="left", vertical="top", wrap_text=True)

    ws.row_dimensions[1].height = 30
    for idx, (_key, label, width, comment_text) in enumerate(COLUMNS, start=1):
        cell = ws.cell(row=1, column=idx, value=label)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_align
        ws.column_dimensions[get_column_letter(idx)].width = width
        if include_comments and comment_text:
            cell.comment = Comment(comment_text, "PMS")

    for r_idx, row_values in enumerate(rows_data, start=2):
        for c_idx, val in enumerate(row_values, start=1):
            text_val = _safe_cell_text(val)
            cell = ws.cell(row=r_idx, column=c_idx, value=text_val)
            # 显式标为字符串类型，防止 openpyxl 将以 = 开头的内容当作公式，同时保持文本往返 100% 一致
            cell.data_type = "s"
            cell.font = body_font
            cell.alignment = body_align

    # 状态下拉验证（英文 Open / Pending / Closed）
    status_col_idx = next(i for i, (k, _, _, _) in enumerate(COLUMNS, start=1) if k == "status")
    status_letter = get_column_letter(status_col_idx)
    dv = DataValidation(type="list", formula1='"Open,Pending,Closed"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f"{status_letter}2:{status_letter}{max(500, len(rows_data) + 50)}")

    ws.freeze_panes = "B2"
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def build_template_workbook():
    return _build_workbook([], include_comments=True)


def build_export_workbook(clarifications, *, visible_project_ids=None, scoped_dev_requirement_ids=None):
    rows_data = []
    for item in clarifications:
        cats = [link.category_item.label for link in item.category_links.all()]
        linked_codes = [
            requirement_display_code(link.requirement)
            for link in item.dev_requirement_links.all()
            if scoped_dev_requirement_ids is None or link.requirement_id in scoped_dev_requirement_ids
        ]
        for cr_link in item.customer_requirement_links.all():
            cr = cr_link.customer_requirement
            if visible_project_ids is None or cr.project_id in visible_project_ids:
                linked_codes.append(requirement_display_code(cr))
        proposers = get_clarification_proposers(item)
        proposer_names = MULTI_VALUE_JOINER.join(_user_display_name(u) for u in proposers if _user_display_name(u))
        assignee_name = _user_display_name(item.assignee)
        rows_data.append(
            [
                item.code,
                item.open_date.isoformat() if item.open_date else "",
                proposer_names,
                MULTI_VALUE_JOINER.join(cats),
                item.ref_doc or "",
                item.page_section or "",
                html_to_text(item.original_requirement_html),
                html_to_text(item.question_html),
                html_to_text(item.answer_html),
                assignee_name,
                STATUS_LABELS.get(item.status, item.status),
                item.close_date.isoformat() if item.close_date else "",
                item.remark or "",
                MULTI_VALUE_JOINER.join(linked_codes),
            ]
        )
    return _build_workbook(rows_data, include_comments=False)


# --- Tracking List 模板导出（PMS-78 简道云样表）-----------------------------


TRACKING_LIST_COLUMNS = (
    ("item_no", "Item No.", 10, "center"),
    ("open_date", "Open Date\n提出时间", 14, "center"),
    ("open_by", "Open By\n提出人", 16, "center"),
    ("ref_doc", "Ref. Doc\n参考文档", 22, "left"),
    ("page_section", "Page / Section", 15, "center"),
    ("original_requirement", "Original Requirement\n原始需求", 38, "left"),
    ("question", "Question\n问题", 44, "left"),
    ("assign_to", "Assign to\n分配至", 15, "center"),
    ("reply", "Reply\n回复", 42, "left"),
    ("status", "Status\n状态", 12, "center"),
    ("images", "图片", 30, "center"),
)


def _extract_inline_asset_ids(html_text: str) -> list[str]:
    if not html_text:
        return []
    found = []
    seen = set()
    for match in _INLINE_ASSET_UUID_RE.finditer(html_text):
        src = match.group(1) or ""
        uuids = _UUID_EXTRACT_RE.findall(src)
        if not uuids:
            continue
        # 完整资产 URL 中可能含 project_id 与 asset_id，末尾 UUID 为资产 ID
        aid = uuids[-1].lower()
        if aid not in seen:
            seen.add(aid)
            found.append(aid)
    return found


def _is_image_asset(asset: FileAsset) -> bool:
    attrs = asset.attributes or {}
    mime = (attrs.get("type") or "").lower()
    if mime.startswith("image/"):
        return True
    name = (attrs.get("name") or asset.filename or "").lower()
    return name.endswith((".png", ".jpg", ".jpeg", ".gif"))


def _fetch_asset_bytes(storage: S3Storage, asset: FileAsset) -> bytes | None:
    key = asset.storage_key
    if not key:
        return None
    try:
        obj = storage.get_object(key)
        if not obj or "Body" not in obj:
            return None
        return obj["Body"].read()
    except Exception:
        return None


def _estimate_text_height_pt(values_and_widths: list[tuple[str, int]]) -> float:
    max_lines = 1
    for text, col_width in values_and_widths:
        if not text:
            continue
        chars_per_line = max(8, int(col_width * 0.85))
        total_lines = 0
        for para in str(text).split("\n"):
            # 中文字符近似按 1.8 个窄字符计宽度
            visual_len = sum(1.8 if ord(ch) > 127 else 1.0 for ch in para)
            total_lines += max(1, math.ceil(visual_len / chars_per_line))
        if total_lines > max_lines:
            max_lines = total_lines
    return max(26.0, min(420.0, max_lines * 15.5 + 10.0))


def build_tracking_list_workbook(
    clarifications,
    *,
    title_name: str,
    project_code: str = "",
    workspace=None,
    request=None,
):
    """按 PMS-78 简道云样表（Requirement Tracking List）格式生成 Excel。

    - 固定增加空的 ``Page / Section`` 列（不入库，仅导出占位）；
    - 最后一列「图片」嵌入该条澄清的富文本内嵌图与图片附件；
    - 顶部嵌入 KAIFA Logo + 标题行 + 研发项目编号行，第 3 行为绿底中英双语表头。
    """
    wb = Workbook()
    ws = wb.active
    ws.title = TRACKING_LIST_SHEET_NAME

    thin = Side(border_style="thin", color="808080")
    grid_border = Border(left=thin, right=thin, top=thin, bottom=thin)

    # Row 1: Logo + 标题行（白底）
    ws.merge_cells("A1:J1")
    title_cell = ws.cell(row=1, column=1, value=_safe_cell_text(f"{title_name}  Requirement Tracking List"))
    title_cell.font = Font(name="Microsoft YaHei", size=16, bold=True, color="000000")
    title_cell.alignment = Alignment(horizontal="center", vertical="center")
    title_cell.fill = PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid")
    ws.row_dimensions[1].height = 46

    if os.path.isfile(KAIFA_LOGO_PATH):
        try:
            with open(KAIFA_LOGO_PATH, "rb") as fp:
                logo_bytes = fp.read()
            probed = _probe_image_bytes(logo_bytes)
            if probed:
                fmt, lw, lh = probed
                target_h = 38
                target_w = max(1, round(lw * target_h / lh))
                logo_img = _RawSpreadsheetImage(logo_bytes, width=target_w, height=target_h, img_format=fmt)
                logo_anchor = OneCellAnchor(
                    _from=AnchorMarker(col=0, colOff=pixels_to_EMU(6), row=0, rowOff=pixels_to_EMU(10)),
                    ext=XDRPositiveSize2D(pixels_to_EMU(target_w), pixels_to_EMU(target_h)),
                )
                ws.add_image(logo_img, logo_anchor)
        except Exception:
            pass

    # Row 2: 研发项目编号行（灰底 #D9D9D9）
    ws.merge_cells("A2:K2")
    code_banner = f"{project_code}:" if project_code else ""
    code_cell = ws.cell(row=2, column=1, value=_safe_cell_text(code_banner))
    code_cell.font = Font(name="Microsoft YaHei", size=11, bold=True, italic=True, color="000000")
    code_cell.alignment = Alignment(horizontal="left", vertical="center")
    banner_fill = PatternFill(start_color="D9D9D9", end_color="D9D9D9", fill_type="solid")
    for c_idx in range(1, len(TRACKING_LIST_COLUMNS) + 1):
        ws.cell(row=2, column=c_idx).fill = banner_fill
    ws.row_dimensions[2].height = 22

    # Row 3: 绿底中英双语表头（#92D050）
    header_fill = PatternFill(start_color="92D050", end_color="92D050", fill_type="solid")
    header_font = Font(name="Microsoft YaHei", size=10, bold=True, color="000000")
    header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[3].height = 34
    for c_idx, (_key, label, width, _halign) in enumerate(TRACKING_LIST_COLUMNS, start=1):
        cell = ws.cell(row=3, column=c_idx, value=label)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_align
        cell.border = grid_border
        ws.column_dimensions[get_column_letter(c_idx)].width = width

    # 批量收集所有富文本内嵌图片资产 ID，避免逐行查询数据库
    inline_ids_by_clarif: dict[uuid.UUID, list[str]] = {}
    all_inline_ids: set[str] = set()
    for item in clarifications:
        ids = []
        seen = set()
        for html_val in (item.original_requirement_html, item.question_html, item.answer_html):
            for aid in _extract_inline_asset_ids(html_val or ""):
                if aid not in seen:
                    seen.add(aid)
                    ids.append(aid)
                    all_inline_ids.add(aid)
        inline_ids_by_clarif[item.id] = ids

    inline_asset_map: dict[str, FileAsset] = {}
    if all_inline_ids:
        workspace_id = getattr(workspace, "id", None) or (
            clarifications[0].workspace_id if clarifications else None
        )
        inline_qs = FileAsset.objects.filter(
            id__in=list(all_inline_ids), is_deleted=False, is_uploaded=True
        ).select_related("path")
        if workspace_id is not None:
            inline_qs = inline_qs.filter(workspace_id=workspace_id)
        for asset in inline_qs:
            inline_asset_map[str(asset.id).lower()] = asset

    storage = None
    body_font = Font(name="Microsoft YaHei", size=10, color="111827")
    img_col_idx = len(TRACKING_LIST_COLUMNS) - 1  # 0-based col index of K (10)
    max_img_w = 190
    max_img_h = 135
    img_gap_px = 6

    for idx, item in enumerate(clarifications, start=1):
        r_idx = 3 + idx
        proposers = get_clarification_proposers(item)
        open_by_text = TRACKING_PROPOSER_JOINER.join(
            _user_display_name(u) for u in proposers if _user_display_name(u)
        )
        orig_text = html_to_text(item.original_requirement_html)
        q_text = html_to_text(item.question_html)
        reply_text = html_to_text(item.answer_html)
        row_values = [
            str(idx),
            item.open_date.isoformat() if item.open_date else "",
            open_by_text,
            item.ref_doc or "",
            item.page_section or "",
            orig_text,
            q_text,
            _user_display_name(item.assignee),
            reply_text,
            STATUS_LABELS.get(item.status, item.status),
            "",  # 图片列内容由绘图对象承载
        ]

        for c_idx, ((_key, _lbl, _w, halign), val) in enumerate(zip(TRACKING_LIST_COLUMNS, row_values), start=1):
            cell = ws.cell(row=r_idx, column=c_idx, value=_safe_cell_text(val))
            cell.data_type = "s"
            cell.font = body_font
            cell.alignment = Alignment(horizontal=halign, vertical="center", wrap_text=True)
            cell.border = grid_border

        # 收集该行图片资产（富文本内嵌图 + 图片附件），去重保序
        row_assets: list[FileAsset] = []
        seen_asset_ids: set[str] = set()
        for aid in inline_ids_by_clarif.get(item.id, []):
            asset = inline_asset_map.get(aid)
            if asset is not None and aid not in seen_asset_ids:
                seen_asset_ids.add(aid)
                row_assets.append(asset)
        uploaded_assets = getattr(item, "uploaded_assets", None)
        if uploaded_assets is None:
            uploaded_assets = list(
                item.assets.filter(
                    entity_type=FileAsset.EntityTypeContext.REQUIREMENT_CLARIFICATION_FILE,
                    is_uploaded=True,
                    is_deleted=False,
                ).order_by("created_at")
            )
        for asset in uploaded_assets:
            aid = str(asset.id).lower()
            if aid not in seen_asset_ids and _is_image_asset(asset):
                seen_asset_ids.add(aid)
                row_assets.append(asset)

        embedded_total_px = 0
        if row_assets:
            if storage is None:
                storage = S3Storage(request=None)
            y_px = img_gap_px
            for asset in row_assets:
                if request is not None and not can_download_asset(request, asset):
                    continue
                raw = _fetch_asset_bytes(storage, asset)
                if not raw:
                    continue
                probed = _probe_image_bytes(raw)
                if not probed:
                    continue
                fmt, orig_w, orig_h = probed
                scale = min(max_img_w / orig_w, max_img_h / orig_h, 1.0)
                draw_w = max(24, round(orig_w * scale))
                draw_h = max(24, round(orig_h * scale))
                xl_img = _RawSpreadsheetImage(raw, width=draw_w, height=draw_h, img_format=fmt)
                anchor = OneCellAnchor(
                    _from=AnchorMarker(
                        col=img_col_idx,
                        colOff=pixels_to_EMU(8),
                        row=r_idx - 1,
                        rowOff=pixels_to_EMU(y_px),
                    ),
                    ext=XDRPositiveSize2D(pixels_to_EMU(draw_w), pixels_to_EMU(draw_h)),
                )
                ws.add_image(xl_img, anchor)
                y_px += draw_h + img_gap_px
                embedded_total_px = y_px

        text_height_pt = _estimate_text_height_pt(
            [
                (open_by_text, 16),
                (item.ref_doc or "", 22),
                (item.page_section or "", 15),
                (orig_text, 38),
                (q_text, 44),
                (reply_text, 42),
            ]
        )
        img_height_pt = embedded_total_px * 0.78 if embedded_total_px > 0 else 0.0
        ws.row_dimensions[r_idx].height = max(text_height_pt, img_height_pt)

    ws.auto_filter.ref = f"A3:J{max(3, 3 + len(clarifications))}"
    ws.freeze_panes = "A4"

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


# --- 校验与导入解析 ---------------------------------------------------------


def _open_workbook(file_obj):
    filename = getattr(file_obj, "name", "") or ""
    if filename and not filename.lower().endswith(ALLOWED_EXTENSIONS):
        raise ClarificationExcelError("仅支持 .xlsx 格式的 Excel 文件。")

    raw_bytes = file_obj.read()
    if len(raw_bytes) > MAX_FILE_SIZE:
        raise ClarificationExcelError("文件大小超过 5 MB 限制。")
    if not raw_bytes:
        raise ClarificationExcelError("上传的文件为空。")

    try:
        with zipfile.ZipFile(BytesIO(raw_bytes)) as zf:
            total_uncompressed = sum(info.file_size for info in zf.infolist())
            if total_uncompressed > MAX_UNCOMPRESSED_SIZE:
                raise ClarificationExcelError("Excel 文件解压后体积过大，无法解析。")
    except zipfile.BadZipFile as exc:
        raise ClarificationExcelError("文件不是有效的 .xlsx 工作簿。") from exc

    try:
        return load_workbook(BytesIO(raw_bytes), data_only=True)
    except Exception as exc:
        raise ClarificationExcelError(f"无法读取工作簿：{exc}") from exc


def _build_member_lookup(workspace):
    members = (
        WorkspaceMember.objects.filter(workspace=workspace, is_active=True)
        .select_related("member")
    )
    by_email = {}
    by_name = {}
    for wm in members:
        u = wm.member
        if u.email:
            by_email[u.email.strip().lower()] = u
        for candidate in (
            (u.display_name or "").strip(),
            f"{u.first_name or ''} {u.last_name or ''}".strip(),
            f"{u.last_name or ''}{u.first_name or ''}".strip(),
        ):
            if candidate:
                key = candidate.lower()
                by_name.setdefault(key, []).append(u)
    return by_email, by_name


def _resolve_member(raw_text, by_email, by_name, field_label):
    key = raw_text.strip().lower()
    if key in by_email:
        return by_email[key], None
    matched = by_name.get(key) or []
    # 按 user.id 去重
    unique = list({u.id: u for u in matched}.values())
    if len(unique) == 1:
        return unique[0], None
    if len(unique) > 1:
        return None, f"{field_label}「{raw_text}」匹配到多名重名成员，请改用邮箱区分。"
    return None, f"{field_label}「{raw_text}」未匹配到工作区活跃成员。"


def _build_requirement_lookups(workspace, *, project=None, product=None, visible_product_ids=None):
    """构建按编号反查研发需求与客户需求的映射。"""
    dev_map = {}
    dev_qs = Requirement.objects.filter(
        workspace=workspace, deleted_at__isnull=True, product__isnull=False
    ).select_related("product", "origin_product")
    if product is not None:
        dev_qs = dev_qs.filter(product=product)
    elif project is not None:
        dev_qs = dev_qs.filter(
            requirement_projects__project=project, requirement_projects__deleted_at__isnull=True
        ).distinct()
    elif visible_product_ids is not None:
        dev_qs = dev_qs.filter(product_id__in=visible_product_ids)

    for req in dev_qs:
        dev_map[requirement_display_code(req).upper()] = req

    cr_map = {}
    if project is not None:
        for cr in Requirement.objects.filter(
            workspace=workspace, project=project, deleted_at__isnull=True
        ).select_related("project"):
            cr_map[requirement_display_code(cr).upper()] = cr
    return dev_map, cr_map


def _detect_header_row(ws):
    """在前 5 行中探测包含最多可识别列名的表头行（兼容标准第 1 行与 Tracking List 第 3 行）。"""
    best_row_num = 1
    best_map = {}
    best_ignored = []
    for row_num, raw_row in enumerate(ws.iter_rows(min_row=1, max_row=5, values_only=True), start=1):
        if not raw_row:
            continue
        col_map = {}
        ignored = []
        for idx, raw_header in enumerate(raw_row):
            norm = _normalize_col_header(raw_header)
            if not norm:
                continue
            key = COLUMN_LABEL_TO_KEY.get(norm)
            if key and key not in col_map:
                col_map[key] = idx
            else:
                ignored.append(str(raw_header).strip())
        if len(col_map) > len(best_map):
            best_row_num = row_num
            best_map = col_map
            best_ignored = ignored
    return best_row_num, best_map, best_ignored


def parse_and_validate_excel(
    file_obj,
    *,
    workspace,
    actor,
    scope_qs,
    project=None,
    product=None,
    visible_project_ids=None,
    visible_product_ids=None,
):
    wb = _open_workbook(file_obj)
    ws = wb.active
    sheet_name = ws.title or SHEET_NAME
    ignored_sheets = [name for name in wb.sheetnames[1:]]

    header_row_num, col_index_by_key, ignored_headers = _detect_header_row(ws)
    if not col_index_by_key:
        raise ClarificationExcelError("未识别到任何需求澄清表头列，请确认使用的是需求澄清导入模板。")

    ensure_system_dictionaries(workspace)
    cat_dict = DataDictionary.objects.filter(workspace=workspace, key="product_category").first()
    cat_by_label = {}
    if cat_dict:
        for item in DataDictionaryItem.objects.filter(dictionary=cat_dict):
            cat_by_label[item.label.strip()] = item

    by_email, by_name = _build_member_lookup(workspace)
    dev_map, cr_map = _build_requirement_lookups(
        workspace, project=project, product=product, visible_product_ids=visible_product_ids
    )

    existing_by_code = {
        c.code.upper(): c
        for c in scope_qs.select_related("proposer", "assignee").prefetch_related(
            "proposer_links__user",
            "category_links__category_item",
            "dev_requirement_links__requirement__product",
            "dev_requirement_links__requirement__origin_product",
            "customer_requirement_links__customer_requirement",
        )
    }

    parsed_rows = []
    seen_update_codes = set()
    data_row_count = 0

    for row_num, raw_row in enumerate(ws.iter_rows(min_row=header_row_num + 1, values_only=True), start=header_row_num + 1):
        if raw_row is None or all(_cell_text(v) == "" for v in raw_row):
            continue
        data_row_count += 1
        if data_row_count > MAX_ROWS:
            raise ClarificationExcelError(f"单次导入行数不能超过 {MAX_ROWS} 条。")

        def get_raw(k):
            idx = col_index_by_key.get(k)
            if idx is None or idx >= len(raw_row):
                return None
            return raw_row[idx]

        code_text = _cell_text(get_raw("code")).upper()
        question_raw = _cell_text(get_raw("question"))
        orig_raw = _cell_text(get_raw("original_requirement"))
        row_key = f"{sheet_name}!{row_num}"
        errors = []
        warnings = []
        changes = []

        is_update = bool(code_text)
        existing = existing_by_code.get(code_text) if is_update else None
        if is_update and existing is None:
            errors.append(f"编号「{code_text}」在当前范围内不存在。")
        if is_update and code_text in seen_update_codes:
            errors.append(f"编号「{code_text}」在表格中重复出现。")
        if is_update:
            seen_update_codes.add(code_text)

        payload = {}
        target_dev_reqs = None
        target_cust_reqs = None

        # 1. Open Date 提出日期
        if "open_date" in col_index_by_key:
            dt, err = _parse_date(get_raw("open_date"), "Open Date 提出日期")
            if err:
                errors.append(err)
            elif dt is not None:
                payload["open_date"] = dt
            elif not is_update:
                payload["open_date"] = beijing_today()
        elif not is_update:
            payload["open_date"] = beijing_today()

        # 2. Open By 提出人（支持多人）
        if "proposer" in col_index_by_key:
            names = _split_multi(get_raw("proposer"))
            if names:
                resolved_proposers = []
                seen_uids = set()
                for name in names:
                    user, err = _resolve_member(name, by_email, by_name, "Open By 提出人")
                    if err:
                        errors.append(err)
                    elif user.id not in seen_uids:
                        seen_uids.add(user.id)
                        resolved_proposers.append(user)
                if resolved_proposers:
                    payload["proposers"] = resolved_proposers
            elif not is_update:
                payload["proposers"] = [actor]
        elif not is_update:
            payload["proposers"] = [actor]

        # 3. Assigned to 负责人
        if "assignee" in col_index_by_key:
            text = _cell_text(get_raw("assignee"))
            if text:
                user, err = _resolve_member(text, by_email, by_name, "Assigned to 负责人")
                if err:
                    errors.append(err)
                else:
                    payload["assignee"] = user
            elif not is_update:
                errors.append("Assigned to 负责人不能为空。")
        elif not is_update:
            errors.append("缺少必填列「Assigned to 负责人」。")

        # 4. Status 状态
        if "status" in col_index_by_key:
            text = _cell_text(get_raw("status"))
            if text:
                mapped = STATUS_ALIASES.get(text.lower())
                if not mapped:
                    errors.append(f"状态「{text}」无效，请填写 Open / Pending / Closed（兼容中文及 Close）。")
                else:
                    payload["status"] = mapped
            elif not is_update:
                payload["status"] = RequirementClarificationStatus.OPEN.value
        elif not is_update:
            payload["status"] = RequirementClarificationStatus.OPEN.value

        # 5. Close Date 关闭日期
        if "close_date" in col_index_by_key:
            raw_cd = get_raw("close_date")
            if _cell_text(raw_cd):
                dt, err = _parse_date(raw_cd, "Close Date 关闭日期")
                if err:
                    errors.append(err)
                else:
                    payload["close_date"] = dt
            elif is_update:
                payload["close_date"] = None

        # 6. Product 产品（产品类别多选）
        if "product_categories" in col_index_by_key:
            labels = _split_multi(get_raw("product_categories"))
            matched_items = []
            for lbl in labels:
                item = cat_by_label.get(lbl)
                if item is None:
                    errors.append(f"Product 产品「{lbl}」不在系统数据字典中。")
                else:
                    matched_items.append(item)
            if not errors or matched_items or not labels:
                payload["product_categories"] = matched_items

        # 7. Ref. Doc 参考文档、Page / Section 页数/段落 & Comments 备注
        if "ref_doc" in col_index_by_key:
            payload["ref_doc"] = _cell_text(get_raw("ref_doc"))
        if "page_section" in col_index_by_key:
            payload["page_section"] = _cell_text(get_raw("page_section"))
        if "remark" in col_index_by_key:
            payload["remark"] = _cell_text(get_raw("remark"))

        # 8. 三个富文本字段（按编号更新时未改动纯文本保留原 HTML 与图片，含纯图片/表格场景）
        rich_specs = (
            ("original_requirement", "original_requirement_html", False),
            ("question", "question_html", True),
            ("answer", "answer_html", False),
        )
        for col_key, html_key, required in rich_specs:
            if col_key not in col_index_by_key:
                if required and not is_update:
                    errors.append(f"缺少必填列「{COLUMN_KEY_TO_LABEL[col_key]}」。")
                continue
            cell_plain = _normalize_plain(_cell_text(get_raw(col_key)))
            if is_update and existing is not None:
                existing_html = getattr(existing, html_key)
                existing_plain = _normalize_plain(html_to_text(existing_html))
                if cell_plain == existing_plain and (not required or not is_html_blank(existing_html)):
                    # 纯文本未变（含原库为纯图片/纯表格）：原样保留库内 HTML 与图片
                    continue
                if required and not cell_plain:
                    errors.append(f"{COLUMN_KEY_TO_LABEL[col_key]}不能为空。")
                    continue
                payload[html_key] = text_to_html(cell_plain)
            else:
                if required and not cell_plain:
                    errors.append(f"{COLUMN_KEY_TO_LABEL[col_key]}不能为空。")
                    continue
                payload[html_key] = text_to_html(cell_plain)

        # 9. 关联需求
        scoped_dev_ids = {req.id for req in dev_map.values()}
        if "linked_requirements" in col_index_by_key:
            codes = _split_multi(get_raw("linked_requirements"))
            dev_list = []
            cr_list = []
            for ref_code in codes:
                upper = ref_code.upper()
                if upper in dev_map:
                    req = dev_map[upper]
                    if req.status == RequirementItemStatus.CLOSED and (
                        not existing
                        or not any(l.requirement_id == req.id for l in existing.dev_requirement_links.all())
                    ):
                        errors.append(f"研发需求「{ref_code}」已关闭，不能新增关联。")
                    else:
                        dev_list.append(req)
                elif upper in cr_map:
                    cr = cr_map[upper]
                    if cr.status == RequirementItemStatus.CLOSED and (
                        not existing
                        or not any(l.customer_requirement_id == cr.id for l in existing.customer_requirement_links.all())
                    ):
                        errors.append(f"客户需求「{ref_code}」已关闭，不能新增关联。")
                    else:
                        cr_list.append(cr)
                else:
                    errors.append(f"关联需求「{ref_code}」在当前范围内不存在。")
            # 检查是否尝试解除已关闭的客户需求（避免校验通过但落库时报 400/500）
            if is_update and existing is not None and project is not None:
                new_cr_id_set = {cr.id for cr in cr_list}
                for link in existing.customer_requirement_links.all():
                    old_cr = link.customer_requirement
                    if visible_project_ids is not None and old_cr.project_id not in visible_project_ids:
                        continue
                    if old_cr.id not in new_cr_id_set and old_cr.status == RequirementItemStatus.CLOSED:
                        errors.append(f"客户需求「{requirement_display_code(old_cr)}」已关闭，不能取消关联。")
            target_dev_reqs = dev_list
            target_cust_reqs = cr_list

        # 10. 若为按编号修改，计算逐字段 diff（changes）
        action = "create"
        if is_update:
            action = "update"
            if existing is not None and not errors:
                # 计算状态联动后的真实目标关闭日期
                new_status = payload.get("status", existing.status)
                has_cd = "close_date" in payload
                resolved_status, resolved_cd = resolve_status_and_close_date(
                    old_status=existing.status,
                    old_close_date=existing.close_date,
                    new_status=new_status,
                    incoming_close_date=payload.get("close_date") if has_cd else existing.close_date,
                    has_close_date_in_payload=has_cd,
                )
                if resolved_status != existing.status:
                    changes.append(
                        {
                            "kind": "scalar",
                            "field_key": "status",
                            "label": COLUMN_KEY_TO_LABEL["status"],
                            "before": STATUS_LABELS.get(existing.status, existing.status),
                            "after": STATUS_LABELS.get(resolved_status, resolved_status),
                        }
                    )
                if resolved_cd != existing.close_date:
                    changes.append(
                        {
                            "kind": "scalar",
                            "field_key": "close_date",
                            "label": COLUMN_KEY_TO_LABEL["close_date"],
                            "before": existing.close_date.isoformat() if existing.close_date else "",
                            "after": resolved_cd.isoformat() if resolved_cd else "",
                        }
                    )
                if "open_date" in payload and payload["open_date"] != existing.open_date:
                    changes.append(
                        {
                            "kind": "scalar",
                            "field_key": "open_date",
                            "label": COLUMN_KEY_TO_LABEL["open_date"],
                            "before": existing.open_date.isoformat(),
                            "after": payload["open_date"].isoformat(),
                        }
                    )
                if "proposers" in payload:
                    old_proposers = get_clarification_proposers(existing)
                    new_proposers = payload["proposers"]
                    if {u.id for u in old_proposers} != {u.id for u in new_proposers}:
                        changes.append(
                            {
                                "kind": "scalar",
                                "field_key": "proposer",
                                "label": COLUMN_KEY_TO_LABEL["proposer"],
                                "before": MULTI_VALUE_JOINER.join(_user_display_name(u) for u in old_proposers),
                                "after": MULTI_VALUE_JOINER.join(_user_display_name(u) for u in new_proposers),
                            }
                        )
                if "assignee" in payload and payload["assignee"].id != existing.assignee_id:
                    changes.append(
                        {
                            "kind": "scalar",
                            "field_key": "assignee",
                            "label": COLUMN_KEY_TO_LABEL["assignee"],
                            "before": _user_display_name(existing.assignee),
                            "after": _user_display_name(payload["assignee"]),
                        }
                    )
                if "product_categories" in payload:
                    old_cats = [l.category_item for l in existing.category_links.all()]
                    new_cats = payload["product_categories"]
                    if {c.id for c in old_cats} != {c.id for c in new_cats}:
                        changes.append(
                            {
                                "kind": "scalar",
                                "field_key": "product_categories",
                                "label": COLUMN_KEY_TO_LABEL["product_categories"],
                                "before": MULTI_VALUE_JOINER.join(c.label for c in old_cats),
                                "after": MULTI_VALUE_JOINER.join(c.label for c in new_cats),
                            }
                        )
                if "ref_doc" in payload and payload["ref_doc"] != (existing.ref_doc or ""):
                    changes.append(
                        {
                            "kind": "scalar",
                            "field_key": "ref_doc",
                            "label": COLUMN_KEY_TO_LABEL["ref_doc"],
                            "before": existing.ref_doc or "",
                            "after": payload["ref_doc"],
                        }
                    )
                if "page_section" in payload and payload["page_section"] != (existing.page_section or ""):
                    changes.append(
                        {
                            "kind": "scalar",
                            "field_key": "page_section",
                            "label": COLUMN_KEY_TO_LABEL["page_section"],
                            "before": existing.page_section or "",
                            "after": payload["page_section"],
                        }
                    )
                if "remark" in payload and payload["remark"] != (existing.remark or ""):
                    changes.append(
                        {
                            "kind": "scalar",
                            "field_key": "remark",
                            "label": COLUMN_KEY_TO_LABEL["remark"],
                            "before": existing.remark or "",
                            "after": payload["remark"],
                        }
                    )
                for col_key, html_key, _req in rich_specs:
                    if html_key in payload:
                        changes.append(
                            {
                                "kind": "scalar",
                                "field_key": col_key,
                                "label": COLUMN_KEY_TO_LABEL[col_key],
                                "before": _normalize_plain(html_to_text(getattr(existing, html_key)))[:120],
                                "after": _normalize_plain(html_to_text(payload[html_key]))[:120],
                            }
                        )
                if target_dev_reqs is not None:
                    # 仅对当前作用域内的研发需求对比与解绑，避免误删其他产品/项目关联
                    old_scoped_dev_links = [
                        l for l in existing.dev_requirement_links.all() if l.requirement_id in scoped_dev_ids
                    ]
                    old_dev_ids = {l.requirement_id for l in old_scoped_dev_links}
                    new_dev_ids = {r.id for r in target_dev_reqs}
                    old_cr_ids = {
                        l.customer_requirement_id
                        for l in existing.customer_requirement_links.all()
                        if visible_project_ids is None or l.customer_requirement.project_id in visible_project_ids
                    }
                    new_cr_ids = {cr.id for cr in (target_cust_reqs or [])}
                    if old_dev_ids != new_dev_ids or (project is not None and old_cr_ids != new_cr_ids):
                        old_codes = [requirement_display_code(l.requirement) for l in old_scoped_dev_links]
                        if project is not None:
                            old_codes.extend(
                                requirement_display_code(l.customer_requirement)
                                for l in existing.customer_requirement_links.all()
                                if visible_project_ids is None or l.customer_requirement.project_id in visible_project_ids
                            )
                        new_codes = [requirement_display_code(r) for r in target_dev_reqs]
                        if project is not None:
                            new_codes.extend(requirement_display_code(cr) for cr in (target_cust_reqs or []))
                        changes.append(
                            {
                                "kind": "scalar",
                                "field_key": "linked_requirements",
                                "label": COLUMN_KEY_TO_LABEL["linked_requirements"],
                                "before": MULTI_VALUE_JOINER.join(old_codes),
                                "after": MULTI_VALUE_JOINER.join(new_codes),
                            }
                        )
                if not changes:
                    action = "unchanged"

        parsed_rows.append(
            {
                "sheet": sheet_name,
                "row_number": row_num,
                "row_key": row_key,
                "title": (question_raw or orig_raw or (existing.question_stripped if existing else ""))[:120],
                "display_id": code_text if is_update else "",
                "requirement_type_name": "需求澄清",
                "action": action,
                "skip_reason": "",
                "passed": len(errors) == 0 and action in ("create", "update"),
                "errors": errors,
                "warnings": warnings,
                "changes": changes,
                "_existing": existing,
                "_payload": payload,
                "_target_dev_reqs": target_dev_reqs,
                "_target_cust_reqs": target_cust_reqs,
            }
        )

    if data_row_count == 0:
        raise ClarificationExcelError("工作表中没有可导入的数据行。")

    return {
        "ignored_sheets": ignored_sheets,
        "ignored_headers": ignored_headers,
        "parsed_rows": parsed_rows,
        "scoped_dev_ids": {req.id for req in dev_map.values()},
    }


def summarize_validation(parsed):
    rows = parsed["parsed_rows"]
    public_rows = []
    create_count = update_count = unchanged_count = skipped_count = error_count = 0
    for r in rows:
        if r["errors"]:
            error_count += 1
        elif r["action"] == "create":
            create_count += 1
        elif r["action"] == "update":
            update_count += 1
        elif r["action"] == "unchanged":
            unchanged_count += 1
        elif r["action"] == "skip":
            skipped_count += 1

        public_rows.append(
            {
                "sheet": r["sheet"],
                "row_number": r["row_number"],
                "row_key": r["row_key"],
                "title": r["title"],
                "display_id": r["display_id"],
                "requirement_type_name": r["requirement_type_name"],
                "action": r["action"],
                "skip_reason": r["skip_reason"],
                "passed": r["passed"],
                "errors": r["errors"],
                "warnings": r["warnings"],
                "changes": r["changes"],
            }
        )

    return {
        "total_count": len(rows),
        "create_count": create_count,
        "update_count": update_count,
        "unchanged_count": unchanged_count,
        "skipped_count": skipped_count,
        "error_count": error_count,
        "all_passed": error_count == 0,
        "ignored_sheets": parsed["ignored_sheets"],
        "ignored_headers": parsed["ignored_headers"],
        "results": public_rows,
    }


def execute_excel_import(
    parsed,
    *,
    workspace,
    actor,
    project=None,
    product=None,
    visible_project_ids=None,
    selected_row_keys=None,
):
    rows = parsed["parsed_rows"]
    selected_set = set(selected_row_keys) if selected_row_keys else None

    actionable = []
    for r in rows:
        if not r["passed"] or r["action"] not in ("create", "update"):
            continue
        if selected_set is not None and r["row_key"] not in selected_set:
            continue
        actionable.append(r)

    created_ids = []
    updated_count = 0

    with transaction.atomic():
        for r in actionable:
            batch_key = uuid.uuid4()
            if r["action"] == "create":
                data = dict(r["_payload"])
                if r["_target_dev_reqs"]:
                    data["dev_requirements"] = r["_target_dev_reqs"]
                if project is not None and r["_target_cust_reqs"]:
                    data["customer_requirements"] = r["_target_cust_reqs"]
                clarif = create_clarification(
                    workspace=workspace,
                    project=project,
                    product=product,
                    actor=actor,
                    data=data,
                    batch_key=batch_key,
                )
                created_ids.append(str(clarif.id))
            else:
                existing = r["_existing"]
                update_clarification(existing, actor=actor, data=r["_payload"], batch_key=batch_key)
                if r["_target_dev_reqs"] is not None:
                    scoped_dev_ids = parsed.get("scoped_dev_ids")
                    old_dev_ids = {
                        l.requirement_id
                        for l in existing.dev_requirement_links.all()
                        if scoped_dev_ids is None or l.requirement_id in scoped_dev_ids
                    }
                    new_dev_ids = {req.id for req in r["_target_dev_reqs"]}
                    for req_id in old_dev_ids - new_dev_ids:
                        unlink_dev_requirement(existing, req_id, actor=actor, batch_key=batch_key)
                    to_add = [req for req in r["_target_dev_reqs"] if req.id not in old_dev_ids]
                    if to_add:
                        link_dev_requirements(existing, to_add, actor=actor, batch_key=batch_key)
                if project is not None and r["_target_cust_reqs"] is not None:
                    old_cr_ids = {
                        l.customer_requirement_id
                        for l in existing.customer_requirement_links.all()
                        if visible_project_ids is None or l.customer_requirement.project_id in visible_project_ids
                    }
                    new_cr_ids = {cr.id for cr in r["_target_cust_reqs"]}
                    for cr_id in old_cr_ids - new_cr_ids:
                        unlink_customer_requirement(existing, cr_id, actor=actor, batch_key=batch_key)
                    to_add_cr = [cr for cr in r["_target_cust_reqs"] if cr.id not in old_cr_ids]
                    if to_add_cr:
                        link_customer_requirements(existing, to_add_cr, actor=actor, batch_key=batch_key)
                updated_count += 1

    summary = summarize_validation(parsed)
    return {
        **summary,
        "success_count": len(created_ids) + updated_count,
        "created_count": len(created_ids),
        "updated_count": updated_count,
        "created_ids": created_ids,
        "requirement_type_ids": [],
    }
