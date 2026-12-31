"""需求条目的 Excel 导入 / 导出。

产品需求与标准库条目共用这一份 —— 两者的行结构、字段来源、写入路径完全同构，区别只
在「内置列怎么裁」和「一个 Sheet 还是多个 Sheet」，都被 SheetSpec 吸收掉了。

三条贯穿全文的约定：

1. **列名就是字段名**。自定义列名取 `RequirementField.name`，值却按字段 UUID 存在
   `Requirement.data` 里 —— 导入必须按列名反查字段。这是本模块存在的理由。

2. **表单(form)字段用多级表头 + 纵向合并承载**，布局与前端网格逐格对齐（见
   `requirement-grid.tsx` 的 rowSpan 渲染）：一条需求占 `max(1, 各表单子记录数的最大值)`
   行，非表单列写第一行并纵向合并，表单子列逐行铺。
   导入时靠「编号与标题都为空」判定续行 —— openpyxl 读合并单元格时只有左上角有值、
   其余是 None，天然吻合，不需要额外的分组列，用户手工插一行也照样成立。

3. **附件 / 图片字段不出列**。Excel 里没有它们的表示，塞个文件名回来也还原不成 asset。
   因此更新走的是「合并而非替换」data：只覆盖表里出现过的列，没出现的列（附件、图片、
   以及已停用的字段）保留原值 —— 否则一次导入就把它们全清空了。

4. **模块列写名称路径**（`A/B` = A 下的子模块 B）。
   模块不是内容，与状态同为旁路轴：新增行随创建载荷挂靠，更新行走 set_requirement_module，
   不 bump version、不受评审中 / 已关闭闸门限制。路径不存在的模块在真正导入时逐级创建，
   校验预览只给提示、不落库。
"""

from __future__ import annotations

import datetime
import re
import zipfile
from dataclasses import dataclass, field as dataclass_field
from html import escape as html_escape, unescape as html_unescape
from io import BytesIO
from typing import Any, Optional
from urllib.parse import quote
from uuid import uuid4

from django.utils.html import strip_tags
from openpyxl import Workbook, load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

from plane.db.models import (
    RequirementFieldType,
    RequirementItemStatus,
    RequirementModule,
    RequirementPriority,
)
from plane.utils.requirement import (
    ROW_WRITABLE_BUILTIN_COLUMNS,
    TITLE_MAX_LENGTH,
    builtin_filter_specs,
    builtin_values_from_row,
    field_attr,
    get_requirement_select_mode,
    get_requirement_select_options,
    resolve_builtin_field_layout,
)
from plane.utils.requirement_rule import (
    TEXT_KEYWORD,
    canonical_rule_expr,
    check_rule_value,
    describe_rule_error,
    describe_value_error,
    format_rule_text,
    parse_rule,
    rule_accepts_custom,
    rule_has_options,
    rule_is_usable,
    split_rule_flags,
)


# ---------------------------------------------------------------------------
# 常量
# ---------------------------------------------------------------------------

#: 单次导入的硬上限。需求条目不是工作项，量级小得多，5000 行足够；超了让用户加筛选，
#: 而不是把一个几分钟的事务塞进 HTTP 请求里。
MAX_ROWS = 5000

MAX_FILE_SIZE = 5 * 1024 * 1024

#: xlsx 是 zip：5 MB 的包解开可能是几百 MB 的 XML，openpyxl 完整模式会把它全部读进内存。
#: 5000 条 × 30 列的真实需求表解开也就十几 MB，48 MB 足够宽，再大就是构造出来的。
MAX_UNCOMPRESSED_SIZE = 48 * 1024 * 1024

#: 工作表里**物理行**的上限（含表单续行与空行）。MAX_ROWS 数的是需求条数，这里防的是
#: 「一个格子格式化到第 100 万行」这类把循环拖死的文件。
MAX_SHEET_ROWS = MAX_ROWS * 10

#: openpyxl 读不了 xls（那是 OLE2 复合文档，不是 zip）。`issue_import` 的后缀白名单里
#: 放了 .xls，实际会在 load_workbook 里抛一个对用户毫无意义的异常 —— 这里不抄那个坑。
ALLOWED_EXTENSIONS = (".xlsx",)

#: 编号列。它既是导出的可读标识，也是导入 upsert 的匹配键。
SEQUENCE_COLUMN_KEY = "__sequence__"
SEQUENCE_COLUMN_LABEL = "编号"

#: 标准库编号列（仅产品需求出列）：只读溯源标识，导入时用于核验新增留空与修改一致。
SOURCE_SEQUENCE_COLUMN_KEY = "__source_sequence__"
SOURCE_SEQUENCE_COLUMN_LABEL = "标准库编号"

#: 模块列。值是模块的名称路径（见模块头注释第 4 条），列名与前端 requirement_modules.column 一致。
MODULE_COLUMN_KEY = "__module__"
MODULE_COLUMN_LABEL = "模块"
MODULE_PATH_SEPARATOR = "/"
MODULE_NAME_MAX_LENGTH = RequirementModule._meta.get_field("name").max_length

#: 客户需求关单两列与核心结构化列（仅项目客户需求导入/导出包含）
CLOSE_REASON_COLUMN_KEY = "__close_reason__"
CLOSE_REASON_COLUMN_LABEL = "关闭原因"
CLOSE_REASON_NOTE_COLUMN_KEY = "__close_reason_note__"
CLOSE_REASON_NOTE_COLUMN_LABEL = "关闭原因说明"

CUSTOMER_CATEGORY_COLUMN_KEY = "__customer_category__"
CUSTOMER_CATEGORY_COLUMN_LABEL = "需求分类"
CUSTOMER_SOURCE_COLUMN_KEY = "__customer_source__"
CUSTOMER_SOURCE_COLUMN_LABEL = "需求来源"
ORIGIN_DOC_COLUMN_KEY = "__origin_doc__"
ORIGIN_DOC_COLUMN_LABEL = "原始出处文件"
ORIGIN_SECTION_COLUMN_KEY = "__origin_section__"
ORIGIN_SECTION_COLUMN_LABEL = "原始出处章节"
ORIGIN_LINK_COLUMN_KEY = "__origin_link__"
ORIGIN_LINK_COLUMN_LABEL = "原始出处链接"

_SUPERSEDED_CUSTOMER_FIELD_NAMES = frozenset(
    {"需求分类", "需求类型", "来源", "需求来源", "验收标准"}
)

#: 错误报告导出的辅助列与汇总工作表名；用户修正错误报告后直接重新上传时自动静默忽略
ERROR_REPORT_ORIGIN_ROW_LABEL = "原行号"
ERROR_REPORT_REASON_LABEL = "错误原因"
ERROR_REPORT_SUMMARY_SHEET = "错误清单"
_ERROR_REPORT_IGNORED_HEADERS = frozenset(
    {ERROR_REPORT_ORIGIN_ROW_LABEL, ERROR_REPORT_REASON_LABEL}
)

#: 内置列的中文名直接取筛选那份定义，避免两处各写一遍然后慢慢漂移。
_BUILTIN_LABELS = {spec["id"]: spec["name"] for spec in builtin_filter_specs()}

#: 不出列的字段类型。见模块头注释第 3 条。
UNSUPPORTED_FIELD_TYPES = frozenset(
    {
        RequirementFieldType.ATTACHMENT,
        RequirementFieldType.PARSED_ATTACHMENT,
        RequirementFieldType.IMAGE,
    }
)

#: 多选值在单元格里的分隔符。导出用第一个，导入全收。
MULTI_VALUE_JOINER = "、"
_MULTI_VALUE_SPLIT_RE = re.compile(r"[、,，;；\n\r]+")

#: 取值规则列表头上的批注。写法与界面上的规则输入框是同一套（utils/requirement_rule.py），
#: 「多选」「允许填写选项以外的值」写成右花括号后面的 + / *；区间后面只能带 *。
RULE_HEADER_COMMENT = "\n".join(
    (
        "取值规则写法：",
        "{A,B,C}　选项（单选）",
        "{A,B,C}+　多选",
        "{A,B,C}*　可填写选项以外的值",
        "{A,B,C}+*　多选，且可填写选项以外的值",
        "[1,30]　区间，含两端；(0,15] 不含左端",
        "[1,30]*　可填写区间以外的数",
        "{[1,15],Yes}　区间或选项",
        "[0.1%,2%]　带单位；[0,100]/5 按步长取值",
        "[2026-01-01,2026-12-31]　日期",
        "文本　普通文本；文本：提示内容　带输入提示",
        "富文本　自由填写；富文本：提示内容　带输入提示",
        "图片　上传图片（在系统里上传，表格里不填）",
        "留空　按「文本」导入",
    )
)

#: 同批引用：父项列填 `#12` 表示「本 Sheet 第 12 行那条需求」。沿用 issue_import 的约定。
_IN_BATCH_PARENT_RE = re.compile(r"^#\s*(\d+)$")

#: 导出时给 Sheet 名去重加的后缀，导入时要能剥掉。
_SHEET_SUFFIX_RE = re.compile(r"~(\d+)$")

_ILLEGAL_SHEET_CHARS_RE = re.compile(r"[\[\]:*?/\\]")

#: 把块级标签换成换行，再 strip_tags —— 直接 strip_tags 会把 `<p>a</p><p>b</p>` 粘成 "ab"。
_BLOCK_BOUNDARY_RE = re.compile(
    r"(?i)</\s*(p|div|li|tr|h[1-6]|blockquote)\s*>|<\s*br\s*/?\s*>"
)

_DATE_INPUT_FORMATS = ("%Y-%m-%d", "%Y/%m/%d", "%Y.%m.%d", "%Y年%m月%d日")


def _build_choice_aliases(choices):
    """`{值, 中文标签} -> 值` 的双向别名表，两种写法都收。"""
    aliases = {}
    for value, label in choices:
        aliases[str(value).strip().lower()] = value
        aliases[str(label).strip().lower()] = value
    return aliases


#: 优先级的中文写法。模型标签已与 Issue.PRIORITY_CHOICES 对齐成英文（页面上显示的也是
#: 英文），但导入要**宽进**：手工填表的人惯写中文，而且本次对齐之前导出的文件里就是中文，
#: 那些文件必须还能导回来。导出仍然只写模型标签这一种写法。
PRIORITY_CHINESE_ALIASES = {
    "紧急": RequirementPriority.URGENT.value,
    "高": RequirementPriority.HIGH.value,
    "中": RequirementPriority.MEDIUM.value,
    "低": RequirementPriority.LOW.value,
    "无": RequirementPriority.NONE.value,
}

PRIORITY_ALIASES = {
    **_build_choice_aliases(RequirementPriority.choices),
    **PRIORITY_CHINESE_ALIASES,
}
STATUS_ALIASES = _build_choice_aliases(RequirementItemStatus.choices)

PRIORITY_LABELS = {value: label for value, label in RequirementPriority.choices}
STATUS_LABELS = {value: label for value, label in RequirementItemStatus.choices}

BOOLEAN_TRUE = frozenset({"是", "true", "1", "yes", "y", "√", "✓", "t"})
BOOLEAN_FALSE = frozenset({"否", "false", "0", "no", "n", "×", "x", "f"})


class RequirementExcelError(Exception):
    """整份文件级别的错误（读不开、没有可识别的 Sheet、超限）。逐行错误不走这里。"""


# ---------------------------------------------------------------------------
# 文本转换
# ---------------------------------------------------------------------------


def html_to_text(value):
    """富文本 / 描述 → 单元格里的纯文本。有损，且是刻意的：目标是能手工填、能导回。"""
    if not value:
        return ""
    text = _BLOCK_BOUNDARY_RE.sub("\n", str(value))
    text = html_unescape(strip_tags(text))
    lines = [line.strip() for line in text.replace("\r\n", "\n").split("\n")]
    # 连续空行压成一个，否则每个 </p> 都会留下一行空白
    collapsed = []
    for line in lines:
        if not line and (not collapsed or not collapsed[-1]):
            continue
        collapsed.append(line)
    return "\n".join(collapsed).strip()


def text_to_html(value):
    """单元格纯文本 → 富文本。逐行包 `<p>`，内容转义。"""
    text = "" if value is None else str(value).strip()
    if not text:
        return ""
    lines = [line.strip() for line in text.replace("\r\n", "\n").split("\n")]
    return "".join(f"<p>{html_escape(line)}</p>" for line in lines if line)


def sanitize_sheet_name(name):
    """按 Excel 的规则收敛 Sheet 名：非法字符去掉、截断到 31 字符、不能为空。"""
    cleaned = _ILLEGAL_SHEET_CHARS_RE.sub("", str(name or "").strip())
    cleaned = cleaned.strip("'")
    if not cleaned:
        cleaned = "需求"
    return cleaned[:31]


def _sheet_name_base(name):
    """剥掉导出时加的去重后缀，让「按单类型导出的文件」也能导回多类型的作用域。"""
    return _SHEET_SUFFIX_RE.sub("", str(name or "").strip())


def normalize_header(value):
    """表头单元格 → 用于匹配的键。全角空格与不间断空格都要清掉，它们肉眼不可见。"""
    if value is None:
        return ""
    return str(value).replace("　", " ").replace("\xa0", " ").strip()


def format_module_path(path):
    """模块名称路径 → 单元格文本。导出渲染与导入的「格子没动」比对共用。"""
    return MODULE_PATH_SEPARATOR.join(path or ())


def parse_module_path(raw):
    """单元格文本 → 模块名称路径元组，返回 (path, error)。空格子返回 ()。

    按 `/` 切分、逐段去首尾空白；空段（`A//B`、`/A`、`A/`）与超长段直接报错，
    而不是静默吞掉 —— 那会让「A/」悄悄变成「A」。
    """
    text = _cell_text(raw)
    if not text:
        return (), None
    segments = [segment.strip() for segment in text.split(MODULE_PATH_SEPARATOR)]
    if any(not segment for segment in segments):
        return None, "模块路径格式不正确：各级名称之间用 / 分隔，且不能为空。"
    if any(len(segment) > MODULE_NAME_MAX_LENGTH for segment in segments):
        return None, f"模块每级名称最长 {MODULE_NAME_MAX_LENGTH} 个字符。"
    return tuple(segments), None


# ---------------------------------------------------------------------------
# 列模型
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class ExcelColumn:
    """一个叶子列（真正占据 Excel 一列的东西）。"""

    key: str
    #: sequence | source_sequence | module | builtin | field
    kind: str
    label: str
    spec: Optional[Any] = None
    #: 所属表单字段的 id；非表单子列为 None
    form_id: Optional[str] = None


@dataclass(frozen=True)
class FormGroup:
    """一个表单字段及其子列 —— 对应第一行的跨列表头。"""

    field_id: str
    label: str
    columns: tuple
    #: 表单根字段本身的定义。必填校验要看它（「这个表单至少得有一条子记录」）
    spec: Optional[Any] = None
    #: 表单内启用且必填的不出列子字段（如解析附件），用于拦截 Excel 新增无文件子行
    required_unsupported_children: tuple = ()


@dataclass
class SheetSpec:
    requirement_type_id: str
    requirement_type_name: str
    sheet_name: str
    #: 按 Excel 从左到右的叶子列
    columns: list
    #: 表单分组，按列顺序
    form_groups: list
    is_library: bool
    #: 必填、启用、但类型是附件/图片（不出列）的根字段名。新增时这些字段在 Excel 里
    #: 根本没法填，与其让写序列化器吐一句不带字段名的 required，不如提前说清楚
    required_unsupported_labels: list = dataclass_field(default_factory=list)
    _index_by_key: Optional[dict] = None

    @property
    def has_forms(self):
        return bool(self.form_groups)

    @property
    def header_rows(self):
        return 2 if self.has_forms else 1

    @property
    def has_source_code(self):
        return any(column.kind == "source_sequence" for column in self.columns)

    @property
    def builtin_keys(self):
        return [c.key for c in self.columns if c.kind == "builtin"]

    @property
    def index_by_key(self):
        """列 key -> 1-based 列号。key 全局唯一（内置列名与字段 UUID 撞不上）。"""
        if self._index_by_key is None:
            self._index_by_key = {
                column.key: index
                for index, column in enumerate(self.columns, start=1)
            }
        return self._index_by_key


def _is_exportable(spec):
    return (
        field_attr(spec, "is_active", True)
        and field_attr(spec, "field_type") not in UNSUPPORTED_FIELD_TYPES
    )


def build_sheet_spec(
    *,
    requirement_type_id,
    requirement_type_name,
    field_specs,
    is_library,
    sheet_name,
    builtin_layout=None,
    include_close_reason=False,
    include_source_code=False,
):
    """把一个需求类型的字段定义摊成 Excel 的列清单。

    列序与前端网格同一套规则：编号、（产品需求的）标准库编号、标题、模块锁定最前，
    随后内置列与自定义根字段按 builtin_field_layout 的 sort_order 归并（相等时内置在前
    —— 旧客户端保存过的自定义 sort_order 可能与内置撞值）。builtin_layout 不传即缺省
    布局（内置在前）。
    """
    columns = [
        ExcelColumn(
            key=SEQUENCE_COLUMN_KEY, kind="sequence", label=SEQUENCE_COLUMN_LABEL
        ),
    ]
    if include_source_code and not is_library:
        columns.append(
            ExcelColumn(
                key=SOURCE_SEQUENCE_COLUMN_KEY,
                kind="source_sequence",
                label=SOURCE_SEQUENCE_COLUMN_LABEL,
            )
        )
    columns.extend(
        [
            # 标题与编号一样锁定在最前，不参与归并
            ExcelColumn(
                key="title", kind="builtin", label=_BUILTIN_LABELS.get("title", "title")
            ),
            # 模块不是内置内容列（不在 builtin_field_layout 里），库 / 产品两侧都出
            ExcelColumn(
                key=MODULE_COLUMN_KEY, kind="module", label=MODULE_COLUMN_LABEL
            ),
        ]
    )
    if include_close_reason and not is_library:
        columns.extend(
            [
                ExcelColumn(
                    key=CUSTOMER_CATEGORY_COLUMN_KEY,
                    kind="customer_category",
                    label=CUSTOMER_CATEGORY_COLUMN_LABEL,
                ),
                ExcelColumn(
                    key=CUSTOMER_SOURCE_COLUMN_KEY,
                    kind="customer_source",
                    label=CUSTOMER_SOURCE_COLUMN_LABEL,
                ),
                ExcelColumn(
                    key=ORIGIN_DOC_COLUMN_KEY,
                    kind="origin_doc",
                    label=ORIGIN_DOC_COLUMN_LABEL,
                ),
                ExcelColumn(
                    key=ORIGIN_SECTION_COLUMN_KEY,
                    kind="origin_section",
                    label=ORIGIN_SECTION_COLUMN_LABEL,
                ),
                ExcelColumn(
                    key=ORIGIN_LINK_COLUMN_KEY,
                    kind="origin_link",
                    label=ORIGIN_LINK_COLUMN_LABEL,
                ),
            ]
        )

    builtin_entries = [
        entry
        for entry in resolve_builtin_field_layout(builtin_layout)
        if not is_library or entry["show_in_library"]
    ]

    specs = list(field_specs)
    children_by_parent = {}
    for spec in specs:
        parent_id = field_attr(spec, "parent_field_id")
        if parent_id:
            children_by_parent.setdefault(str(parent_id), []).append(spec)

    form_groups = []
    required_unsupported = []

    def append_builtin_column(entry):
        column = entry["key"]
        columns.append(
            ExcelColumn(
                key=column, kind="builtin", label=_BUILTIN_LABELS.get(column, column)
            )
        )
        if column == "status" and include_close_reason and not is_library:
            columns.append(
                ExcelColumn(
                    key=CLOSE_REASON_COLUMN_KEY,
                    kind="close_reason",
                    label=CLOSE_REASON_COLUMN_LABEL,
                )
            )
            columns.append(
                ExcelColumn(
                    key=CLOSE_REASON_NOTE_COLUMN_KEY,
                    kind="close_reason_note",
                    label=CLOSE_REASON_NOTE_COLUMN_LABEL,
                )
            )

    def append_field_columns(spec):
        if include_close_reason and not is_library:
            raw_name = (field_attr(spec, "name") or "").strip()
            if raw_name in _SUPERSEDED_CUSTOMER_FIELD_NAMES:
                return
        if not _is_exportable(spec):
            if (
                field_attr(spec, "is_active", True)
                and field_attr(spec, "is_required", False)
                and field_attr(spec, "field_type") in UNSUPPORTED_FIELD_TYPES
            ):
                required_unsupported.append(field_attr(spec, "name") or "")
            return
        field_id = str(field_attr(spec, "id"))
        name = field_attr(spec, "name") or ""
        if field_attr(spec, "field_type") != RequirementFieldType.FORM:
            columns.append(
                ExcelColumn(key=field_id, kind="field", label=name, spec=spec)
            )
            return

        raw_children = children_by_parent.get(field_id, [])
        req_unsupported_children = tuple(
            child
            for child in raw_children
            if field_attr(child, "is_active", True)
            and field_attr(child, "is_required", False)
            and field_attr(child, "field_type") in UNSUPPORTED_FIELD_TYPES
        )
        child_columns = tuple(
            ExcelColumn(
                key=str(field_attr(child, "id")),
                kind="field",
                label=field_attr(child, "name") or "",
                spec=child,
                form_id=field_id,
            )
            for child in raw_children
            if _is_exportable(child)
        )
        # 一个子列都没有的表单在 Excel 里没有落点（子字段全是附件，或者压根没配）——
        # 整组跳过，而不是留一个空的跨列表头让导入端去猜。
        if not child_columns:
            if (
                field_attr(spec, "is_active", True)
                and field_attr(spec, "is_required", False)
                and req_unsupported_children
            ):
                required_unsupported.append(name)
            return
        form_groups.append(
            FormGroup(
                field_id=field_id,
                label=name,
                columns=child_columns,
                spec=spec,
                required_unsupported_children=req_unsupported_children,
            )
        )
        columns.extend(child_columns)

    # 双指针归并：builtin_entries 已按 sort_order 升序，根 specs 由调用方按
    # (sort_order, created_at, id) 排好；相等时内置在前
    root_specs = [spec for spec in specs if not field_attr(spec, "parent_field_id")]
    builtin_index = 0
    for spec in root_specs:
        spec_sort_order = field_attr(spec, "sort_order") or 0
        while (
            builtin_index < len(builtin_entries)
            and builtin_entries[builtin_index]["sort_order"] <= spec_sort_order
        ):
            append_builtin_column(builtin_entries[builtin_index])
            builtin_index += 1
        append_field_columns(spec)
    for entry in builtin_entries[builtin_index:]:
        append_builtin_column(entry)

    return SheetSpec(
        requirement_type_id=str(requirement_type_id),
        requirement_type_name=requirement_type_name or "",
        sheet_name=sheet_name,
        columns=columns,
        form_groups=form_groups,
        is_library=is_library,
        required_unsupported_labels=required_unsupported,
    )


def build_sheet_specs(
    *,
    requirement_types,
    fields_by_type,
    is_library,
    builtin_layout_by_type=None,
    include_close_reason=False,
    include_source_code=False,
):
    """requirement_types 是 [(id, name)]，顺序即 Sheet 顺序。

    `fields_by_type` 必须是**已经按作用域筛过**的字段：标准库要传
    `get_library_field_specs(library)` 的结果（它是 show_in_library 规则的唯一执行点），
    产品传 `field_specs_for_requirement_types()` 的分组。这里不再筛一遍 —— 多一个执行点
    就多一处将来会和它对不上的地方。

    `builtin_layout_by_type` 是 {类型 id(str): builtin_field_layout JSON}，缺项走缺省布局。
    """
    used = {}
    specs = []
    for requirement_type_id, name in requirement_types:
        base = sanitize_sheet_name(name)
        count = used.get(base, 0) + 1
        used[base] = count
        # 重名加 ~2 / ~3 后缀，且要留出后缀的位置再截断，否则 31 字符上限会把它切掉
        sheet_name = base if count == 1 else f"{base[: 31 - len(f'~{count}')]}~{count}"
        specs.append(
            build_sheet_spec(
                requirement_type_id=requirement_type_id,
                requirement_type_name=name,
                field_specs=fields_by_type.get(str(requirement_type_id), []),
                is_library=is_library,
                sheet_name=sheet_name,
                builtin_layout=(builtin_layout_by_type or {}).get(
                    str(requirement_type_id)
                ),
                include_close_reason=include_close_reason,
                include_source_code=include_source_code,
            )
        )
    return specs


# ---------------------------------------------------------------------------
# 导出
# ---------------------------------------------------------------------------


@dataclass
class ExportContext:
    """导出一次所需的全部旁路数据，一次查好，逐行不再碰库。"""

    #: 编号前缀（ECOM-1 里的 ECOM）。库作用域不参与编号，见 is_library
    scope_identifier: str = ""
    #: user_id(str) -> 展示名
    user_display: dict = dataclass_field(default_factory=dict)
    #: requirement_id(str) -> sequence_id，父项列要拿它拼父需求的编号
    sequence_by_id: dict = dataclass_field(default_factory=dict)
    #: 库作用域：编号是行上手填的 code，不是前缀拼接
    is_library: bool = False
    #: requirement_id(str) -> code，库作用域的父项列用它
    code_by_id: dict = dataclass_field(default_factory=dict)
    #: requirement_id(str) -> 来源标准库条目编号（仅产品需求有，手工录入为空）
    source_display_by_id: dict = dataclass_field(default_factory=dict)
    #: module_id(str) -> 名称路径文本。行查询没有 select_related("module")（要给
    #: select_for_update 让路），所以必须一次建好索引，不能逐行取 requirement.module
    module_path_by_id: dict = dataclass_field(default_factory=dict)
    #: 产品引用了产品集需求时，一份导出里混着两种前缀：product_id(str) -> 编号前缀
    identifier_by_product: dict = dataclass_field(default_factory=dict)
    #: requirement_id(str) -> product_id(str)，父项列按父需求所属产品取前缀
    product_by_id: dict = dataclass_field(default_factory=dict)
    #: close_reason_id(str) -> 关闭原因字典标签（客户需求关单列用）
    close_reason_by_id: dict = dataclass_field(default_factory=dict)
    customer_category_by_id: dict = dataclass_field(default_factory=dict)
    customer_source_by_id: dict = dataclass_field(default_factory=dict)

    def close_reason_text(self, close_reason_id):
        if not close_reason_id:
            return ""
        return self.close_reason_by_id.get(str(close_reason_id), "")

    def customer_category_text(self, item_id):
        if not item_id:
            return ""
        return self.customer_category_by_id.get(str(item_id), "")

    def customer_source_text(self, item_id):
        if not item_id:
            return ""
        return self.customer_source_by_id.get(str(item_id), "")

    def module_text(self, module_id):
        if not module_id:
            return ""
        return self.module_path_by_id.get(str(module_id), "")

    def display_id(self, sequence_id, product_id=None):
        if sequence_id is None:
            return ""
        prefix = self.identifier_by_product.get(str(product_id)) or self.scope_identifier
        if not prefix:
            return str(sequence_id)
        return f"{prefix}-{sequence_id}"

    def row_display_id(self, requirement):
        if self.is_library:
            return requirement.code or ""
        return self.display_id(requirement.sequence_id, getattr(requirement, "product_id", None))

    def row_source_display_id(self, requirement):
        return self.source_display_by_id.get(str(requirement.id), "") or ""

    def display_id_of(self, requirement_id):
        if not requirement_id:
            return ""
        if self.is_library:
            return self.code_by_id.get(str(requirement_id), "")
        return self.display_id(
            self.sequence_by_id.get(str(requirement_id)), self.product_by_id.get(str(requirement_id))
        )

    def user_name(self, user_id):
        """成员的展示名。

        `user_display` 只装活跃的工作区成员；已经离开工作区的人还挂在旧需求上，这里按需
        补查一次并缓存 —— 导出写空会让人以为负责人被清了，而导入端还要拿同一个名字去判
        「这一格动没动」。
        """
        if not user_id:
            return ""
        key = str(user_id)
        if key not in self.user_display:
            from plane.db.models import User

            found = (
                User.objects.filter(id=key)
                .values_list("display_name", "email")
                .first()
            )
            self.user_display[key] = (
                (found[0] or found[1] or "").strip() if found else ""
            )
        return self.user_display[key]


def _put(worksheet, row, column, value):
    """写一个单元格，顺手堵住 openpyxl 的两个坑：

    - 以 `=` 开头的字符串会被当成**公式**写入 —— 一条标题叫 `=HYPERLINK(...)` 的需求，
      导出的表在 Excel 里打开就会执行。写完强制回字符串类型。
    - 含 \x00-\x1f 控制字符的字符串直接抛 IllegalCharacterError —— 从别处粘贴进来的
      标题里偶尔就有，导出不该因此 500。先剥掉。
    空串写成 None：既省体积，读回来时也不用区分「空串」和「没有」。
    """
    if isinstance(value, str):
        value = ILLEGAL_CHARACTERS_RE.sub("", value)
        if not value:
            value = None
    cell = worksheet.cell(row=row, column=column, value=value)
    if isinstance(value, str) and cell.data_type != "s":
        cell.data_type = "s"
    return cell


_HEADER_FILL = PatternFill("solid", fgColor="F1F3F5")
_GROUP_FILL = PatternFill("solid", fgColor="E4E8EC")
_HEADER_FONT = Font(bold=True)
_HEADER_ALIGNMENT = Alignment(horizontal="center", vertical="center", wrap_text=True)
_BODY_ALIGNMENT = Alignment(vertical="top", wrap_text=True)


def get_form_rows(data, form_id):
    """一个表单字段的子记录列表。形状不对时当空处理 —— 导出不该被脏数据打断。"""
    value = (data or {}).get(form_id)
    if not isinstance(value, list):
        return []
    return [row for row in value if isinstance(row, dict)]


def _max_form_rows(data, sheet_spec):
    return max(
        (len(get_form_rows(data, group.field_id)) for group in sheet_spec.form_groups),
        default=0,
    )


def sibling_rule(spec, siblings):
    """动态取值字段的规则来源在同级值（根字段是整行 data，子字段是这条子记录的
    values）里的值。来源没配或没填时返回 None。"""
    rule_field_id = (field_attr(spec, "config") or {}).get("rule_field_id")
    rule = (siblings or {}).get(str(rule_field_id)) if rule_field_id else None
    return rule if isinstance(rule, dict) else None


def format_rule_cell(value):
    """取值规则 `{expr, multiple, allow_custom}` → `{A,B}+*`（+ 多选，* 可填规则以外的值）。"""
    if not isinstance(value, dict):
        return ""
    return format_rule_text(
        value.get("expr"), value.get("multiple"), value.get("allow_custom")
    )


def format_leaf_value(spec, value, ctx, siblings=None):
    """一个自定义字段（或表单子字段）的值 → 单元格内容。

    siblings 是同级的值，只有动态取值字段用：规则写的是「富文本」时值是 HTML，要按
    富文本的方式导出。
    """
    field_type = field_attr(spec, "field_type")

    if field_type == RequirementFieldType.RULE:
        return format_rule_cell(value)

    if field_type == RequirementFieldType.RULE_VALUE:
        if isinstance(value, list):
            # 规则写的是「图片」时值是一组资产引用，Excel 里没有表示：留空，导入时原样保留
            return MULTI_VALUE_JOINER.join(
                item for item in value if isinstance(item, str) and item
            )
        if value in (None, ""):
            return ""
        rule = sibling_rule(spec, siblings)
        if rule and parse_rule(rule.get("expr") or "").get("rich"):
            return html_to_text(value)
        return str(value)

    if field_type == RequirementFieldType.BOOLEAN:
        if value is None:
            return ""
        return "是" if value else "否"

    if field_type == RequirementFieldType.MEMBER:
        return ctx.user_name(value)

    if field_type == RequirementFieldType.RICH_TEXT:
        return html_to_text(value)

    if field_type == RequirementFieldType.SELECT:
        labels = {
            str(option.get("id")): str(option.get("label") or option.get("id") or "")
            for option in get_requirement_select_options(spec)
            if isinstance(option, dict) and option.get("id")
        }
        if get_requirement_select_mode(spec) == "multiple":
            values = value if isinstance(value, list) else []
            return MULTI_VALUE_JOINER.join(
                labels.get(str(item), str(item)) for item in values
            )
        if value in (None, ""):
            return ""
        return labels.get(str(value), str(value))

    if value is None:
        return ""
    return str(value)


def format_builtin_value(column_key, requirement, ctx):
    if column_key == "title":
        return requirement.title or ""
    if column_key == "description_html":
        return html_to_text(requirement.description_html)
    if column_key == "status":
        return STATUS_LABELS.get(requirement.status, requirement.status or "")
    if column_key == "priority":
        return PRIORITY_LABELS.get(requirement.priority, requirement.priority or "")
    if column_key == "assignee_id":
        return ctx.user_name(requirement.assignee_id)
    if column_key in ("start_date", "target_date"):
        return getattr(requirement, column_key, None)
    if column_key == "parent_id":
        return ctx.display_id_of(requirement.parent_id)
    return ""


def _comment_rule_header(cell, column):
    """取值规则列的表头挂一条写法批注 —— 填表的人看不到界面上那张写法速查表。"""
    if (
        column.kind == "field"
        and field_attr(column.spec, "field_type") == RequirementFieldType.RULE
    ):
        cell.comment = Comment(RULE_HEADER_COMMENT, "PMS", height=290, width=380)


def _write_header(worksheet, sheet_spec):
    header_rows = sheet_spec.header_rows
    written_forms = set()
    for index, column in enumerate(sheet_spec.columns, start=1):
        if column.form_id is None:
            cell = _put(worksheet, 1, index, column.label)
            cell.fill = _HEADER_FILL
            cell.font = _HEADER_FONT
            cell.alignment = _HEADER_ALIGNMENT
            _comment_rule_header(cell, column)
            if header_rows == 2:
                worksheet.merge_cells(
                    start_row=1, start_column=index, end_row=2, end_column=index
                )
            continue

        # 表单子列：第一次遇到某个表单时写它的跨列分组表头
        if column.form_id not in written_forms:
            written_forms.add(column.form_id)
            group = next(
                item
                for item in sheet_spec.form_groups
                if item.field_id == column.form_id
            )
            group_cell = _put(worksheet, 1, index, group.label)
            group_cell.fill = _GROUP_FILL
            group_cell.font = _HEADER_FONT
            group_cell.alignment = _HEADER_ALIGNMENT
            if len(group.columns) > 1:
                worksheet.merge_cells(
                    start_row=1,
                    start_column=index,
                    end_row=1,
                    end_column=index + len(group.columns) - 1,
                )
        child_cell = _put(worksheet, 2, index, column.label)
        child_cell.fill = _HEADER_FILL
        child_cell.font = _HEADER_FONT
        child_cell.alignment = _HEADER_ALIGNMENT
        _comment_rule_header(child_cell, column)


def _write_requirement(worksheet, sheet_spec, requirement, ctx, start_row):
    """写一条需求，返回它占了几行。"""
    data = requirement.data or {}
    span = max(1, _max_form_rows(data, sheet_spec))

    for index, column in enumerate(sheet_spec.columns, start=1):
        if column.form_id is not None:
            continue
        if column.kind == "sequence":
            value = ctx.row_display_id(requirement)
        elif column.kind == "source_sequence":
            value = ctx.row_source_display_id(requirement)
        elif column.kind == "module":
            value = ctx.module_text(requirement.module_id)
        elif column.kind == "close_reason":
            value = ctx.close_reason_text(getattr(requirement, "close_reason_id", None))
        elif column.kind == "close_reason_note":
            value = getattr(requirement, "close_reason_note", "") or ""
        elif column.kind == "customer_category":
            value = ctx.customer_category_text(
                getattr(requirement, "customer_category_id", None)
            )
        elif column.kind == "customer_source":
            value = ctx.customer_source_text(
                getattr(requirement, "customer_source_id", None)
            )
        elif column.kind in ("origin_doc", "origin_section", "origin_link"):
            oref = getattr(requirement, "origin_ref", None) or {}
            if not isinstance(oref, dict):
                oref = {}
            if column.kind == "origin_doc":
                value = oref.get("doc") or ""
            elif column.kind == "origin_section":
                value = oref.get("section") or ""
            else:
                value = oref.get("link_url") or ""
        elif column.kind == "builtin":
            value = format_builtin_value(column.key, requirement, ctx)
        else:
            value = format_leaf_value(
                column.spec, data.get(column.key), ctx, siblings=data
            )

        cell = _put(worksheet, start_row, index, value)
        cell.alignment = _BODY_ALIGNMENT
        if isinstance(value, (datetime.date, datetime.datetime)):
            cell.number_format = "yyyy-mm-dd"
        elif _is_text_column(column):
            cell.number_format = "@"
        # 纵向合并整组 —— 与网格的 rowSpan 一一对应，也让导入端的「续行」判定成立
        if span > 1:
            worksheet.merge_cells(
                start_row=start_row,
                start_column=index,
                end_row=start_row + span - 1,
                end_column=index,
            )

    for group in sheet_spec.form_groups:
        form_rows = get_form_rows(data, group.field_id)
        for offset in range(span):
            row = form_rows[offset] if offset < len(form_rows) else None
            values = (row or {}).get("values") or {}
            for column in group.columns:
                index = sheet_spec.index_by_key[column.key]
                value = (
                    format_leaf_value(
                        column.spec, values.get(column.key), ctx, siblings=values
                    )
                    if row is not None
                    else ""
                )
                cell = _put(worksheet, start_row + offset, index, value)
                cell.alignment = _BODY_ALIGNMENT
                if _is_text_column(column):
                    cell.number_format = "@"

    return span


def _apply_widths(worksheet, sheet_spec):
    for index, column in enumerate(sheet_spec.columns, start=1):
        # 中文按两个字符宽估，再留 4 个字符的余量；上下限防止极端列名把表撑坏
        width = min(max(len(column.label) * 2 + 4, 12), 48)
        if column.key == "description_html":
            width = 48
        worksheet.column_dimensions[get_column_letter(index)].width = width


# --- 空白模板专属：填写说明、下拉、文本格式 -----------------------------------

_FORM_HINT = (
    "子表单：一条需求可以填多行。\n"
    "第二行起只填本组各列，「编号」与「标题」留空（或与上一行合并），"
    "系统据此识别为同一条需求。"
)
_PLAIN_TEXT_HINT = "纯文本。单元格内换行，导入后按段落保存。"
_MEMBER_HINT = "填工作区成员的姓名或邮箱；重名时请填邮箱。"
_DATE_HINT = "日期，如 2026-08-18。"

#: 批注里罗列选项的长度上限 —— 选项多的选择字段会把批注撑成一整屏
_HINT_OPTIONS_MAX_LENGTH = 300

#: 内联下拉列表（`"A,B,C"`）的长度上限，Excel 的硬限制
_INLINE_LIST_MAX_LENGTH = 255

_EXCEL_MAX_ROW = 1048576


def _template_choices(column, ctx=None):
    """这一列在模板里的下拉选项；不是可枚举的列返回 None。多选做不成下拉，同样返回 None。"""
    if column.kind == "close_reason":
        if ctx and ctx.close_reason_by_id:
            labels = [label for label in ctx.close_reason_by_id.values() if label]
            return labels or None
        return None
    if column.kind == "customer_category":
        if ctx and ctx.customer_category_by_id:
            labels = [label for label in ctx.customer_category_by_id.values() if label]
            return labels or None
        return None
    if column.kind == "customer_source":
        if ctx and ctx.customer_source_by_id:
            labels = [label for label in ctx.customer_source_by_id.values() if label]
            return labels or None
        return None
    if column.kind in ("close_reason_note", "origin_doc", "origin_section", "origin_link"):
        return None
    if column.kind == "builtin":
        if column.key == "status":
            return list(STATUS_LABELS.values())
        if column.key == "priority":
            # 导出写的是模型标签（英文），模板是给人从零填的，用中文写法 —— 导入两种都收
            return list(PRIORITY_CHINESE_ALIASES)
        return None
    if column.kind != "field":
        return None
    field_type = field_attr(column.spec, "field_type")
    if field_type == RequirementFieldType.BOOLEAN:
        return ["是", "否"]
    if (
        field_type == RequirementFieldType.SELECT
        and get_requirement_select_mode(column.spec) != "multiple"
    ):
        return _select_option_index(column.spec)[1]
    return None


def _inline_list_formula(choices):
    """下拉选项 → 数据有效性的内联列表；表达不了时返回 None，改在批注里罗列。

    内联写法以逗号分隔，选项本身带逗号或引号就写不进去。另起一张选项表能绕开，但多出来
    的工作表会让导入端「只有一张表就不看表名」的判定失效，不值得。
    """
    if not choices or any("," in choice or '"' in choice for choice in choices):
        return None
    joined = ",".join(choices)
    if len(joined) > _INLINE_LIST_MAX_LENGTH:
        return None
    return f'"{joined}"'


def _template_hint(column, sheet_spec, *, has_dropdown):
    """这一列表头批注里的填写说明；没什么可说的返回空串。"""
    if column.kind == "sequence":
        if sheet_spec.is_library:
            return "必填。库内唯一的条目编号，手工填写。\n编号已存在则更新该条目，不存在则新增。"
        if sheet_spec.has_source_code:
            return (
                "新增请留空（标准库编号也须留空），由系统自动编号。\n"
                "填写已有编号表示更新该条需求，且标准库编号须与系统内一致。"
            )
        return "新增请留空，由系统自动编号。\n填写已有编号表示更新该条需求。"
    if column.kind == "source_sequence":
        return (
            "新增请留空。\n"
            "修改已有需求时，须与系统内该需求的标准库编号保持一致（原本为空则留空），否则拒绝导入。"
        )
    if column.kind == "module":
        hint = (
            f"填模块的名称路径，层级之间用 {MODULE_PATH_SEPARATOR} 分隔，如「A{MODULE_PATH_SEPARATOR}B」。\n"
            "模块不存在时导入会自动创建；留空表示不归入任何模块。"
        )
        if sheet_spec.is_library:
            hint += "\n库绑定了产品分类时，第一层只能填该分类的一级模块。"
        return hint
    if column.kind == "close_reason":
        return "仅当状态改为「已关闭」时生效（客户需求设为已关闭时必填）。"
    if column.kind == "close_reason_note":
        return "仅当状态改为「已关闭」时生效，补充关闭原因说明。"
    if column.kind == "builtin":
        return {
            "title": f"必填，最长 {TITLE_MAX_LENGTH} 个字符。",
            "description_html": _PLAIN_TEXT_HINT,
            "status": "新增的需求固定为「未开始」，本列仅在更新已有需求时生效。",
            "assignee_id": _MEMBER_HINT,
            "start_date": _DATE_HINT,
            "target_date": _DATE_HINT,
            "parent_id": (
                "填父项的编号。\n"
                "父项在本表内且尚未导入时填「#行号」，如 #3 表示本表第 3 行那一条。"
            ),
        }.get(column.key, "")

    parts = []
    if field_attr(column.spec, "is_required", False):
        parts.append("必填。")
    field_type = field_attr(column.spec, "field_type")
    if field_type == RequirementFieldType.RICH_TEXT:
        parts.append(_PLAIN_TEXT_HINT)
    elif field_type == RequirementFieldType.MEMBER:
        parts.append(_MEMBER_HINT)
    elif field_type == RequirementFieldType.SELECT:
        if get_requirement_select_mode(column.spec) == "multiple":
            parts.append(f"多选，多个值用「{MULTI_VALUE_JOINER}」分隔。")
        labels = _select_option_index(column.spec)[1]
        if labels and not has_dropdown:
            listed = MULTI_VALUE_JOINER.join(labels)
            if len(listed) > _HINT_OPTIONS_MAX_LENGTH:
                listed = listed[:_HINT_OPTIONS_MAX_LENGTH] + "…"
            parts.append(f"可选：{listed}")
    elif field_type == RequirementFieldType.RULE_VALUE:
        rule_field_id = (field_attr(column.spec, "config") or {}).get("rule_field_id")
        rule_column = next(
            (item for item in sheet_spec.columns if item.key == str(rule_field_id)), None
        )
        if rule_column is not None:
            parts.append(f"按同一行「{rule_column.label}」列的取值规则填写。")
    return "\n".join(parts)


def _is_text_column(column):
    """要不要预设成「文本」格式。

    常规格式下 Excel 会改写敲进去的内容：`5%` 存成 0.05、`00:00` 存成时间、`4.10` 存成
    4.1、`0012` 存成 12 —— 导入端拿到的是改写后的值，而且它们仍是合法文本，校验拦不住。
    日期列反而要留常规格式（存成真日期最稳）；描述 / 富文本是成段的话，不会被改写。
    """
    if column.kind in (
        "sequence",
        "source_sequence",
        "module",
        "close_reason",
        "close_reason_note",
        "customer_category",
        "customer_source",
        "origin_doc",
        "origin_section",
        "origin_link",
    ):
        return True
    if column.kind == "builtin":
        return column.key in ("title", "parent_id")
    return field_attr(column.spec, "field_type") in (
        RequirementFieldType.TEXT,
        RequirementFieldType.SELECT,
        RequirementFieldType.RULE_VALUE,
    )


def _set_hint(cell, text):
    # 已有批注的不覆盖：取值规则列的写法速查表（_comment_rule_header）比这里的说明更具体
    if not text or cell.comment is not None:
        return
    lines = sum(-(-len(line) // 24) or 1 for line in text.split("\n"))
    cell.comment = Comment(text, "PMS", height=30 + 18 * lines, width=320)


def _apply_template_aids(worksheet, sheet_spec, ctx=None):
    """给空白模板加上表头批注、下拉和文本格式。

    三样都是表头 / 整列的属性，不产生数据行 —— 导入端读回来仍是一张只有表头的空表。
    """
    first_row = sheet_spec.header_rows + 1
    for group in sheet_spec.form_groups:
        hint = _FORM_HINT
        if field_attr(group.spec, "is_required", False):
            hint = f"必填，至少填一行。\n{hint}"
        _set_hint(
            worksheet.cell(row=1, column=sheet_spec.index_by_key[group.columns[0].key]),
            hint,
        )

    for index, column in enumerate(sheet_spec.columns, start=1):
        letter = get_column_letter(index)
        formula = _inline_list_formula(_template_choices(column, ctx))
        if formula:
            validation = DataValidation(
                type="list",
                formula1=formula,
                allow_blank=True,
                showErrorMessage=True,
                errorTitle="取值不在可选范围内",
                error="请从下拉列表中选择。",
            )
            validation.add(f"{letter}{first_row}:{letter}{_EXCEL_MAX_ROW}")
            worksheet.add_data_validation(validation)

        # 表单子列的表头在第二行，其余列在第一行（有表单时纵向合并，锚点仍是第一行）
        header_row = 2 if column.form_id is not None else 1
        _set_hint(
            worksheet.cell(row=header_row, column=index),
            _template_hint(column, sheet_spec, has_dropdown=bool(formula)),
        )

        if _is_text_column(column):
            worksheet.column_dimensions[letter].number_format = "@"


def _apply_text_column_formats(worksheet, sheet_spec):
    """给文本类列统一预设 `@` 格式 —— 导出数据与空白模板都需要，防止 Excel 自动改写数字/百分比。"""
    for index, column in enumerate(sheet_spec.columns, start=1):
        if _is_text_column(column):
            worksheet.column_dimensions[get_column_letter(index)].number_format = "@"


def write_workbook(sheet_specs, rows_by_type, ctx, *, template=False):
    """把若干 SheetSpec 与它们的行写成一个 xlsx，返回 BytesIO。"""
    workbook = Workbook()
    workbook.remove(workbook.active)

    for sheet_spec in sheet_specs:
        worksheet = workbook.create_sheet(title=sheet_spec.sheet_name)
        _write_header(worksheet, sheet_spec)
        cursor = sheet_spec.header_rows + 1
        if not template:
            for requirement in rows_by_type.get(sheet_spec.requirement_type_id, []):
                cursor += _write_requirement(
                    worksheet, sheet_spec, requirement, ctx, cursor
                )
        _apply_widths(worksheet, sheet_spec)
        _apply_text_column_formats(worksheet, sheet_spec)
        if template:
            _apply_template_aids(worksheet, sheet_spec, ctx)
        worksheet.freeze_panes = worksheet.cell(
            row=sheet_spec.header_rows + 1, column=1
        )

    buffer = BytesIO()
    workbook.save(buffer)
    buffer.seek(0)
    return buffer


# ---------------------------------------------------------------------------
# 解析：xlsx -> 分组后的原始行
# ---------------------------------------------------------------------------


@dataclass
class SheetLayout:
    """一个 Sheet 的表头解析结果。同一个 Sheet 的所有行共用它。"""

    sheet_spec: SheetSpec
    sheet_name: str
    header_rows: int
    #: Excel 列号 -> ExcelColumn
    column_by_index: dict
    #: 表里真实出现过的内置列 key
    present_builtin: set
    #: 表里真实出现过的根字段 id（表单按 form_id 计）
    present_field_ids: set
    #: 没能对上任何列的表头，原样回报给用户
    ignored_headers: list
    #: 表里有没有模块列。没有就整列不动（旧版导出的文件天然如此），不算未知列
    has_module_column: bool = False

    @property
    def index_by_column_key(self):
        """列 key -> **文件里**的列号。不能用 SheetSpec 的列号：用户可能删列或调序。"""
        return {column.key: index for index, column in self.column_by_index.items()}


@dataclass
class ParsedGroup:
    """一条需求在表里占的那一组行（主行 + 若干续行）。"""

    layout: SheetLayout
    row_number: int
    end_row_number: int = 0
    builtin_raw: dict = dataclass_field(default_factory=dict)
    field_raw: dict = dataclass_field(default_factory=dict)
    form_raw: dict = dataclass_field(default_factory=dict)
    #: field_id -> [excel_row_number, ...]，与 form_raw[field_id] 按下标一一对应
    form_row_numbers: dict = dataclass_field(default_factory=dict)

    def __post_init__(self):
        if not self.end_row_number:
            self.end_row_number = self.row_number

    @property
    def row_key(self):
        return f"{self.layout.sheet_name}!{self.row_number}"


def _is_blank(value):
    return value is None or (isinstance(value, str) and not value.strip())


def _read_header_row(worksheet, row_index, max_column):
    """读一行表头，并把横向合并的分组标题铺满它覆盖的所有列。"""
    values = {
        column: normalize_header(worksheet.cell(row=row_index, column=column).value)
        for column in range(1, max_column + 1)
    }
    for merged in worksheet.merged_cells.ranges:
        if merged.min_row != row_index:
            continue
        anchor = normalize_header(
            worksheet.cell(row=merged.min_row, column=merged.min_col).value
        )
        for column in range(merged.min_col, merged.max_col + 1):
            values[column] = anchor
    return values


def _build_sheet_layout(worksheet, sheet_spec):
    max_column = worksheet.max_column or 0
    if not max_column:
        return None

    first_row = _read_header_row(worksheet, 1, max_column)
    group_labels = {group.label: group for group in sheet_spec.form_groups if group.label}
    # 表头是一行还是两行由**文件**决定而不是由字段定义决定：用户可能删掉了整个表单列组，
    # 那时文件里就只有一行表头，按定义去读第二行会把首条数据当表头吃掉。
    header_rows = 2 if any(value in group_labels for value in first_row.values()) else 1
    second_row = (
        _read_header_row(worksheet, 2, max_column) if header_rows == 2 else {}
    )

    leaf_by_label = {}
    for column in sheet_spec.columns:
        if column.form_id is None and column.label:
            leaf_by_label.setdefault(column.label, column)
    child_by_group = {
        group.label: {
            child.label: child for child in group.columns if child.label
        }
        for group in sheet_spec.form_groups
    }

    # 手工做的两行表头往往不合并单元格，只在分组的第一列写了「验收项」，右边的子列
    # 第一行是空的。遇到「第一行空、第二行有值」就沿用左边最近的分组标题。
    if header_rows == 2:
        last_group = ""
        for index in range(1, max_column + 1):
            top = first_row.get(index, "")
            if top in group_labels:
                last_group = top
            elif top:
                last_group = ""
            elif second_row.get(index, "") and last_group:
                first_row[index] = last_group

    column_by_index = {}
    claimed = set()
    ignored_headers = []
    for index in range(1, max_column + 1):
        top = first_row.get(index, "")
        child = second_row.get(index, "")
        matched = None
        if child and top in child_by_group:
            matched = child_by_group[top].get(child)
        if matched is None and top:
            matched = leaf_by_label.get(top)
        label = top or child
        if matched is None:
            # 错误报告自带的辅助列（原行号 / 错误原因）静默跳过，让用户改完直接重传不弹警告；
            # 其它认不出来的列照常记入 ignored_headers
            if label and label not in _ERROR_REPORT_IGNORED_HEADERS:
                ignored_headers.append(label)
            continue
        if matched.key in claimed:
            # 同名列出现两次：第一次出现的赢，后面的当作未知列
            ignored_headers.append(label)
            continue
        claimed.add(matched.key)
        column_by_index[index] = matched

    present_builtin = {
        column.key for column in column_by_index.values() if column.kind == "builtin"
    }
    present_field_ids = set()
    for column in column_by_index.values():
        if column.kind != "field":
            continue
        present_field_ids.add(column.form_id or column.key)

    return SheetLayout(
        sheet_spec=sheet_spec,
        sheet_name=worksheet.title,
        header_rows=header_rows,
        column_by_index=column_by_index,
        present_builtin=present_builtin,
        present_field_ids=present_field_ids,
        ignored_headers=ignored_headers,
        has_module_column=any(
            column.kind == "module" for column in column_by_index.values()
        ),
    )


def _guard_uncompressed_size(content):
    """在交给 openpyxl 之前看一眼解压后的总大小。见 MAX_UNCOMPRESSED_SIZE。"""
    try:
        with zipfile.ZipFile(BytesIO(content)) as archive:
            total = sum(info.file_size for info in archive.infolist())
    except zipfile.BadZipFile as exc:
        raise RequirementExcelError("无法读取 Excel 文件：不是有效的 xlsx。") from exc
    if total > MAX_UNCOMPRESSED_SIZE:
        raise RequirementExcelError(
            f"文件解压后超过 {MAX_UNCOMPRESSED_SIZE // 1024 // 1024} MB，请拆分后再导入。"
        )


def match_sheet_specs(workbook, sheet_specs):
    """Sheet 名 -> SheetSpec。先按精确名字配，配不上再剥掉去重后缀配一次。

    剥后缀这一步是为了让「按单个需求类型筛选后导出的文件」也能导回多类型的作用域 ——
    导出时 Sheet 名是否带 `~2` 取决于当时的类型集合，两次不一定一致。
    """
    exact = {spec.sheet_name: spec for spec in sheet_specs}
    by_base = {}
    for spec in sheet_specs:
        by_base.setdefault(_sheet_name_base(spec.sheet_name), []).append(spec)

    # 错误报告的「错误清单」汇总表在重新上传时静默跳过，不触发“工作表已忽略”提示
    data_sheetnames = [
        title for title in workbook.sheetnames if title != ERROR_REPORT_SUMMARY_SHEET
    ]

    # 只有一个需求类型、文件里也只有一张数据工作表 —— 没有第二种可能，不必逼用户把
    # 「Sheet1」改名。标准库正是这种情形：自己新建工作簿往里粘也该能导。
    if len(sheet_specs) == 1 and len(data_sheetnames) == 1:
        return [(data_sheetnames[0], sheet_specs[0])], []

    matched = []
    unmatched = []
    for title in data_sheetnames:
        spec = exact.get(title)
        if spec is None:
            candidates = by_base.get(_sheet_name_base(title)) or []
            spec = candidates[0] if len(candidates) == 1 else None
        if spec is None:
            unmatched.append(title)
        else:
            matched.append((title, spec))
    return matched, unmatched


def parse_workbook(file_obj, sheet_specs):
    """xlsx -> (分组后的原始行, 被忽略的 Sheet 名, 被忽略的表头)。

    刻意**不用** `read_only=True`：只读模式拿不到 merged_cells，而纵向合并正是「续行」
    判定与分组表头铺开的依据。
    """
    content = file_obj.read()
    _guard_uncompressed_size(content)
    try:
        workbook = load_workbook(BytesIO(content), data_only=True)
    except Exception as exc:  # noqa: BLE001 - openpyxl 抛的异常类型五花八门
        raise RequirementExcelError(f"无法读取 Excel 文件：{exc}") from exc

    matched, unmatched = match_sheet_specs(workbook, sheet_specs)
    if not matched:
        available = "、".join(spec.sheet_name for spec in sheet_specs)
        raise RequirementExcelError(
            f"没有可识别的工作表。工作表名需要与需求类型同名，当前可用：{available}"
        )

    groups = []
    ignored_headers = []
    for title, sheet_spec in matched:
        worksheet = workbook[title]
        layout = _build_sheet_layout(worksheet, sheet_spec)
        if layout is None:
            continue
        ignored_headers.extend(
            f"{title}!{label}" for label in layout.ignored_headers
        )
        groups.extend(_parse_sheet_rows(worksheet, layout))
        if len(groups) > MAX_ROWS:
            raise RequirementExcelError(
                f"单次导入最多 {MAX_ROWS} 条需求，请先用筛选拆分文件。"
            )

    return groups, unmatched, ignored_headers


def _parse_sheet_rows(worksheet, layout):
    sequence_index = None
    source_sequence_index = None
    title_index = None
    for index, column in layout.column_by_index.items():
        if column.kind == "sequence":
            sequence_index = index
        elif column.kind == "source_sequence":
            source_sequence_index = index
        elif column.key == "title":
            title_index = index
    child_indexes = layout.index_by_column_key
    mapped_indexes = sorted(layout.column_by_index)
    if not mapped_indexes:
        return []

    max_row = worksheet.max_row or 0
    if max_row - layout.header_rows > MAX_SHEET_ROWS:
        raise RequirementExcelError(
            f"工作表「{worksheet.title}」超过 {MAX_SHEET_ROWS} 行。"
            "请删掉末尾的空行（Ctrl+End 可以定位到最后一个格子），或拆分文件。"
        )

    groups = []
    current = None
    # values_only 的 iter_rows 不会为空位创建 Cell 对象；逐格 ws.cell() 会 —— 一个格式化到
    # 十万行的空表能凭空造出几百万个 Cell
    for offset, values in enumerate(
        worksheet.iter_rows(
            min_row=layout.header_rows + 1,
            max_row=max_row,
            max_col=mapped_indexes[-1],
            values_only=True,
        )
    ):
        row_index = layout.header_rows + 1 + offset
        cells = {index: values[index - 1] for index in mapped_indexes}
        if all(_is_blank(value) for value in cells.values()):
            # 整行皆空：跳过。既不开新组也不断开当前组 —— 表格中间的空行是排版留白，
            # 不该让它改变分组语义
            continue

        starts_group = (
            not _is_blank(cells.get(sequence_index))
            or (
                source_sequence_index is not None
                and not _is_blank(cells.get(source_sequence_index))
            )
            or not _is_blank(cells.get(title_index))
        )
        if starts_group or current is None:
            current = ParsedGroup(layout=layout, row_number=row_index)
            groups.append(current)
            for index, column in layout.column_by_index.items():
                value = cells.get(index)
                if column.form_id is not None:
                    continue
                if column.kind == "field":
                    current.field_raw[column.key] = value
                else:
                    current.builtin_raw[column.key] = value
        else:
            current.end_row_number = max(current.end_row_number, row_index)

        # 表单子记录：每个表单各自收集，整行子列全空就跳过这一条，同时保留物理行号
        for group in layout.sheet_spec.form_groups:
            if group.field_id not in layout.present_field_ids:
                continue
            row_values = {}
            for child in group.columns:
                index = child_indexes.get(child.key)
                if index is None:
                    continue
                row_values[child.key] = cells.get(index)
            if all(_is_blank(value) for value in row_values.values()):
                continue
            current.form_raw.setdefault(group.field_id, []).append(row_values)
            current.form_row_numbers.setdefault(group.field_id, []).append(row_index)
            current.end_row_number = max(current.end_row_number, row_index)

    return groups


# ---------------------------------------------------------------------------
# 单元格取值
# ---------------------------------------------------------------------------


def parse_sequence(raw, scope_identifier):
    """`ECOM-12` / `12` -> 12。前缀对不上直接报错。

    前缀校验不是洁癖：从产品 A 导出的表误导进产品 B 时，光看数字会静默更新到一批
    完全无关的需求上，而且是批量的、看不出来的。
    """
    if _is_blank(raw):
        return None, None
    if isinstance(raw, bool):
        return None, "编号格式不正确。"
    if isinstance(raw, (int, float)) and float(raw).is_integer():
        return int(raw), None

    text = str(raw).strip()
    if text.isdigit():
        return int(text), None
    match = re.match(r"^(.*?)[-‑–]\s*(\d+)$", text)
    if not match:
        return None, f"编号「{text}」格式不正确，应形如 {scope_identifier or 'ABC'}-12。"
    prefix, number = match.group(1).strip(), int(match.group(2))
    if scope_identifier and prefix.upper() != scope_identifier.upper():
        return None, (
            f"编号「{text}」不属于当前范围，应以 {scope_identifier}- 开头。"
        )
    return number, None


def parse_date_value(raw):
    if _is_blank(raw):
        return None, None
    if isinstance(raw, datetime.datetime):
        return raw.date(), None
    if isinstance(raw, datetime.date):
        return raw, None
    text = str(raw).strip()
    for pattern in _DATE_INPUT_FORMATS:
        try:
            return datetime.datetime.strptime(text, pattern).date(), None
        except ValueError:
            continue
    return None, f"日期「{text}」无法识别，请使用 2026-08-18 这样的格式。"


def parse_boolean_value(raw):
    if _is_blank(raw):
        return None, None
    if isinstance(raw, bool):
        return raw, None
    text = str(raw).strip().lower()
    if text in BOOLEAN_TRUE:
        return True, None
    if text in BOOLEAN_FALSE:
        return False, None
    return None, f"「{raw}」不是有效的是/否值。"


def _select_option_index(spec):
    """label(小写去空格) / id 都能查到 option id。"""
    index = {}
    labels = []
    for option in get_requirement_select_options(spec):
        if not isinstance(option, dict) or not option.get("id"):
            continue
        option_id = str(option["id"])
        label = str(option.get("label") or "")
        index[option_id.strip().lower()] = option_id
        if label:
            index[label.strip().lower()] = option_id
            labels.append(label)
    return index, labels


def parse_select_value(spec, raw):
    index, labels = _select_option_index(spec)
    available = "、".join(labels) or "（该字段还没有配置选项）"
    multiple = get_requirement_select_mode(spec) == "multiple"

    if _is_blank(raw):
        return ([] if multiple else None), None

    tokens = [
        token.strip()
        for token in _MULTI_VALUE_SPLIT_RE.split(str(raw))
        if token.strip()
    ]
    if not multiple:
        if len(tokens) > 1:
            return None, f"该字段是单选，但填了多个值。可选：{available}"
        option_id = index.get(tokens[0].lower()) if tokens else None
        if option_id is None:
            return None, f"选项「{tokens[0]}」不存在。可选：{available}"
        return option_id, None

    resolved = []
    for token in tokens:
        option_id = index.get(token.lower())
        if option_id is None:
            return None, f"选项「{token}」不存在。可选：{available}"
        if option_id not in resolved:
            resolved.append(option_id)
    return resolved, None


def _text_rule():
    """取值规则格子留空时导入成的值：「文本」，与规则留空同一种行为（取值按普通文本填），
    但必填的取值规则字段留空也能导进来。"""
    return {"expr": TEXT_KEYWORD, "multiple": False, "allow_custom": False}


def parse_rule_cell(raw):
    """单元格 → 取值规则的值。末尾的 + / * 是标志（见 split_rule_flags），其余是表达式。
    留空按「文本」导入。"""
    if _is_blank(raw):
        return _text_rule(), None
    text, multiple, allow_custom = split_rule_flags(str(raw))
    if not text:
        return _text_rule(), None
    parsed = parse_rule(text)
    if not parsed["ok"]:
        return None, f"取值规则无法识别（{describe_rule_error(parsed['error'])}）。"
    has_options = rule_has_options(parsed)
    return {
        "expr": canonical_rule_expr(text, parsed),
        "multiple": multiple and has_options,
        "allow_custom": allow_custom and rule_accepts_custom(parsed),
    }, None


def parse_rule_value_cell(spec, raw, rule):
    """单元格 → 动态取值的值。rule 是同一行（同一条子记录）里规则来源字段的值。

    规则有选项且勾了多选时按多选分隔符切成数组，其余整格当一个值；合法性与写序列化器
    同一套判定（utils/requirement_rule.check_rule_value）。字段配成「允许保存」时不拦。
    规则没填或写的是「文本」时整格当普通文本收。规则是「图片」的格子不走这里（见 resolve_leaf）。
    """
    if _is_blank(raw):
        return None, None
    text = _cell_text(raw)
    blocking = (field_attr(spec, "config") or {}).get("on_violation") != "warn"
    rule = rule if isinstance(rule, dict) else {}
    parsed = parse_rule(rule.get("expr") or "")
    if not rule_is_usable(parsed):
        # 写错的规则存不进库，这一支只兜历史数据
        if blocking and not parsed["ok"]:
            return None, "取值规则无法识别，无法填写。"
        return text, None
    if parsed.get("text"):
        return text, None
    if parsed.get("rich"):
        return text_to_html(raw), None

    multiple = bool(rule.get("multiple")) and rule_has_options(parsed)
    if not multiple:
        value = text
    elif text in parsed["options"]:
        # 选项本身带分隔符（如「A、B」）时整格就是一个选项，别切开
        value = [text]
    else:
        value = list(
            dict.fromkeys(
                token.strip()
                for token in _MULTI_VALUE_SPLIT_RE.split(text)
                if token.strip()
            )
        )
    result = check_rule_value(parsed, multiple, bool(rule.get("allow_custom")), value)
    if result["ok"]:
        return result["value"], None
    if not blocking:
        return value, None
    return None, f"{describe_value_error(parsed, result['error'])}。"


# ---------------------------------------------------------------------------
# 逐行解析结果
# ---------------------------------------------------------------------------


@dataclass
class RowResult:
    sheet: str
    row_number: int
    row_key: str
    client_id: str
    requirement_type_id: str
    requirement_type_name: str
    end_row_number: int = 0
    title: str = ""
    display_id: str = ""
    #: create | update | unchanged | skip
    #:   update    —— 内容有变化，或只改了状态（内容不动、只写状态轴）
    #:   unchanged —— 与现有行完全一致，什么都不做（导出再导回时绝大多数行都是它）
    #:   skip      —— 命中只读闸门（评审中 / 已关闭），整行不动
    action: str = "create"
    skip_reason: str = ""
    errors: list = dataclass_field(default_factory=list)
    #: 结构化报错明细（含真实 Excel 行号、子行标识、字段与正文），用于预览精准定位与错误报告导出
    error_details: list = dataclass_field(default_factory=list)
    #: 存在子表单异常时的明细表，供预览展开核对出错子行
    error_forms: list = dataclass_field(default_factory=list)
    warnings: list = dataclass_field(default_factory=list)
    requirement_id: Optional[str] = None
    version: Optional[int] = None
    #: 库作用域：编号列的手填文本。create 行随载荷落库；update 行它只是匹配键
    code: Optional[str] = None
    builtin: dict = dataclass_field(default_factory=dict)
    data: dict = dataclass_field(default_factory=dict)
    #: 父项指向本批里的另一行时记在这里，等落库拿到新 id 再回填
    parent_row_key: Optional[str] = None
    #: 需要写的交付状态；None 表示这一行不动状态
    status_value: Optional[str] = None
    close_reason_id: Optional[str] = None
    close_reason_note: str = ""
    customer_ext: dict = dataclass_field(default_factory=dict)
    customer_ext_changed: bool = False
    current_status: Optional[str] = None
    #: 目标模块的名称路径：None = 这一行不动模块；() = 新增不挂 / 更新移回「全部」；
    #: 非空 = 挂到该路径（不存在的在导入时逐级创建）
    module_path: Optional[tuple] = None
    #: 更新行：模块与现有行不同。与 status_value 同为旁路轴，不算内容
    module_changed: bool = False
    #: 更新行：内置可写列 + data 与现有行是否有实质差异。False 时不进批量写入
    content_changed: bool = True
    #: 更新行对应的现有行对象，只在解析期用，不进响应
    existing: Optional[Any] = dataclass_field(default=None, repr=False)
    #: 当前行所属的工作表布局，只在解析期构建变更明细时用，不进响应
    layout: Optional[Any] = dataclass_field(default=None, repr=False)
    #: 原始解析行组，只在构建异常子表与导出错误报告时用，不进响应
    group: Optional[Any] = dataclass_field(default=None, repr=False)
    #: 字段级与子表单行级变更明细，供预览弹窗展开核对
    changes: list = dataclass_field(default_factory=list)

    def __post_init__(self):
        if not self.end_row_number:
            self.end_row_number = self.row_number

    def add_error(
        self,
        message,
        *,
        excel_row=None,
        field="",
        ident_label="",
        ident_value="",
        form_id=None,
        col_key=None,
    ):
        """同时写入可读文本 `errors`（兼容旧消费者）与结构化 `error_details`。"""
        row_num = int(excel_row) if excel_row is not None else self.row_number
        clean_msg = str(message or "").strip()
        if not clean_msg:
            return
        field_text = str(field or "").strip()
        id_label = str(ident_label or "").strip()
        id_value = str(ident_value or "").strip()

        prefix_parts = []
        if form_id is not None:
            loc = f"第 {row_num} 行"
            if id_value:
                loc = f"{loc}（{id_label}：{id_value}）" if id_label else f"{loc}（{id_value}）"
            prefix_parts.append(loc)
        if field_text:
            prefix_parts.append(f"「{field_text}」")
        self.errors.append(f"{''.join(prefix_parts)}{clean_msg}")
        self.error_details.append(
            {
                "excel_row": row_num,
                "field": field_text,
                "message": clean_msg,
                "ident_label": id_label,
                "ident_value": id_value,
                "form_id": form_id,
                "col_key": col_key,
            }
        )

    @property
    def passed(self):
        return not self.errors and self.action in ("create", "update")

    @property
    def writes_content(self):
        """要不要进批量写入（creates / updates）。状态只改状态轴，不算。"""
        return self.passed and (self.action == "create" or self.content_changed)

    def to_payload(self):
        return {
            "sheet": self.sheet,
            "row_number": self.row_number,
            "end_row_number": self.end_row_number,
            "row_key": self.row_key,
            "title": self.title,
            "display_id": self.display_id,
            "requirement_type_name": self.requirement_type_name,
            "action": self.action,
            "skip_reason": self.skip_reason,
            "passed": self.passed,
            "errors": list(self.errors),
            "error_details": [
                {
                    "excel_row": item["excel_row"],
                    "field": item["field"],
                    "message": item["message"],
                    "ident_label": item["ident_label"],
                    "ident_value": item["ident_value"],
                }
                for item in self.error_details
            ],
            "error_forms": list(self.error_forms),
            "warnings": list(self.warnings),
            "changes": list(self.changes),
        }


#: 预览单格文本上限与单表单最多返回的变更子行数，防止超大富文本或几百行子表撑爆校验响应
_PREVIEW_MAX_TEXT_LENGTH = 400
_PREVIEW_MAX_FORM_ROWS = 50


def _truncate_preview_text(value):
    text = "" if value is None else str(value)
    if len(text) <= _PREVIEW_MAX_TEXT_LENGTH:
        return text
    return text[:_PREVIEW_MAX_TEXT_LENGTH] + "…"


def _norm_scalar(value):
    if isinstance(value, datetime.datetime):
        return value.date().isoformat()
    if isinstance(value, datetime.date):
        return value.isoformat()
    if value is None or value == "" or value == []:
        return None
    if isinstance(value, str):
        return value
    return str(value) if not isinstance(value, (bool, int, float, list, dict)) else value


def _norm_data(data):
    """把 data 收敛成可比较的形状：空值归 None 并剔除，表单子记录只比 values 不比 id，全空子行一并剔除。"""
    normalized = {}
    for key, value in (data or {}).items():
        if isinstance(value, list) and value and all(
            isinstance(item, dict) and "values" in item for item in value
        ):
            rows = [
                norm_row
                for item in value
                if (norm_row := _norm_data(item.get("values") or {}))
            ]
            if rows:
                normalized[key] = rows
            continue
        scalar = _norm_scalar(value)
        if scalar is None:
            continue
        normalized[key] = scalar
    return normalized


def _cell_text(value):
    """单元格 -> 与导出表示比较用的文本。日期按 ISO，其它 str 后去首尾空白。"""
    if isinstance(value, datetime.datetime):
        return value.date().isoformat()
    if isinstance(value, datetime.date):
        return value.isoformat()
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


class RequirementImportResolver:
    """把一批 ParsedGroup 解析成可直接喂给写序列化器的载荷。

    所有外键在这里一次性 resolve 完 —— 校验端点与导入端点共用同一次解析，两边的
    报错因此不可能不一致（`issue_import` 的 `_RowResolver` 也是这个思路）。

    **更新行的原则：格子没动，值就不动。** 每一格先和「现有值导出后长什么样」比一下，
    一样就沿用现有值 —— 富文本因此不会在导出再导回时被拍扁成 `<p>`，已离开工作区的
    负责人不会被清空，表单子记录的 id 也得以保留。整行都没动的，最后标成 unchanged，
    连 version 都不 bump。
    """

    def __init__(
        self,
        *,
        scope_identifier,
        existing_rows,
        members,
        is_library,
        include_source_code=False,
        source_display_by_id=None,
        module_index=None,
        locked_root_names=None,
        locked_category_name="",
        forbid_released=False,
        forbid_close_in_review=False,
        require_close_reason=False,
        close_reason_items=None,
        customer_category_items=None,
        customer_source_items=None,
    ):
        self.scope_identifier = scope_identifier or ""
        self.is_library = is_library
        self.include_source_code = include_source_code and not is_library
        self.forbid_released = forbid_released
        self.forbid_close_in_review = forbid_close_in_review
        self.require_close_reason = require_close_reason
        self.close_reason_by_id = {}
        self.close_reason_by_label = {}
        self.close_reason_labels = []
        for item_id, label in close_reason_items or []:
            text = (label or "").strip()
            if not text:
                continue
            self.close_reason_by_id[str(item_id)] = text
            self.close_reason_by_label[text.lower()] = str(item_id)
            self.close_reason_labels.append(text)

        self.customer_category_by_id = {}
        self.customer_category_by_label = {}
        self.customer_category_labels = []
        for item_id, label in customer_category_items or []:
            text = (label or "").strip()
            if not text:
                continue
            self.customer_category_by_id[str(item_id)] = text
            self.customer_category_by_label[text.lower()] = str(item_id)
            self.customer_category_labels.append(text)

        self.customer_source_by_id = {}
        self.customer_source_by_label = {}
        self.customer_source_labels = []
        for item_id, label in customer_source_items or []:
            text = (label or "").strip()
            if not text:
                continue
            self.customer_source_by_id[str(item_id)] = text
            self.customer_source_by_label[text.lower()] = str(item_id)
            self.customer_source_labels.append(text)
        # 设置了产品模板的产品：第一层只能是已有的一级模块，不能由导入新建
        # （None = 不受控，见 utils.product_category）
        self.locked_root_names = locked_root_names
        self.locked_category_name = locked_category_name

        # 作用域内的模块树（module_path_index 的产物）。id_by_text 让「名称里本身带 /」
        # 的已有模块也能按整格文本精确命中，不被切分规则误伤
        path_by_id, id_by_path = module_index or ({}, {})
        self.module_path_by_id = dict(path_by_id)
        self.module_id_by_path = dict(id_by_path)
        self.module_id_by_text = {
            format_module_path(path): module_id
            for path, module_id in self.module_id_by_path.items()
        }

        self.rows_by_sequence = {}
        self.rows_by_id = {}
        # 库作用域按手填编号匹配已有行；活行的 code 由
        # req_unique_library_code_active 保证唯一，不会碰撞
        self.rows_by_code = {}
        for row in existing_rows:
            self.rows_by_id[str(row.id)] = row
            if row.sequence_id is not None:
                self.rows_by_sequence[row.sequence_id] = row
            if is_library and row.code:
                self.rows_by_code[row.code] = row

        self.user_display = {}
        self._by_email = {}
        self._by_name = {}
        for user_id, display_name, email in members:
            key = str(user_id)
            name = (display_name or email or "").strip()
            self.user_display[key] = name
            if email:
                self._by_email[email.strip().lower()] = key
            if name:
                self._by_name.setdefault(name.lower(), []).append(key)

        # 「现有值导出后长什么样」要用与导出完全相同的渲染，所以直接造一个 ExportContext
        self.export_ctx = ExportContext(
            scope_identifier=self.scope_identifier,
            user_display=self.user_display,
            sequence_by_id={
                str(row.id): row.sequence_id for row in existing_rows
            },
            is_library=is_library,
            code_by_id={str(row.id): row.code or "" for row in existing_rows},
            source_display_by_id=dict(source_display_by_id or {}),
            module_path_by_id={
                module_id: format_module_path(path)
                for module_id, path in self.module_path_by_id.items()
            },
        )

    # -- 成员 ---------------------------------------------------------------

    def resolve_member(self, raw):
        if _is_blank(raw):
            return None, None
        text = str(raw).strip()
        user_id = self._by_email.get(text.lower())
        if user_id:
            return user_id, None
        candidates = self._by_name.get(text.lower()) or []
        if len(candidates) == 1:
            return candidates[0], None
        if len(candidates) > 1:
            return None, f"工作区里有多个成员叫「{text}」，请改填邮箱。"
        return None, f"成员「{text}」不在本工作区，或已停用。"

    # -- 单个字段 -----------------------------------------------------------

    @staticmethod
    def _is_empty_value(spec, value):
        """判空口径与 validate_requirement_leaf_value 保持一致（含富文本剥标签）。"""
        if field_attr(spec, "field_type") == RequirementFieldType.RICH_TEXT and isinstance(
            value, str
        ):
            return not strip_tags(value).strip()
        return value is None or value == "" or value == []

    def check_required(self, spec, value, label):
        """必填校验，返回错误消息或 None。

        写序列化器本来就会拦必填，但它抛的是不带字段名的 `This field is required.` ——
        `validate_requirement_data` 调 `validate_requirement_leaf_value` 时没有把 field_key
        包进去。一行一个「某个字段必填」对着几百行的预览毫无用处，所以这里提前用列名再判
        一次；序列化器那道仍然留着兜没出现在表里的字段。
        """
        if not field_attr(spec, "is_required", False) or not field_attr(spec, "is_active", True):
            return None
        if self._is_empty_value(spec, value):
            return f"「{label}」不能为空。"
        return None

    def _same_as_export(self, spec, raw, existing_value, existing_siblings=None):
        """这一格是不是「导出时长这样、现在还长这样」。"""
        return _cell_text(raw) == _cell_text(
            format_leaf_value(
                spec, existing_value, self.export_ctx, siblings=existing_siblings
            )
        )

    def resolve_leaf(
        self,
        spec,
        raw,
        existing_value=None,
        *,
        has_existing=False,
        siblings=None,
        existing_siblings=None,
    ):
        """一个叶子字段的值。has_existing 时先做「没动就沿用」判定。

        siblings / existing_siblings 只有动态取值字段用：同级的值（本次解析后的 / 库里
        现有的），规则来源从里面取。调用方要保证规则来源那一格先解析完。
        """
        field_type = field_attr(spec, "field_type")
        # 富文本与成员是有损的两类：富文本导出成纯文本，成员按名字导出（离开工作区的
        # 人名字都拿不到）。格子没动就原样保留，别把已有的东西冲掉。
        # 取值规则 / 动态取值同理：动态取值可能是富文本，而且「值没动就不重新按规则
        # 校验」是这对字段的保存规则（规则后来改了，旧值不拦）
        if has_existing and field_type in (
            RequirementFieldType.RICH_TEXT,
            RequirementFieldType.MEMBER,
            RequirementFieldType.RULE,
            RequirementFieldType.RULE_VALUE,
        ):
            # 例外：必填的取值规则在库里本来就空着（字段后来才改成必填），照样按留空补
            # 「文本」，否则这一行导不进去。非必填的空规则保持原样 —— 补上就成了内容变更
            # （升版本、撞评审中 / 已关闭闸门），而空规则与「文本」本来就是同一种行为。
            if self._same_as_export(
                spec, raw, existing_value, existing_siblings
            ) and not (
                field_type == RequirementFieldType.RULE
                and not existing_value
                and field_attr(spec, "is_required", False)
            ):
                return existing_value, None
        if field_type == RequirementFieldType.RULE:
            return parse_rule_cell(raw)
        if field_type == RequirementFieldType.RULE_VALUE:
            rule = sibling_rule(spec, siblings)
            if rule and parse_rule(rule.get("expr") or "").get("image"):
                # 图片在 Excel 里没有表示：这一格填了什么都不认，库里的图片原样保留
                return existing_value, None
            return parse_rule_value_cell(spec, raw, rule)
        if field_type == RequirementFieldType.RICH_TEXT:
            return text_to_html(raw), None
        if field_type == RequirementFieldType.MEMBER:
            return self.resolve_member(raw)
        if field_type == RequirementFieldType.BOOLEAN:
            return parse_boolean_value(raw)
        if field_type == RequirementFieldType.SELECT:
            return parse_select_value(spec, raw)
        if _is_blank(raw):
            return "", None
        return _cell_text(raw), None

    # -- 一整条需求 ---------------------------------------------------------

    def display_id(self, sequence_id):
        return self.export_ctx.display_id(sequence_id)

    def resolve_group(self, group):
        """第一遍：逐格解析。跨行的判定（重复编号、同批父项、成环、闸门）在 finalize。"""
        layout = group.layout
        sheet_spec = layout.sheet_spec
        result = RowResult(
            sheet=layout.sheet_name,
            row_number=group.row_number,
            end_row_number=group.end_row_number,
            row_key=group.row_key,
            client_id=str(uuid4()),
            requirement_type_id=sheet_spec.requirement_type_id,
            requirement_type_name=sheet_spec.requirement_type_name,
            layout=layout,
            group=group,
        )
        existing = self._resolve_target(group, result)
        result.existing = existing
        self._resolve_title(group, result, existing)
        self._resolve_builtin_columns(group, result, existing)
        self._resolve_status(group, result, existing)
        self._resolve_module(group, result, existing)
        self._resolve_customer_extensions(group, result, existing)
        self._resolve_parent(group, result, existing)
        self._resolve_data(group, result, existing)
        if existing is None:
            self._check_create_requirements(group, result)
        return result

    def finalize(self, result):
        """第二遍：内容有没有变、能不能写。必须在同批父项回填之后调 —— 父项也是内容。"""
        existing = result.existing
        if result.errors:
            result.error_forms = self._build_error_forms(result)
            return
        if existing is None:
            result.changes = self._build_create_changes(result)
            return
        result.content_changed = bool(result.parent_row_key) or self._content_differs(
            result, existing
        )

        if (
            not result.content_changed
            and result.status_value is None
            and not result.module_changed
        ):
            result.action = "unchanged"
            return

        # 变更明细在只读闸门清除 status / module 之前算出，这样被跳过的行也能核对 Excel 里改了什么
        result.changes = self._build_update_changes(result, existing)

        if existing.pending_change_item_id:
            # 评审中：内容只读，但状态轴 / 模块轴与评审轴正交 —— 只改状态或模块照样放行
            if result.content_changed:
                pending_type = getattr(existing, "pending_change_type", None)
                result.action = "skip"
                result.status_value = None
                self._drop_module_change(result)
                result.skip_reason = (
                    "删除待审批中，内容只读。"
                    if pending_type == "delete"
                    else "评审中，内容只读。"
                )
            return

        closed = RequirementItemStatus.CLOSED
        if (
            existing.status == closed
            and result.content_changed
            and result.status_value in (None, closed)
        ):
            result.action = "skip"
            result.status_value = None
            self._drop_module_change(result)
            result.skip_reason = "已关闭，内容只读。把「状态」列改成其它值即可重开并写入。"

    @staticmethod
    def _drop_module_change(result):
        """整行被闸门跳过时，模块改动一并作废 —— 跳过就是整行不动。"""
        result.module_path = None
        result.module_changed = False

    def _content_differs(self, result, existing):
        before = builtin_values_from_row(existing)
        after = {**before, **result.builtin}
        # 排期属性（优先级 / 负责人 / 日期）不算内容但随内容一起写，这里要算进「要不要写」
        for column in ROW_WRITABLE_BUILTIN_COLUMNS:
            if _norm_scalar(before.get(column)) != _norm_scalar(after.get(column)):
                return True
        if result.customer_ext_changed:
            return True
        return _norm_data(existing.data) != _norm_data(result.data)

    def _format_builtin_diff_value(self, column_key, value):
        if column_key == "title":
            return _truncate_preview_text(value or "")
        if column_key == "description_html":
            return _truncate_preview_text(html_to_text(value))
        if column_key == "status":
            return STATUS_LABELS.get(value, value or "")
        if column_key == "priority":
            return PRIORITY_LABELS.get(value, value or "")
        if column_key == "assignee_id":
            return self.export_ctx.user_name(value)
        if column_key in ("start_date", "target_date"):
            if isinstance(value, datetime.datetime):
                return value.date().isoformat()
            if isinstance(value, datetime.date):
                return value.isoformat()
            return str(value or "")
        if column_key == "parent_id":
            return self.export_ctx.display_id_of(value)
        return _truncate_preview_text(value or "")

    def _build_form_change(
        self, form_group, before_data, after_data, *, is_create=False, row_numbers=None
    ):
        before_rows = [
            row
            for row in get_form_rows(before_data, form_group.field_id)
            if _norm_data(row.get("values") or {})
        ]
        raw_after = get_form_rows(after_data, form_group.field_id)
        after_rows = []
        after_row_numbers = []
        for idx, row in enumerate(raw_after):
            if _norm_data(row.get("values") or {}):
                after_rows.append(row)
                after_row_numbers.append(
                    row_numbers[idx] if row_numbers and idx < len(row_numbers) else None
                )
        if is_create:
            if not after_rows:
                return None
        else:
            if [_norm_data(r.get("values") or {}) for r in before_rows] == [
                _norm_data(r.get("values") or {}) for r in after_rows
            ]:
                return None

        columns = [child.label for child in form_group.columns]
        row_changes = []
        changed_row_count = 0
        total = len(after_rows) if is_create else max(len(before_rows), len(after_rows))
        for idx in range(total):
            before_row = before_rows[idx] if (not is_create and idx < len(before_rows)) else None
            after_row = after_rows[idx] if idx < len(after_rows) else None
            before_vals = (before_row or {}).get("values") or {}
            after_vals = (after_row or {}).get("values") or {}

            if is_create or before_row is None:
                state = "added"
            elif after_row is None:
                state = "deleted"
            elif _norm_data(before_vals) == _norm_data(after_vals):
                continue
            else:
                state = "modified"

            changed_row_count += 1
            if len(row_changes) >= _PREVIEW_MAX_FORM_ROWS:
                continue

            cells = []
            for child in form_group.columns:
                b_raw = before_vals.get(child.key) if before_row is not None else None
                a_raw = after_vals.get(child.key) if after_row is not None else None
                b_text = (
                    _truncate_preview_text(
                        format_leaf_value(
                            child.spec, b_raw, self.export_ctx, siblings=before_vals
                        )
                    )
                    if before_row is not None
                    else ""
                )
                a_text = (
                    _truncate_preview_text(
                        format_leaf_value(
                            child.spec, a_raw, self.export_ctx, siblings=after_vals
                        )
                    )
                    if after_row is not None
                    else ""
                )
                if state == "added":
                    cell_changed = bool(a_text)
                elif state == "deleted":
                    cell_changed = bool(b_text)
                else:
                    cell_changed = _norm_scalar(b_raw) != _norm_scalar(a_raw)
                cells.append(
                    {
                        "before": b_text,
                        "after": a_text,
                        "changed": cell_changed,
                    }
                )
            excel_row = (
                after_row_numbers[idx]
                if after_row is not None and idx < len(after_row_numbers)
                else None
            )
            entry = {
                "index": idx + 1,
                "state": state,
                "cells": cells,
            }
            if excel_row is not None:
                entry["excel_row"] = excel_row
            row_changes.append(entry)

        if not row_changes:
            return None
        return {
            "kind": "form",
            "field_key": form_group.field_id,
            "label": form_group.label,
            "before_count": 0 if is_create else len(before_rows),
            "after_count": len(after_rows),
            "changed_row_count": changed_row_count,
            "columns": columns,
            "rows": row_changes,
        }

    def _build_error_forms(self, result):
        """为存在子表单校验异常的需求生成子表异常明细，供预览展开核对出错子行。"""
        layout = result.layout
        group = result.group
        if layout is None or group is None or not result.error_details:
            return []
        sheet_spec = layout.sheet_spec
        present_col_keys = {col.key for col in layout.column_by_index.values()}
        error_forms = []

        for form_group in sheet_spec.form_groups:
            form_errs = [
                item
                for item in result.error_details
                if item.get("form_id") == form_group.field_id
            ]
            if not form_errs:
                continue
            raw_rows = group.form_raw.get(form_group.field_id, [])
            row_numbers = group.form_row_numbers.get(form_group.field_id, [])
            if not raw_rows:
                continue

            present_children = [
                child for child in form_group.columns if child.key in present_col_keys
            ]
            if not present_children:
                continue

            # 按真实 Excel 行号归并该行各子列的报错文本
            errs_by_row = {}
            for item in form_errs:
                row_num = item["excel_row"]
                col_key = item.get("col_key") or ""
                errs_by_row.setdefault(row_num, {}).setdefault(col_key, []).append(
                    item["message"]
                )

            out_rows = []
            error_row_count = 0
            for idx, raw_row in enumerate(raw_rows):
                excel_row = (
                    row_numbers[idx]
                    if idx < len(row_numbers)
                    else result.row_number + idx
                )
                col_errs = errs_by_row.get(excel_row)
                if not col_errs:
                    continue
                error_row_count += 1
                if len(out_rows) >= _PREVIEW_MAX_FORM_ROWS:
                    continue
                cells = []
                for child in present_children:
                    val_text = _truncate_preview_text(_cell_text(raw_row.get(child.key)))
                    err_text = "；".join(col_errs.get(child.key, []))
                    cells.append({"value": val_text, "error": err_text})
                out_rows.append({"excel_row": excel_row, "cells": cells})

            if out_rows:
                error_forms.append(
                    {
                        "field_key": form_group.field_id,
                        "label": form_group.label,
                        "total_rows": len(raw_rows),
                        "error_row_count": error_row_count,
                        "columns": [child.label for child in present_children],
                        "rows": out_rows,
                    }
                )
        return error_forms

    def _build_update_changes(self, result, existing):
        layout = result.layout
        if layout is None:
            return []
        sheet_spec = layout.sheet_spec
        changes = []

        if result.status_value is not None:
            changes.append(
                {
                    "kind": "scalar",
                    "field_key": "status",
                    "label": _BUILTIN_LABELS.get("status", "状态"),
                    "before": self._format_builtin_diff_value("status", existing.status),
                    "after": self._format_builtin_diff_value("status", result.status_value),
                }
            )
            if result.status_value == RequirementItemStatus.CLOSED and (
                result.close_reason_id or result.close_reason_note
            ):
                changes.append(
                    {
                        "kind": "scalar",
                        "field_key": CLOSE_REASON_COLUMN_KEY,
                        "label": CLOSE_REASON_COLUMN_LABEL,
                        "before": self.close_reason_by_id.get(
                            str(getattr(existing, "close_reason_id", "") or ""), ""
                        ),
                        "after": self.close_reason_by_id.get(
                            str(result.close_reason_id or ""), ""
                        ),
                    }
                )
                if result.close_reason_note:
                    changes.append(
                        {
                            "kind": "scalar",
                            "field_key": CLOSE_REASON_NOTE_COLUMN_KEY,
                            "label": CLOSE_REASON_NOTE_COLUMN_LABEL,
                            "before": getattr(existing, "close_reason_note", "") or "",
                            "after": result.close_reason_note,
                        }
                    )

        if result.module_changed:
            changes.append(
                {
                    "kind": "scalar",
                    "field_key": MODULE_COLUMN_KEY,
                    "label": MODULE_COLUMN_LABEL,
                    "before": self.export_ctx.module_text(existing.module_id),
                    "after": format_module_path(result.module_path),
                }
            )

        before_builtin = builtin_values_from_row(existing)
        after_builtin = {**before_builtin, **result.builtin}
        for column_key in ROW_WRITABLE_BUILTIN_COLUMNS:
            before_val = before_builtin.get(column_key)
            after_val = after_builtin.get(column_key)
            if column_key == "parent_id" and result.parent_row_key:
                row_num = result.parent_row_key.rsplit("!", 1)[-1]
                changes.append(
                    {
                        "kind": "scalar",
                        "field_key": column_key,
                        "label": _BUILTIN_LABELS.get(column_key, column_key),
                        "before": self._format_builtin_diff_value(column_key, before_val),
                        "after": f"第 {row_num} 行（同批新增）",
                    }
                )
                continue
            if _norm_scalar(before_val) == _norm_scalar(after_val):
                continue
            changes.append(
                {
                    "kind": "scalar",
                    "field_key": column_key,
                    "label": _BUILTIN_LABELS.get(column_key, column_key),
                    "before": self._format_builtin_diff_value(column_key, before_val),
                    "after": self._format_builtin_diff_value(column_key, after_val),
                }
            )

        existing_data = existing.data or {}
        new_data = result.data or {}
        for column in sheet_spec.columns:
            if column.kind != "field" or column.form_id is not None:
                continue
            before_val = existing_data.get(column.key)
            after_val = new_data.get(column.key)
            if _norm_scalar(before_val) == _norm_scalar(after_val):
                continue
            changes.append(
                {
                    "kind": "scalar",
                    "field_key": column.key,
                    "label": column.label,
                    "before": _truncate_preview_text(
                        format_leaf_value(
                            column.spec, before_val, self.export_ctx, siblings=existing_data
                        )
                    ),
                    "after": _truncate_preview_text(
                        format_leaf_value(
                            column.spec, after_val, self.export_ctx, siblings=new_data
                        )
                    ),
                }
            )

        for form_group in sheet_spec.form_groups:
            form_row_nums = (
                result.group.form_row_numbers.get(form_group.field_id, [])
                if result.group is not None
                else None
            )
            form_change = self._build_form_change(
                form_group,
                existing_data,
                new_data,
                is_create=False,
                row_numbers=form_row_nums,
            )
            if form_change is not None:
                changes.append(form_change)

        return changes

    def _build_create_changes(self, result):
        layout = result.layout
        if layout is None:
            return []
        sheet_spec = layout.sheet_spec
        changes = []

        if result.module_path:
            changes.append(
                {
                    "kind": "scalar",
                    "field_key": MODULE_COLUMN_KEY,
                    "label": MODULE_COLUMN_LABEL,
                    "before": "",
                    "after": format_module_path(result.module_path),
                }
            )

        for column_key in ROW_WRITABLE_BUILTIN_COLUMNS:
            if column_key == "title":
                continue
            if column_key == "parent_id" and result.parent_row_key:
                row_num = result.parent_row_key.rsplit("!", 1)[-1]
                changes.append(
                    {
                        "kind": "scalar",
                        "field_key": column_key,
                        "label": _BUILTIN_LABELS.get(column_key, column_key),
                        "before": "",
                        "after": f"第 {row_num} 行（同批新增）",
                    }
                )
                continue
            val = result.builtin.get(column_key)
            if column_key == "priority" and val in (None, "", RequirementPriority.NONE.value):
                continue
            if _norm_scalar(val) is None:
                continue
            text = self._format_builtin_diff_value(column_key, val)
            if text:
                changes.append(
                    {
                        "kind": "scalar",
                        "field_key": column_key,
                        "label": _BUILTIN_LABELS.get(column_key, column_key),
                        "before": "",
                        "after": text,
                    }
                )

        new_data = result.data or {}
        for column in sheet_spec.columns:
            if column.kind != "field" or column.form_id is not None:
                continue
            val = new_data.get(column.key)
            if _norm_scalar(val) is None:
                continue
            text = _truncate_preview_text(
                format_leaf_value(column.spec, val, self.export_ctx, siblings=new_data)
            )
            if text:
                changes.append(
                    {
                        "kind": "scalar",
                        "field_key": column.key,
                        "label": column.label,
                        "before": "",
                        "after": text,
                    }
                )

        for form_group in sheet_spec.form_groups:
            form_row_nums = (
                result.group.form_row_numbers.get(form_group.field_id, [])
                if result.group is not None
                else None
            )
            form_change = self._build_form_change(
                form_group,
                {},
                new_data,
                is_create=True,
                row_numbers=form_row_nums,
            )
            if form_change is not None:
                changes.append(form_change)

        return changes

    def _resolve_target(self, group, result):
        """按编号找到要更新的行；产品作用域编号为空即新增，库作用域编号必填。"""
        if self.is_library:
            return self._resolve_library_target(group, result)
        sequence_id, error = parse_sequence(
            group.builtin_raw.get(SEQUENCE_COLUMN_KEY), self.scope_identifier
        )
        if error:
            result.add_error(error, field=SEQUENCE_COLUMN_LABEL, col_key=SEQUENCE_COLUMN_KEY)
            return None
        source_text = _cell_text(group.builtin_raw.get(SOURCE_SEQUENCE_COLUMN_KEY))
        if sequence_id is None:
            if self.include_source_code and source_text:
                result.add_error(
                    "新增时必须为空，如需从标准库引入请使用「导入标准需求」。",
                    field=SOURCE_SEQUENCE_COLUMN_LABEL,
                    col_key=SOURCE_SEQUENCE_COLUMN_KEY,
                )
            return None

        result.display_id = self.display_id(sequence_id)
        existing = self.rows_by_sequence.get(sequence_id)
        if existing is None:
            # 不静默改成新增：手滑填错一个编号就凭空多出一批需求，且没人会发现
            result.add_error(
                f"编号 {result.display_id} 在当前范围内不存在。要新增请把编号留空。",
                field=SEQUENCE_COLUMN_LABEL,
                col_key=SEQUENCE_COLUMN_KEY,
            )
            return None

        result.action = "update"
        result.requirement_id = str(existing.id)
        result.version = existing.version
        result.current_status = existing.status
        if str(existing.requirement_type_id) != result.requirement_type_id:
            result.add_error(
                "该需求属于其它需求类型，而需求类型创建后不可更换。"
                "请把这一行放回它自己的工作表。",
                field=SEQUENCE_COLUMN_LABEL,
                col_key=SEQUENCE_COLUMN_KEY,
            )
        if self.include_source_code:
            expected_source = self.export_ctx.row_source_display_id(existing).strip()
            if source_text != expected_source:
                if expected_source and not source_text:
                    msg = f"与系统内不一致：系统内为「{expected_source}」，表格中为空，不允许导入修改。"
                elif not expected_source and source_text:
                    msg = f"与系统内不一致：系统内为空，表格中为「{source_text}」，不允许导入修改。"
                else:
                    msg = (
                        f"与系统内不一致：系统内为「{expected_source}」，"
                        f"表格中为「{source_text}」，不允许导入修改。"
                    )
                result.add_error(
                    msg,
                    field=SOURCE_SEQUENCE_COLUMN_LABEL,
                    col_key=SOURCE_SEQUENCE_COLUMN_KEY,
                )
        return existing

    def _resolve_library_target(self, group, result):
        """库作用域按手填编号精确匹配：命中 → 更新该条，未命中 → 新增（编号即该文本）。

        编号是手填文本，不走 parse_sequence（没有前缀规则，**不校验格式**）；
        但必填非空 —— 库条目创建必须带编号，这里没有「留空即新增」。
        编号列对更新行只是匹配键：改一条条目的编号只能在页面上做，不能靠 Excel。
        """
        text = _cell_text(group.builtin_raw.get(SEQUENCE_COLUMN_KEY))
        if not text:
            result.add_error(
                "不能为空。",
                field=SEQUENCE_COLUMN_LABEL,
                col_key=SEQUENCE_COLUMN_KEY,
            )
            return None
        result.display_id = text
        result.code = text
        existing = self.rows_by_code.get(text)
        if existing is None:
            return None

        result.action = "update"
        result.requirement_id = str(existing.id)
        result.version = existing.version
        result.current_status = existing.status
        return existing

    def _resolve_title(self, group, result, existing):
        layout = group.layout
        title_label = _BUILTIN_LABELS.get("title", "标题")
        if "title" not in layout.present_builtin:
            if existing is not None:
                result.title = existing.title or ""
            else:
                result.add_error("缺少「标题」列，无法新增需求。")
            return
        raw = group.builtin_raw.get("title")
        title = "" if _is_blank(raw) else _cell_text(raw)
        result.title = title
        if not title:
            # 表里出现了标题列却留空，几乎一定是误操作 —— 清空一条需求的标题不是批量导入
            # 该干的事
            result.add_error("不能为空。", field=title_label, col_key="title")
        elif len(title) > TITLE_MAX_LENGTH:
            result.add_error(
                f"最长 {TITLE_MAX_LENGTH} 个字符。", field=title_label, col_key="title"
            )
        else:
            result.builtin["title"] = title

    def _resolve_builtin_columns(self, group, result, existing):
        """除标题 / 状态 / 父项之外的内置列（那三个各有各的规矩）。"""
        layout = group.layout
        for key in ("description_html", "priority", "assignee_id", "start_date", "target_date"):
            if key not in layout.present_builtin:
                continue
            raw = group.builtin_raw.get(key)
            label = _BUILTIN_LABELS.get(key, key)

            if key == "description_html":
                # 描述是富文本，导出有损：格子没动就保留原 HTML
                if existing is not None and _cell_text(raw) == _cell_text(
                    html_to_text(existing.description_html)
                ):
                    result.builtin[key] = existing.description_html
                else:
                    result.builtin[key] = text_to_html(raw)
            elif key == "priority":
                if _is_blank(raw):
                    result.builtin[key] = RequirementPriority.NONE.value
                    continue
                value = PRIORITY_ALIASES.get(str(raw).strip().lower())
                if value is None:
                    result.add_error(
                        f"「{raw}」不是有效值。可选："
                        + "、".join(PRIORITY_LABELS.values()),
                        field=label,
                        col_key=key,
                    )
                else:
                    result.builtin[key] = value
            elif key == "assignee_id":
                # 负责人按名字导出，离开工作区的人连名字都拿不到（导出为空）。格子没动
                # 就保留原值，否则一次往返就把这些行的负责人清空了
                if existing is not None and _cell_text(raw) == _cell_text(
                    self.export_ctx.user_name(existing.assignee_id)
                ):
                    result.builtin[key] = (
                        str(existing.assignee_id) if existing.assignee_id else None
                    )
                    continue
                value, error = self.resolve_member(raw)
                if error:
                    result.add_error(error, field=label, col_key=key)
                else:
                    result.builtin[key] = value
            else:
                value, error = parse_date_value(raw)
                if error:
                    result.add_error(error, field=label, col_key=key)
                else:
                    result.builtin[key] = value

    def _resolve_status(self, group, result, existing):
        """状态是交付状态轴，不算内容：新增恒「未开始」，更新走独立写入口。"""
        layout = group.layout
        if self.is_library or "status" not in layout.present_builtin:
            return
        raw = group.builtin_raw.get("status")
        if _is_blank(raw):
            return
        value = STATUS_ALIASES.get(str(raw).strip().lower())
        if value is None:
            allowed_labels = [
                label
                for key, label in STATUS_LABELS.items()
                if not (self.forbid_released and key == RequirementItemStatus.RELEASED)
            ]
            result.add_error(
                f"「{raw}」不是有效值。可选：" + "、".join(allowed_labels),
                field="状态",
                col_key="status",
            )
            return
        if self.forbid_released and value == RequirementItemStatus.RELEASED:
            result.add_error(
                "客户需求不支持「已发布」。", field="状态", col_key="status"
            )
            return
        if existing is None:
            if value != RequirementItemStatus.NOT_STARTED:
                result.warnings.append("新增的需求恒为「未开始」，状态列已忽略。")
            return
        if value == existing.status:
            return
        if value == RequirementItemStatus.CLOSED:
            if self.forbid_close_in_review and existing.pending_change_item_id:
                result.add_error(
                    "评审中的客户需求不可关闭，请先等待审批结束或撤回变更单。",
                    field="状态",
                    col_key="status",
                )
                return
            raw_reason = group.builtin_raw.get(CLOSE_REASON_COLUMN_KEY)
            raw_note = group.builtin_raw.get(CLOSE_REASON_NOTE_COLUMN_KEY)
            reason_text = _cell_text(raw_reason)
            note_text = _cell_text(raw_note)
            if not reason_text:
                if self.require_close_reason:
                    result.add_error(
                        "状态设为「已关闭」时必须填写「关闭原因」。",
                        field=CLOSE_REASON_COLUMN_LABEL,
                        col_key=CLOSE_REASON_COLUMN_KEY,
                    )
                    return
                result.close_reason_id = None
            else:
                reason_id = self.close_reason_by_label.get(reason_text.lower())
                if not reason_id:
                    result.add_error(
                        f"「{reason_text}」不是有效值。可选："
                        + "、".join(self.close_reason_labels),
                        field=CLOSE_REASON_COLUMN_LABEL,
                        col_key=CLOSE_REASON_COLUMN_KEY,
                    )
                    return
                result.close_reason_id = reason_id
            result.close_reason_note = note_text[:2000]
        result.status_value = value

    def _resolve_customer_extensions(self, group, result, existing):
        """解析客户需求结构化列（需求分类、需求来源、原始出处文件/章节/链接）。"""
        present_kinds = {c.kind for c in group.layout.column_by_index.values()}
        ext = {}
        changed = False

        if "customer_category" in present_kinds:
            raw = _cell_text(group.builtin_raw.get(CUSTOMER_CATEGORY_COLUMN_KEY))
            if not raw:
                cat_id = None
            else:
                cat_id = self.customer_category_by_label.get(raw.lower())
                if not cat_id:
                    result.add_error(
                        f"「{raw}」不是有效的需求分类。可选："
                        + "、".join(self.customer_category_labels),
                        field=CUSTOMER_CATEGORY_COLUMN_LABEL,
                        col_key=CUSTOMER_CATEGORY_COLUMN_KEY,
                    )
                    cat_id = None
            ext["customer_category_id"] = cat_id
            old_cat = (
                str(existing.customer_category_id)
                if existing and existing.customer_category_id
                else None
            )
            if existing is not None and cat_id != old_cat:
                changed = True

        if "customer_source" in present_kinds:
            raw = _cell_text(group.builtin_raw.get(CUSTOMER_SOURCE_COLUMN_KEY))
            if not raw:
                src_id = None
            else:
                src_id = self.customer_source_by_label.get(raw.lower())
                if not src_id:
                    result.add_error(
                        f"「{raw}」不是有效的需求来源。可选："
                        + "、".join(self.customer_source_labels),
                        field=CUSTOMER_SOURCE_COLUMN_LABEL,
                        col_key=CUSTOMER_SOURCE_COLUMN_KEY,
                    )
                    src_id = None
            ext["customer_source_id"] = src_id
            old_src = (
                str(existing.customer_source_id)
                if existing and existing.customer_source_id
                else None
            )
            if existing is not None and src_id != old_src:
                changed = True

        if present_kinds & {"origin_doc", "origin_section", "origin_link"}:
            old_ref = (
                dict(existing.origin_ref)
                if existing and isinstance(existing.origin_ref, dict)
                else {}
            )
            old_norm = {
                "doc": str(old_ref.get("doc") or "").strip(),
                "section": str(old_ref.get("section") or "").strip(),
                "link_url": str(old_ref.get("link_url") or "").strip(),
            }
            new_norm = dict(old_norm)
            if "origin_doc" in present_kinds:
                new_norm["doc"] = _cell_text(
                    group.builtin_raw.get(ORIGIN_DOC_COLUMN_KEY)
                )[:500]
            if "origin_section" in present_kinds:
                new_norm["section"] = _cell_text(
                    group.builtin_raw.get(ORIGIN_SECTION_COLUMN_KEY)
                )[:255]
            if "origin_link" in present_kinds:
                new_norm["link_url"] = _cell_text(
                    group.builtin_raw.get(ORIGIN_LINK_COLUMN_KEY)
                )[:1000]
            ext["origin_ref"] = new_norm
            if existing is not None and new_norm != old_norm:
                changed = True

        result.customer_ext = ext
        result.customer_ext_changed = changed

    def _resolve_module(self, group, result, existing):
        """模块是旁路轴，不算内容：新增随创建载荷挂靠，更新走 set_requirement_module。

        表里没有模块列就整列不动。空格子：新增不挂；更新且现有行挂着模块 → 移回「全部」
        （与父项留空置 None 同款）。非空先按整格文本精确匹配已有模块，再按 `/` 切分。
        """
        layout = group.layout
        if not layout.has_module_column:
            return
        raw = group.builtin_raw.get(MODULE_COLUMN_KEY)
        existing_module_id = (
            str(existing.module_id) if existing is not None and existing.module_id else None
        )

        if _is_blank(raw):
            if existing is None:
                result.module_path = ()
            elif existing_module_id:
                result.module_path = ()
                result.module_changed = True
            return

        text = _cell_text(raw)
        # 格子没动就不动：与导出渲染的现有路径比对（软删模块渲染为空，比不上就算改了）
        if existing is not None and text == self.export_ctx.module_text(existing_module_id):
            return

        matched_id = self.module_id_by_text.get(text)
        if matched_id is not None:
            path = self.module_path_by_id[matched_id]
        else:
            path, error = parse_module_path(raw)
            if error:
                result.add_error(
                    error, field=MODULE_COLUMN_LABEL, col_key=MODULE_COLUMN_KEY
                )
                return
            if (
                self.locked_root_names is not None
                and path
                and path[0] not in self.locked_root_names
            ):
                result.add_error(
                    f"第一层「{path[0]}」不是本产品已有的一级模块"
                    f"（一级模块由产品大类「{self.locked_category_name}」统一维护）。",
                    field=MODULE_COLUMN_LABEL,
                    col_key=MODULE_COLUMN_KEY,
                )
                return
            if path not in self.module_id_by_path:
                result.warnings.append(
                    f"模块「{format_module_path(path)}」不存在，导入时将自动创建。"
                )

        result.module_path = path
        if existing is not None:
            result.module_changed = True

    def _resolve_parent(self, group, result, existing):
        layout = group.layout
        if "parent_id" not in layout.present_builtin:
            return
        raw = group.builtin_raw.get("parent_id")
        if _is_blank(raw):
            result.builtin["parent_id"] = None
            return

        text = str(raw).strip()
        in_batch = _IN_BATCH_PARENT_RE.match(text)
        if in_batch:
            # `#12` = 本工作表第 12 行那条需求。父项可能是同批新增的、还没有编号的行，
            # 所以留到落库拿到 id 之后再回填
            result.parent_row_key = f"{layout.sheet_name}!{int(in_batch.group(1))}"
            return

        # 格子没动就沿用，省一次解析，也不会因为父项已关闭而被「新指派」规则误伤
        # （库作用域走 display_id_of 的 code 分支，比较口径自动一致）
        if existing is not None and existing.parent_id and text == self.export_ctx.display_id_of(
            existing.parent_id
        ):
            result.builtin["parent_id"] = str(existing.parent_id)
            return

        if self.is_library:
            # 手填编号精确匹配，不走 parse_sequence
            parent = self.rows_by_code.get(text)
        else:
            sequence_id, error = parse_sequence(text, self.scope_identifier)
            if error:
                result.add_error(error, field="父项", col_key="parent_id")
                return
            parent = self.rows_by_sequence.get(sequence_id)
        if parent is None:
            result.add_error(
                f"编号 {text} 在当前范围内不存在。", field="父项", col_key="parent_id"
            )
        elif existing is not None and str(parent.id) == str(existing.id):
            result.add_error("不能是它自己。", field="父项", col_key="parent_id")
        else:
            result.builtin["parent_id"] = str(parent.id)

    @staticmethod
    def _pick_form_ident_column(form_group, raw_row):
        """挑出子表单最能代表一行的标识列：优先含「编号」的子列，否则回落首个已出现的子列。"""
        present_cols = [col for col in form_group.columns if col.key in raw_row]
        if not present_cols:
            return None
        for col in present_cols:
            if "编号" in (col.label or ""):
                return col
        return present_cols[0]

    def _resolve_data(self, group, result, existing):
        """自定义字段。更新时**合并而非替换** —— 见模块头注释第 3 条。"""
        layout = group.layout
        sheet_spec = layout.sheet_spec
        existing_data = (existing.data or {}) if existing is not None else {}
        has_existing = existing is not None
        values = {}

        root_columns = [
            column
            for column in sheet_spec.columns
            if column.kind == "field"
            and column.form_id is None
            and column.key in layout.present_field_ids
        ]
        # 动态取值排到最后：它要看同级取值规则这一次解析出来的值
        for column in sorted(root_columns, key=self._is_rule_value_column):
            value, error = self.resolve_leaf(
                column.spec,
                group.field_raw.get(column.key),
                existing_data.get(column.key),
                has_existing=has_existing,
                siblings={**existing_data, **values},
                existing_siblings=existing_data,
            )
            if error:
                result.add_error(error, field=column.label, col_key=column.key)
                continue
            values[column.key] = value
            if self.check_required(column.spec, value, column.label):
                result.add_error("不能为空。", field=column.label, col_key=column.key)

        for form_group in sheet_spec.form_groups:
            if form_group.field_id not in layout.present_field_ids:
                continue
            existing_rows = [
                row
                for row in get_form_rows(existing_data, form_group.field_id)
                if _norm_data(row.get("values") or {})
            ]
            raw_form_rows = group.form_raw.get(form_group.field_id, [])
            form_row_nums = group.form_row_numbers.get(form_group.field_id, [])
            rows = []
            for index, raw_row in enumerate(raw_form_rows):
                sub_excel_row = (
                    form_row_nums[index]
                    if index < len(form_row_nums)
                    else group.row_number + index
                )
                ident_col = self._pick_form_ident_column(form_group, raw_row)
                ident_label = ident_col.label if ident_col is not None else ""
                ident_value = (
                    _cell_text(raw_row.get(ident_col.key))
                    if ident_col is not None
                    else ""
                )
                # 按位置对上现有子记录：id 沿用、表里没有的子字段（附件等）沿用
                base = existing_rows[index] if index < len(existing_rows) else None
                base_values = dict((base or {}).get("values") or {})
                row_values = dict(base_values)
                for req_child in form_group.required_unsupported_children:
                    req_child_id = str(field_attr(req_child, "id"))
                    if not row_values.get(req_child_id):
                        req_child_name = field_attr(req_child, "name") or ""
                        result.add_error(
                            f"子表单「{form_group.label}」需通过上传文件生成明细行，无法在 Excel 中新增无文件子行。",
                            excel_row=sub_excel_row,
                            field=f"{form_group.label} / {req_child_name}",
                            ident_label=ident_label,
                            ident_value=ident_value,
                            form_id=form_group.field_id,
                            col_key=req_child_id,
                        )
                for child in sorted(form_group.columns, key=self._is_rule_value_column):
                    if child.key not in raw_row:
                        continue
                    label = f"{form_group.label} / {child.label}"
                    value, error = self.resolve_leaf(
                        child.spec,
                        raw_row.get(child.key),
                        row_values.get(child.key),
                        has_existing=base is not None,
                        siblings=row_values,
                        existing_siblings=base_values,
                    )
                    if error:
                        result.add_error(
                            error,
                            excel_row=sub_excel_row,
                            field=label,
                            ident_label=ident_label,
                            ident_value=ident_value,
                            form_id=form_group.field_id,
                            col_key=child.key,
                        )
                        continue
                    row_values[child.key] = value
                    if self.check_required(child.spec, value, label):
                        result.add_error(
                            "不能为空。",
                            excel_row=sub_excel_row,
                            field=label,
                            ident_label=ident_label,
                            ident_value=ident_value,
                            form_id=form_group.field_id,
                            col_key=child.key,
                        )
                rows.append(
                    {
                        "id": (base or {}).get("id") or str(uuid4()),
                        "values": row_values,
                    }
                )
            values[form_group.field_id] = rows
            if not rows:
                if self.check_required(form_group.spec, [], form_group.label):
                    result.add_error(
                        "不能为空。",
                        field=form_group.label,
                        col_key=form_group.field_id,
                    )

        result.data = {**existing_data, **values}

    @staticmethod
    def _is_rule_value_column(column):
        """排序键：动态取值列排在同级其它列之后（sorted 稳定，其余顺序不变）。"""
        return field_attr(column.spec, "field_type") == RequirementFieldType.RULE_VALUE

    def _check_create_requirements(self, group, result):
        """新增行：必填字段必须在表里有对应的列，且能通过 Excel 填。"""
        layout = group.layout
        sheet_spec = layout.sheet_spec
        missing = []
        for column in sheet_spec.columns:
            if column.kind != "field" or column.form_id is not None:
                continue
            if column.key in layout.present_field_ids:
                continue
            if field_attr(column.spec, "is_required", False):
                missing.append(column.label)
        for form_group in sheet_spec.form_groups:
            if form_group.field_id in layout.present_field_ids:
                continue
            if field_attr(form_group.spec, "is_required", False):
                missing.append(form_group.label)
        if missing:
            result.add_error(
                "表里缺少必填列：" + "、".join(f"「{name}」" for name in missing)
            )
        if sheet_spec.required_unsupported_labels:
            result.add_error(
                "字段 "
                + "、".join(f"「{name}」" for name in sheet_spec.required_unsupported_labels)
                + " 为必填的附件/图片，无法通过 Excel 新增，请先在页面上录入。"
            )


# ---------------------------------------------------------------------------
# 跨行校验与批量载荷
# ---------------------------------------------------------------------------


def _flag_duplicate_targets(results):
    """两行指向同一条需求 —— 批量保存不接受重复 id，先在这里给出可读的报错。"""
    first_by_id = {}
    for result in results:
        if result.requirement_id is None:
            continue
        first = first_by_id.get(result.requirement_id)
        if first is None:
            first_by_id[result.requirement_id] = result
        else:
            result.add_error(
                f"编号 {result.display_id} 在文件里出现了多次"
                f"（第 {first.row_number} 行已经用过）。",
                field=SEQUENCE_COLUMN_LABEL,
                col_key=SEQUENCE_COLUMN_KEY,
            )


def _flag_duplicate_codes(results):
    """库作用域：两行**新增**用了同一个手填编号 —— 批内撞号在落库前给出可读报错。

    两行匹配到同一条已有条目（update 撞 update）由 _flag_duplicate_targets 拦；
    「新增的编号与库内已有条目重复」不会发生 —— 重复就已经匹配成 update 了。
    产品作用域没有 code，天然空转。
    """
    first_by_code = {}
    for result in results:
        if result.code is None or result.requirement_id is not None:
            continue
        first = first_by_code.get(result.code)
        if first is None:
            first_by_code[result.code] = result
        else:
            result.add_error(
                f"编号 {result.code} 在文件里出现了多次"
                f"（第 {first.row_number} 行已经用过）。",
                field=SEQUENCE_COLUMN_LABEL,
                col_key=SEQUENCE_COLUMN_KEY,
            )


def _resolve_in_batch_parents(results, by_key):
    for result in results:
        if not result.parent_row_key:
            continue
        target = by_key.get(result.parent_row_key)
        row_number = result.parent_row_key.rsplit("!", 1)[-1]
        if target is None:
            result.add_error(
                f"引用的第 {row_number} 行不存在。", field="父项", col_key="parent_id"
            )
        elif target is result:
            result.add_error("不能是它自己。", field="父项", col_key="parent_id")
        elif target.requirement_id:
            # 目标是已存在的需求，直接落 id，不需要等落库
            result.builtin["parent_id"] = target.requirement_id
            result.parent_row_key = None
        elif target.errors:
            result.add_error(
                f"引用的第 {target.row_number} 行没有通过校验。",
                field="父项",
                col_key="parent_id",
            )


def _detect_parent_cycles(results, by_key):
    for result in results:
        seen = set()
        cursor = result
        while cursor is not None and cursor.parent_row_key:
            if cursor.row_key in seen:
                result.add_error(
                    "在本次导入的行之间构成了循环。", field="父项", col_key="parent_id"
                )
                break
            seen.add(cursor.row_key)
            cursor = by_key.get(cursor.parent_row_key)


def resolve_groups(groups, resolver):
    """把解析出的分组变成逐行结果。校验端点与导入端点共用这一个入口。"""
    results = [resolver.resolve_group(group) for group in groups]
    by_key = {result.row_key: result for result in results}
    _flag_duplicate_targets(results)
    _flag_duplicate_codes(results)
    _resolve_in_batch_parents(results, by_key)
    _detect_parent_cycles(results, by_key)
    for result in results:
        resolver.finalize(result)
    return results


def summarize(results, *, ignored_sheets=None, ignored_headers=None):
    """校验端点的响应体。"""
    return {
        "total_count": len(results),
        "create_count": sum(1 for r in results if r.passed and r.action == "create"),
        "update_count": sum(1 for r in results if r.passed and r.action == "update"),
        "unchanged_count": sum(1 for r in results if r.action == "unchanged"),
        "skipped_count": sum(1 for r in results if r.action == "skip"),
        "error_count": sum(1 for r in results if r.errors),
        "all_passed": bool(results) and not any(r.errors for r in results),
        "ignored_sheets": list(ignored_sheets or []),
        "ignored_headers": list(ignored_headers or []),
        "results": [r.to_payload() for r in results],
    }


def build_batch_payload(results, *, selected_keys=None):
    """选中的、通过校验的行 -> (选中行, creates, updates, parent_by_client_id)。

    只改状态的更新行在 `chosen` 里但**不在** `updates` 里 —— 状态不算内容，走独立写入口。
    `parent_by_client_id` 的形状与 `utils.requirement.remap_imported_parents` 完全一致，
    落库后直接喂给它回填同批父子关系。
    """
    chosen = [
        result
        for result in results
        if result.passed
        and (selected_keys is None or result.row_key in selected_keys)
    ]
    client_by_row_key = {result.row_key: result.client_id for result in chosen}

    creates = []
    updates = []
    parent_by_client_id = {}
    for result in chosen:
        if result.parent_row_key:
            parent_client_id = client_by_row_key.get(result.parent_row_key)
            if parent_client_id:
                parent_by_client_id[result.client_id] = parent_client_id
        if result.action == "create":
            create_item = {
                "client_id": result.client_id,
                "data": result.data,
                "builtin": result.builtin,
                "requirement_type_id": result.requirement_type_id,
            }
            # 库作用域：新增行带手填编号；update 行不带 —— 编号列只是匹配键
            if result.code is not None:
                create_item["code"] = result.code
            creates.append(create_item)
        elif result.writes_content:
            updates.append(
                {
                    "id": result.requirement_id,
                    "data": result.data,
                    "builtin": result.builtin,
                    "version": result.version,
                }
            )
    return chosen, creates, updates, parent_by_client_id


def collect_module_paths(chosen):
    """选中行里要挂靠的全部模块路径（去重、非空），供导入前逐级取或建。"""
    return {
        result.module_path for result in chosen if result.module_path
    }


def assign_create_modules(creates, chosen, module_id_by_path):
    """把已创建好的模块 id 按 client_id **原位**写进 create 载荷。

    不重建列表：`_excel_batch_error` 靠 creates 的下标把序列化器报错映射回行。
    """
    path_by_client_id = {
        result.client_id: result.module_path
        for result in chosen
        if result.action == "create" and result.module_path
    }
    for item in creates:
        path = path_by_client_id.get(item["client_id"])
        if path:
            item["module_id"] = module_id_by_path[path]


def module_update_groups(chosen, module_id_by_path):
    """更新行的模块改动按目标模块分组：{module_id | None: [requirement_id]}。

    None 一组是「移回全部」。每组一次 set_requirement_module，与批量移动同一个写入口。
    """
    groups = {}
    for result in chosen:
        if result.action != "update" or not result.module_changed:
            continue
        target = module_id_by_path[result.module_path] if result.module_path else None
        groups.setdefault(target, []).append(result.requirement_id)
    return groups


def split_status_changes(chosen):
    """状态改动分两拨，顺序是刻意的。

    重开（目标态非「已关闭」）必须在写内容**之前**做，否则已关闭的行会被写闸门挡下，
    「把状态改回进行中并同时改标题」这种最自然的用法就只生效一半；而关闭必须在写内容
    **之后**做，否则自己刚设的 closed 会把自己这一行的内容更新挡住。
    """
    closed = RequirementItemStatus.CLOSED
    before = [r for r in chosen if r.status_value and r.status_value != closed]
    after = [r for r in chosen if r.status_value == closed]
    return before, after


def validate_upload(file_obj):
    """上传文件的门槛校验，返回错误消息或 None。"""
    if file_obj is None:
        return "未上传文件。"
    if file_obj.size and file_obj.size > MAX_FILE_SIZE:
        return f"文件大小不能超过 {MAX_FILE_SIZE // 1024 // 1024} MB。"
    if not str(file_obj.name or "").lower().endswith(ALLOWED_EXTENSIONS):
        return "仅支持 .xlsx 文件，请另存为 xlsx 后重试。"
    return None


def attach_download_filename(response, filename):
    """带中文文件名的下载头。与 `views/issue/base.py` 里那份同形 —— 刻意重写一份而不是
    跨模块 import，那个模块拖着整个工作项视图的依赖链。"""
    response["Content-Disposition"] = f"attachment; filename*=UTF-8\'\'{quote(filename)}"
    exposed = {
        item.strip()
        for item in (response.get("Access-Control-Expose-Headers") or "").split(",")
        if item.strip()
    }
    exposed.add("Content-Disposition")
    response["Access-Control-Expose-Headers"] = ", ".join(sorted(exposed))
    return response


def workspace_member_rows(workspace_id):
    """`[(user_id, display_name, email)]` —— 导出渲染负责人、导入反查负责人共用一份。

    口径与 `validate_requirement_builtin_values` 里的成员校验一致（活跃的工作区成员），
    否则会出现「导入时说这个人不在工作区，但导出的表里就是他」这种自相矛盾。
    """
    from plane.db.models import WorkspaceMember

    return list(
        WorkspaceMember.objects.filter(
            workspace_id=workspace_id, is_active=True, deleted_at__isnull=True
        )
        .select_related("member")
        .values_list("member_id", "member__display_name", "member__email")
    )


def flatten_serializer_errors(errors, sheet_spec=None, prefix=""):
    """DRF 的嵌套错误 -> 人能读的一维列表，并尽量把字段 UUID 换成列名。

    校验预览必须和真正落库跑同一套校验，否则「预览全绿、导入报错」——所以这里要能把
    写序列化器吐出来的结构摊平回具体某一列。
    """
    labels = {}
    if sheet_spec is not None:
        for column in sheet_spec.columns:
            labels[column.key] = column.label
        for group in sheet_spec.form_groups:
            labels[group.field_id] = group.label
    labels.update(_BUILTIN_LABELS)
    labels["module_id"] = MODULE_COLUMN_LABEL

    messages = []
    if isinstance(errors, dict):
        for key, value in errors.items():
            label = labels.get(str(key))
            if key in ("builtin", "data", "non_field_errors"):
                head = prefix
            else:
                head = f"{prefix}「{label or key}」"
            messages.extend(flatten_serializer_errors(value, sheet_spec, head))
    elif isinstance(errors, (list, tuple)):
        for item in errors:
            messages.extend(flatten_serializer_errors(item, sheet_spec, prefix))
    else:
        text = str(errors).strip()
        if text:
            messages.append(f"{prefix}{text}" if prefix else text)
    return messages


# ---------------------------------------------------------------------------
# 错误报告导出（原表回写 + 汇总错误清单）
# ---------------------------------------------------------------------------

_ERROR_HEADER_FILL = PatternFill("solid", fgColor="FEF2F2")
_ERROR_HEADER_FONT = Font(bold=True, color="991B1B")
_ERROR_CELL_FILL = PatternFill("solid", fgColor="FEE2E2")
_ERROR_CELL_FONT = Font(bold=True, color="991B1B")
_ERROR_TEXT_FONT = Font(color="991B1B")
_WARN_TEXT_FONT = Font(color="92400E")
_ORIGIN_ROW_ALIGNMENT = Alignment(horizontal="center", vertical="top")


def _write_error_report_header(worksheet, sheet_spec):
    """写原表回写 Sheet 的双层表头：前两列固定为「原行号」「错误原因」，随后完整保留模板列。"""
    header_rows = sheet_spec.header_rows
    offset = 2

    for col_idx, label in (
        (1, ERROR_REPORT_ORIGIN_ROW_LABEL),
        (2, ERROR_REPORT_REASON_LABEL),
    ):
        cell = _put(worksheet, 1, col_idx, label)
        cell.fill = _ERROR_HEADER_FILL
        cell.font = _ERROR_HEADER_FONT
        cell.alignment = _HEADER_ALIGNMENT
        if header_rows == 2:
            worksheet.merge_cells(
                start_row=1, start_column=col_idx, end_row=2, end_column=col_idx
            )

    written_forms = set()
    for index, column in enumerate(sheet_spec.columns, start=1):
        target_col = index + offset
        if column.form_id is None:
            cell = _put(worksheet, 1, target_col, column.label)
            cell.fill = _HEADER_FILL
            cell.font = _HEADER_FONT
            cell.alignment = _HEADER_ALIGNMENT
            _comment_rule_header(cell, column)
            if header_rows == 2:
                worksheet.merge_cells(
                    start_row=1,
                    start_column=target_col,
                    end_row=2,
                    end_column=target_col,
                )
            continue

        if column.form_id not in written_forms:
            written_forms.add(column.form_id)
            group = next(
                item
                for item in sheet_spec.form_groups
                if item.field_id == column.form_id
            )
            group_cell = _put(worksheet, 1, target_col, group.label)
            group_cell.fill = _GROUP_FILL
            group_cell.font = _HEADER_FONT
            group_cell.alignment = _HEADER_ALIGNMENT
            if len(group.columns) > 1:
                worksheet.merge_cells(
                    start_row=1,
                    start_column=target_col,
                    end_row=1,
                    end_column=target_col + len(group.columns) - 1,
                )
        child_cell = _put(worksheet, 2, target_col, column.label)
        child_cell.fill = _HEADER_FILL
        child_cell.font = _HEADER_FONT
        child_cell.alignment = _HEADER_ALIGNMENT
        _comment_rule_header(child_cell, column)


def _format_report_reason(detail):
    field = detail.get("field") or ""
    msg = detail.get("message") or ""
    if detail.get("form_id") and " / " in field:
        short_field = field.split(" / ", 1)[1]
        return f"{short_field}：{msg}"
    if field:
        return f"{field}：{msg}"
    return msg


def _write_error_report_row(worksheet, sheet_spec, result, start_row):
    """把一条异常或跳过需求按原始输入值写回，标红出错单元格并逐行填好原行号与错误原因。"""
    group = result.group
    offset_col = 2
    form_groups = sheet_spec.form_groups

    if group is not None:
        span = max(
            1,
            max(
                (len(group.form_raw.get(fg.field_id, [])) for fg in form_groups),
                default=0,
            ),
        )
    else:
        span = 1

    # 汇总主行与子行出错信息
    main_cell_err_keys = set()
    sub_cell_err_keys = set()  # (form_id, excel_row, col_key)
    reasons_by_excel_row = {}
    fallback_reasons = []

    details = list(result.error_details)
    if not details and result.errors:
        details = [
            {
                "excel_row": result.row_number,
                "field": "",
                "message": text,
                "form_id": None,
                "col_key": None,
            }
            for text in result.errors
        ]

    for item in details:
        row_num = item.get("excel_row") or result.row_number
        reason = _format_report_reason(item)
        reasons_by_excel_row.setdefault(row_num, []).append(reason)
        col_key = item.get("col_key")
        if item.get("form_id"):
            if col_key:
                sub_cell_err_keys.add((item["form_id"], row_num, col_key))
        elif col_key:
            main_cell_err_keys.add(col_key)

    # 预先确定每一物理输出行对应的原始 Excel 行号
    orig_rows = []
    for row_offset in range(span):
        candidates = []
        if group is not None:
            for fg in form_groups:
                nums = group.form_row_numbers.get(fg.field_id, [])
                if row_offset < len(nums):
                    candidates.append(nums[row_offset])
        if candidates:
            orig_rows.append(min(candidates))
        elif row_offset == 0:
            orig_rows.append(result.row_number)
        else:
            orig_rows.append(result.row_number + row_offset)

    known_orig_set = set(orig_rows)
    for row_num, msgs in reasons_by_excel_row.items():
        if row_num not in known_orig_set:
            fallback_reasons.extend(msgs)

    # 写前两列：原行号 + 错误原因
    for row_offset, orig_row in enumerate(orig_rows):
        excel_out_row = start_row + row_offset
        rn_cell = _put(worksheet, excel_out_row, 1, orig_row)
        rn_cell.alignment = _ORIGIN_ROW_ALIGNMENT
        rn_cell.font = _ERROR_TEXT_FONT if result.errors else _WARN_TEXT_FONT

        row_reasons = list(reasons_by_excel_row.get(orig_row, []))
        if row_offset == 0:
            if fallback_reasons:
                row_reasons.extend(fallback_reasons)
            if not result.errors and result.action == "skip" and result.skip_reason:
                row_reasons.append(f"跳过：{result.skip_reason}")
        reason_text = "\n".join(row_reasons)
        reason_cell = _put(worksheet, excel_out_row, 2, reason_text)
        reason_cell.alignment = _BODY_ALIGNMENT
        if reason_text:
            reason_cell.font = _ERROR_TEXT_FONT if result.errors else _WARN_TEXT_FONT

    # 写非表单列（纵向合并 span 行，保留原始单元格值）
    for index, column in enumerate(sheet_spec.columns, start=1):
        if column.form_id is not None:
            continue
        target_col = index + offset_col
        if group is not None:
            if column.kind == "field":
                raw_val = group.field_raw.get(column.key)
            else:
                raw_val = group.builtin_raw.get(column.key)
        else:
            raw_val = result.display_id if column.kind == "sequence" else (
                result.title if column.key == "title" else None
            )

        cell = _put(worksheet, start_row, target_col, raw_val)
        cell.alignment = _BODY_ALIGNMENT
        if isinstance(raw_val, (datetime.date, datetime.datetime)):
            cell.number_format = "yyyy-mm-dd"
        elif _is_text_column(column):
            cell.number_format = "@"
        if column.key in main_cell_err_keys:
            cell.fill = _ERROR_CELL_FILL
            cell.font = _ERROR_CELL_FONT
        if span > 1:
            worksheet.merge_cells(
                start_row=start_row,
                start_column=target_col,
                end_row=start_row + span - 1,
                end_column=target_col,
            )

    # 写表单子列（保留原始单元格值，出错单元格标红）
    for fg in form_groups:
        raw_rows = group.form_raw.get(fg.field_id, []) if group is not None else []
        row_nums = (
            group.form_row_numbers.get(fg.field_id, []) if group is not None else []
        )
        for row_offset in range(span):
            raw_row = raw_rows[row_offset] if row_offset < len(raw_rows) else None
            sub_orig_row = (
                row_nums[row_offset]
                if row_offset < len(row_nums)
                else orig_rows[row_offset]
            )
            for column in fg.columns:
                target_col = sheet_spec.index_by_key[column.key] + offset_col
                raw_val = raw_row.get(column.key) if raw_row is not None else None
                cell = _put(worksheet, start_row + row_offset, target_col, raw_val)
                cell.alignment = _BODY_ALIGNMENT
                if isinstance(raw_val, (datetime.date, datetime.datetime)):
                    cell.number_format = "yyyy-mm-dd"
                elif _is_text_column(column):
                    cell.number_format = "@"
                if (fg.field_id, sub_orig_row, column.key) in sub_cell_err_keys:
                    cell.fill = _ERROR_CELL_FILL
                    cell.font = _ERROR_CELL_FONT

    return span


def _apply_error_report_sheet_aids(worksheet, sheet_spec, ctx=None):
    """给原表回写 Sheet 套用列宽、文本格式与下拉选项（全部向右偏移 2 列）。"""
    offset = 2
    worksheet.column_dimensions["A"].width = 10
    worksheet.column_dimensions["B"].width = 38

    first_row = sheet_spec.header_rows + 1
    for index, column in enumerate(sheet_spec.columns, start=1):
        letter = get_column_letter(index + offset)
        width = min(max(len(column.label) * 2 + 4, 12), 48)
        if column.key == "description_html":
            width = 48
        worksheet.column_dimensions[letter].width = width
        if _is_text_column(column):
            worksheet.column_dimensions[letter].number_format = "@"

        formula = _inline_list_formula(_template_choices(column, ctx))
        if formula:
            validation = DataValidation(
                type="list",
                formula1=formula,
                allow_blank=True,
                showErrorMessage=True,
                errorTitle="取值不在可选范围内",
                error="请从下拉列表中选择。",
            )
            validation.add(f"{letter}{first_row}:{letter}{_EXCEL_MAX_ROW}")
            worksheet.add_data_validation(validation)


def _write_error_summary_sheet(workbook, problem_results):
    """末尾追加平铺的「错误清单」汇总 Sheet，便于筛选、统计与转发排查。"""
    worksheet = workbook.create_sheet(title=ERROR_REPORT_SUMMARY_SHEET)
    headers = (
        ("工作表", 24),
        ("Excel 行号", 12),
        ("需求编号", 16),
        ("需求标题", 26),
        ("参数编号", 18),
        ("处理状态", 10),
        ("报错字段", 26),
        ("错误与说明", 48),
    )
    for col_idx, (label, width) in enumerate(headers, start=1):
        cell = _put(worksheet, 1, col_idx, label)
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        cell.alignment = _HEADER_ALIGNMENT
        worksheet.column_dimensions[get_column_letter(col_idx)].width = width

    cursor = 2
    for result in problem_results:
        if result.errors:
            details = list(result.error_details)
            if not details:
                details = [
                    {
                        "excel_row": result.row_number,
                        "ident_value": "",
                        "field": "",
                        "message": text,
                    }
                    for text in result.errors
                ]
            for item in details:
                values = (
                    result.sheet,
                    item.get("excel_row") or result.row_number,
                    result.display_id or "",
                    result.title or "",
                    item.get("ident_value") or "",
                    "异常",
                    item.get("field") or "",
                    item.get("message") or "",
                )
                for col_idx, val in enumerate(values, start=1):
                    cell = _put(worksheet, cursor, col_idx, val)
                    cell.alignment = (
                        _ORIGIN_ROW_ALIGNMENT if col_idx in (2, 6) else _BODY_ALIGNMENT
                    )
                    if col_idx in (2, 6, 8):
                        cell.font = _ERROR_TEXT_FONT
                cursor += 1
        elif result.action == "skip":
            values = (
                result.sheet,
                result.row_number,
                result.display_id or "",
                result.title or "",
                "",
                "跳过",
                "",
                result.skip_reason or "",
            )
            for col_idx, val in enumerate(values, start=1):
                cell = _put(worksheet, cursor, col_idx, val)
                cell.alignment = (
                    _ORIGIN_ROW_ALIGNMENT if col_idx in (2, 6) else _BODY_ALIGNMENT
                )
                if col_idx in (2, 6, 8):
                    cell.font = _WARN_TEXT_FONT
            cursor += 1

    worksheet.freeze_panes = worksheet.cell(row=2, column=1)


def _narrow_sheet_spec_for_report(sheet_spec, type_results):
    """按原文件实际出现的列裁剪错误报告表头，防止更新行因凭空多出空白列而在重传时清空已有数据。

    若该类型下全部为新增行，额外补出缺失的必填列，便于用户在错误报告中直接补齐后重传。
    """
    present_keys = set()
    for result in type_results:
        layout = result.layout
        if layout is not None:
            present_keys.update(col.key for col in layout.column_by_index.values())
    if not present_keys:
        return sheet_spec

    keep_keys = set(present_keys)
    # 若存在「标准库编号」报错（例如上传的旧表缺该列），把只读校验列补入报告方便修正重传
    if any(
        item.get("col_key") == SOURCE_SEQUENCE_COLUMN_KEY
        for result in type_results
        for item in result.error_details
    ):
        keep_keys.add(SOURCE_SEQUENCE_COLUMN_KEY)
    if all(result.action == "create" for result in type_results):
        if "title" not in keep_keys:
            keep_keys.add("title")
        for column in sheet_spec.columns:
            if column.kind == "field" and column.form_id is None:
                if field_attr(column.spec, "is_required", False):
                    keep_keys.add(column.key)
        for fg in sheet_spec.form_groups:
            if field_attr(fg.spec, "is_required", False):
                if not any(child.key in keep_keys for child in fg.columns):
                    for child in fg.columns:
                        keep_keys.add(child.key)

    narrowed_columns = [col for col in sheet_spec.columns if col.key in keep_keys]
    narrowed_groups = []
    for fg in sheet_spec.form_groups:
        kept_children = tuple(child for child in fg.columns if child.key in keep_keys)
        if kept_children:
            narrowed_groups.append(
                FormGroup(
                    field_id=fg.field_id,
                    label=fg.label,
                    columns=kept_children,
                    spec=fg.spec,
                )
            )
    if not narrowed_columns:
        return sheet_spec

    return SheetSpec(
        requirement_type_id=sheet_spec.requirement_type_id,
        requirement_type_name=sheet_spec.requirement_type_name,
        sheet_name=sheet_spec.sheet_name,
        columns=narrowed_columns,
        form_groups=narrowed_groups,
        is_library=sheet_spec.is_library,
        required_unsupported_labels=list(sheet_spec.required_unsupported_labels),
    )


def write_error_report_workbook(results, sheet_specs, ctx=None):
    """生成导入错误报告 .xlsx（原模板结构回写 Sheet + 汇总「错误清单」Sheet）。

    没有异常或跳过行时返回 None。
    """
    problem_results = [r for r in results if r.errors or r.action == "skip"]
    if not problem_results:
        return None

    workbook = Workbook()
    workbook.remove(workbook.active)

    specs_by_type = {spec.requirement_type_id: spec for spec in sheet_specs}
    grouped_by_type = {}
    for result in problem_results:
        grouped_by_type.setdefault(result.requirement_type_id, []).append(result)

    for type_id, type_results in grouped_by_type.items():
        sheet_spec = specs_by_type.get(type_id)
        if sheet_spec is None:
            continue
        report_spec = _narrow_sheet_spec_for_report(sheet_spec, type_results)
        worksheet = workbook.create_sheet(title=report_spec.sheet_name)
        _write_error_report_header(worksheet, report_spec)
        cursor = report_spec.header_rows + 1
        for result in type_results:
            cursor += _write_error_report_row(worksheet, report_spec, result, cursor)
        _apply_error_report_sheet_aids(worksheet, report_spec, ctx)
        worksheet.freeze_panes = worksheet.cell(
            row=report_spec.header_rows + 1, column=1
        )

    _write_error_summary_sheet(workbook, problem_results)

    buffer = BytesIO()
    workbook.save(buffer)
    buffer.seek(0)
    return buffer
