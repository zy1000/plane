"""客户需求的业务规则：取号、增改删、状态与关闭、评审（提交 / 撤回 / 结论）、模块树、变更历史。

视图只负责鉴权和取对象，规则全在这里，口径同 ``utils/risk.py``。

几条贯穿全文件的规则：

- 已关闭的需求只读，要改先重新打开（状态改回别的值，同时清掉关闭原因）。
- 评审中内容（标题 / 描述 / 验收标准 / 附件）只读；已通过后再改内容，评审回到草稿。
  负责人、模块、来源、需求类型、优先级、状态不算内容。
- 评审规则沿用研发需求：任一人不通过即不通过；通过看规则（任一人 / 全部 / 至少 N 人），
  「无需评审」提交即通过。
- 批量操作逐条判定：不符合条件的跳过并说明原因，其余照常生效。
"""

from collections import defaultdict
import uuid
from zoneinfo import ZoneInfo

from django.db import connection, transaction
from django.db.models import Count, IntegerField, Max, Q
from django.db.models.functions import Cast, Substr
from django.utils import timezone

from plane.db.models import (
    CustomerRequirement,
    CustomerRequirementActivity,
    CustomerRequirementDevRequirement,
    CustomerRequirementIssue,
    CustomerRequirementModule,
    CustomerRequirementReview,
    CustomerRequirementReviewDecision,
    CustomerRequirementReviewer,
    CustomerRequirementReviewRoundStatus,
    CustomerRequirementReviewStatus,
    CustomerRequirementStatus,
    DevModeCustomerRequirementModule,
)
from plane.db.models.requirement import RequirementApprovalType
from plane.utils.customer_requirement_notification import (
    notify_review_concluded,
    notify_review_requested,
)
from plane.utils.customer_requirement_schema import diff_customer_requirement_custom_data
from plane.utils.uuid import convert_uuid_to_integer

BEIJING_TZ = ZoneInfo("Asia/Shanghai")
#: 不能用 CR：研发需求的变更单已经显示成 CR-001
CODE_PREFIX = "UR"

ReviewStatus = CustomerRequirementReviewStatus
RoundStatus = CustomerRequirementReviewRoundStatus
Decision = CustomerRequirementReviewDecision
Status = CustomerRequirementStatus

#: 改了要重新评审的字段（附件的增删也算，见 ``_change_attachment``）
CONTENT_FIELDS = ("title", "description_html", "acceptance_criteria_html")
#: 富文本：历史里只记「改了」，不存全文
HTML_FIELDS = ("description_html", "acceptance_criteria_html")
#: 外键字段：历史里记当时的名字（模块名 / 人名 / 字典值），对象之后被删也读得懂
RELATION_FIELDS = ("module", "owner", "source", "requirement_type", "priority")


class CustomerRequirementError(Exception):
    def __init__(self, message, *, code, detail=None):
        super().__init__(message)
        self.message = message
        self.code = code
        self.detail = detail or {}


#: 批量操作里「这条为什么没动」的说明
SKIP_MESSAGES = {
    "closed": "已关闭",
    "in_review": "评审中",
    "approved": "已通过评审",
    "unchanged": "没有变化",
}


# --- 取号 -------------------------------------------------------------------


def next_code(workspace_id, now=None):
    """``UR`` + 北京时间 YYMM + 流水号，工作区内按月从 001 起。**须在事务里调用**：

    咨询锁挂在事务上，同一工作区同时新建的两条在这里排队；软删的也算（编号不复用）。
    """
    prefix = f"{CODE_PREFIX}{(now or timezone.now()).astimezone(BEIJING_TZ):%y%m}"
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(%s)",
            [convert_uuid_to_integer(f"customer_requirement_code:{workspace_id}")],
        )
    largest = (
        CustomerRequirement.all_objects.filter(workspace_id=workspace_id, code__regex=rf"^{prefix}\d+$")
        .annotate(sequence=Cast(Substr("code", len(prefix) + 1), IntegerField()))
        .aggregate(largest=Max("sequence"))["largest"]
        or 0
    )
    return f"{prefix}{largest + 1:03d}"


# --- 变更历史 ---------------------------------------------------------------


def write_activity(
    requirement, *, actor, verb, field=None, old_value=None, new_value=None, comment="", extra=None
):
    """同步写一条变更历史，与产生它的动作在同一个事务里。"""
    return CustomerRequirementActivity.objects.create(
        workspace_id=requirement.workspace_id,
        project_id=requirement.project_id,
        requirement=requirement,
        actor=actor,
        created_by=actor,
        updated_by=actor,
        verb=verb,
        field=field,
        old_value=None if old_value is None else str(old_value),
        new_value=None if new_value is None else str(new_value),
        comment=comment or "",
        extra=extra or {},
    )


def _relation_label(field, value):
    if value is None:
        return ""
    if field == "module":
        return value.name
    if field == "owner":
        return value.display_name
    return value.label


def _locked(requirement):
    return CustomerRequirement.objects.select_for_update().get(pk=requirement.pk)


def _reset_review_to_draft(requirement, actor, dirty):
    """已通过后内容变了：评审回到草稿，等重新提交。上一轮的记录留着。"""
    requirement.review_status = ReviewStatus.DRAFT
    requirement.current_review = None
    requirement.reviewed_at = None
    dirty.extend(["review_status", "current_review", "reviewed_at"])
    write_activity(
        requirement,
        actor=actor,
        verb="review_reset",
        field="review_status",
        old_value=ReviewStatus.APPROVED,
        new_value=ReviewStatus.DRAFT,
    )


# --- 增改删 -----------------------------------------------------------------


def create_requirement(project, actor, data):
    """``data`` 是 ``CustomerRequirementWriteSerializer`` 校验后的 validated_data。新建恒为 未开始 + 草稿。"""
    with transaction.atomic():
        requirement = CustomerRequirement(project=project, **data)
        requirement.code = next_code(project.workspace_id)
        requirement.created_by = actor
        requirement.updated_by = actor
        requirement.save()
        write_activity(requirement, actor=actor, verb="created")
    return requirement


def update_requirement(requirement, actor, data):
    """部分更新。事务里先锁行重读（视图取对象在事务外），只按 ``update_fields`` 写回。返回改了哪些字段。"""
    with transaction.atomic():
        requirement = _locked(requirement)
        if requirement.status == Status.CLOSED:
            raise CustomerRequirementError(
                "已关闭的需求不能修改，请先重新打开", code="CUSTOMER_REQUIREMENT_CLOSED"
            )
        changes = []
        for field in CONTENT_FIELDS:
            if field not in data:
                continue
            old, new = getattr(requirement, field) or "", data[field] or ""
            if old != new:
                setattr(requirement, field, new)
                changes.append((field, old, new))
        for field in RELATION_FIELDS:
            if field not in data:
                continue
            old_id, new_object = getattr(requirement, f"{field}_id"), data[field]
            if old_id != (new_object.pk if new_object else None):
                old_label = _relation_label(field, getattr(requirement, field))
                setattr(requirement, field, new_object)
                changes.append((field, old_label, _relation_label(field, new_object)))

        custom_diffs = []
        data_changed = False
        if "data" in data:
            new_custom_data = data["data"] or {}
            custom_diffs = diff_customer_requirement_custom_data(
                requirement.workspace_id, requirement.data or {}, new_custom_data
            )
            if custom_diffs or (requirement.data or {}) != new_custom_data:
                requirement.data = new_custom_data
                data_changed = True

        if not changes and not data_changed:
            return []

        dirty = [field for field, _, _ in changes]
        if data_changed:
            dirty.append("data")
        has_content_change = bool(custom_diffs) or any(field in CONTENT_FIELDS for field in dirty)
        if has_content_change:
            if requirement.review_status == ReviewStatus.IN_REVIEW:
                raise CustomerRequirementError(
                    "评审中的需求不能修改内容，请等评审结束或先撤回评审",
                    code="CUSTOMER_REQUIREMENT_IN_REVIEW",
                )
            if requirement.review_status == ReviewStatus.APPROVED:
                _reset_review_to_draft(requirement, actor, dirty)
        requirement.updated_by = actor
        requirement.save(update_fields=[*dirty, "updated_at", "updated_by"])
        for field, old, new in changes:
            if field in HTML_FIELDS:
                write_activity(requirement, actor=actor, verb="updated", field=field)
            else:
                write_activity(
                    requirement, actor=actor, verb="updated", field=field, old_value=old, new_value=new
                )
        for spec, summary_only, old_text, new_text in custom_diffs:
            write_activity(
                requirement,
                actor=actor,
                verb="updated",
                field=spec.name,
                old_value=None if summary_only else old_text,
                new_value=None if summary_only else new_text,
                extra={"custom_field_id": spec.id, "field_type": spec.field_type},
            )
    return [field for field, _, _ in changes] + [f"data:{spec.id}" for spec, *_ in custom_diffs]


def _assert_content_editable(requirement):
    """内容（标题 / 描述 / 验收标准 / 附件）现在能不能动。传进来的需求要是锁内重读过的。"""
    if requirement.status == Status.CLOSED:
        raise CustomerRequirementError("已关闭的需求不能修改，请先重新打开", code="CUSTOMER_REQUIREMENT_CLOSED")
    if requirement.review_status == ReviewStatus.IN_REVIEW:
        raise CustomerRequirementError(
            "评审中的需求不能修改内容，请等评审结束或先撤回评审",
            code="CUSTOMER_REQUIREMENT_IN_REVIEW",
        )


def assert_attachments_editable(requirement):
    """换预签名地址之前先问一句能不能传；真正的闸门在 ``mark_attachment_uploaded`` 的锁里。"""
    _assert_content_editable(CustomerRequirement.objects.get(pk=requirement.pk))


def _change_attachment(requirement, actor, apply):
    """附件增删也算改内容：评审中 / 已关闭不让动，已通过的退回草稿。

    检查、回退草稿、改附件（``apply``）、记历史在同一个事务里持着需求的行锁做完 ——
    否则并发的「提交评审」可以插在检查和改附件之间，评审中的内容就被改了。
    """
    with transaction.atomic():
        requirement = _locked(requirement)
        _assert_content_editable(requirement)
        if requirement.review_status == ReviewStatus.APPROVED:
            dirty = []
            _reset_review_to_draft(requirement, actor, dirty)
            requirement.updated_by = actor
            requirement.save(update_fields=[*dirty, "updated_at", "updated_by"])
        apply(requirement)


def mark_attachment_uploaded(requirement, asset, actor):
    """文件直传完成：把附件标成已上传并记一条历史。已经标过的不重复处理，返回是否真的标了。"""
    if asset.is_uploaded:
        return False

    def apply(locked_requirement):
        asset.is_uploaded = True
        asset.save(update_fields=["is_uploaded"])
        write_activity(
            locked_requirement,
            actor=actor,
            verb="created",
            field="attachment",
            new_value=(asset.attributes or {}).get("name") or "",
            extra={"asset_id": str(asset.id)},
        )

    _change_attachment(requirement, actor, apply)
    return True


def delete_attachment(requirement, asset, actor):
    """删附件（软删行；对象存储里的文件由视图在事务外清）。"""

    def apply(locked_requirement):
        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        asset.save(update_fields=["is_deleted", "deleted_at"])
        write_activity(
            locked_requirement,
            actor=actor,
            verb="deleted",
            field="attachment",
            old_value=(asset.attributes or {}).get("name") or "",
            extra={"asset_id": str(asset.id)},
        )

    _change_attachment(requirement, actor, apply)


def _skip(requirement, reason):
    return {"id": str(requirement.pk), "code": requirement.code, "reason": reason, "message": SKIP_MESSAGES[reason]}


def delete_requirements(requirements):
    """软删。评审中的也能删：评审人的待办按「需求还在」过滤。"""
    with transaction.atomic():
        for requirement in requirements:
            requirement.delete()
        # 实例 delete() 的级联走 Celery（有窗口期），关联行在这里同步软删
        ids = [requirement.pk for requirement in requirements]
        CustomerRequirementIssue.objects.filter(customer_requirement_id__in=ids).delete()
        CustomerRequirementDevRequirement.objects.filter(customer_requirement_id__in=ids).delete()
        from plane.db.models import RequirementClarificationCustomerRequirement

        RequirementClarificationCustomerRequirement.objects.filter(customer_requirement_id__in=ids).delete()
        from plane.utils.page_relations import soft_delete_page_entity_relations_for_entities

        soft_delete_page_entity_relations_for_entities("customer_requirement", ids)
    return [str(requirement.pk) for requirement in requirements]


# --- 批量：模块 / 状态 --------------------------------------------------------


def set_module(requirements, actor, module):
    """批量设置模块（``module=None`` = 未归类）。已关闭的跳过。返回 (改了的 id, 跳过的)。"""
    updated, skipped = [], []
    with transaction.atomic():
        for requirement in requirements:
            requirement = _locked(requirement)
            if requirement.status == Status.CLOSED:
                skipped.append(_skip(requirement, "closed"))
                continue
            if requirement.module_id == (module.pk if module else None):
                skipped.append(_skip(requirement, "unchanged"))
                continue
            old_label = _relation_label("module", requirement.module)
            requirement.module = module
            requirement.updated_by = actor
            requirement.save(update_fields=["module", "updated_at", "updated_by"])
            write_activity(
                requirement,
                actor=actor,
                verb="updated",
                field="module",
                old_value=old_label,
                new_value=_relation_label("module", module),
            )
            updated.append(str(requirement.pk))
    return updated, skipped


def change_status(requirements, actor, status, *, close_reason=None, close_reason_note=""):
    """批量改状态。改成已关闭要带关闭原因（序列化器已校验），评审中的不能关；

    从已关闭改回别的状态 = 重新打开，清掉关闭原因。返回 (改了的 id, 跳过的)。
    """
    updated, skipped = [], []
    now = timezone.now()
    with transaction.atomic():
        for requirement in requirements:
            requirement = _locked(requirement)
            if requirement.status == status:
                skipped.append(_skip(requirement, "unchanged"))
                continue
            old_status = requirement.status
            extra = {}
            if status == Status.CLOSED:
                if requirement.review_status == ReviewStatus.IN_REVIEW:
                    skipped.append(_skip(requirement, "in_review"))
                    continue
                requirement.close_reason = close_reason
                requirement.close_reason_note = close_reason_note or ""
                requirement.closed_at = now
                extra = {
                    "close_reason": close_reason.label if close_reason else "",
                    "close_reason_note": close_reason_note or "",
                }
            elif old_status == Status.CLOSED:
                requirement.close_reason = None
                requirement.close_reason_note = ""
                requirement.closed_at = None
            requirement.status = status
            requirement.updated_by = actor
            requirement.save(
                update_fields=[
                    "status",
                    "close_reason",
                    "close_reason_note",
                    "closed_at",
                    "updated_at",
                    "updated_by",
                ]
            )
            write_activity(
                requirement,
                actor=actor,
                verb="updated",
                field="status",
                old_value=old_status,
                new_value=status,
                extra=extra,
            )
            updated.append(str(requirement.pk))
    return updated, skipped


# --- 评审 -------------------------------------------------------------------


def _is_approved(review, approved_count, total_count):
    if review.approval_type == RequirementApprovalType.ALL:
        return approved_count >= total_count
    if review.approval_type == RequirementApprovalType.N_OF_M:
        return approved_count >= (review.required_count or total_count)
    return approved_count >= 1


def submit_review(requirements, actor, *, reviewers, approval_type, required_count=None):
    """批量提交评审：共用评审人和规则，每条各开一轮、各自出结论。

    只有草稿 / 不通过的能提交；已关闭、评审中、已通过的跳过。「无需评审」提交即通过。
    返回 (提交了的 id, 跳过的)。
    """
    submitted, skipped, notifications = [], [], []
    now = timezone.now()
    no_review = approval_type == RequirementApprovalType.NONE
    with transaction.atomic():
        for requirement in requirements:
            requirement = _locked(requirement)
            if requirement.status == Status.CLOSED:
                skipped.append(_skip(requirement, "closed"))
                continue
            if requirement.review_status in (ReviewStatus.IN_REVIEW, ReviewStatus.APPROVED):
                skipped.append(_skip(requirement, requirement.review_status))
                continue
            last_round = (
                CustomerRequirementReview.all_objects.filter(requirement=requirement).aggregate(
                    largest=Max("round")
                )["largest"]
                or 0
            )
            review = CustomerRequirementReview.objects.create(
                project_id=requirement.project_id,
                requirement=requirement,
                round=last_round + 1,
                approval_type=approval_type,
                required_count=required_count if approval_type == RequirementApprovalType.N_OF_M else None,
                status=RoundStatus.APPROVED if no_review else RoundStatus.IN_REVIEW,
                submitted_by=actor,
                submitted_at=now,
                concluded_at=now if no_review else None,
                created_by=actor,
                updated_by=actor,
            )
            if not no_review:
                # bulk_create 不走 save()，workspace_id 要自己填
                CustomerRequirementReviewer.objects.bulk_create(
                    [
                        CustomerRequirementReviewer(
                            review=review,
                            reviewer=reviewer,
                            project_id=requirement.project_id,
                            workspace_id=requirement.workspace_id,
                            created_by=actor,
                            updated_by=actor,
                        )
                        for reviewer in reviewers
                    ]
                )
            requirement.review_status = ReviewStatus.APPROVED if no_review else ReviewStatus.IN_REVIEW
            requirement.current_review = review
            requirement.reviewed_at = now if no_review else None
            requirement.updated_by = actor
            requirement.save(
                update_fields=["review_status", "current_review", "reviewed_at", "updated_at", "updated_by"]
            )
            write_activity(
                requirement,
                actor=actor,
                verb="review_submitted",
                field="review_status",
                new_value=requirement.review_status,
                extra={
                    "round": review.round,
                    "approval_type": approval_type,
                    "required_count": review.required_count,
                    "reviewers": [reviewer.display_name for reviewer in reviewers] if not no_review else [],
                },
            )
            submitted.append(str(requirement.pk))
            if not no_review:
                notifications.append(requirement)
    for requirement in notifications:
        notify_review_requested(requirement, actor, [reviewer.id for reviewer in reviewers])
    return submitted, skipped


def withdraw_review(requirement, actor):
    """提交人撤回：这一轮记为已撤回，需求回到草稿。"""
    with transaction.atomic():
        requirement = _locked(requirement)
        review = requirement.current_review
        if requirement.review_status != ReviewStatus.IN_REVIEW or review is None:
            raise CustomerRequirementError("这条需求不在评审中", code="CUSTOMER_REQUIREMENT_NOT_IN_REVIEW")
        if review.submitted_by_id != actor.id:
            raise CustomerRequirementError(
                "只有提交人可以撤回评审", code="CUSTOMER_REQUIREMENT_NOT_SUBMITTER"
            )
        now = timezone.now()
        review.status = RoundStatus.WITHDRAWN
        review.concluded_at = now
        review.updated_by = actor
        review.save(update_fields=["status", "concluded_at", "updated_at", "updated_by"])
        requirement.review_status = ReviewStatus.DRAFT
        requirement.current_review = None
        requirement.reviewed_at = None
        requirement.updated_by = actor
        requirement.save(
            update_fields=["review_status", "current_review", "reviewed_at", "updated_at", "updated_by"]
        )
        write_activity(
            requirement,
            actor=actor,
            verb="review_withdrawn",
            field="review_status",
            old_value=ReviewStatus.IN_REVIEW,
            new_value=ReviewStatus.DRAFT,
            extra={"round": review.round},
        )
    return requirement


def decide_review(requirement, reviewer, decision, comment="", *, review_id):
    """评审人给结论。任一人不通过即不通过；通过后按规则看这一轮是否通过。

    ``review_id`` 是评审人当时看到的那一轮，和当前轮次对不上就拒绝：他看的内容可能已经改过了。
    """
    concluded = None
    with transaction.atomic():
        requirement = _locked(requirement)
        review = requirement.current_review
        if requirement.review_status != ReviewStatus.IN_REVIEW or review is None:
            raise CustomerRequirementError("这条需求不在评审中", code="CUSTOMER_REQUIREMENT_NOT_IN_REVIEW")
        if str(review.pk) != str(review_id):
            raise CustomerRequirementError(
                "评审已经重新提交过，请刷新后按最新内容评审", code="CUSTOMER_REQUIREMENT_REVIEW_OUTDATED"
            )
        row = review.reviewers.filter(reviewer=reviewer).first()
        if row is None:
            raise CustomerRequirementError("你不是这一轮的评审人", code="CUSTOMER_REQUIREMENT_NOT_REVIEWER")
        if row.decision != Decision.PENDING:
            raise CustomerRequirementError("你已经给过评审结论", code="CUSTOMER_REQUIREMENT_ALREADY_DECIDED")

        now = timezone.now()
        row.decision = decision
        row.comment = comment or ""
        row.decided_at = now
        row.updated_by = reviewer
        row.save(update_fields=["decision", "comment", "decided_at", "updated_at", "updated_by"])
        write_activity(
            requirement,
            actor=reviewer,
            verb="review_decided",
            field="review_status",
            new_value=decision,
            comment=comment or "",
            extra={"round": review.round},
        )

        if decision == Decision.REJECTED:
            concluded = ReviewStatus.REJECTED
        else:
            decisions = list(review.reviewers.values_list("decision", flat=True))
            approved_count = sum(1 for item in decisions if item == Decision.APPROVED)
            if _is_approved(review, approved_count, len(decisions)):
                concluded = ReviewStatus.APPROVED
        if concluded:
            review.status = RoundStatus.APPROVED if concluded == ReviewStatus.APPROVED else RoundStatus.REJECTED
            review.concluded_at = now
            review.updated_by = reviewer
            review.save(update_fields=["status", "concluded_at", "updated_at", "updated_by"])
            requirement.review_status = concluded
            requirement.reviewed_at = now
            requirement.updated_by = reviewer
            requirement.save(update_fields=["review_status", "reviewed_at", "updated_at", "updated_by"])
            write_activity(
                requirement,
                actor=reviewer,
                verb="review_concluded",
                field="review_status",
                old_value=ReviewStatus.IN_REVIEW,
                new_value=concluded,
                extra={"round": review.round},
            )
    if concluded:
        notify_review_concluded(
            requirement, reviewer, concluded == ReviewStatus.APPROVED, review.submitted_by_id
        )
    return requirement


# --- 模块树 -----------------------------------------------------------------


def expand_module_subtree_ids(module_id):
    """模块 id 展开为含全部后代的 id 列表（BFS）。"""
    expanded = {str(module_id)}
    frontier = [str(module_id)]
    while frontier:
        children = CustomerRequirementModule.objects.filter(parent_id__in=frontier).values_list("id", flat=True)
        fresh = [str(child) for child in children if str(child) not in expanded]
        if not fresh:
            break
        expanded.update(fresh)
        frontier = fresh
    return list(expanded)


def build_module_tree_payload(project_id):
    """项目的客户需求模块树：节点带子树累加计数、受控锁定标记 + 「全部」总数 + 「未归类」数 + 受控研发模式名。"""
    from plane.db.models import Project
    from plane.utils.dev_mode_customer_module import project_controlling_dev_mode

    project = Project.objects.select_related("dev_mode").filter(pk=project_id).first()
    controlling_mode = project_controlling_dev_mode(project) if project is not None else None

    modules = list(
        CustomerRequirementModule.objects.filter(project_id=project_id)
        .annotate(direct_count=Count("requirements", filter=Q(requirements__deleted_at__isnull=True)))
        .order_by("sort_order", "created_at", "id")
    )
    children_map = defaultdict(list)
    for module in modules:
        if module.parent_id:
            children_map[module.parent_id].append(module)

    memo = {}

    def subtree_count(module):
        if module.id not in memo:
            memo[module.id] = int(module.direct_count or 0) + sum(
                subtree_count(child) for child in children_map.get(module.id, [])
            )
        return memo[module.id]

    def node_payload(module):
        return {
            "id": str(module.id),
            "name": module.name,
            "parent": str(module.parent_id) if module.parent_id else None,
            "sort_order": module.sort_order,
            "locked": bool(module.dev_mode_module_id),
            "count": subtree_count(module),
            "children": [node_payload(child) for child in children_map.get(module.id, [])],
        }

    requirements = CustomerRequirement.objects.filter(project_id=project_id)
    return {
        "modules": [node_payload(module) for module in modules if module.parent_id is None],
        "total": requirements.count(),
        "unassigned": requirements.filter(module_id__isnull=True).count(),
        "locked_by_dev_mode_name": controlling_mode.name if controlling_mode is not None else None,
    }


def expand_dev_mode_module_subtree_ids(module_id):
    """研发模式客户需求模块 id 展开为含全部后代的 id 列表（BFS）。"""
    expanded = {str(module_id)}
    frontier = [str(module_id)]
    while frontier:
        children = DevModeCustomerRequirementModule.objects.filter(parent_id__in=frontier).values_list(
            "id", flat=True
        )
        fresh = [str(child) for child in children if str(child) not in expanded]
        if not fresh:
            break
        expanded.update(fresh)
        frontier = fresh
    return list(expanded)


def build_dev_mode_module_tree_payload(dev_mode_id):
    """研发模式下的客户需求模块树载荷：树形节点列表 + 模块总数。"""
    modules = list(
        DevModeCustomerRequirementModule.objects.filter(dev_mode_id=dev_mode_id).order_by(
            "sort_order", "created_at", "id"
        )
    )
    children_map = defaultdict(list)
    for module in modules:
        if module.parent_id:
            children_map[module.parent_id].append(module)

    def node_payload(module):
        return {
            "id": str(module.id),
            "name": module.name,
            "parent": str(module.parent_id) if module.parent_id else None,
            "sort_order": module.sort_order,
            "children": [node_payload(child) for child in children_map.get(module.id, [])],
        }

    return {
        "modules": [node_payload(module) for module in modules if module.parent_id is None],
        "total": len(modules),
    }


def copy_customer_requirement_modules_from_dev_mode(project, *, actor=None):
    """新建项目时按项目所属研发模式同步受控客户需求模块树。"""
    from plane.utils.dev_mode_customer_module import seed_project_customer_modules_from_dev_mode

    return seed_project_customer_modules_from_dev_mode(project, actor=actor)

