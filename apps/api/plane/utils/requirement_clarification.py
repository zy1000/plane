"""需求澄清（Q&A）核心业务规则：取号、互通查询、增改删、状态与关闭日期联动、批量操作、附件与活动日志。"""

import re
import uuid
from zoneinfo import ZoneInfo

from django.db import connection, transaction
from django.db.models import Count, IntegerField, Max, OuterRef, Prefetch, Q, Subquery, Value
from django.db.models.functions import Cast, Coalesce, Substr
from django.utils import timezone

from plane.db.models import (
    FileAsset,
    Requirement,
    RequirementClarification,
    RequirementClarificationActivity,
    RequirementClarificationCustomerRequirement,
    RequirementClarificationDevRequirement,
    RequirementClarificationProductCategory,
    RequirementClarificationProposer,
    RequirementClarificationStatus,
)
from plane.utils.html_processor import strip_tags
from plane.utils.requirement_excel import html_to_text
from plane.utils.uuid import convert_uuid_to_integer

BEIJING_TZ = ZoneInfo("Asia/Shanghai")
CODE_PREFIX = "RQ"
Status = RequirementClarificationStatus
_NON_TEXT_TAG_PATTERN = re.compile(
    r"<(img|image-component|table|hr|pre|mention-component)\b", re.IGNORECASE
)


def is_html_blank(value):
    """富文本是否为空：没有文字且没有图片/表格/代码块等非文字内容。"""
    value = value or ""
    return not strip_tags(value).strip() and not _NON_TEXT_TAG_PATTERN.search(value)

STATUS_LABELS = {value: label for value, label in Status.choices}
HTML_FIELDS = (
    ("original_requirement_html", "original_requirement_stripped", "original_requirement"),
    ("question_html", "question_stripped", "question"),
    ("answer_html", "answer_stripped", "answer"),
)


class RequirementClarificationError(Exception):
    def __init__(self, message, *, code="REQUIREMENT_CLARIFICATION_ERROR", detail=None):
        super().__init__(message)
        self.message = message
        self.code = code
        self.detail = detail or {}


def beijing_today(now=None):
    return (now or timezone.now()).astimezone(BEIJING_TZ).date()


def next_code(workspace_id, now=None):
    """``RQ`` + 北京时间 YYMM + 至少三位流水号，工作区内按月从 001 起（超 999 自动扩位）。

    必须在 ``transaction.atomic()`` 内调用；软删记录一并参与最大值计算，编号分配后不复用。
    """
    prefix = f"{CODE_PREFIX}{(now or timezone.now()).astimezone(BEIJING_TZ):%y%m}"
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(%s)",
            [convert_uuid_to_integer(f"requirement_clarification_code:{workspace_id}")],
        )
    largest = (
        RequirementClarification.all_objects.filter(
            workspace_id=workspace_id, code__regex=rf"^{prefix}\d+$"
        )
        .annotate(sequence=Cast(Substr("code", len(prefix) + 1), IntegerField()))
        .aggregate(largest=Max("sequence"))["largest"]
        or 0
    )
    return f"{prefix}{largest + 1:03d}"


# --- 互通查询 ---------------------------------------------------------------


def project_clarifications_queryset(workspace_slug, project_id):
    """项目侧互通可见的需求澄清：本项目直接创建 ∪ 关联了本项目已关联研发需求的澄清。"""
    return (
        RequirementClarification.objects.filter(workspace__slug=workspace_slug)
        .filter(
            Q(project_id=project_id)
            | Q(
                dev_requirement_links__deleted_at__isnull=True,
                dev_requirement_links__requirement__deleted_at__isnull=True,
                dev_requirement_links__requirement__requirement_projects__project_id=project_id,
                dev_requirement_links__requirement__requirement_projects__deleted_at__isnull=True,
            )
        )
        .distinct()
    )


def product_clarifications_queryset(workspace_slug, product_id):
    """产品侧互通可见的需求澄清：本产品直接创建 ∪ 关联了本产品名下研发需求的澄清。"""
    return (
        RequirementClarification.objects.filter(workspace__slug=workspace_slug)
        .filter(
            Q(product_id=product_id)
            | Q(
                dev_requirement_links__deleted_at__isnull=True,
                dev_requirement_links__requirement__deleted_at__isnull=True,
                dev_requirement_links__requirement__product_id=product_id,
            )
        )
        .distinct()
    )


def with_clarification_relations(queryset, include_detail=False):
    """统一补齐列表与详情需要的 select_related / prefetch_related，避免 N+1。"""
    qs = queryset.select_related(
        "proposer",
        "proposer__avatar_asset",
        "assignee",
        "assignee__avatar_asset",
        "project",
        "product",
    ).prefetch_related(
        Prefetch(
            "proposer_links",
            queryset=RequirementClarificationProposer.objects.select_related(
                "user", "user__avatar_asset"
            ).order_by("created_at"),
        ),
        Prefetch(
            "category_links",
            queryset=RequirementClarificationProductCategory.objects.select_related(
                "category_item", "category_item__dictionary"
            ).order_by("category_item__sort_order", "created_at"),
        ),
        Prefetch(
            "dev_requirement_links",
            queryset=RequirementClarificationDevRequirement.objects.filter(
                deleted_at__isnull=True,
                requirement__deleted_at__isnull=True,
            )
            .select_related("requirement", "requirement__product", "requirement__origin_product")
            .order_by("created_at"),
        ),
        Prefetch(
            "customer_requirement_links",
            queryset=RequirementClarificationCustomerRequirement.objects.filter(
                deleted_at__isnull=True,
                customer_requirement__deleted_at__isnull=True,
            )
            .select_related("customer_requirement", "customer_requirement__project")
            .order_by("created_at"),
        ),
        Prefetch(
            "assets",
            queryset=FileAsset.objects.filter(
                entity_type=FileAsset.EntityTypeContext.REQUIREMENT_CLARIFICATION_FILE,
                is_uploaded=True,
                is_deleted=False,
            ).order_by("created_at"),
            to_attr="uploaded_assets",
        ),
    )
    if include_detail:
        qs = qs.prefetch_related(
            Prefetch(
                "activities",
                queryset=RequirementClarificationActivity.objects.select_related(
                    "actor", "actor__avatar_asset"
                ).order_by("created_at"),
            )
        )
    return qs


# --- 活动日志 ---------------------------------------------------------------


def write_activity(
    clarification,
    *,
    actor,
    verb,
    field=None,
    old_value=None,
    new_value=None,
    batch_key=None,
    extra=None,
):
    return RequirementClarificationActivity.objects.create(
        workspace_id=clarification.workspace_id,
        clarification=clarification,
        actor=actor,
        created_by=actor,
        updated_by=actor,
        verb=verb,
        field=field,
        old_value=None if old_value is None else str(old_value),
        new_value=None if new_value is None else str(new_value),
        batch_key=batch_key,
        extra=extra or {},
    )


def _user_label(user):
    if user is None:
        return ""
    return getattr(user, "display_name", "") or getattr(user, "first_name", "") or getattr(user, "email", "")


def _users_label(users):
    return "、".join(_user_label(u) for u in users if u is not None)


def get_clarification_proposers(clarification):
    """获取澄清的全部提出人（保序）：优先读 proposer_links，空时兜底主表 proposer。"""
    links = list(clarification.proposer_links.all())
    users = [link.user for link in links if link.user_id]
    if users:
        return users
    if clarification.proposer_id and clarification.proposer is not None:
        return [clarification.proposer]
    return []


def _date_label(value):
    return value.isoformat() if value else ""


def _categories_label(items):
    return "、".join(item.label for item in items)


def _locked(clarification):
    return RequirementClarification.objects.select_for_update().get(pk=clarification.pk)


# --- 状态与关闭日期联动 -----------------------------------------------------


def resolve_status_and_close_date(
    *,
    old_status,
    old_close_date,
    new_status,
    incoming_close_date,
    has_close_date_in_payload,
):
    """统一关闭日期联动口径：
    - 状态从非关闭切至 closed：若未显式给出非空关闭日期且原关闭日期为空，自动填当天；
    - 状态从 closed 切回 open / pending：若未显式给出非空关闭日期，自动清空关闭日期；
    - 其余情况按传入值或保留原值。
    """
    target_close_date = incoming_close_date if has_close_date_in_payload else old_close_date
    if new_status == Status.CLOSED:
        if old_status != Status.CLOSED and target_close_date is None:
            target_close_date = beijing_today()
    elif old_status == Status.CLOSED and not (has_close_date_in_payload and incoming_close_date is not None):
        target_close_date = None
    return new_status, target_close_date


# --- 增改删 -----------------------------------------------------------------


def _sync_proposer_links(clarification, proposers):
    desired_ids = list(dict.fromkeys(user.id for user in proposers if user is not None))
    existing_links = list(
        RequirementClarificationProposer.objects.filter(clarification=clarification)
    )
    existing_ids = {link.user_id for link in existing_links}
    desired_set = set(desired_ids)

    to_delete = existing_ids - desired_set
    if to_delete:
        RequirementClarificationProposer.objects.filter(
            clarification=clarification, user_id__in=to_delete
        ).delete()

    to_create = [uid for uid in desired_ids if uid not in existing_ids]
    if to_create:
        RequirementClarificationProposer.objects.bulk_create(
            [
                RequirementClarificationProposer(
                    workspace_id=clarification.workspace_id,
                    clarification=clarification,
                    user_id=uid,
                )
                for uid in to_create
            ]
        )


def _sync_category_links(clarification, category_items):
    desired_ids = [item.id for item in category_items]
    existing_links = list(
        RequirementClarificationProductCategory.objects.filter(clarification=clarification)
    )
    existing_ids = {link.category_item_id for link in existing_links}
    desired_set = set(desired_ids)

    to_delete = existing_ids - desired_set
    if to_delete:
        RequirementClarificationProductCategory.objects.filter(
            clarification=clarification, category_item_id__in=to_delete
        ).delete()

    to_create = [item_id for item_id in desired_ids if item_id not in existing_ids]
    if to_create:
        RequirementClarificationProductCategory.objects.bulk_create(
            [
                RequirementClarificationProductCategory(
                    workspace_id=clarification.workspace_id,
                    clarification=clarification,
                    category_item_id=item_id,
                )
                for item_id in to_create
            ]
        )


def create_clarification(*, workspace, actor, data, project=None, product=None, batch_key=None):
    """创建需求澄清。``project`` 与 ``product`` 必须且只能传其一。"""
    if bool(project) == bool(product):
        raise RequirementClarificationError(
            "需求澄清必须且只能指定一个归属（项目或产品）。",
            code="REQUIREMENT_CLARIFICATION_INVALID_SCOPE",
        )

    from plane.utils.requirement_clarification_link import (
        link_customer_requirements,
        link_dev_requirements,
    )

    open_date = data.get("open_date") or beijing_today()
    raw_proposers = data.get("proposers")
    if raw_proposers:
        proposers = list({u.id: u for u in raw_proposers if u is not None}.values())
    elif data.get("proposer") is not None:
        proposers = [data["proposer"]]
    else:
        proposers = [actor]
    primary_proposer = proposers[0]
    assignee = data["assignee"]
    raw_status = data.get("status") or Status.OPEN
    has_close_date = "close_date" in data
    status_val, close_date = resolve_status_and_close_date(
        old_status=None,
        old_close_date=None,
        new_status=raw_status,
        incoming_close_date=data.get("close_date"),
        has_close_date_in_payload=has_close_date,
    )

    orig_html = data.get("original_requirement_html") or ""
    q_html = data.get("question_html") or ""
    a_html = data.get("answer_html") or ""
    category_items = list(data.get("product_categories") or [])
    dev_reqs = list(data.get("dev_requirements") or [])
    cust_reqs = list(data.get("customer_requirements") or [])

    with transaction.atomic():
        code = next_code(workspace.id)
        clarification = RequirementClarification.objects.create(
            workspace=workspace,
            project=project,
            product=product,
            code=code,
            open_date=open_date,
            proposer=primary_proposer,
            assignee=assignee,
            status=status_val,
            close_date=close_date,
            ref_doc=(data.get("ref_doc") or "").strip(),
            page_section=(data.get("page_section") or "").strip(),
            original_requirement_html=orig_html,
            original_requirement_stripped=html_to_text(orig_html),
            question_html=q_html,
            question_stripped=html_to_text(q_html),
            answer_html=a_html,
            answer_stripped=html_to_text(a_html),
            remark=data.get("remark") or "",
            created_by=actor,
            updated_by=actor,
        )
        _sync_proposer_links(clarification, proposers)
        if category_items:
            _sync_category_links(clarification, category_items)

        write_activity(
            clarification,
            actor=actor,
            verb="created",
            batch_key=batch_key,
            extra={
                "assignee_name": _user_label(assignee),
                "proposer_name": _users_label(proposers),
                "status": status_val,
            },
        )

        if dev_reqs:
            link_dev_requirements(clarification, dev_reqs, actor=actor, batch_key=batch_key)
        if cust_reqs:
            link_customer_requirements(clarification, cust_reqs, actor=actor, batch_key=batch_key)

    return clarification


def update_clarification(clarification, *, actor, data, batch_key=None):
    """更新需求澄清（已关闭状态也允许直接编辑），同次保存共享 ``batch_key`` 写活动日志。"""
    group_key = batch_key or uuid.uuid4()
    with transaction.atomic():
        clarification = _locked(clarification)
        dirty = []
        activity_rows = []

        # 状态与关闭日期联动
        old_status = clarification.status
        old_close_date = clarification.close_date
        new_status = data.get("status", old_status)
        has_close_date = "close_date" in data
        incoming_close_date = data.get("close_date") if has_close_date else old_close_date

        resolved_status, resolved_close_date = resolve_status_and_close_date(
            old_status=old_status,
            old_close_date=old_close_date,
            new_status=new_status,
            incoming_close_date=incoming_close_date,
            has_close_date_in_payload=has_close_date,
        )

        if resolved_status != old_status:
            clarification.status = resolved_status
            dirty.append("status")
            close_note = ""
            if resolved_close_date != old_close_date:
                if resolved_close_date is not None and not (has_close_date and incoming_close_date is not None):
                    close_note = f"关闭日期自动填充为 {_date_label(resolved_close_date)}"
                elif resolved_close_date is None and not has_close_date:
                    close_note = "关闭日期已自动清空"
            activity_rows.append(
                dict(
                    verb="status_changed",
                    field="status",
                    old_value=old_status,
                    new_value=resolved_status,
                    extra={"note": close_note} if close_note else {},
                )
            )

        if resolved_close_date != old_close_date:
            clarification.close_date = resolved_close_date
            dirty.append("close_date")
            # 若并非仅因状态联动自动填充/清空，或显式改了关闭日期，也记一条修改记录
            if resolved_status == old_status or has_close_date:
                activity_rows.append(
                    dict(
                        verb="updated",
                        field="close_date",
                        old_value=_date_label(old_close_date),
                        new_value=_date_label(resolved_close_date),
                    )
                )

        # 普通标量 / 外键字段
        if "open_date" in data and data["open_date"] != clarification.open_date:
            old_val = _date_label(clarification.open_date)
            clarification.open_date = data["open_date"]
            dirty.append("open_date")
            activity_rows.append(
                dict(verb="updated", field="open_date", old_value=old_val, new_value=_date_label(clarification.open_date))
            )

        if "assignee" in data:
            new_user = data["assignee"]
            old_user = clarification.assignee
            if (new_user.id if new_user else None) != clarification.assignee_id:
                clarification.assignee = new_user
                dirty.append("assignee")
                activity_rows.append(
                    dict(
                        verb="updated",
                        field="assignee",
                        old_value=_user_label(old_user),
                        new_value=_user_label(new_user),
                    )
                )

        proposers_changed = False
        incoming_proposers = None
        if "proposers" in data:
            incoming_proposers = list({u.id: u for u in (data["proposers"] or []) if u is not None}.values())
        elif "proposer" in data and data["proposer"] is not None:
            incoming_proposers = [data["proposer"]]

        if incoming_proposers is not None:
            old_links = list(
                RequirementClarificationProposer.objects.filter(clarification=clarification)
                .select_related("user")
                .order_by("created_at")
            )
            old_proposers = [link.user for link in old_links if link.user_id]
            if not old_proposers and clarification.proposer_id:
                old_proposers = [clarification.proposer]
            if {u.id for u in old_proposers} != {u.id for u in incoming_proposers}:
                _sync_proposer_links(clarification, incoming_proposers)
                proposers_changed = True
                primary_proposer = incoming_proposers[0] if incoming_proposers else None
                if (primary_proposer.id if primary_proposer else None) != clarification.proposer_id:
                    clarification.proposer = primary_proposer
                    dirty.append("proposer")
                activity_rows.append(
                    dict(
                        verb="updated",
                        field="proposer",
                        old_value=_users_label(old_proposers),
                        new_value=_users_label(incoming_proposers),
                    )
                )

        if "ref_doc" in data:
            new_ref = (data["ref_doc"] or "").strip()
            if new_ref != (clarification.ref_doc or ""):
                old_ref = clarification.ref_doc or ""
                clarification.ref_doc = new_ref
                dirty.append("ref_doc")
                activity_rows.append(dict(verb="updated", field="ref_doc", old_value=old_ref, new_value=new_ref))

        if "page_section" in data:
            new_ps = (data["page_section"] or "").strip()
            if new_ps != (clarification.page_section or ""):
                old_ps = clarification.page_section or ""
                clarification.page_section = new_ps
                dirty.append("page_section")
                activity_rows.append(dict(verb="updated", field="page_section", old_value=old_ps, new_value=new_ps))

        if "remark" in data:
            new_remark = data["remark"] or ""
            if new_remark != (clarification.remark or ""):
                old_remark = clarification.remark or ""
                clarification.remark = new_remark
                dirty.append("remark")
                activity_rows.append(dict(verb="updated", field="remark", old_value=old_remark, new_value=new_remark))

        # 富文本三字段
        for html_col, stripped_col, field_key in HTML_FIELDS:
            if html_col in data:
                new_html = data[html_col] or ""
                old_html = getattr(clarification, html_col) or ""
                if new_html != old_html:
                    old_plain = html_to_text(old_html)
                    new_plain = html_to_text(new_html)
                    setattr(clarification, html_col, new_html)
                    setattr(clarification, stripped_col, new_plain)
                    dirty.extend([html_col, stripped_col])
                    activity_rows.append(
                        dict(
                            verb="updated",
                            field=field_key,
                            old_value="",
                            new_value="",
                            extra={
                                "before_text": old_plain[:1500],
                                "after_text": new_plain[:1500],
                            },
                        )
                    )

        # 产品类别多选
        categories_changed = False
        if "product_categories" in data:
            new_items = list(data["product_categories"] or [])
            old_links = list(
                RequirementClarificationProductCategory.objects.filter(clarification=clarification)
                .select_related("category_item")
                .order_by("category_item__sort_order", "created_at")
            )
            old_items = [link.category_item for link in old_links]
            if {i.id for i in old_items} != {i.id for i in new_items}:
                _sync_category_links(clarification, new_items)
                categories_changed = True
                activity_rows.append(
                    dict(
                        verb="updated",
                        field="product_categories",
                        old_value=_categories_label(old_items),
                        new_value=_categories_label(new_items),
                    )
                )

        if dirty or categories_changed or proposers_changed:
            clarification.updated_by = actor
            if "updated_by" not in dirty:
                dirty.append("updated_by")
            dirty.append("updated_at")
            clarification.save(update_fields=list(dict.fromkeys(dirty)))

        for row in activity_rows:
            write_activity(clarification, actor=actor, batch_key=group_key, **row)

    return clarification


# --- 批量操作 ---------------------------------------------------------------


def bulk_update_status(clarifications, *, actor, target_status):
    updated_ids = []
    skipped = []
    with transaction.atomic():
        for item in clarifications:
            locked = _locked(item)
            if locked.status == target_status:
                skipped.append({"id": str(locked.id), "code": locked.code, "reason": "unchanged", "message": "状态未变化"})
                continue
            update_clarification(locked, actor=actor, data={"status": target_status})
            updated_ids.append(str(locked.id))
    return updated_ids, skipped


def bulk_update_assignee(clarifications, *, actor, assignee):
    updated_ids = []
    skipped = []
    with transaction.atomic():
        for item in clarifications:
            locked = _locked(item)
            if locked.assignee_id == assignee.id:
                skipped.append({"id": str(locked.id), "code": locked.code, "reason": "unchanged", "message": "负责人未变化"})
                continue
            update_clarification(locked, actor=actor, data={"assignee": assignee})
            updated_ids.append(str(locked.id))
    return updated_ids, skipped


def delete_clarifications(clarifications):
    """软删需求澄清并同步清理关联关系与附件，避免异步级联窗口期残留脏引用。"""
    ids = [c.pk for c in clarifications]
    if not ids:
        return []
    with transaction.atomic():
        RequirementClarificationDevRequirement.objects.filter(clarification_id__in=ids).delete()
        RequirementClarificationCustomerRequirement.objects.filter(clarification_id__in=ids).delete()
        RequirementClarificationProductCategory.objects.filter(clarification_id__in=ids).delete()
        RequirementClarificationProposer.objects.filter(clarification_id__in=ids).delete()
        FileAsset.objects.filter(
            requirement_clarification_id__in=ids,
            entity_type=FileAsset.EntityTypeContext.REQUIREMENT_CLARIFICATION_FILE,
        ).update(is_deleted=True, deleted_at=timezone.now())
        for item in clarifications:
            item.delete()
    return [str(pk) for pk in ids]


# --- 附件操作 ---------------------------------------------------------------


def mark_attachment_uploaded(clarification, asset_id, *, actor):
    with transaction.atomic():
        clarification = _locked(clarification)
        asset = FileAsset.objects.filter(
            id=asset_id,
            requirement_clarification=clarification,
            entity_type=FileAsset.EntityTypeContext.REQUIREMENT_CLARIFICATION_FILE,
            is_deleted=False,
        ).first()
        if asset is None:
            raise RequirementClarificationError("附件不存在。", code="ATTACHMENT_NOT_FOUND")
        if asset.is_uploaded:
            return asset
        asset.is_uploaded = True
        asset.save(update_fields=["is_uploaded", "updated_at"])
        name = (asset.attributes or {}).get("name") or asset.filename or str(asset.id)
        write_activity(
            clarification,
            actor=actor,
            verb="attachment_uploaded",
            field="attachment",
            new_value=name,
            extra={"asset_id": str(asset.id), "filename": name},
        )
        return asset


def delete_attachment(clarification, asset_id, *, actor):
    with transaction.atomic():
        clarification = _locked(clarification)
        asset = FileAsset.objects.filter(
            id=asset_id,
            requirement_clarification=clarification,
            entity_type=FileAsset.EntityTypeContext.REQUIREMENT_CLARIFICATION_FILE,
            is_deleted=False,
        ).first()
        if asset is None:
            raise RequirementClarificationError("附件不存在。", code="ATTACHMENT_NOT_FOUND")
        name = (asset.attributes or {}).get("name") or asset.filename or str(asset.id)
        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        asset.save(update_fields=["is_deleted", "deleted_at"])
        write_activity(
            clarification,
            actor=actor,
            verb="attachment_deleted",
            field="attachment",
            old_value=name,
            extra={"asset_id": str(asset.id), "filename": name},
        )
        return asset


def annotate_dev_requirement_clarification_count(queryset):
    """给研发需求 queryset 注解未软删的关联需求澄清数量 ``clarification_count``。"""
    subquery = (
        RequirementClarificationDevRequirement.objects.filter(
            requirement_id=OuterRef("pk"),
            deleted_at__isnull=True,
            clarification__deleted_at__isnull=True,
        )
        .order_by()
        .values("requirement_id")
        .annotate(c=Count("id"))
        .values("c")[:1]
    )
    return queryset.annotate(
        clarification_count=Coalesce(Subquery(subquery), Value(0), output_field=IntegerField())
    )


def annotate_customer_requirement_clarification_count(queryset):
    """给项目客户需求 queryset 注解未软删的关联需求澄清数量 ``clarification_count``。"""
    subquery = (
        RequirementClarificationCustomerRequirement.objects.filter(
            customer_requirement_id=OuterRef("pk"),
            deleted_at__isnull=True,
            clarification__deleted_at__isnull=True,
        )
        .order_by()
        .values("customer_requirement_id")
        .annotate(c=Count("id"))
        .values("c")[:1]
    )
    return queryset.annotate(
        clarification_count=Coalesce(Subquery(subquery), Value(0), output_field=IntegerField())
    )
