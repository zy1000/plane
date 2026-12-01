"""客户需求评审的通知：站内通知同步写，邮件走 ``emit``（规则见 utils/notify/rules.py）。

两个时刻发：提交评审（给这一轮的评审人）、出结论（给提交人）。口径同
``utils/review_tailoring_notification.py``。

载荷形状有一处是硬约束：前端的通知卡片以 ``data.issue_activity.field`` 作为渲染开关
（``notification-card/item.tsx``），缺了它整张卡片会静默不渲染。
"""

from plane.db.models import Notification
from plane.utils.notify import emit

ENTITY_NAME = "customer_requirement"

SENDER_REQUESTED = "in_app:customer_requirement:review_requested"
SENDER_APPROVED = "in_app:customer_requirement:review_approved"
SENDER_REJECTED = "in_app:customer_requirement:review_rejected"

FIELD_REQUESTED = "customer_requirement_review_request"
FIELD_APPROVED = "customer_requirement_review_approved"
FIELD_REJECTED = "customer_requirement_review_rejected"


def _label(requirement):
    return f"{requirement.code} {requirement.title}".strip()


def _create(requirement, *, receiver_ids, sender, field, actor, title):
    receiver_ids = [
        receiver_id
        for receiver_id in dict.fromkeys(receiver_ids)
        # 不给自己发 —— 自己刚做完这个动作
        if receiver_id and (actor is None or receiver_id != actor.id)
    ]
    if not receiver_ids:
        return
    payload = {
        "customer_requirement": {
            "id": str(requirement.id),
            "project_id": str(requirement.project_id),
            "code": requirement.code,
            "title": requirement.title,
        },
        "issue_activity": {
            "id": str(requirement.id),
            "verb": "created",
            "field": field,
            "actor": str(actor.id) if actor else "",
            "new_value": _label(requirement),
            "old_value": "",
            "issue_comment": "",
            "old_identifier": None,
            "new_identifier": None,
        },
    }
    Notification.objects.bulk_create(
        [
            Notification(
                workspace_id=requirement.workspace_id,
                project_id=requirement.project_id,
                sender=sender,
                triggered_by=actor,
                receiver_id=receiver_id,
                entity_identifier=requirement.id,
                entity_name=ENTITY_NAME,
                title=title,
                data=payload,
            )
            for receiver_id in receiver_ids
        ],
        batch_size=100,
        ignore_conflicts=True,
    )


def notify_review_requested(requirement, actor, reviewer_ids):
    """提交评审：通知这一轮的全部评审人。"""
    reviewer_ids = list(reviewer_ids)
    _create(
        requirement,
        receiver_ids=reviewer_ids,
        sender=SENDER_REQUESTED,
        field=FIELD_REQUESTED,
        actor=actor,
        title=f"需要你评审客户需求：{_label(requirement)}",
    )
    emit(
        "customer_requirement.review_requested",
        ENTITY_NAME,
        requirement.pk,
        actor_id=actor.id,
        summary=f"{actor.display_name} 提交了评审，等待你评审",
        extra_roles={"reviewer": reviewer_ids},
    )


def notify_review_concluded(requirement, actor, approved, submitter_id):
    """出结论：通知提交人。"""
    label = "已通过" if approved else "不通过"
    _create(
        requirement,
        receiver_ids=[submitter_id],
        sender=SENDER_APPROVED if approved else SENDER_REJECTED,
        field=FIELD_APPROVED if approved else FIELD_REJECTED,
        actor=actor,
        title=f"客户需求评审{label}：{_label(requirement)}",
    )
    emit(
        "customer_requirement.review_concluded",
        ENTITY_NAME,
        requirement.pk,
        actor_id=actor.id,
        summary=f"评审结论：{label}",
        extra_roles={"submitter": [submitter_id] if submitter_id else []},
    )
