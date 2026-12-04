"""客户需求 ↔ 工作项 / 研发需求的关联规则。三处入口（客户需求详情、工作项详情、研发需求详情）共用这一份。

- 两端都限本项目：工作项是本项目的；研发需求是本项目引用着的（``RequirementProject``）。
- 客户需求已关闭 → 关联只读，加、解都拦，不论从哪一侧发起。评审状态不拦：关联不算内容，不回草稿。
- 已关闭的研发需求不能新挂、可以解除。
- 每次关联 / 解除都在客户需求的变更历史里记一条（verb = linked / unlinked，field = issue / dev_requirement），
  值存当时的「编号 标题」，对象之后被删也读得懂；对方的 id 放 extra。
- 全有或全无：任何一条不合规就整批报错，前端不用猜哪些成功了。已经关联着的静默跳过（幂等）。
"""

from django.db import transaction

from plane.db.models import (
    CustomerRequirement,
    CustomerRequirementDevRequirement,
    CustomerRequirementIssue,
    CustomerRequirementStatus,
    Issue,
    Requirement,
    RequirementItemStatus,
    RequirementProject,
)
from plane.utils.customer_requirement import CustomerRequirementError, write_activity
from plane.utils.requirement import requirement_display_id

FIELD_ISSUE = "issue"
FIELD_DEV_REQUIREMENT = "dev_requirement"


def _issue_label(issue):
    return f"{issue.project.identifier}-{issue.sequence_id} {issue.name}"


def _requirement_label(requirement):
    display_id = requirement_display_id(requirement)
    return f"{display_id} {requirement.title}" if display_id else requirement.title


def _locked_customer_requirements(project_id, ids):
    """锁住这些客户需求并校验：都在本项目、都没关闭。按主键顺序上锁，避免两批交叉时互等。"""
    wanted = list(dict.fromkeys(str(item) for item in ids))
    rows = list(
        CustomerRequirement.objects.select_for_update()
        .filter(project_id=project_id, pk__in=wanted)
        .order_by("pk")
    )
    found = {str(row.pk) for row in rows}
    missing = [item for item in wanted if item not in found]
    if missing:
        raise CustomerRequirementError(
            "部分客户需求不存在或不属于本项目",
            code="CUSTOMER_REQUIREMENT_LINK_INVALID",
            detail={"customer_requirement_ids": missing},
        )
    closed = [row for row in rows if row.status == CustomerRequirementStatus.CLOSED]
    if closed:
        raise CustomerRequirementError(
            "已关闭的客户需求不能修改关联，请先重新打开",
            code="CUSTOMER_REQUIREMENT_CLOSED",
            detail={"customer_requirement_ids": [str(row.pk) for row in closed]},
        )
    return rows


def _project_issues(project_id, ids):
    wanted = list(dict.fromkeys(str(item) for item in ids))
    issues = list(Issue.objects.filter(project_id=project_id, pk__in=wanted).select_related("project"))
    found = {str(issue.pk) for issue in issues}
    missing = [item for item in wanted if item not in found]
    if missing:
        raise CustomerRequirementError(
            "部分工作项不存在或不属于本项目",
            code="CUSTOMER_REQUIREMENT_LINK_INVALID",
            detail={"issue_ids": missing},
        )
    return issues


def _project_dev_requirements(project_id, ids):
    """本项目引用着、且没关闭的研发需求。"""
    wanted = list(dict.fromkeys(str(item) for item in ids))
    linked = {
        str(value)
        for value in RequirementProject.objects.filter(
            project_id=project_id, requirement_id__in=wanted, requirement__deleted_at__isnull=True
        )
        .order_by()
        .values_list("requirement_id", flat=True)
    }
    missing = [item for item in wanted if item not in linked]
    if missing:
        raise CustomerRequirementError(
            "部分研发需求不在本项目的研发需求里",
            code="REQUIREMENT_NOT_LINKED_TO_PROJECT",
            detail={"requirement_ids": missing},
        )
    requirements = list(Requirement.objects.filter(pk__in=wanted).select_related("product"))
    closed = [str(item.pk) for item in requirements if item.status == RequirementItemStatus.CLOSED]
    if closed:
        raise CustomerRequirementError(
            "已关闭的研发需求不能关联",
            code="REQUIREMENT_CLOSED",
            detail={"requirement_ids": closed},
        )
    return requirements


def link_issues(*, project_id, customer_requirement_ids, issue_ids, actor):
    """在（客户需求 × 工作项）上建关联。客户需求侧发起时客户需求只有一条，工作项侧发起时工作项只有一条。"""
    with transaction.atomic():
        customer_requirements = _locked_customer_requirements(project_id, customer_requirement_ids)
        issues = _project_issues(project_id, issue_ids)
        existing = set(
            CustomerRequirementIssue.objects.filter(
                customer_requirement__in=customer_requirements, issue__in=issues
            ).values_list("customer_requirement_id", "issue_id")
        )
        for customer_requirement in customer_requirements:
            for issue in issues:
                if (customer_requirement.pk, issue.pk) in existing:
                    continue
                CustomerRequirementIssue.objects.create(
                    customer_requirement=customer_requirement,
                    issue=issue,
                    project_id=project_id,
                    workspace_id=customer_requirement.workspace_id,
                    created_by=actor,
                    updated_by=actor,
                )
                write_activity(
                    customer_requirement,
                    actor=actor,
                    verb="linked",
                    field=FIELD_ISSUE,
                    new_value=_issue_label(issue),
                    extra={"issue_id": str(issue.pk)},
                )


def unlink_issue(*, project_id, customer_requirement_id, issue_id, actor):
    """解除一条关联。没有这条关联返回 False。"""
    with transaction.atomic():
        (customer_requirement,) = _locked_customer_requirements(project_id, [customer_requirement_id])
        link = (
            CustomerRequirementIssue.objects.filter(customer_requirement=customer_requirement, issue_id=issue_id)
            .select_related("issue__project")
            .first()
        )
        if link is None:
            return False
        # 查询集软删：只打 deleted_at，不走实例 delete() 的异步级联（关联行没有下游）
        type(link).objects.filter(pk=link.pk).delete()
        write_activity(
            customer_requirement,
            actor=actor,
            verb="unlinked",
            field=FIELD_ISSUE,
            old_value=_issue_label(link.issue),
            extra={"issue_id": str(issue_id)},
        )
    return True


def link_dev_requirements(*, project_id, customer_requirement_ids, requirement_ids, actor):
    """在（客户需求 × 研发需求）上建关联，口径同 ``link_issues``。"""
    with transaction.atomic():
        customer_requirements = _locked_customer_requirements(project_id, customer_requirement_ids)
        requirements = _project_dev_requirements(project_id, requirement_ids)
        existing = set(
            CustomerRequirementDevRequirement.objects.filter(
                customer_requirement__in=customer_requirements, requirement__in=requirements
            ).values_list("customer_requirement_id", "requirement_id")
        )
        for customer_requirement in customer_requirements:
            for requirement in requirements:
                if (customer_requirement.pk, requirement.pk) in existing:
                    continue
                CustomerRequirementDevRequirement.objects.create(
                    customer_requirement=customer_requirement,
                    requirement=requirement,
                    project_id=project_id,
                    workspace_id=customer_requirement.workspace_id,
                    created_by=actor,
                    updated_by=actor,
                )
                write_activity(
                    customer_requirement,
                    actor=actor,
                    verb="linked",
                    field=FIELD_DEV_REQUIREMENT,
                    new_value=_requirement_label(requirement),
                    extra={"requirement_id": str(requirement.pk)},
                )


def unlink_dev_requirement(*, project_id, customer_requirement_id, requirement_id, actor):
    """解除一条关联（已关闭的研发需求也能解）。没有这条关联返回 False。"""
    with transaction.atomic():
        (customer_requirement,) = _locked_customer_requirements(project_id, [customer_requirement_id])
        link = (
            CustomerRequirementDevRequirement.objects.filter(
                customer_requirement=customer_requirement, requirement_id=requirement_id
            )
            .select_related("requirement__product")
            .first()
        )
        if link is None:
            return False
        # 查询集软删：只打 deleted_at，不走实例 delete() 的异步级联（关联行没有下游）
        type(link).objects.filter(pk=link.pk).delete()
        write_activity(
            customer_requirement,
            actor=actor,
            verb="unlinked",
            field=FIELD_DEV_REQUIREMENT,
            old_value=_requirement_label(link.requirement),
            extra={"requirement_id": str(requirement_id)},
        )
    return True
