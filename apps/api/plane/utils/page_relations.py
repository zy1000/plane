# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from __future__ import annotations

import logging
import uuid
from collections import defaultdict
from typing import Iterable, Optional

from bs4 import BeautifulSoup
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from plane.app.permissions.base import (
    issue_type_permission_info,
    resolve_project_grant,
)
from plane.app.permissions.keys import PermissionKey
from plane.db.models import (
    CustomerRequirement,
    Cycle,
    Issue,
    Page,
    PageEntityRelation,
    ProjectPage,
    Release,
    Requirement,
    RequirementProject,
)
from plane.db.models.release import ReleaseStatus
from plane.utils.page_errors import (
    PAGE_PRIVATE_SECTION_NAME,
    PAGE_PUBLIC_SECTION_NAME,
    PAGE_UNTITLED_NAME,
    PageErrorCode,
)
from plane.utils.page_tree import is_project_id_page_enabled
from plane.utils.requirement_scope import converted_display_id, origin_identifier_map

logger = logging.getLogger("plane.api")

SUPPORTED_ENTITY_TYPES = frozenset(
    {
        PageEntityRelation.EntityType.ISSUE.value,
        PageEntityRelation.EntityType.REQUIREMENT.value,
        PageEntityRelation.EntityType.CUSTOMER_REQUIREMENT.value,
        PageEntityRelation.EntityType.CYCLE.value,
        PageEntityRelation.EntityType.RELEASE.value,
    }
)

_MENTION_TYPE_ALIASES = {
    "issue": PageEntityRelation.EntityType.ISSUE.value,
    "issue_mention": PageEntityRelation.EntityType.ISSUE.value,
    "requirement": PageEntityRelation.EntityType.REQUIREMENT.value,
    "customer_requirement": PageEntityRelation.EntityType.CUSTOMER_REQUIREMENT.value,
    "cycle": PageEntityRelation.EntityType.CYCLE.value,
    "release": PageEntityRelation.EntityType.RELEASE.value,
}

_REQ_STATUS_LABELS = {
    "not_started": "未开始",
    "projected": "已立项",
    "in_progress": "进行中",
    "released": "已发布",
    "closed": "已关闭",
}

_CR_STATUS_LABELS = {
    "not_started": "未开始",
    "initiated": "已立项",
    "in_progress": "进行中",
    "closed": "已关闭",
}

_CYCLE_STATUS_LABELS = dict(Cycle.Status.choices)
_RELEASE_STATUS_LABELS = dict(ReleaseStatus.choices)


def _parse_uuid(value) -> Optional[uuid.UUID]:
    if not value:
        return None
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value).strip())
    except (ValueError, TypeError, AttributeError):
        return None


def _format_user_name(user) -> str:
    if not user:
        return ""
    if getattr(user, "display_name", None):
        return str(user.display_name)
    full = f"{getattr(user, 'first_name', '') or ''} {getattr(user, 'last_name', '') or ''}".strip()
    return full or getattr(user, "email", "") or ""


def _resolve_page_project_id(page: Page, project_id=None) -> Optional[uuid.UUID]:
    parsed = _parse_uuid(project_id)
    if parsed:
        return parsed
    pid = (
        ProjectPage.objects.filter(page_id=page.id)
        .values_list("project_id", flat=True)
        .first()
    )
    return pid


# ---------------------------------------------------------------------------
# 正文解析与同步对账
# ---------------------------------------------------------------------------


def extract_inline_entity_refs(description_html: Optional[str]) -> set[tuple[str, uuid.UUID]]:
    """从文档 HTML 中提取所有受支持的 @ 行内提及与 / 块级卡片引用。"""
    if not description_html or not isinstance(description_html, str):
        return set()

    if "mention-component" not in description_html and "issue-embed-component" not in description_html:
        return set()

    refs: set[tuple[str, uuid.UUID]] = set()
    try:
        soup = BeautifulSoup(description_html, "html.parser")
    except Exception:
        return refs

    for tag in soup.find_all("mention-component"):
        raw_type = (tag.get("entity_name") or "").strip().lower()
        entity_type = _MENTION_TYPE_ALIASES.get(raw_type)
        if not entity_type:
            continue
        entity_id = _parse_uuid(tag.get("entity_identifier"))
        if entity_id:
            refs.add((entity_type, entity_id))

    for tag in soup.find_all("issue-embed-component"):
        raw_type = (tag.get("entity_name") or "issue").strip().lower()
        entity_type = _MENTION_TYPE_ALIASES.get(raw_type)
        if not entity_type:
            continue
        entity_id = _parse_uuid(tag.get("entity_identifier"))
        if entity_id:
            refs.add((entity_type, entity_id))

    return refs


def validate_project_entities(
    project_id: uuid.UUID,
    refs: Iterable[tuple[str, uuid.UUID]],
) -> set[tuple[str, uuid.UUID]]:
    """按类型批量核验目标 UUID 真实存在于当前项目且未软删。"""
    grouped: dict[str, set[uuid.UUID]] = defaultdict(set)
    for entity_type, entity_id in refs:
        if entity_type in SUPPORTED_ENTITY_TYPES and entity_id:
            grouped[entity_type].add(entity_id)

    valid: set[tuple[str, uuid.UUID]] = set()

    if grouped["issue"]:
        existing = Issue.objects.filter(
            project_id=project_id,
            id__in=grouped["issue"],
        ).values_list("id", flat=True)
        valid.update(("issue", eid) for eid in existing)

    if grouped["requirement"]:
        existing = RequirementProject.objects.filter(
            project_id=project_id,
            requirement_id__in=grouped["requirement"],
            requirement__deleted_at__isnull=True,
        ).values_list("requirement_id", flat=True)
        valid.update(("requirement", eid) for eid in existing)

    if grouped["customer_requirement"]:
        existing = Requirement.objects.filter(
            project_id=project_id,
            id__in=grouped["customer_requirement"],
        ).values_list("id", flat=True)
        valid.update(("customer_requirement", eid) for eid in existing)

    if grouped["cycle"]:
        existing = Cycle.objects.filter(
            project_id=project_id,
            id__in=grouped["cycle"],
        ).values_list("id", flat=True)
        valid.update(("cycle", eid) for eid in existing)

    if grouped["release"]:
        existing = Release.objects.filter(
            project_id=project_id,
            id__in=grouped["release"],
        ).values_list("id", flat=True)
        valid.update(("release", eid) for eid in existing)

    return valid


def sync_page_entity_relations(
    page: Page,
    project_id=None,
    actor_id=None,
) -> None:
    """将文档正文中的实体引用与 PageEntityRelation 同步全量对账。

    - 仅更新 has_inline_ref 标志，绝不误删已有 is_manual=True 的手动关联；
    - 当 has_inline_ref=False 且 is_manual=False 时同步软删该关联行。
    """
    resolved_project_id = _resolve_page_project_id(page, project_id)
    if not resolved_project_id:
        return

    raw_refs = set() if page.is_folder else extract_inline_entity_refs(page.description_html)
    valid_refs = validate_project_entities(resolved_project_id, raw_refs) if raw_refs else set()

    now = timezone.now()
    with transaction.atomic():
        existing_rows = list(
            PageEntityRelation.objects.filter(
                project_id=resolved_project_id,
                page_id=page.id,
            )
        )
        existing_map = {(row.entity_type, row.entity_id): row for row in existing_rows}

        to_create = []
        to_enable_inline_ids = []
        to_disable_inline_ids = []
        to_soft_delete_ids = []

        for key in valid_refs:
            row = existing_map.get(key)
            if row is None:
                entity_type, entity_id = key
                to_create.append(
                    PageEntityRelation(
                        workspace_id=page.workspace_id,
                        project_id=resolved_project_id,
                        page_id=page.id,
                        entity_type=entity_type,
                        entity_id=entity_id,
                        is_manual=False,
                        has_inline_ref=True,
                        created_by_id=actor_id or page.updated_by_id or page.owned_by_id,
                        updated_by_id=actor_id or page.updated_by_id or page.owned_by_id,
                    )
                )
            elif not row.has_inline_ref:
                to_enable_inline_ids.append(row.id)

        for key, row in existing_map.items():
            if key not in valid_refs and row.has_inline_ref:
                if row.is_manual:
                    to_disable_inline_ids.append(row.id)
                else:
                    to_soft_delete_ids.append(row.id)

        if to_create:
            PageEntityRelation.objects.bulk_create(to_create, ignore_conflicts=True)
        if to_enable_inline_ids:
            PageEntityRelation.objects.filter(id__in=to_enable_inline_ids).update(
                has_inline_ref=True,
                updated_at=now,
            )
        if to_disable_inline_ids:
            PageEntityRelation.objects.filter(id__in=to_disable_inline_ids).update(
                has_inline_ref=False,
                updated_at=now,
            )
        if to_soft_delete_ids:
            PageEntityRelation.objects.filter(id__in=to_soft_delete_ids).delete()


# ---------------------------------------------------------------------------
# 手动关联 / 解除关联
# ---------------------------------------------------------------------------


def add_manual_relations_for_page(
    *,
    page: Page,
    project_id: uuid.UUID,
    entity_type: str,
    entity_ids: Iterable[uuid.UUID],
    actor_id,
) -> int:
    """在文档侧批量手动关联目标实体（幂等；已存在正文引用行时置 is_manual=True）。"""
    refs = [(entity_type, eid) for eid in entity_ids if eid]
    valid_refs = validate_project_entities(project_id, refs)
    if not valid_refs:
        return 0

    valid_ids = [eid for _, eid in valid_refs]
    now = timezone.now()
    with transaction.atomic():
        existing = {
            row.entity_id: row
            for row in PageEntityRelation.objects.filter(
                project_id=project_id,
                page_id=page.id,
                entity_type=entity_type,
                entity_id__in=valid_ids,
            )
        }
        to_create = []
        to_update_ids = []
        for eid in valid_ids:
            row = existing.get(eid)
            if row is None:
                to_create.append(
                    PageEntityRelation(
                        workspace_id=page.workspace_id,
                        project_id=project_id,
                        page_id=page.id,
                        entity_type=entity_type,
                        entity_id=eid,
                        is_manual=True,
                        has_inline_ref=False,
                        created_by_id=actor_id,
                        updated_by_id=actor_id,
                    )
                )
            elif not row.is_manual:
                to_update_ids.append(row.id)

        if to_create:
            PageEntityRelation.objects.bulk_create(to_create, ignore_conflicts=True)
        if to_update_ids:
            PageEntityRelation.objects.filter(id__in=to_update_ids).update(
                is_manual=True,
                updated_by_id=actor_id,
                updated_at=now,
            )
    return len(valid_ids)


def add_manual_pages_for_entity(
    *,
    workspace_id: uuid.UUID,
    project_id: uuid.UUID,
    entity_type: str,
    entity_id: uuid.UUID,
    pages: Iterable[Page],
    actor_id,
) -> int:
    """在研发实体侧批量手动关联文档（幂等）。"""
    page_list = [p for p in pages if p and not p.is_folder and p.archived_at is None]
    if not page_list:
        return 0
    page_ids = [p.id for p in page_list]
    now = timezone.now()
    with transaction.atomic():
        existing = {
            row.page_id: row
            for row in PageEntityRelation.objects.filter(
                project_id=project_id,
                page_id__in=page_ids,
                entity_type=entity_type,
                entity_id=entity_id,
            )
        }
        to_create = []
        to_update_ids = []
        for page in page_list:
            row = existing.get(page.id)
            if row is None:
                to_create.append(
                    PageEntityRelation(
                        workspace_id=workspace_id,
                        project_id=project_id,
                        page_id=page.id,
                        entity_type=entity_type,
                        entity_id=entity_id,
                        is_manual=True,
                        has_inline_ref=False,
                        created_by_id=actor_id,
                        updated_by_id=actor_id,
                    )
                )
            elif not row.is_manual:
                to_update_ids.append(row.id)

        if to_create:
            PageEntityRelation.objects.bulk_create(to_create, ignore_conflicts=True)
        if to_update_ids:
            PageEntityRelation.objects.filter(id__in=to_update_ids).update(
                is_manual=True,
                updated_by_id=actor_id,
                updated_at=now,
            )
    return len(page_list)


def remove_manual_relation(
    *,
    project_id: uuid.UUID,
    page_id: uuid.UUID,
    entity_type: str,
    entity_id: uuid.UUID,
    actor_id=None,
) -> tuple[bool, Optional[str]]:
    """解除手动关联。若当前存在正文引用，返回错误提示（正文引用需在文档正文中移除）。"""
    row = PageEntityRelation.objects.filter(
        project_id=project_id,
        page_id=page_id,
        entity_type=entity_type,
        entity_id=entity_id,
    ).first()
    if row is None:
        return False, "关联记录不存在"

    if row.has_inline_ref:
        # 若此前也手动挂过，顺便清掉 is_manual，同时提示正文引用需在正文中删除
        if row.is_manual:
            PageEntityRelation.objects.filter(id=row.id).update(
                is_manual=False,
                updated_by_id=actor_id,
                updated_at=timezone.now(),
            )
        return False, PageErrorCode.RELATION_INLINE_REF

    PageEntityRelation.objects.filter(id=row.id).delete()
    return True, None


# ---------------------------------------------------------------------------
# 同步清理钩子（删实体 / 移出项目 / 删文档）
# ---------------------------------------------------------------------------


def soft_delete_page_entity_relations_for_page(page_id) -> None:
    if not page_id:
        return
    PageEntityRelation.objects.filter(page_id=page_id).delete()


def soft_delete_page_entity_relations_for_entities(
    entity_type: str,
    entity_ids: Iterable,
    project_id=None,
    project_ids: Optional[Iterable] = None,
) -> None:
    ids = [eid for eid in entity_ids if eid]
    if not ids:
        return
    qs = PageEntityRelation.objects.filter(entity_type=entity_type, entity_id__in=ids)
    if project_id:
        qs = qs.filter(project_id=project_id)
    elif project_ids is not None:
        pids = [pid for pid in project_ids if pid]
        if not pids:
            return
        qs = qs.filter(project_id__in=pids)
    qs.delete()


# ---------------------------------------------------------------------------
# 元数据批量加载与序列化
# ---------------------------------------------------------------------------


def can_view_project_issue(user, slug: str, project_id: str, issue_type_id=None, grant=None) -> bool:
    """按工作项类型（工作项 vs 缺陷）校验查看权限。"""
    grant = grant or resolve_project_grant(user, slug, str(project_id))
    if not grant.is_member:
        return False
    if grant.passthrough:
        return True
    module, type_ids = issue_type_permission_info(user, str(issue_type_id) if issue_type_id else None)
    return grant.allows(f"{module}.view", type_ids)


def _user_can_view_entity_type(user, slug: str, project_id: str, entity_type: str, grant=None) -> bool:
    grant = grant or resolve_project_grant(user, slug, project_id)
    if not grant.is_member:
        return False
    if grant.passthrough:
        return True
    if entity_type == "issue":
        return (
            PermissionKey.PROJECT_ISSUE_VIEW.value in grant.keys
            or PermissionKey.PROJECT_DEFECT_VIEW.value in grant.keys
        )
    if entity_type == "requirement":
        return PermissionKey.PROJECT_REQUIREMENT_VIEW.value in grant.keys
    if entity_type == "customer_requirement":
        return PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW.value in grant.keys
    if entity_type == "cycle":
        return PermissionKey.PROJECT_CYCLE_VIEW.value in grant.keys
    if entity_type == "release":
        return PermissionKey.PROJECT_RELEASE_VIEW.value in grant.keys
    return False


def _load_entities_meta_map(
    *,
    project_id: uuid.UUID,
    user,
    slug: str,
    grouped_ids: dict[str, set[uuid.UUID]],
) -> dict[tuple[str, str], dict]:
    """批量加载 4 类实体的实时摘要，按用户模块权限过滤，零 N+1 查询。"""
    grant = resolve_project_grant(user, slug, str(project_id))
    meta: dict[tuple[str, str], dict] = {}
    if not grant.is_member:
        return meta

    # 1. 工作项（含缺陷权限按类型细分校验）
    issue_ids = grouped_ids.get("issue") or set()
    if issue_ids and _user_can_view_entity_type(user, slug, str(project_id), "issue", grant):
        issues = (
            Issue.objects.filter(project_id=project_id, id__in=issue_ids)
            .select_related("project", "state", "type")
            .prefetch_related("assignees")
        )
        for issue in issues:
            if not can_view_project_issue(
                user=user,
                slug=slug,
                project_id=str(project_id),
                issue_type_id=issue.type_id,
                grant=grant,
            ):
                continue
            assignees = list(issue.assignees.all())
            first_assignee = assignees[0] if assignees else None
            code = f"{issue.project.identifier}-{issue.sequence_id}" if issue.project else str(issue.sequence_id)
            meta[("issue", str(issue.id))] = {
                "entity_type": "issue",
                "entity_id": str(issue.id),
                "code": code,
                "title": issue.name or "",
                "status_label": issue.state.name if issue.state else "",
                "status_color": issue.state.color if issue.state else "#64748b",
                "status_group": issue.state.group if issue.state else "",
                "type_name": issue.type.name if issue.type else "工作项",
                "assignee_name": _format_user_name(first_assignee),
                "assignee_ids": [str(a.id) for a in assignees],
                "project_id": str(issue.project_id),
                "product_id": None,
                "is_archived": issue.archived_at is not None,
            }

    # 2. 研发需求（本项目已关联的产品需求）
    req_ids = grouped_ids.get("requirement") or set()
    if req_ids and _user_can_view_entity_type(user, slug, str(project_id), "requirement", grant):
        linked_ids = set(
            RequirementProject.objects.filter(
                project_id=project_id,
                requirement_id__in=req_ids,
            ).values_list("requirement_id", flat=True)
        )
        if linked_ids:
            reqs = list(
                Requirement.objects.filter(id__in=linked_ids)
                .select_related("product", "assignee", "requirement_type")
            )
            origin_ids = origin_identifier_map(reqs)
            for req in reqs:
                conv = converted_display_id(req, origin_ids)
                if conv:
                    code = conv
                elif req.product_id and req.product:
                    code = f"{req.product.identifier}-{req.sequence_id}"
                else:
                    code = req.code or str(req.sequence_id)
                meta[("requirement", str(req.id))] = {
                    "entity_type": "requirement",
                    "entity_id": str(req.id),
                    "code": code,
                    "title": req.title or "",
                    "status_label": _REQ_STATUS_LABELS.get(req.status, req.status or ""),
                    "status_color": "",
                    "status_group": req.status or "",
                    "type_name": req.requirement_type.name if req.requirement_type else "研发需求",
                    "assignee_name": _format_user_name(req.assignee),
                    "assignee_ids": [str(req.assignee_id)] if req.assignee_id else [],
                    "project_id": str(project_id),
                    "product_id": str(req.product_id) if req.product_id else None,
                    "is_archived": False,
                }

    # 3. 客户需求（已统一落于 Requirement.project）
    cr_ids = grouped_ids.get("customer_requirement") or set()
    if cr_ids and _user_can_view_entity_type(user, slug, str(project_id), "customer_requirement", grant):
        from plane.utils.requirement import requirement_display_id

        crs = Requirement.objects.filter(
            project_id=project_id,
            id__in=cr_ids,
        ).select_related("project", "assignee", "requirement_type")
        for cr in crs:
            meta[("customer_requirement", str(cr.id))] = {
                "entity_type": "customer_requirement",
                "entity_id": str(cr.id),
                "code": requirement_display_id(cr) or "",
                "title": cr.title or "",
                "status_label": _REQ_STATUS_LABELS.get(cr.status, _CR_STATUS_LABELS.get(cr.status, cr.status or "")),
                "status_color": "",
                "status_group": cr.status or "",
                "type_name": cr.requirement_type.name if cr.requirement_type else "客户需求",
                "assignee_name": _format_user_name(cr.assignee),
                "assignee_ids": [str(cr.assignee_id)] if cr.assignee_id else [],
                "project_id": str(cr.project_id),
                "product_id": None,
                "is_archived": False,
            }

    # 4. 迭代
    cycle_ids = grouped_ids.get("cycle") or set()
    if cycle_ids and _user_can_view_entity_type(user, slug, str(project_id), "cycle", grant):
        cycles = Cycle.objects.filter(
            project_id=project_id,
            id__in=cycle_ids,
        ).select_related("owned_by")
        for cycle in cycles:
            status_val = cycle.status or Cycle.Status.NOT_STARTED
            meta[("cycle", str(cycle.id))] = {
                "entity_type": "cycle",
                "entity_id": str(cycle.id),
                "code": "",
                "title": cycle.name or "",
                "status_label": _CYCLE_STATUS_LABELS.get(status_val, status_val),
                "status_color": "",
                "status_group": status_val,
                "type_name": "迭代",
                "assignee_name": _format_user_name(cycle.owned_by),
                "assignee_ids": [str(cycle.owned_by_id)] if cycle.owned_by_id else [],
                "project_id": str(cycle.project_id),
                "product_id": None,
                "is_archived": cycle.archived_at is not None,
            }

    # 5. 发布
    release_ids = grouped_ids.get("release") or set()
    if release_ids and _user_can_view_entity_type(user, slug, str(project_id), "release", grant):
        releases = Release.objects.filter(
            project_id=project_id,
            id__in=release_ids,
        ).select_related("lead")
        for release in releases:
            status_val = release.status or ReleaseStatus.NOT_STARTED
            meta[("release", str(release.id))] = {
                "entity_type": "release",
                "entity_id": str(release.id),
                "code": "",
                "title": release.name or "",
                "status_label": _RELEASE_STATUS_LABELS.get(status_val, status_val),
                "status_color": "",
                "status_group": status_val,
                "type_name": "发布",
                "assignee_name": _format_user_name(release.lead),
                "assignee_ids": [str(release.lead_id)] if release.lead_id else [],
                "project_id": str(release.project_id),
                "product_id": str(release.product_id) if release.product_id else None,
                "is_archived": release.archived_at is not None,
            }

    return meta


def serialize_page_relations_for_page(
    *,
    page: Page,
    project_id: uuid.UUID,
    user,
    slug: str,
) -> dict:
    """返回文档侧关联研发项完整分组数据（供右侧抽屉与编辑器元数据上下文复用）。"""
    rows = list(
        PageEntityRelation.objects.filter(
            project_id=project_id,
            page_id=page.id,
        ).order_by("-created_at")
    )

    grouped_ids: dict[str, set[uuid.UUID]] = defaultdict(set)
    for row in rows:
        grouped_ids[row.entity_type].add(row.entity_id)

    meta_map = _load_entities_meta_map(
        project_id=project_id,
        user=user,
        slug=slug,
        grouped_ids=grouped_ids,
    )

    buckets: dict[str, list[dict]] = {
        "issues": [],
        "requirements": [],
        "customer_requirements": [],
        "cycles": [],
        "releases": [],
    }
    bucket_keys = {
        "issue": "issues",
        "requirement": "requirements",
        "customer_requirement": "customer_requirements",
        "cycle": "cycles",
        "release": "releases",
    }

    for row in rows:
        info = meta_map.get((row.entity_type, str(row.entity_id)))
        if info is None:
            continue
        item = {
            **info,
            "relation_id": str(row.id),
            "source": "mention" if row.has_inline_ref else "manual",
            "has_inline_ref": row.has_inline_ref,
            "is_manual": row.is_manual,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
        buckets[bucket_keys[row.entity_type]].append(item)

    total_count = sum(len(v) for v in buckets.values())
    grant = resolve_project_grant(user, slug, str(project_id))
    permissions = {
        "issue": _user_can_view_entity_type(user, slug, str(project_id), "issue", grant),
        "requirement": _user_can_view_entity_type(user, slug, str(project_id), "requirement", grant),
        "customer_requirement": _user_can_view_entity_type(user, slug, str(project_id), "customer_requirement", grant),
        "cycle": _user_can_view_entity_type(user, slug, str(project_id), "cycle", grant),
        "release": _user_can_view_entity_type(user, slug, str(project_id), "release", grant),
    }

    return {
        **buckets,
        "total_count": total_count,
        "view_permissions": permissions,
    }


def resolve_entities_metadata(
    *,
    project_id: uuid.UUID,
    user,
    slug: str,
    items: Iterable[dict],
) -> list[dict]:
    """批量水合正文内任意实体 ID 的最新元数据（兜底历史版本预览 / 刚粘贴节点）。"""
    grouped_ids: dict[str, set[uuid.UUID]] = defaultdict(set)
    for item in items:
        entity_type = item.get("entity_type")
        entity_id = _parse_uuid(item.get("entity_id"))
        if entity_type in SUPPORTED_ENTITY_TYPES and entity_id:
            grouped_ids[entity_type].add(entity_id)

    meta_map = _load_entities_meta_map(
        project_id=project_id,
        user=user,
        slug=slug,
        grouped_ids=grouped_ids,
    )
    return list(meta_map.values())


def _build_folder_path_resolver(project_id: uuid.UUID, user):
    """一次查出项目内当前用户可见的未归档文档/文件夹节点，供批量计算嵌套路径。"""
    nodes = {
        row["id"]: (
            row["name"] or ("未命名文件夹" if row["is_folder"] else PAGE_UNTITLED_NAME),
            row["parent_id"],
        )
        for row in Page.objects.filter(
            project_pages__project_id=project_id,
            project_pages__deleted_at__isnull=True,
            archived_at__isnull=True,
        )
        .filter(Q(access=Page.PUBLIC_ACCESS) | Q(owned_by=user))
        .values("id", "name", "parent_id", "is_folder")
    }

    def resolve_path(page: Page) -> str:
        root_label = PAGE_PRIVATE_SECTION_NAME if page.access == Page.PRIVATE_ACCESS else PAGE_PUBLIC_SECTION_NAME
        chain: list[str] = []
        visited: set[uuid.UUID] = set()
        curr = page.parent_id
        while curr and curr not in visited and curr in nodes:
            visited.add(curr)
            node_name, parent_id = nodes[curr]
            chain.append(node_name)
            curr = parent_id
        chain.reverse()
        return " / ".join([root_label, *chain])

    return resolve_path


def serialize_linked_pages_for_entity(
    *,
    entity_type: str,
    entity_id: uuid.UUID,
    project_id: uuid.UUID,
    user,
    slug: str,
) -> dict:
    """实体侧反查关联文档。

    - 若项目未启用文档或用户无 PROJECT_PAGE_VIEW，不返回 403，静默返回空列表；
    - 严格过滤归档文档、文件夹与他人的私有文档。
    """
    if not is_project_id_page_enabled(slug, project_id):
        return {"results": [], "docs_enabled": False, "can_view_docs": False}

    grant = resolve_project_grant(user, slug, str(project_id))
    can_view_docs = bool(
        grant.is_member and (grant.passthrough or PermissionKey.PROJECT_PAGE_VIEW.value in grant.keys)
    )
    if not can_view_docs:
        return {"results": [], "docs_enabled": True, "can_view_docs": False}

    relations = list(
        PageEntityRelation.objects.filter(
            project_id=project_id,
            entity_type=entity_type,
            entity_id=entity_id,
            page__deleted_at__isnull=True,
            page__archived_at__isnull=True,
            page__is_folder=False,
        )
        .filter(Q(page__access=Page.PUBLIC_ACCESS) | Q(page__owned_by=user))
        .select_related("page", "page__owned_by", "project")
        .order_by("-page__updated_at")
    )

    if not relations:
        return {"results": [], "docs_enabled": True, "can_view_docs": True}

    resolve_path = _build_folder_path_resolver(project_id, user)
    results = []
    for rel in relations:
        page = rel.page
        results.append(
            {
                "relation_id": str(rel.id),
                "page_id": str(page.id),
                "name": page.name or PAGE_UNTITLED_NAME,
                "access": page.access,
                "folder_path": resolve_path(page),
                "source": "mention" if rel.has_inline_ref else "manual",
                "has_inline_ref": rel.has_inline_ref,
                "is_manual": rel.is_manual,
                "owned_by_id": str(page.owned_by_id) if page.owned_by_id else None,
                "owner_display_name": _format_user_name(page.owned_by),
                "updated_at": page.updated_at.isoformat() if page.updated_at else None,
                "created_at": page.created_at.isoformat() if page.created_at else None,
                "project_id": str(rel.project_id),
                "project_name": rel.project.name if rel.project else "",
            }
        )

    return {
        "results": results,
        "docs_enabled": True,
        "can_view_docs": True,
    }


def get_linkable_pages_for_user(
    *,
    slug: str,
    project_id: uuid.UUID,
    page_ids: Iterable[uuid.UUID],
    user,
) -> list[Page]:
    """校验实体侧手动挂接的目标文档均属于本项目、未归档、非文件夹且当前用户可见。"""
    ids = [pid for pid in page_ids if pid]
    if not ids:
        return []
    return list(
        Page.objects.filter(
            id__in=ids,
            workspace__slug=slug,
            project_pages__project_id=project_id,
            project_pages__deleted_at__isnull=True,
            archived_at__isnull=True,
            is_folder=False,
        )
        .filter(Q(access=Page.PUBLIC_ACCESS) | Q(owned_by=user))
        .distinct()
    )
