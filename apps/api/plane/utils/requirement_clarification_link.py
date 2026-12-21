"""需求澄清 ↔ 研发需求 / 客户需求 的双向多对多关联规则与候选池查询。"""

from django.db import transaction
from django.db.models import Q

from plane.db.models import (
    CustomerRequirement,
    CustomerRequirementStatus,
    Requirement,
    RequirementClarification,
    RequirementClarificationCustomerRequirement,
    RequirementClarificationDevRequirement,
    RequirementItemStatus,
)
from plane.utils.customer_requirement import write_activity as write_customer_activity
from plane.utils.requirement_clarification import (
    RequirementClarificationError,
    product_clarifications_queryset,
    project_clarifications_queryset,
    write_activity,
)


def requirement_display_code(requirement):
    """兼容产品需求自有编号与产品集转为自有的副编号格式。"""
    if requirement.origin_product_id and requirement.origin_sequence_id and requirement.sub_sequence_id:
        prefix = getattr(requirement.origin_product, "identifier", "") or ""
        return f"{prefix}-{requirement.origin_sequence_id}-{requirement.sub_sequence_id}" if prefix else f"{requirement.origin_sequence_id}-{requirement.sub_sequence_id}"
    prefix = getattr(requirement.product, "identifier", "") if requirement.product_id else ""
    return f"{prefix}-{requirement.sequence_id}" if prefix else str(requirement.sequence_id)


def link_dev_requirements(clarification, requirements, *, actor, batch_key=None):
    """将一条需求澄清关联到若干研发需求（幂等跳过已关联；新关联排除已关闭的研发需求）。"""
    req_list = list(requirements)
    if not req_list:
        return []

    created_links = []
    with transaction.atomic():
        existing_ids = set(
            RequirementClarificationDevRequirement.objects.filter(
                clarification=clarification,
                requirement_id__in=[r.id for r in req_list],
                deleted_at__isnull=True,
            ).values_list("requirement_id", flat=True)
        )
        for req in req_list:
            if req.workspace_id != clarification.workspace_id:
                raise RequirementClarificationError("研发需求不属于当前工作区。", code="INVALID_DEV_REQUIREMENT")
            if req.id in existing_ids:
                continue
            if req.status == RequirementItemStatus.CLOSED:
                raise RequirementClarificationError(
                    f"研发需求「{requirement_display_code(req)}」已关闭，不能新增关联。",
                    code="DEV_REQUIREMENT_CLOSED",
                )
            link = RequirementClarificationDevRequirement.objects.create(
                workspace_id=clarification.workspace_id,
                clarification=clarification,
                requirement=req,
                created_by=actor,
                updated_by=actor,
            )
            created_links.append(link)
            existing_ids.add(req.id)
            code = requirement_display_code(req)
            write_activity(
                clarification,
                actor=actor,
                verb="linked",
                field="dev_requirement",
                new_value=code,
                batch_key=batch_key,
                extra={"target_id": str(req.id), "target_code": code, "target_title": req.title},
            )
    return created_links


def unlink_dev_requirement(clarification, requirement_id, *, actor, batch_key=None):
    with transaction.atomic():
        link = (
            RequirementClarificationDevRequirement.objects.select_related(
                "requirement", "requirement__product", "requirement__origin_product"
            )
            .filter(
                clarification=clarification,
                requirement_id=requirement_id,
                deleted_at__isnull=True,
            )
            .first()
        )
        if link is None:
            return False
        req = link.requirement
        code = requirement_display_code(req)
        title = req.title
        link.delete()
        write_activity(
            clarification,
            actor=actor,
            verb="unlinked",
            field="dev_requirement",
            old_value=code,
            batch_key=batch_key,
            extra={"target_id": str(req.id), "target_code": code, "target_title": title},
        )
        return True


def link_customer_requirements(clarification, customer_requirements, *, actor, batch_key=None):
    """将一条需求澄清关联到若干客户需求（双向写活动日志；已关闭客户需求关联只读）。"""
    cr_list = list(customer_requirements)
    if not cr_list:
        return []

    created_links = []
    with transaction.atomic():
        existing_ids = set(
            RequirementClarificationCustomerRequirement.objects.filter(
                clarification=clarification,
                customer_requirement_id__in=[cr.id for cr in cr_list],
                deleted_at__isnull=True,
            ).values_list("customer_requirement_id", flat=True)
        )
        for cr in cr_list:
            if cr.workspace_id != clarification.workspace_id:
                raise RequirementClarificationError("客户需求不属于当前工作区。", code="INVALID_CUSTOMER_REQUIREMENT")
            if cr.status == CustomerRequirementStatus.CLOSED:
                raise RequirementClarificationError(
                    f"客户需求「{cr.code}」已关闭，关联只读。",
                    code="CUSTOMER_REQUIREMENT_CLOSED",
                )
            if cr.id in existing_ids:
                continue
            link = RequirementClarificationCustomerRequirement.objects.create(
                workspace_id=clarification.workspace_id,
                clarification=clarification,
                customer_requirement=cr,
                created_by=actor,
                updated_by=actor,
            )
            created_links.append(link)
            existing_ids.add(cr.id)
            write_activity(
                clarification,
                actor=actor,
                verb="linked",
                field="customer_requirement",
                new_value=cr.code,
                batch_key=batch_key,
                extra={"target_id": str(cr.id), "target_code": cr.code, "target_title": cr.title},
            )
            write_customer_activity(
                cr,
                actor=actor,
                verb="linked",
                field="clarification",
                new_value=clarification.code,
                extra={
                    "clarification_id": str(clarification.id),
                    "code": clarification.code,
                    "title": clarification.question_stripped[:120],
                },
            )
    return created_links


def unlink_customer_requirement(clarification, customer_requirement_id, *, actor, batch_key=None):
    with transaction.atomic():
        link = (
            RequirementClarificationCustomerRequirement.objects.select_related("customer_requirement")
            .filter(
                clarification=clarification,
                customer_requirement_id=customer_requirement_id,
                deleted_at__isnull=True,
            )
            .first()
        )
        if link is None:
            return False
        cr = link.customer_requirement
        if cr.status == CustomerRequirementStatus.CLOSED:
            raise RequirementClarificationError(
                f"客户需求「{cr.code}」已关闭，关联只读。",
                code="CUSTOMER_REQUIREMENT_CLOSED",
            )
        link.delete()
        write_activity(
            clarification,
            actor=actor,
            verb="unlinked",
            field="customer_requirement",
            old_value=cr.code,
            batch_key=batch_key,
            extra={"target_id": str(cr.id), "target_code": cr.code, "target_title": cr.title},
        )
        write_customer_activity(
            cr,
            actor=actor,
            verb="unlinked",
            field="clarification",
            old_value=clarification.code,
            extra={
                "clarification_id": str(clarification.id),
                "code": clarification.code,
                "title": clarification.question_stripped[:120],
            },
        )
        return True


def link_clarifications_to_dev_requirement(requirement, clarifications, *, actor):
    """从研发需求详情批量关联需求澄清。"""
    if requirement.status == RequirementItemStatus.CLOSED:
        raise RequirementClarificationError(
            f"研发需求「{requirement_display_code(requirement)}」已关闭，不能新增关联。",
            code="DEV_REQUIREMENT_CLOSED",
        )
    linked = []
    with transaction.atomic():
        for clarif in clarifications:
            linked.extend(link_dev_requirements(clarif, [requirement], actor=actor))
    return linked


def link_clarifications_to_customer_requirement(customer_requirement, clarifications, *, actor):
    """从客户需求详情批量关联需求澄清。"""
    if customer_requirement.status == CustomerRequirementStatus.CLOSED:
        raise RequirementClarificationError(
            f"客户需求「{customer_requirement.code}」已关闭，关联只读。",
            code="CUSTOMER_REQUIREMENT_CLOSED",
        )
    linked = []
    with transaction.atomic():
        for clarif in clarifications:
            linked.extend(link_customer_requirements(clarif, [customer_requirement], actor=actor))
    return linked


def candidate_clarifications_for_dev_requirement(workspace_slug, product_id, requirement_id, project_id=None):
    """研发需求详情的关联需求澄清候选池：产品互通池 ∪（若传 project_id 则并入项目互通池），排除已关联。"""
    base_qs = product_clarifications_queryset(workspace_slug, product_id)
    if project_id:
        proj_qs = project_clarifications_queryset(workspace_slug, project_id)
        qs = RequirementClarification.objects.filter(
            Q(id__in=base_qs.values("id")) | Q(id__in=proj_qs.values("id"))
        )
    else:
        qs = base_qs
    linked_ids = RequirementClarificationDevRequirement.objects.filter(
        requirement_id=requirement_id, deleted_at__isnull=True
    ).values("clarification_id")
    return qs.exclude(id__in=linked_ids).distinct()


def candidate_clarifications_for_customer_requirement(workspace_slug, project_id, customer_requirement_id):
    """客户需求详情的关联需求澄清候选池：本项目互通池，排除已关联。"""
    qs = project_clarifications_queryset(workspace_slug, project_id)
    linked_ids = RequirementClarificationCustomerRequirement.objects.filter(
        customer_requirement_id=customer_requirement_id, deleted_at__isnull=True
    ).values("clarification_id")
    return qs.exclude(id__in=linked_ids).distinct()
