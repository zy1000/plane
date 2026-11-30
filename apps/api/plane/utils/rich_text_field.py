# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""工作项富文本自定义字段（``field_type == "rich_text"``）与类型描述模板共用的 HTML 处理。

值是一段 HTML：入库前统一走 ``validate_html_content`` 消毒；编辑器吐出来的空内容
（``""`` / ``"<p></p>"``）一律当空值存 ``None``，否则一个只点过没写字的编辑框会被当成
「已填写」，必填校验和默认值回填都会错。
"""

import re
from typing import Any, Optional, Tuple

from django.core.exceptions import ValidationError

from plane.utils.content_validator import validate_html_content
from plane.utils.html_processor import strip_tags, strip_tags_preserving_blocks

FIELD_TYPE_RICH_TEXT = "rich_text"

# 没有文字也算有内容的标签：表格、分割线、图片、提及（与前端 rich-text-field.tsx / template-editor.tsx 的判空一致）
_NON_TEXT_CONTENT_RE = re.compile(r"<\s*(?:table|hr|img|image-component|mention-component)\b", re.IGNORECASE)


def is_blank_rich_text(value: Any) -> bool:
    if value is None:
        return True
    if not isinstance(value, str):
        return False
    if _NON_TEXT_CONTENT_RE.search(value):
        return False
    return not strip_tags(value).replace("\xa0", " ").strip()


def clean_rich_text(value: Any) -> Tuple[Optional[str], Optional[str]]:
    """消毒并判空，返回 ``(clean_html | None, error_message)``。"""

    if value is None:
        return None, None
    if not isinstance(value, str):
        return None, "富文本内容格式不合法"
    is_valid, error_message, clean_html = validate_html_content(value)
    if not is_valid:
        return None, error_message or "富文本内容不合法"
    clean_html = clean_html if clean_html is not None else value
    if is_blank_rich_text(clean_html):
        return None, None
    return clean_html, None


def rich_text_to_plain(value: Any) -> str:
    """给活动日志、导出、检索用的纯文本：块级边界换行，单元格用 ` | ` 隔开。"""

    if not isinstance(value, str):
        return ""
    return strip_tags_preserving_blocks(value)


def normalize_rich_text_config(field) -> None:
    """规整富文本字段定义：默认值消毒、判空，就地写回 field；不合法抛 ValidationError。"""

    if field.field_type != FIELD_TYPE_RICH_TEXT:
        return
    clean_html, error = clean_rich_text(field.default_value)
    if error:
        raise ValidationError(error)
    field.default_value = clean_html
    # 富文本没有选项 / 取值范围
    field.options = {}
    field.validation = {}
