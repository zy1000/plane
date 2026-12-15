# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""项目文档正文 @成员 的站内通知：保存正文时同步写入 Notification，不依赖 Celery worker。

载荷形状遵循收件箱前端约定：
- ``entity_name = "page"``（须在 views/notification/base.py 的 NOTIFIABLE_ENTITY_NAMES 中）
- ``sender = "in_app:page:mentioned"``（含 "mentioned" 以自动进入「提及」Tab 并点亮侧栏 @ 未读角标）
- ``data.issue_activity.field = "page_mention"``（前端 notification-card/item.tsx 的渲染开关）
"""

from __future__ import annotations

from collections import Counter
import uuid
from typing import Optional

from bs4 import BeautifulSoup

from plane.app.permissions.base import resolve_project_grant
from plane.app.permissions.keys import PermissionKey
from plane.db.models import Notification, Page, ProjectPage, User, Workspace
from plane.utils.exception_logger import log_exception
from plane.utils.page_errors import PAGE_DISPLAY_NAME, PAGE_UNTITLED_NAME

ENTITY_NAME = "page"
SENDER_PAGE_MENTIONED = "in_app:page:mentioned"
FIELD_PAGE_MENTION = "page_mention"


def _parse_uuid(value) -> Optional[uuid.UUID]:
    if not value:
        return None
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value).strip())
    except (ValueError, TypeError, AttributeError):
        return None


def _extract_user_mention_occurrences(
    description_html: Optional[str],
) -> tuple[set[tuple[str, uuid.UUID]], Counter[uuid.UUID]]:
    """提取文档 HTML 中的 @成员 节点实例。

    返回 ``(keyed_mentions, idless_counts)``：
    - TipTap 每次插入 ``@成员`` 都会生成唯一节点 ``id`` 并在后续无关编辑中保持不变，
      因此按 ``(mention_id, user_id)`` 对比：
      1) 修改文档其他段落时旧节点 id 不变，绝不重复通知；
      2) 同文档再次 ``@`` 同一人，或在协同防抖窗口内删掉重新 ``@`` 同一人时，新节点 id 不同，可正常触发通知。
    - 兜底处理不带 ``id`` 属性的手工/导入 HTML：按同一 ``user_id`` 出现次数增量判定。
    """
    if not description_html or not isinstance(description_html, str) or "mention-component" not in description_html:
        return set(), Counter()
    keyed: set[tuple[str, uuid.UUID]] = set()
    idless: Counter[uuid.UUID] = Counter()
    try:
        soup = BeautifulSoup(description_html, "html.parser")
    except Exception:
        return keyed, idless

    for tag in soup.find_all("mention-component"):
        entity_name = (tag.get("entity_name") or "").strip().lower()
        if entity_name != "user_mention":
            continue
        uid = _parse_uuid(tag.get("entity_identifier"))
        if not uid:
            continue
        node_id = (tag.get("id") or "").strip()
        if node_id:
            keyed.add((node_id, uid))
        else:
            idless[uid] += 1
    return keyed, idless


def extract_user_mention_ids(description_html: Optional[str]) -> set[uuid.UUID]:
    """从文档 HTML 中提取所有 @成员（entity_name="user_mention"）的用户 UUID 集合。"""
    keyed, idless = _extract_user_mention_occurrences(description_html)
    return {uid for _, uid in keyed} | set(idless.keys())


def find_newly_mentioned_user_ids(old_html: Optional[str], new_html: Optional[str]) -> set[uuid.UUID]:
    """计算本次保存中新增被 @ 提及的用户 UUID 集合（单次保存内按用户去重）。"""
    new_keyed, new_idless = _extract_user_mention_occurrences(new_html)
    if not new_keyed and not new_idless:
        return set()
    old_keyed, old_idless = _extract_user_mention_occurrences(old_html)

    added_ids: set[uuid.UUID] = {uid for _, uid in (new_keyed - old_keyed)}
    for uid, new_count in new_idless.items():
        if new_count > old_idless.get(uid, 0):
            added_ids.add(uid)
    return added_ids


def notify_page_mentions(
    *,
    page: Page,
    project_id,
    actor: Optional[User],
    old_html: Optional[str],
    new_html: Optional[str],
    workspace_slug: Optional[str] = None,
) -> int:
    """对比文档正文保存前后的 @成员 节点，向新增被提及成员同步发送站内通知。"""
    try:
        if page is None or page.is_folder or page.archived_at is not None:
            return 0
        # 私有文档仅作者本人可见，绝不向他人发通知
        if page.access == Page.PRIVATE_ACCESS:
            return 0
        if not new_html or "mention-component" not in new_html:
            return 0

        added_ids = find_newly_mentioned_user_ids(old_html, new_html)
        if actor is not None and actor.id in added_ids:
            added_ids.discard(actor.id)
        if not added_ids:
            return 0

        resolved_project_id = _parse_uuid(project_id) or (
            ProjectPage.objects.filter(page_id=page.id).values_list("project_id", flat=True).first()
        )
        if not resolved_project_id:
            return 0

        slug = workspace_slug or Workspace.objects.filter(pk=page.workspace_id).values_list("slug", flat=True).first()
        if not slug:
            return 0

        candidates = list(User.objects.filter(id__in=added_ids, is_active=True, is_bot=False))
        receivers: list[uuid.UUID] = []
        for candidate in candidates:
            grant = resolve_project_grant(candidate, slug, str(resolved_project_id))
            if grant.is_member and (grant.passthrough or PermissionKey.PROJECT_PAGE_VIEW.value in grant.keys):
                receivers.append(candidate.id)

        if not receivers:
            return 0

        page_title = (page.name or "").strip() or PAGE_UNTITLED_NAME
        actor_name = ""
        if actor is not None:
            actor_name = (
                actor.display_name
                or f"{actor.first_name or ''} {actor.last_name or ''}".strip()
                or actor.email
                or "项目成员"
            )

        payload = {
            "page": {
                "id": str(page.id),
                "project_id": str(resolved_project_id),
                "name": page_title,
            },
            "issue_activity": {
                "id": str(page.id),
                "verb": "created",
                "field": FIELD_PAGE_MENTION,
                "actor": str(actor.id) if actor else "",
                "new_value": page_title,
                "old_value": "",
                "issue_comment": "",
                "old_identifier": None,
                "new_identifier": None,
            },
        }
        title = (
            f"{actor_name} 在{PAGE_DISPLAY_NAME}「{page_title}」中提及了你"
            if actor_name
            else f"在{PAGE_DISPLAY_NAME}「{page_title}」中提及了你"
        )

        Notification.objects.bulk_create(
            [
                Notification(
                    workspace_id=page.workspace_id,
                    project_id=resolved_project_id,
                    sender=SENDER_PAGE_MENTIONED,
                    triggered_by=actor,
                    receiver_id=receiver_id,
                    entity_identifier=page.id,
                    entity_name=ENTITY_NAME,
                    title=title,
                    data=payload,
                )
                for receiver_id in receivers
            ],
            batch_size=100,
            ignore_conflicts=True,
        )
        return len(receivers)
    except Exception as exc:
        log_exception(exc)
        return 0
