"""客户需求 ↔ 工作项 / 研发需求的关联规则。三处入口（客户需求详情、工作项详情、研发需求详情）共用这一份。

客户需求已统一落在 ``Requirement(project=...)`` 上，本模块仅操作 ``project`` 作用域的需求行：
- 两端都限本项目：工作项是本项目的；研发需求是本项目引用着的（``RequirementProject``）。
- 客户需求已关闭 → 关联只读，加、解都拦，不论从哪一侧发起。评审状态不拦：关联不算内容。
- 已关闭的研发需求不能新挂、可以解除。
- 全有或全无：任何一条不合规就整批报错；已经关联着的静默跳过（幂等）。
"""

from django.db import transaction

from plane.db.models import (
    CustomerRequirementDevRequirement,
    CustomerRequirementIssue,
    Issue,
    Requirement,
    RequirementItemStatus,
    RequirementProject,
)
from plane.utils.customer_requirement import CustomerRequirementError


def _locked_customer_requirements(project_id, ids):
    """锁住这些项目级客户需求并校验：都在本项目、都没关闭。按主键顺序上锁，避免死锁。"""
    wanted = list(dict.fromkeys(str(item) for item in ids))
    rows = list(
        Requirement.objects.select_for_update()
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
    closed = [row for row in rows if row.status == RequirementItemStatus.CLOSED]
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
    """在（项目客户需求 × 工作项）上建关联。"""
    with transaction.atomic():
        customer_requirements = _locked_customer_requirements(project_id, customer_requirement_ids)
        issues = _project_issues(project_id, issue_ids)
        existing = set(
            CustomerRequirementIssue.objects.filter(
                customer_requirement__in=customer_requirements, issue__in=issues
            ).values_list("customer_requirement_id", "issue_id")
        )
        from plane.utils.customer_requirement_workbench import (
            record_customer_lifecycle_log,
        )

        for customer_requirement in customer_requirements:
            added_labels = []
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
                ident = (
                    f"{issue.project.identifier}-{issue.sequence_id}"
                    if issue.project
                    else str(issue.sequence_id)
                )
                added_labels.append(f"{ident} {issue.name}")
            if added_labels:
                record_customer_lifecycle_log(
                    customer_requirement,
                    actor=actor,
                    action=f"关联工作项 {'、'.join(added_labels[:3])}",
                    tone="info",
                    verb="linked",
                    field="issue",
                )


def unlink_issue(*, project_id, customer_requirement_id, issue_id, actor):
    """解除一条关联。没有这条关联返回 False。"""
    with transaction.atomic():
        (customer_requirement,) = _locked_customer_requirements(project_id, [customer_requirement_id])
        link = (
            CustomerRequirementIssue.objects.filter(
                customer_requirement=customer_requirement, issue_id=issue_id
            )
            .select_related("issue", "issue__project")
            .first()
        )
        if link is None:
            return False
        issue_label = str(issue_id)
        if link.issue:
            ident = (
                f"{link.issue.project.identifier}-{link.issue.sequence_id}"
                if link.issue.project
                else str(link.issue.sequence_id)
            )
            issue_label = f"{ident} {link.issue.name}"
        type(link).objects.filter(pk=link.pk).delete()
        from plane.utils.customer_requirement_workbench import (
            record_customer_lifecycle_log,
        )

        record_customer_lifecycle_log(
            customer_requirement,
            actor=actor,
            action=f"取消关联工作项 {issue_label}",
            tone="warn",
            verb="unlinked",
            field="issue",
        )
    return True


def link_dev_requirements(*, project_id, customer_requirement_ids, requirement_ids, actor):
    """在（项目客户需求 × 产品研发需求）上建关联，口径同 ``link_issues``。"""
    with transaction.atomic():
        customer_requirements = _locked_customer_requirements(project_id, customer_requirement_ids)
        requirements = _project_dev_requirements(project_id, requirement_ids)
        existing = set(
            CustomerRequirementDevRequirement.objects.filter(
                customer_requirement__in=customer_requirements, requirement__in=requirements
            ).values_list("customer_requirement_id", "requirement_id")
        )
        from plane.utils.customer_requirement_workbench import (
            record_customer_lifecycle_log,
        )

        for customer_requirement in customer_requirements:
            added_labels = []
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
                code = (
                    f"{requirement.product.identifier}-{requirement.sequence_id}"
                    if requirement.product
                    else str(requirement.sequence_id)
                )
                added_labels.append(f"{code} {requirement.title}")
            if added_labels:
                record_customer_lifecycle_log(
                    customer_requirement,
                    actor=actor,
                    action=f"关联研发需求 {'、'.join(added_labels[:3])}",
                    tone="info",
                    verb="linked",
                    field="dev_requirement",
                )


def unlink_dev_requirement(*, project_id, customer_requirement_id, requirement_id, actor):
    """解除一条关联（已关闭的研发需求也能解）。没有这条关联返回 False。"""
    with transaction.atomic():
        (customer_requirement,) = _locked_customer_requirements(project_id, [customer_requirement_id])
        link = (
            CustomerRequirementDevRequirement.objects.filter(
                customer_requirement=customer_requirement, requirement_id=requirement_id
            )
            .select_related("requirement", "requirement__product")
            .first()
        )
        if link is None:
            return False
        req_label = str(requirement_id)
        if link.requirement:
            code = (
                f"{link.requirement.product.identifier}-{link.requirement.sequence_id}"
                if link.requirement.product
                else str(link.requirement.sequence_id)
            )
            req_label = f"{code} {link.requirement.title}"
        type(link).objects.filter(pk=link.pk).delete()
        from plane.utils.customer_requirement_workbench import (
            record_customer_lifecycle_log,
        )

        record_customer_lifecycle_log(
            customer_requirement,
            actor=actor,
            action=f"取消关联研发需求 {req_label}",
            tone="warn",
            verb="unlinked",
            field="dev_requirement",
        )
    return True
