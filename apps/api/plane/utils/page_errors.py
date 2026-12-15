"""项目笔记（Page）领域错误码与单点展示名常量。

所有 API 错误返回统一携带 ``{"error": ..., "code": "PAGE_*"}``，前端据此通过
``@plane/i18n`` 的 ``project_page.errors.<code>`` 翻译展示；后端不再在各视图散写中文文案。
"""

from rest_framework import status
from rest_framework.response import Response

# 后端极少数落库/结构性默认展示名（权限注册表、文件库分类、入库通知、副本默认名）的单点来源
PAGE_DISPLAY_NAME = "笔记"
PAGE_UNTITLED_NAME = f"无标题{PAGE_DISPLAY_NAME}"
PAGE_PUBLIC_SECTION_NAME = f"公开{PAGE_DISPLAY_NAME}"
PAGE_PRIVATE_SECTION_NAME = f"私有{PAGE_DISPLAY_NAME}"


class PageErrorCode:
    NOT_FOUND = "PAGE_NOT_FOUND"
    NOT_FOUND_OR_FORBIDDEN = "PAGE_NOT_FOUND_OR_FORBIDDEN"
    FEATURE_DISABLED = "PAGE_FEATURE_DISABLED"
    ARCHIVED = "PAGE_ARCHIVED"
    LOCKED = "PAGE_LOCKED"
    LOCKED_MOVE_FORBIDDEN = "PAGE_LOCKED_MOVE_FORBIDDEN"
    ARCHIVED_LOCK_FORBIDDEN = "PAGE_ARCHIVED_LOCK_FORBIDDEN"
    LOCKED_ACCESS_FORBIDDEN = "PAGE_LOCKED_ACCESS_FORBIDDEN"
    DESCENDANT_LOCKED_ACCESS = "PAGE_DESCENDANT_LOCKED_ACCESS"
    PRIVATE_OWNER_ONLY = "PAGE_PRIVATE_OWNER_ONLY"
    SUBTREE_OTHER_OWNER = "PAGE_SUBTREE_OTHER_OWNER"
    LOCKED_ARCHIVE_FORBIDDEN = "PAGE_LOCKED_ARCHIVE_FORBIDDEN"
    DESCENDANT_LOCKED_ARCHIVE = "PAGE_DESCENDANT_LOCKED_ARCHIVE"
    LOCKED_DELETE_FORBIDDEN = "PAGE_LOCKED_DELETE_FORBIDDEN"
    FAVORITE_INVALID = "PAGE_FAVORITE_INVALID"
    FAVORITE_MISSING_IDS = "PAGE_FAVORITE_MISSING_IDS"
    FAVORITE_FORBIDDEN = "PAGE_FAVORITE_FORBIDDEN"
    FAVORITE_NOT_FOUND_OR_FORBIDDEN = "PAGE_FAVORITE_NOT_FOUND_OR_FORBIDDEN"
    DUPLICATE_PRIVATE_FORBIDDEN = "PAGE_DUPLICATE_PRIVATE_FORBIDDEN"
    ACCESS_ISOLATION = "PAGE_ACCESS_ISOLATION"
    FOLDER_UNDER_NOTE_FORBIDDEN = "PAGE_FOLDER_UNDER_NOTE_FORBIDDEN"
    VERSION_LOCKED = "PAGE_VERSION_LOCKED"
    VERSION_ARCHIVED = "PAGE_VERSION_ARCHIVED"
    VERSION_EDIT_LOCKED = "PAGE_VERSION_EDIT_LOCKED"
    VERSION_PRIVATE_FORBIDDEN = "PAGE_VERSION_PRIVATE_FORBIDDEN"
    RELATION_ARCHIVED = "PAGE_RELATION_ARCHIVED"
    RELATION_LOCKED = "PAGE_RELATION_LOCKED"
    RELATION_VIEW_FORBIDDEN = "PAGE_RELATION_VIEW_FORBIDDEN"
    RELATION_NO_VALID_PAGES = "PAGE_RELATION_NO_VALID_PAGES"
    RELATION_PRIVATE_FORBIDDEN = "PAGE_RELATION_PRIVATE_FORBIDDEN"
    RELATION_INLINE_REF = "PAGE_RELATION_INLINE_REF"
    RELATION_ISSUE_ARCHIVED = "PAGE_RELATION_ISSUE_ARCHIVED"
    RELATION_REQUIREMENT_CLOSED = "PAGE_RELATION_REQUIREMENT_CLOSED"
    RELATION_CUSTOMER_REQUIREMENT_CLOSED = "PAGE_RELATION_CUSTOMER_REQUIREMENT_CLOSED"
    RELATION_CYCLE_ARCHIVED = "PAGE_RELATION_CYCLE_ARCHIVED"
    RELATION_RELEASE_ARCHIVED = "PAGE_RELATION_RELEASE_ARCHIVED"
    ASSET_PREVIEW_FORBIDDEN = "PAGE_ASSET_PREVIEW_FORBIDDEN"
    ASSET_PREVIEW_PRIVATE_FORBIDDEN = "PAGE_ASSET_PREVIEW_PRIVATE_FORBIDDEN"
    ASSET_PROJECT_REQUIRED = "PAGE_ASSET_PROJECT_REQUIRED"
    ASSET_UPLOAD_FORBIDDEN = "PAGE_ASSET_UPLOAD_FORBIDDEN"
    ASSET_UPLOAD_FILE_FORBIDDEN = "PAGE_ASSET_UPLOAD_FILE_FORBIDDEN"
    ASSET_TARGET_UNWRITABLE = "PAGE_ASSET_TARGET_UNWRITABLE"
    ASSET_TARGET_ATTACHMENT_UNWRITABLE = "PAGE_ASSET_TARGET_ATTACHMENT_UNWRITABLE"
    ASSET_UPDATE_FORBIDDEN = "PAGE_ASSET_UPDATE_FORBIDDEN"
    ASSET_DELETE_FORBIDDEN = "PAGE_ASSET_DELETE_FORBIDDEN"
    ASSET_VIEW_FORBIDDEN = "PAGE_ASSET_VIEW_FORBIDDEN"
    ASSET_BIND_FORBIDDEN = "PAGE_ASSET_BIND_FORBIDDEN"


PAGE_ERROR_DEFAULT_MESSAGES: dict[str, str] = {
    PageErrorCode.NOT_FOUND: "Page not found.",
    PageErrorCode.NOT_FOUND_OR_FORBIDDEN: "Page not found or access denied.",
    PageErrorCode.FEATURE_DISABLED: "Pages feature is not enabled for this project.",
    PageErrorCode.ARCHIVED: "Archived page cannot be edited.",
    PageErrorCode.LOCKED: "Page is locked.",
    PageErrorCode.LOCKED_MOVE_FORBIDDEN: "Locked page cannot be moved.",
    PageErrorCode.ARCHIVED_LOCK_FORBIDDEN: "Archived page cannot be locked.",
    PageErrorCode.LOCKED_ACCESS_FORBIDDEN: "Locked page cannot change visibility.",
    PageErrorCode.DESCENDANT_LOCKED_ACCESS: "Sub-pages contain locked items.",
    PageErrorCode.PRIVATE_OWNER_ONLY: "Only the creator can make this page private.",
    PageErrorCode.SUBTREE_OTHER_OWNER: "Subtree contains pages created by other members.",
    PageErrorCode.LOCKED_ARCHIVE_FORBIDDEN: "Unlock the page before archiving.",
    PageErrorCode.DESCENDANT_LOCKED_ARCHIVE: "Sub-pages contain locked items.",
    PageErrorCode.LOCKED_DELETE_FORBIDDEN: "Locked page cannot be permanently deleted.",
    PageErrorCode.FAVORITE_INVALID: "Page not found or cannot be favorited.",
    PageErrorCode.FAVORITE_MISSING_IDS: "Missing page or project identifier.",
    PageErrorCode.FAVORITE_FORBIDDEN: "No permission to favorite this page.",
    PageErrorCode.FAVORITE_NOT_FOUND_OR_FORBIDDEN: "Page not found or cannot be favorited.",
    PageErrorCode.DUPLICATE_PRIVATE_FORBIDDEN: "Cannot duplicate another member's private page.",
    PageErrorCode.ACCESS_ISOLATION: "Public and private sections are isolated.",
    PageErrorCode.FOLDER_UNDER_NOTE_FORBIDDEN: "Folders cannot be nested under a page.",
    PageErrorCode.VERSION_LOCKED: "Page is locked for version operations.",
    PageErrorCode.VERSION_ARCHIVED: "Archived page cannot perform version operations.",
    PageErrorCode.VERSION_EDIT_LOCKED: "Page is locked for editing version info.",
    PageErrorCode.VERSION_PRIVATE_FORBIDDEN: "No permission to operate on another member's private page.",
    PageErrorCode.RELATION_ARCHIVED: "Cannot modify links on an archived page.",
    PageErrorCode.RELATION_LOCKED: "Cannot modify links on a locked page.",
    PageErrorCode.RELATION_VIEW_FORBIDDEN: "Pages feature is disabled or view permission missing.",
    PageErrorCode.RELATION_NO_VALID_PAGES: "No valid pages found to link.",
    PageErrorCode.RELATION_PRIVATE_FORBIDDEN: "No permission to modify links on this page.",
    PageErrorCode.RELATION_INLINE_REF: "Inline references must be removed from page content.",
    PageErrorCode.RELATION_ISSUE_ARCHIVED: "Cannot modify linked pages on an archived work item.",
    PageErrorCode.RELATION_REQUIREMENT_CLOSED: "Cannot modify linked pages on a closed requirement.",
    PageErrorCode.RELATION_CUSTOMER_REQUIREMENT_CLOSED: "Cannot modify linked pages on a closed customer requirement.",
    PageErrorCode.RELATION_CYCLE_ARCHIVED: "Cannot modify linked pages on an archived cycle.",
    PageErrorCode.RELATION_RELEASE_ARCHIVED: "Cannot modify linked pages on an archived release.",
    PageErrorCode.ASSET_PREVIEW_FORBIDDEN: "No permission to preview this page attachment.",
    PageErrorCode.ASSET_PREVIEW_PRIVATE_FORBIDDEN: "No permission to preview private page attachment.",
    PageErrorCode.ASSET_PROJECT_REQUIRED: "Project is required for page asset upload.",
    PageErrorCode.ASSET_UPLOAD_FORBIDDEN: "No permission to upload page assets.",
    PageErrorCode.ASSET_UPLOAD_FILE_FORBIDDEN: "No permission to upload page attachments.",
    PageErrorCode.ASSET_TARGET_UNWRITABLE: "Target page does not exist or is not writable.",
    PageErrorCode.ASSET_TARGET_ATTACHMENT_UNWRITABLE: "Target page does not accept attachments.",
    PageErrorCode.ASSET_UPDATE_FORBIDDEN: "No permission to update this page attachment.",
    PageErrorCode.ASSET_DELETE_FORBIDDEN: "No permission to delete this page attachment.",
    PageErrorCode.ASSET_VIEW_FORBIDDEN: "No permission to view this page asset.",
    PageErrorCode.ASSET_BIND_FORBIDDEN: "No permission to bind page assets.",
}


def page_error_payload(code_or_message: str) -> dict[str, str]:
    """将领域错误码（PAGE_*）包装成 ``{"error": ..., "code": ...}``；非错误码原样作为 error 返回。"""
    if code_or_message in PAGE_ERROR_DEFAULT_MESSAGES:
        return {
            "error": PAGE_ERROR_DEFAULT_MESSAGES[code_or_message],
            "code": code_or_message,
        }
    return {"error": code_or_message}


def page_error_response(
    code_or_message: str,
    http_status: int = status.HTTP_400_BAD_REQUEST,
) -> Response:
    return Response(page_error_payload(code_or_message), status=http_status)
