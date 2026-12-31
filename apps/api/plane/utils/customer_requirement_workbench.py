"""客户需求全生命周期工作台核心领域服务。

围绕统一主表 Requirement(project=...) 提供：
1. 默认客户需求模板兜底与分类/来源/关闭原因字典项查询；
2. 6 阶段全生命周期派生（提出与录入 → 分析与澄清 → 需求评审 → 拆解与实现 → 测试与验收 → 关闭与归档）；
3. 列表与详情左栏卡片的零 N+1 批量聚合（需求分析共识、验收标准通过率、综合实现进度）；
4. 客户需求受控基线快照扩展、字段级可读 Diff 计算与「放弃改动」基线回滚（含验收标准定义）；
5. 多人需求分析、一键转需求澄清（RQ）双向回链、结构化验收标准、关联测试用例与项目风险规则；
6. 全周期操作动态审计记录。
"""

import html
import re
from collections import defaultdict
from copy import deepcopy

from django.db import models, transaction
from django.db.models import CharField, Count, OuterRef, Q, Subquery, Value
from django.db.models.functions import Coalesce
from django.utils import timezone

from plane.db.models import (
    CustomerRequirementAcceptanceCriterion,
    CustomerRequirementAnalysis,
    CustomerRequirementAnalysisStance,
    CustomerRequirementAssignee,
    CustomerRequirementAuditTone,
    CustomerRequirementDevRequirement,
    CustomerRequirementIssue,
    CustomerRequirementLifecycleLog,
    CustomerRequirementLifecycleStage,
    CustomerRequirementRisk,
    CustomerRequirementTestCase,
    CustomerRequirementVerifyMethod,
    CustomerRequirementVerifyStatus,
    DataDictionaryItem,
    PlanCase,
    ProjectMemberJobRole,
    ProjectMemberRole,
    Requirement,
    RequirementApprovalState,
    RequirementChangeRequest,
    RequirementChangeStatus,
    RequirementClarificationCustomerRequirement,
    RequirementItemStatus,
    RequirementType,
    RequirementTypeScope,
    RequirementVersion,
    Risk,
    StateGroup,
    TestCase,
    WorkspaceMember,
    WorkspaceMemberJobRole,
)
from plane.utils.customer_requirement import CustomerRequirementError
from plane.utils.data_dictionary import ensure_system_dictionaries
from plane.utils.qa import project_case_repository_ids


DEFAULT_CUSTOMER_TYPE_NAME = "通用客户需求"
DEFECT_CATEGORY_NAME = "缺陷"

TAG_RE = re.compile(r"<[^>]+>")

PRIORITY_CN_LABELS = {
    "urgent": "紧急",
    "high": "高",
    "medium": "中",
    "low": "低",
    "none": "无",
}

STATUS_CN_LABELS = {
    "not_started": "未开始",
    "projected": "已立项",
    "in_progress": "进行中",
    "released": "已发布",
    "closed": "已关闭",
}

APPROVAL_CN_LABELS = {
    "draft": "草稿",
    "modified": "变更中",
    "in_review": "评审中",
    "approved": "已通过",
    "rejected": "已驳回",
    "pending_deletion": "删除待审",
}

LIFECYCLE_STAGE_META = (
    {"key": CustomerRequirementLifecycleStage.INTAKE.value, "num": 1, "name": "提出与录入"},
    {"key": CustomerRequirementLifecycleStage.ALIGN.value, "num": 2, "name": "分析与澄清"},
    {"key": CustomerRequirementLifecycleStage.REVIEW.value, "num": 3, "name": "需求评审"},
    {"key": CustomerRequirementLifecycleStage.IMPLEMENT.value, "num": 4, "name": "拆解与实现"},
    {"key": CustomerRequirementLifecycleStage.VERIFY.value, "num": 5, "name": "测试与验收"},
    {"key": CustomerRequirementLifecycleStage.CLOSED.value, "num": 6, "name": "关闭与归档"},
)

VERIFY_METHOD_LABELS = dict(CustomerRequirementVerifyMethod.choices)
VERIFY_METHOD_BY_LABEL = {label: key for key, label in VERIFY_METHOD_LABELS.items()}


def normalize_verify_method(raw):
    """兼容传入英文枚举值（internal）或中文名称（内部验证）。"""
    val = (raw or "").strip()
    if val in VERIFY_METHOD_LABELS:
        return val
    if val in VERIFY_METHOD_BY_LABEL:
        return VERIFY_METHOD_BY_LABEL[val]
    return CustomerRequirementVerifyMethod.INTERNAL.value


def strip_html_plain(raw):
    if not raw or not isinstance(raw, str):
        return ""
    text = raw.replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n")
    text = re.sub(r"</(p|div|li|h[1-6])>", "\n", text, flags=re.IGNORECASE)
    text = TAG_RE.sub("", text)
    text = html.unescape(text)
    return "\n".join(line.strip() for line in text.splitlines() if line.strip()).strip()


def normalize_origin_ref(raw):
    """归一化原始需求出处为固定三键 dict。"""
    if not isinstance(raw, dict):
        return {"doc": "", "section": "", "link_url": ""}
    doc = str(raw.get("doc") or "").strip()[:500]
    section = str(raw.get("section") or "").strip()[:255]
    link_url = str(raw.get("link_url") or raw.get("linkUrl") or "").strip()[:1000]
    return {"doc": doc, "section": section, "link_url": link_url}


def format_origin_ref(raw):
    ref = normalize_origin_ref(raw)
    parts = [p for p in (ref["doc"], ref["section"]) if p]
    return " · ".join(parts)


# ------------------------------------------------------------------------------
# 默认模板与字典项
# ------------------------------------------------------------------------------


def ensure_default_customer_requirement_type(workspace, actor=None):
    """确保工作区至少有一个启用的客户需求模板，供固定表单新建时自动绑定。"""
    existing = (
        RequirementType.objects.filter(
            workspace_id=workspace.id,
            scope=RequirementTypeScope.CUSTOMER,
            is_active=True,
        )
        .order_by("sort_order", "created_at", "id")
        .first()
    )
    if existing is not None:
        return existing

    any_type = (
        RequirementType.objects.filter(
            workspace_id=workspace.id,
            scope=RequirementTypeScope.CUSTOMER,
        )
        .order_by("sort_order", "created_at", "id")
        .first()
    )
    if any_type is not None:
        if not any_type.is_active:
            any_type.is_active = True
            any_type.save(update_fields=["is_active", "updated_at"])
        return any_type

    owner_id = (
        (actor.id if actor and not actor.is_anonymous else None)
        or workspace.owner_id
        or WorkspaceMember.objects.filter(workspace_id=workspace.id, is_active=True)
        .values_list("member_id", flat=True)
        .first()
    )
    return RequirementType.objects.create(
        workspace_id=workspace.id,
        scope=RequirementTypeScope.CUSTOMER,
        name=DEFAULT_CUSTOMER_TYPE_NAME,
        description="系统预置通用客户需求模板",
        owner_id=owner_id,
        is_active=True,
        sort_order=1000,
        logo_props={},
        created_by=actor if actor and not actor.is_anonymous else None,
        updated_by=actor if actor and not actor.is_anonymous else None,
    )


def get_customer_dictionary_options(workspace):
    """获取客户需求四本字典（分类、来源、相关方、关闭原因）的有序选项。"""
    ensure_system_dictionaries(workspace)
    items = list(
        DataDictionaryItem.objects.filter(
            workspace_id=workspace.id,
            dictionary__key__in=(
                "customer_requirement_type",
                "customer_requirement_source",
                "customer_requirement_stakeholder",
                "customer_requirement_close_reason",
            ),
            dictionary__deleted_at__isnull=True,
        )
        .select_related("dictionary")
        .order_by("sort_order", "created_at", "id")
    )
    grouped = {
        "customer_requirement_type": [],
        "customer_requirement_source": [],
        "customer_requirement_stakeholder": [],
        "customer_requirement_close_reason": [],
    }
    for item in items:
        grouped[item.dictionary.key].append(
            {"id": str(item.id), "label": item.label, "color": item.color}
        )
    return {
        "categories": grouped["customer_requirement_type"],
        "sources": grouped["customer_requirement_source"],
        "stakeholders": grouped["customer_requirement_stakeholder"],
        "close_reasons": grouped["customer_requirement_close_reason"],
    }


def validate_customer_dictionary_item(workspace_id, item_id, dictionary_key):
    if not item_id:
        return None
    item = (
        DataDictionaryItem.objects.filter(
            id=item_id,
            workspace_id=workspace_id,
            dictionary__key=dictionary_key,
            dictionary__deleted_at__isnull=True,
        )
        .only("id", "label", "color")
        .first()
    )
    return item


def normalize_customer_stakeholder_ids(raw_ids):
    """把需求相关方 ID 列表规整为去重保序的字符串列表。"""
    if not isinstance(raw_ids, (list, tuple)):
        return []
    ordered = []
    seen = set()
    for raw in raw_ids:
        if not raw:
            continue
        val = str(raw).strip()
        if val and val not in seen:
            seen.add(val)
            ordered.append(val)
    return ordered


def validate_customer_dictionary_items(workspace_id, item_ids, dictionary_key):
    """批量校验多选字典项，返回 (保序去重有效 ID 字符串列表, 无效 ID 列表)。"""
    ordered = normalize_customer_stakeholder_ids(item_ids)
    if not ordered:
        return [], []
    valid_set = {
        str(uid)
        for uid in DataDictionaryItem.objects.filter(
            id__in=ordered,
            workspace_id=workspace_id,
            dictionary__key=dictionary_key,
            dictionary__deleted_at__isnull=True,
        ).values_list("id", flat=True)
    }
    invalid = [uid for uid in ordered if uid not in valid_set]
    return ordered, invalid


def resolve_member_role_label(workspace_id, project_id, user):
    """解析用户在当前项目/工作区中的岗位或权限角色名，供需求分析卡片展示。"""
    if user is None or getattr(user, "is_anonymous", True):
        return "成员"
    proj_job = (
        ProjectMemberJobRole.objects.filter(
            project_id=project_id,
            member__member_id=user.id,
            job_role__deleted_at__isnull=True,
        )
        .select_related("job_role")
        .first()
    )
    if proj_job and proj_job.job_role:
        return proj_job.job_role.label

    ws_job = (
        WorkspaceMemberJobRole.objects.filter(
            workspace_id=workspace_id,
            member__member_id=user.id,
            job_role__deleted_at__isnull=True,
        )
        .select_related("job_role")
        .first()
    )
    if ws_job and ws_job.job_role:
        return ws_job.job_role.label

    proj_role = (
        ProjectMemberRole.objects.filter(
            project_id=project_id,
            member__member_id=user.id,
            role__deleted_at__isnull=True,
        )
        .select_related("role")
        .first()
    )
    if proj_role and proj_role.role:
        return proj_role.role.name

    return "项目成员"


# ------------------------------------------------------------------------------
# 操作动态审计
# ------------------------------------------------------------------------------


def record_customer_lifecycle_log(
    requirement,
    *,
    actor=None,
    action,
    tone=CustomerRequirementAuditTone.INFO,
    verb="",
    field="",
    old_value="",
    new_value="",
    extra=None,
):
    """记录一条客户需求全周期操作动态。"""
    if requirement is None or not getattr(requirement, "project_id", None):
        return None
    user = actor if actor and not getattr(actor, "is_anonymous", True) else None
    return CustomerRequirementLifecycleLog.objects.create(
        workspace_id=requirement.workspace_id,
        project_id=requirement.project_id,
        requirement=requirement,
        actor=user,
        action=action,
        tone=tone,
        verb=verb,
        field=field,
        old_value=str(old_value or ""),
        new_value=str(new_value or ""),
        extra=extra or {},
        created_by=user,
        updated_by=user,
    )


# ------------------------------------------------------------------------------
# 批量聚合指标与 6 阶段生命周期派生
# ------------------------------------------------------------------------------


def _classify_dev_req_status(status_val):
    if status_val in (RequirementItemStatus.RELEASED, RequirementItemStatus.CLOSED):
        return "done", 1.0
    if status_val == RequirementItemStatus.IN_PROGRESS:
        return "in_progress", 0.5
    return "todo", 0.0


def _classify_task_state(state_group, state_name):
    if state_group == StateGroup.CANCELLED:
        return "cancelled", None
    if state_group == StateGroup.COMPLETED:
        return "done", 1.0
    name_str = (state_name or "").lower()
    if "阻塞" in name_str or "block" in name_str or "暂停" in name_str or "挂起" in name_str:
        return "blocked", 0.2
    if state_group == StateGroup.STARTED:
        return "in_progress", 0.5
    return "todo", 0.0


def resolve_lifecycle_stage(row, *, consensus, acceptance, implementation, clarification_count=0):
    """派生客户需求当前所处的 6 阶段生命周期（高阶段优先：⑥ → ①）。"""
    if row.status == RequirementItemStatus.CLOSED:
        return CustomerRequirementLifecycleStage.CLOSED.value
    override = getattr(row, "lifecycle_stage_override", None)
    if override and override in CustomerRequirementLifecycleStage.values:
        if override != CustomerRequirementLifecycleStage.CLOSED.value:
            return override

    if acceptance["total"] > 0 or implementation["test_case_count"] > 0:
        return CustomerRequirementLifecycleStage.VERIFY.value
    if implementation["total"] > 0:
        return CustomerRequirementLifecycleStage.IMPLEMENT.value
    if (
        row.pending_change_item_id is not None
        or row.approved_version is not None
        or getattr(row, "last_change_rejected", False)
    ):
        return CustomerRequirementLifecycleStage.REVIEW.value
    if consensus["total"] > 0 or clarification_count > 0:
        return CustomerRequirementLifecycleStage.ALIGN.value
    return CustomerRequirementLifecycleStage.INTAKE.value


def sync_customer_requirement_assignees(requirement, assignee_ids, *, actor=None):
    """同步客户需求多选负责人，并将首位负责人回写到 Requirement.assignee_id 保持兼容。"""
    if requirement is None or not getattr(requirement, "project_id", None):
        return []
    ordered_ids = []
    seen = set()
    for raw in assignee_ids or []:
        if not raw:
            continue
        uid = str(raw)
        if uid not in seen:
            seen.add(uid)
            ordered_ids.append(uid)

    existing_links = list(
        CustomerRequirementAssignee.objects.filter(requirement_id=requirement.id).order_by(
            "created_at", "id"
        )
    )
    existing_by_uid = {str(link.assignee_id): link for link in existing_links}
    wanted_set = set(ordered_ids)

    # 移除不再在列表中的负责人（硬删以避开唯一索引冲突）
    remove_pks = [link.pk for uid, link in existing_by_uid.items() if uid not in wanted_set]
    if remove_pks:
        CustomerRequirementAssignee.objects.filter(pk__in=remove_pks).delete(soft=False)

    user = actor if actor and not getattr(actor, "is_anonymous", True) else None
    for uid in ordered_ids:
        if uid in existing_by_uid:
            continue
        CustomerRequirementAssignee.objects.create(
            workspace_id=requirement.workspace_id,
            project_id=requirement.project_id,
            requirement=requirement,
            assignee_id=uid,
            created_by=user,
            updated_by=user,
        )

    primary_id = ordered_ids[0] if ordered_ids else None
    current_primary = str(requirement.assignee_id) if requirement.assignee_id else None
    if current_primary != primary_id:
        requirement.assignee_id = primary_id
        requirement.save(update_fields=["assignee", "updated_at"])
    return ordered_ids


def prefetch_customer_workbench_metrics(rows):
    """为一批客户需求行批量计算多选负责人、分析完成态与共识、验收进展、综合实现进度与生命周期阶段（零 N+1）。"""
    customer_rows = [r for r in rows if getattr(r, "project_id", None)]
    if not customer_rows:
        return {}

    req_ids = [r.id for r in customer_rows]

    # 0. 多选负责人列表（兼容历史单选 assignee_id）
    assignee_map = {rid: [] for rid in req_ids}
    for rid, uid in (
        CustomerRequirementAssignee.objects.filter(requirement_id__in=req_ids)
        .order_by("created_at", "id")
        .values_list("requirement_id", "assignee_id")
    ):
        uid_str = str(uid)
        if uid_str not in assignee_map[rid]:
            assignee_map[rid].append(uid_str)
    for r in customer_rows:
        if not assignee_map[r.id] and getattr(r, "assignee_id", None):
            assignee_map[r.id].append(str(r.assignee_id))

    # 1. 需求分析共识统计 & 已填分析作者集合
    consensus_map = {
        rid: {"total": 0, "aligned": 0, "question": 0}
        for rid in req_ids
    }
    written_authors_map = {rid: set() for rid in req_ids}
    for rid, author_id, stance, content in CustomerRequirementAnalysis.objects.filter(
        requirement_id__in=req_ids
    ).values_list("requirement_id", "author_id", "stance", "content"):
        bucket = consensus_map[rid]
        bucket["total"] += 1
        if stance == CustomerRequirementAnalysisStance.QUESTION:
            bucket["question"] += 1
        else:
            bucket["aligned"] += 1
        if author_id and (content or "").strip():
            written_authors_map[rid].add(str(author_id))

    # 2. 结构化验收标准统计
    acceptance_map = {
        rid: {"total": 0, "passed": 0, "failed": 0, "pending": 0, "pct": 0}
        for rid in req_ids
    }
    for item in (
        CustomerRequirementAcceptanceCriterion.objects.filter(requirement_id__in=req_ids)
        .values("requirement_id", "status")
        .annotate(cnt=Count("id"))
    ):
        rid = item["requirement_id"]
        cnt = item["cnt"]
        bucket = acceptance_map[rid]
        bucket["total"] += cnt
        st = item["status"]
        if st == CustomerRequirementVerifyStatus.PASSED:
            bucket["passed"] += cnt
        elif st == CustomerRequirementVerifyStatus.FAILED:
            bucket["failed"] += cnt
        else:
            bucket["pending"] += cnt
    for bucket in acceptance_map.values():
        if bucket["total"] > 0:
            bucket["pct"] = round((bucket["passed"] / bucket["total"]) * 100)

    # 3. 综合实现进度与上下游关联计数
    impl_map = {
        rid: {
            "total": 0,
            "done": 0,
            "in_progress": 0,
            "blocked": 0,
            "todo": 0,
            "pct": 0,
            "_weight_sum": 0.0,
            "dev_requirement_count": 0,
            "task_count": 0,
            "test_case_count": 0,
            "defect_count": 0,
            "risk_count": 0,
        }
        for rid in req_ids
    }

    for rid, dev_status in CustomerRequirementDevRequirement.objects.filter(
        customer_requirement_id__in=req_ids,
        requirement__deleted_at__isnull=True,
    ).values_list("customer_requirement_id", "requirement__status"):
        bucket = impl_map[rid]
        bucket["dev_requirement_count"] += 1
        kind, weight = _classify_dev_req_status(dev_status)
        bucket["total"] += 1
        bucket[kind] += 1
        bucket["_weight_sum"] += weight

    for rid, cat_name, state_group, state_name in CustomerRequirementIssue.objects.filter(
        customer_requirement_id__in=req_ids,
        issue__deleted_at__isnull=True,
    ).values_list(
        "customer_requirement_id",
        "issue__type__category__name",
        "issue__state__group",
        "issue__state__name",
    ):
        bucket = impl_map[rid]
        if cat_name == DEFECT_CATEGORY_NAME:
            bucket["defect_count"] += 1
            continue
        kind, weight = _classify_task_state(state_group, state_name)
        if kind == "cancelled":
            continue
        bucket["task_count"] += 1
        bucket["total"] += 1
        bucket[kind] += 1
        bucket["_weight_sum"] += weight

    for item in (
        CustomerRequirementTestCase.objects.filter(
            customer_requirement_id__in=req_ids,
            test_case__deleted_at__isnull=True,
            test_case__repository__deleted_at__isnull=True,
        )
        .values("customer_requirement_id")
        .annotate(cnt=Count("id"))
    ):
        impl_map[item["customer_requirement_id"]]["test_case_count"] = item["cnt"]

    for item in (
        CustomerRequirementRisk.objects.filter(
            customer_requirement_id__in=req_ids,
            risk__deleted_at__isnull=True,
        )
        .values("customer_requirement_id")
        .annotate(cnt=Count("id"))
    ):
        impl_map[item["customer_requirement_id"]]["risk_count"] = item["cnt"]

    for bucket in impl_map.values():
        weight_sum = bucket.pop("_weight_sum")
        if bucket["total"] > 0:
            bucket["pct"] = round((weight_sum / bucket["total"]) * 100)

    # 4. 需求澄清计数兜底（若 queryset 未注解 clarification_count）
    missing_clarif_ids = [
        r.id for r in customer_rows if getattr(r, "clarification_count", None) is None
    ]
    clarif_counts = {}
    if missing_clarif_ids:
        for item in (
            RequirementClarificationCustomerRequirement.objects.filter(
                customer_requirement_id__in=missing_clarif_ids,
                clarification__deleted_at__isnull=True,
            )
            .values("customer_requirement_id")
            .annotate(cnt=Count("id"))
        ):
            clarif_counts[item["customer_requirement_id"]] = item["cnt"]

    result = {}
    for row in customer_rows:
        rid = row.id
        cs = consensus_map[rid]
        ac = acceptance_map[rid]
        im = impl_map[rid]
        c_cnt = int(
            getattr(row, "clarification_count", None)
            if getattr(row, "clarification_count", None) is not None
            else clarif_counts.get(rid, 0)
        )
        stage = resolve_lifecycle_stage(
            row,
            consensus=cs,
            acceptance=ac,
            implementation=im,
            clarification_count=c_cnt,
        )
        assignee_id_list = assignee_map[rid]
        written_set = written_authors_map[rid]
        completed_ids = [uid for uid in assignee_id_list if uid in written_set]
        missing_ids = [uid for uid in assignee_id_list if uid not in written_set]
        analysis_completion = {
            "assignee_ids": assignee_id_list,
            "completed_ids": completed_ids,
            "missing_ids": missing_ids,
            "is_complete": len(assignee_id_list) > 0 and len(missing_ids) == 0,
        }
        result[str(rid)] = {
            "lifecycle_stage": stage,
            "assignee_ids": assignee_id_list,
            "analysis_completion": analysis_completion,
            "consensus_summary": cs,
            "acceptance_summary": ac,
            "implementation_summary": im,
            "clarification_count": c_cnt,
        }
    return result


def compute_project_customer_summary(project):
    """计算项目级客户需求的 5 项 KPI 汇总卡数字、按需求分类计数与按成员待分析计数。"""
    rows = list(
        Requirement.objects.filter(project_id=project.id).only(
            "id",
            "project_id",
            "status",
            "assignee_id",
            "customer_category_id",
            "version",
            "approved_version",
            "approved_row_version",
            "pending_change_item_id",
            "last_change_rejected",
            "lifecycle_stage_override",
        )
    )
    metrics_by_id = prefetch_customer_workbench_metrics(rows)

    total = len(rows)
    closed = 0
    analysis_incomplete = 0
    analysis_missing_slots = 0
    pending_analysis_by_member = defaultdict(int)
    question = 0
    ac_open = 0
    ac_failed_items = 0
    review = 0
    category_counts = defaultdict(int)
    unassigned_category = 0

    for row in rows:
        m = metrics_by_id.get(str(row.id)) or {}
        cs = m.get("consensus_summary") or {"total": 0, "aligned": 0, "question": 0}
        ac = m.get("acceptance_summary") or {"total": 0, "passed": 0, "failed": 0, "pending": 0}
        acpl = m.get("analysis_completion") or {
            "assignee_ids": [],
            "completed_ids": [],
            "missing_ids": [],
            "is_complete": False,
        }
        c_cnt = m.get("clarification_count") or 0

        if row.status == RequirementItemStatus.CLOSED:
            closed += 1
        if not acpl.get("is_complete"):
            analysis_incomplete += 1
            missing = acpl.get("missing_ids") or []
            analysis_missing_slots += len(missing)
            for uid in missing:
                pending_analysis_by_member[uid] += 1
        if cs["question"] > 0 or c_cnt > 0:
            question += 1
        if ac["failed"] > 0 or ac["pending"] > 0:
            ac_open += 1
        ac_failed_items += ac["failed"]

        eff_approval = row.effective_approval_state
        if eff_approval in ("modified", "in_review", "rejected"):
            review += 1

        if row.customer_category_id:
            category_counts[str(row.customer_category_id)] += 1
        else:
            unassigned_category += 1

    pending_co = RequirementChangeRequest.objects.filter(
        project_id=project.id, status=RequirementChangeStatus.PENDING
    ).count()

    return {
        "summary_counts": {
            "total": total,
            "closed": closed,
            "analysis_incomplete": analysis_incomplete,
            "analysis_missing_slots": analysis_missing_slots,
            "question": question,
            "ac_open": ac_open,
            "ac_failed_items": ac_failed_items,
            "review": review,
            "pending_change_orders": pending_co,
        },
        "category_counts": {
            "all": total,
            "__unassigned__": unassigned_category,
            **dict(category_counts),
        },
        "pending_analysis_by_member": dict(pending_analysis_by_member),
    }


def filter_customer_requirement_queryset_by_workbench(
    queryset,
    *,
    customer_category_id=None,
    lifecycle_stage=None,
    effective_approval_state=None,
    quick_kpi=None,
    pending_author_id=None,
):
    """按客户需求工作台扩展维度（分类、6 阶段、5 态审批、5 张 KPI 汇总卡、待分析负责人）过滤 queryset。"""
    if customer_category_id and customer_category_id != "all":
        if customer_category_id == "__unassigned__":
            queryset = queryset.filter(customer_category_id__isnull=True)
        else:
            queryset = queryset.filter(customer_category_id=customer_category_id)

    need_in_memory = any(
        val and val != "all"
        for val in (
            lifecycle_stage,
            effective_approval_state,
            quick_kpi,
            pending_author_id,
        )
    )
    if not need_in_memory:
        return queryset

    candidate_rows = list(
        queryset.only(
            "id",
            "project_id",
            "status",
            "assignee_id",
            "version",
            "approved_version",
            "approved_row_version",
            "pending_change_item_id",
            "last_change_rejected",
            "lifecycle_stage_override",
        )
    )
    if not candidate_rows:
        return queryset

    metrics_by_id = prefetch_customer_workbench_metrics(candidate_rows)
    matched_ids = []
    for row in candidate_rows:
        m = metrics_by_id.get(str(row.id)) or {}
        acpl = m.get("analysis_completion") or {
            "assignee_ids": [],
            "completed_ids": [],
            "missing_ids": [],
            "is_complete": False,
        }
        if lifecycle_stage and lifecycle_stage != "all":
            if m.get("lifecycle_stage") != lifecycle_stage:
                continue
        if effective_approval_state and effective_approval_state != "all":
            if row.effective_approval_state != effective_approval_state:
                continue
        if pending_author_id and pending_author_id != "all":
            if str(pending_author_id) not in (acpl.get("missing_ids") or []):
                continue
        if quick_kpi and quick_kpi != "all":
            cs = m.get("consensus_summary") or {"question": 0}
            ac = m.get("acceptance_summary") or {"failed": 0, "pending": 0}
            c_cnt = m.get("clarification_count") or 0
            if quick_kpi == "analysis_incomplete" and acpl.get("is_complete"):
                continue
            if quick_kpi == "question" and not (cs["question"] > 0 or c_cnt > 0):
                continue
            if quick_kpi == "ac_open" and not (ac["failed"] > 0 or ac["pending"] > 0):
                continue
            if quick_kpi == "review" and row.effective_approval_state not in (
                "modified",
                "in_review",
                "rejected",
            ):
                continue
        matched_ids.append(row.id)

    return queryset.filter(id__in=matched_ids)


# ------------------------------------------------------------------------------
# 受控基线快照、字段级可读 Diff 与「放弃改动」回滚
# ------------------------------------------------------------------------------


def serialize_acceptance_criteria_for_snapshot(requirement_id):
    rows = list(
        CustomerRequirementAcceptanceCriterion.objects.filter(
            requirement_id=requirement_id
        )
        .select_related("test_case")
        .order_by("sort_order", "created_at", "id")
    )
    return [
        {
            "id": str(ac.id),
            "code": ac.code,
            "text": ac.text,
            "method": ac.method,
            "test_case_id": str(ac.test_case_id) if ac.test_case_id else None,
            "test_case_code": (
                ac.test_case.code
                if ac.test_case_id and ac.test_case
                else (ac.test_case_code or "")
            ),
            "sort_order": ac.sort_order,
        }
        for ac in rows
    ]


def customer_requirement_extra_snapshot(row):
    """生成客户需求写入 RequirementVersion.snapshot / RequirementChangeItem 快照的扩展字段。"""
    cat_label = ""
    if getattr(row, "customer_category_id", None):
        cat = DataDictionaryItem.objects.filter(pk=row.customer_category_id).only("label").first()
        cat_label = cat.label if cat else ""
    src_label = ""
    if getattr(row, "customer_source_id", None):
        src = DataDictionaryItem.objects.filter(pk=row.customer_source_id).only("label").first()
        src_label = src.label if src else ""
    stakeholder_ids = normalize_customer_stakeholder_ids(
        getattr(row, "customer_stakeholder_ids", None)
    )
    stakeholder_labels = []
    if stakeholder_ids:
        label_by_id = {
            str(item.id): item.label
            for item in DataDictionaryItem.objects.filter(pk__in=stakeholder_ids).only(
                "id", "label"
            )
        }
        stakeholder_ids = [sid for sid in stakeholder_ids if sid in label_by_id]
        stakeholder_labels = [label_by_id[sid] for sid in stakeholder_ids]

    return {
        "is_customer_workbench": True,
        "customer_category_id": (
            str(row.customer_category_id) if getattr(row, "customer_category_id", None) else None
        ),
        "customer_category_label": cat_label,
        "customer_source_id": (
            str(row.customer_source_id) if getattr(row, "customer_source_id", None) else None
        ),
        "customer_source_label": src_label,
        "customer_stakeholder_ids": stakeholder_ids,
        "customer_stakeholder_labels": stakeholder_labels,
        "origin_ref": normalize_origin_ref(getattr(row, "origin_ref", None)),
        "acceptance_criteria": serialize_acceptance_criteria_for_snapshot(row.id),
    }


def _ac_definition_signature(ac_list):
    return [
        (
            str(item.get("id") or ""),
            str(item.get("text") or "").strip(),
            normalize_verify_method(item.get("method")),
            str(item.get("test_case_id") or ""),
            str(item.get("test_case_code") or "").strip(),
        )
        for item in (ac_list or [])
        if isinstance(item, dict)
    ]


def customer_requirement_content_signature(row):
    """参与客户需求『内容是否相对于批准版本发生变化』的签名元组。"""
    start = row.start_date.isoformat() if getattr(row, "start_date", None) else None
    target = row.target_date.isoformat() if getattr(row, "target_date", None) else None
    ac_list = serialize_acceptance_criteria_for_snapshot(row.id)
    return (
        str(row.customer_category_id) if getattr(row, "customer_category_id", None) else None,
        str(row.customer_source_id) if getattr(row, "customer_source_id", None) else None,
        tuple(normalize_customer_stakeholder_ids(getattr(row, "customer_stakeholder_ids", None))),
        getattr(row, "priority", "none") or "none",
        start,
        target,
        normalize_origin_ref(getattr(row, "origin_ref", None)),
        _ac_definition_signature(ac_list),
    )


def customer_snapshot_compare_fields(snapshot):
    """从快照提取客户需求额外参与变更单 diff 判定的键值（仅对客户需求快照生效）。"""
    if not isinstance(snapshot, dict) or not snapshot.get("is_customer_workbench"):
        return {}
    return {
        "__cust_category__": snapshot.get("customer_category_id"),
        "__cust_source__": snapshot.get("customer_source_id"),
        "__cust_stakeholders__": normalize_customer_stakeholder_ids(
            snapshot.get("customer_stakeholder_ids")
        ),
        "__cust_priority__": snapshot.get("priority") or "none",
        "__cust_start_date__": snapshot.get("start_date"),
        "__cust_target_date__": snapshot.get("target_date"),
        "__cust_origin_ref__": normalize_origin_ref(snapshot.get("origin_ref")),
        "__cust_ac__": _ac_definition_signature(snapshot.get("acceptance_criteria")),
    }


def _resolve_dict_label_from_snapshot(snapshot, id_key, label_key, dict_cache):
    lbl = (snapshot or {}).get(label_key)
    if lbl:
        return lbl
    item_id = (snapshot or {}).get(id_key)
    if not item_id:
        return "未设置"
    if str(item_id) not in dict_cache:
        obj = DataDictionaryItem.objects.filter(pk=item_id).only("label").first()
        dict_cache[str(item_id)] = obj.label if obj else "未设置"
    return dict_cache[str(item_id)]


def _resolve_dict_labels_from_snapshot(snapshot, ids_key, labels_key, dict_cache):
    raw_labels = (snapshot or {}).get(labels_key)
    if isinstance(raw_labels, list) and raw_labels:
        labels = [str(lbl).strip() for lbl in raw_labels if str(lbl or "").strip()]
        if labels:
            return "、".join(labels)
    raw_ids = normalize_customer_stakeholder_ids((snapshot or {}).get(ids_key))
    if not raw_ids:
        return "未设置"
    missing = [sid for sid in raw_ids if sid not in dict_cache]
    if missing:
        found = {
            str(item.id): item.label
            for item in DataDictionaryItem.objects.filter(pk__in=missing).only("id", "label")
        }
        for sid in missing:
            dict_cache[sid] = found.get(sid, "")
    resolved = [dict_cache[sid] for sid in raw_ids if dict_cache.get(sid)]
    return "、".join(resolved) if resolved else "未设置"


def build_customer_requirement_diffs(before_snapshot, after_snapshot):
    """对比两份快照，生成客户需求详情与变更单共用的可读字段级差异列表。"""
    if not after_snapshot:
        return []
    if not before_snapshot:
        return [
            {
                "field_key": "approval_state",
                "field_label": "审批状态",
                "old_value": "草稿",
                "new_value": "首版基线发布",
            }
        ]

    diffs = []
    dict_cache = {}

    old_title = (before_snapshot.get("title") or "").strip()
    new_title = (after_snapshot.get("title") or "").strip()
    if old_title != new_title:
        diffs.append(
            {
                "field_key": "title",
                "field_label": "需求标题",
                "old_value": old_title or "未填写",
                "new_value": new_title or "未填写",
            }
        )

    old_desc = strip_html_plain(before_snapshot.get("description_html"))
    new_desc = strip_html_plain(after_snapshot.get("description_html"))
    if old_desc != new_desc:
        diffs.append(
            {
                "field_key": "description_html",
                "field_label": "需求描述",
                "old_value": old_desc or "未填写",
                "new_value": new_desc or "未填写",
            }
        )

    # 兼容客户需求扩展字段（旧历史快照可能尚未包含 is_customer_workbench）
    if after_snapshot.get("is_customer_workbench") or before_snapshot.get("is_customer_workbench"):
        if before_snapshot.get("customer_category_id") != after_snapshot.get("customer_category_id"):
            diffs.append(
                {
                    "field_key": "customer_category_id",
                    "field_label": "需求分类",
                    "old_value": _resolve_dict_label_from_snapshot(
                        before_snapshot, "customer_category_id", "customer_category_label", dict_cache
                    ),
                    "new_value": _resolve_dict_label_from_snapshot(
                        after_snapshot, "customer_category_id", "customer_category_label", dict_cache
                    ),
                }
            )

        if before_snapshot.get("customer_source_id") != after_snapshot.get("customer_source_id"):
            diffs.append(
                {
                    "field_key": "customer_source_id",
                    "field_label": "需求来源",
                    "old_value": _resolve_dict_label_from_snapshot(
                        before_snapshot, "customer_source_id", "customer_source_label", dict_cache
                    ),
                    "new_value": _resolve_dict_label_from_snapshot(
                        after_snapshot, "customer_source_id", "customer_source_label", dict_cache
                    ),
                }
            )

        if normalize_customer_stakeholder_ids(
            before_snapshot.get("customer_stakeholder_ids")
        ) != normalize_customer_stakeholder_ids(
            after_snapshot.get("customer_stakeholder_ids")
        ):
            diffs.append(
                {
                    "field_key": "customer_stakeholder_ids",
                    "field_label": "需求相关方",
                    "old_value": _resolve_dict_labels_from_snapshot(
                        before_snapshot,
                        "customer_stakeholder_ids",
                        "customer_stakeholder_labels",
                        dict_cache,
                    ),
                    "new_value": _resolve_dict_labels_from_snapshot(
                        after_snapshot,
                        "customer_stakeholder_ids",
                        "customer_stakeholder_labels",
                        dict_cache,
                    ),
                }
            )

        old_prio = before_snapshot.get("priority") or "none"
        new_prio = after_snapshot.get("priority") or "none"
        if old_prio != new_prio:
            diffs.append(
                {
                    "field_key": "priority",
                    "field_label": "优先级",
                    "old_value": PRIORITY_CN_LABELS.get(old_prio, old_prio),
                    "new_value": PRIORITY_CN_LABELS.get(new_prio, new_prio),
                }
            )

        old_start = before_snapshot.get("start_date") or ""
        new_start = after_snapshot.get("start_date") or ""
        if old_start != new_start:
            diffs.append(
                {
                    "field_key": "start_date",
                    "field_label": "计划开始日期",
                    "old_value": old_start or "未设置",
                    "new_value": new_start or "未设置",
                }
            )

        old_target = before_snapshot.get("target_date") or ""
        new_target = after_snapshot.get("target_date") or ""
        if old_target != new_target:
            diffs.append(
                {
                    "field_key": "target_date",
                    "field_label": "期望完成日期",
                    "old_value": old_target or "未设置",
                    "new_value": new_target or "未设置",
                }
            )

        old_origin_norm = normalize_origin_ref(before_snapshot.get("origin_ref"))
        new_origin_norm = normalize_origin_ref(after_snapshot.get("origin_ref"))
        if old_origin_norm != new_origin_norm:
            old_origin_txt = format_origin_ref(old_origin_norm)
            new_origin_txt = format_origin_ref(new_origin_norm)
            if old_origin_norm["link_url"]:
                old_origin_txt = f"{old_origin_txt} ({old_origin_norm['link_url']})".strip()
            if new_origin_norm["link_url"]:
                new_origin_txt = f"{new_origin_txt} ({new_origin_norm['link_url']})".strip()
            diffs.append(
                {
                    "field_key": "origin_ref",
                    "field_label": "原始需求出处",
                    "old_value": old_origin_txt or "未填写",
                    "new_value": new_origin_txt or "未填写",
                }
            )

        old_acs = before_snapshot.get("acceptance_criteria") or []
        new_acs = after_snapshot.get("acceptance_criteria") or []
        if _ac_definition_signature(old_acs) != _ac_definition_signature(new_acs):
            old_by_id = {str(a.get("id")): a for a in old_acs if a.get("id")}
            new_by_id = {str(a.get("id")): a for a in new_acs if a.get("id")}
            for aid, nac in new_by_id.items():
                code = nac.get("code") or "AC"
                m_lbl = VERIFY_METHOD_LABELS.get(nac.get("method"), nac.get("method") or "")
                new_desc_ac = f"[{m_lbl}] {nac.get('text', '')}".strip()
                if aid not in old_by_id:
                    diffs.append(
                        {
                            "field_key": f"ac:{aid}",
                            "field_label": f"验收标准 {code}（新增）",
                            "old_value": "无",
                            "new_value": new_desc_ac,
                        }
                    )
                else:
                    oac = old_by_id[aid]
                    om_lbl = VERIFY_METHOD_LABELS.get(oac.get("method"), oac.get("method") or "")
                    old_desc_ac = f"[{om_lbl}] {oac.get('text', '')}".strip()
                    if (
                        oac.get("text") != nac.get("text")
                        or oac.get("method") != nac.get("method")
                        or str(oac.get("test_case_code") or "") != str(nac.get("test_case_code") or "")
                    ):
                        if oac.get("test_case_code"):
                            old_desc_ac += f" · 用例 {oac.get('test_case_code')}"
                        if nac.get("test_case_code"):
                            new_desc_ac += f" · 用例 {nac.get('test_case_code')}"
                        diffs.append(
                            {
                                "field_key": f"ac:{aid}",
                                "field_label": f"验收标准 {code}",
                                "old_value": old_desc_ac,
                                "new_value": new_desc_ac,
                            }
                        )
            for aid, oac in old_by_id.items():
                if aid not in new_by_id:
                    code = oac.get("code") or "AC"
                    om_lbl = VERIFY_METHOD_LABELS.get(oac.get("method"), oac.get("method") or "")
                    diffs.append(
                        {
                            "field_key": f"ac:{aid}",
                            "field_label": f"验收标准 {code}（删除）",
                            "old_value": f"[{om_lbl}] {oac.get('text', '')}".strip(),
                            "new_value": "已删除",
                        }
                    )

    old_atts = [a.get("name") or a.get("asset_id") for a in (before_snapshot.get("attachments") or []) if isinstance(a, dict)]
    new_atts = [a.get("name") or a.get("asset_id") for a in (after_snapshot.get("attachments") or []) if isinstance(a, dict)]
    if old_atts != new_atts:
        diffs.append(
            {
                "field_key": "attachments",
                "field_label": "需求附件",
                "old_value": "、".join(old_atts) if old_atts else "无附件",
                "new_value": "、".join(new_atts) if new_atts else "无附件",
            }
        )

    return diffs


def compute_live_baseline_diffs(requirement):
    """计算当前活行相对最后一次已通过基线版本的字段级差异列表。"""
    if not requirement.approved_version:
        return []
    from plane.utils.requirement_change import approved_snapshot, requirement_row_snapshot

    base_snap = approved_snapshot(requirement)
    if not base_snap:
        return []
    cur_snap = requirement_row_snapshot(requirement)
    return build_customer_requirement_diffs(base_snap, cur_snap)


def bump_customer_requirement_for_ac_change(requirement, *, actor):
    """验收标准定义（增/删/改条文或方式）变更后，同步 bump 需求行乐观锁与基线比较状态。"""
    from plane.utils.requirement_change import approved_snapshot, requirement_row_snapshot

    requirement.version += 1
    requirement.last_change_rejected = False
    requirement.updated_by = actor

    if requirement.approved_version is not None:
        base_snap = approved_snapshot(requirement)
        if base_snap:
            cur_snap = requirement_row_snapshot(requirement)
            if not build_customer_requirement_diffs(base_snap, cur_snap):
                requirement.approved_row_version = requirement.version

    requirement.save(
        update_fields=[
            "version",
            "approved_row_version",
            "last_change_rejected",
            "updated_at",
            "updated_by",
        ]
    )


def restore_customer_requirement_from_snapshot(requirement, snapshot, *, actor):
    """回滚（放弃改动）客户需求时，同步恢复扩展属性与结构化验收标准定义。"""
    if not isinstance(snapshot, dict) or not snapshot.get("is_customer_workbench"):
        requirement.last_change_rejected = False
        return []

    extra_update_fields = ["last_change_rejected"]
    requirement.last_change_rejected = False

    cat_id = snapshot.get("customer_category_id")
    if cat_id and DataDictionaryItem.objects.filter(
        pk=cat_id, workspace_id=requirement.workspace_id
    ).exists():
        requirement.customer_category_id = cat_id
    else:
        requirement.customer_category_id = None
    extra_update_fields.append("customer_category")

    src_id = snapshot.get("customer_source_id")
    if src_id and DataDictionaryItem.objects.filter(
        pk=src_id, workspace_id=requirement.workspace_id
    ).exists():
        requirement.customer_source_id = src_id
    else:
        requirement.customer_source_id = None
    extra_update_fields.append("customer_source")

    snap_stakeholder_ids = normalize_customer_stakeholder_ids(
        snapshot.get("customer_stakeholder_ids")
    )
    if snap_stakeholder_ids:
        valid_ids = {
            str(uid)
            for uid in DataDictionaryItem.objects.filter(
                pk__in=snap_stakeholder_ids, workspace_id=requirement.workspace_id
            ).values_list("id", flat=True)
        }
        requirement.customer_stakeholder_ids = [
            sid for sid in snap_stakeholder_ids if sid in valid_ids
        ]
    else:
        requirement.customer_stakeholder_ids = []
    extra_update_fields.append("customer_stakeholder_ids")

    if "priority" in snapshot and snapshot["priority"]:
        requirement.priority = snapshot["priority"]
        extra_update_fields.append("priority")

    requirement.start_date = snapshot.get("start_date") or None
    requirement.target_date = snapshot.get("target_date") or None
    extra_update_fields.extend(["start_date", "target_date"])

    requirement.origin_ref = normalize_origin_ref(snapshot.get("origin_ref"))
    extra_update_fields.append("origin_ref")

    # 恢复结构化验收标准定义（保留同 ID 已有的验证结论与验证人）
    snap_acs = snapshot.get("acceptance_criteria") or []
    snap_ids = {str(item["id"]) for item in snap_acs if isinstance(item, dict) and item.get("id")}

    all_existing = {
        str(ac.id): ac
        for ac in CustomerRequirementAcceptanceCriterion.all_objects.filter(
            requirement_id=requirement.id
        )
    }
    # 删除不在目标快照中的新增 AC
    for aid, ac_obj in all_existing.items():
        if aid not in snap_ids and ac_obj.deleted_at is None:
            ac_obj.delete()

    for idx, item in enumerate(snap_acs, start=1):
        if not isinstance(item, dict):
            continue
        aid = str(item.get("id") or "")
        tc_id = item.get("test_case_id")
        if tc_id and not TestCase.objects.filter(pk=tc_id).exists():
            tc_id = None
        if aid and aid in all_existing:
            ac_obj = all_existing[aid]
            ac_obj.deleted_at = None
            ac_obj.code = item.get("code") or f"AC-{idx}"
            ac_obj.text = item.get("text") or ""
            ac_obj.method = normalize_verify_method(item.get("method"))
            ac_obj.test_case_id = tc_id
            ac_obj.test_case_code = item.get("test_case_code") or ""
            ac_obj.sort_order = item.get("sort_order") or (idx * 1000)
            ac_obj.updated_by = actor
            CustomerRequirementAcceptanceCriterion.all_objects.filter(pk=ac_obj.pk).update(
                deleted_at=None,
                code=ac_obj.code,
                text=ac_obj.text,
                method=ac_obj.method,
                test_case_id=ac_obj.test_case_id,
                test_case_code=ac_obj.test_case_code,
                sort_order=ac_obj.sort_order,
                updated_at=timezone.now(),
                updated_by=actor,
            )
        else:
            CustomerRequirementAcceptanceCriterion.objects.create(
                workspace_id=requirement.workspace_id,
                project_id=requirement.project_id,
                requirement=requirement,
                code=item.get("code") or f"AC-{idx}",
                text=item.get("text") or "",
                method=normalize_verify_method(item.get("method")),
                test_case_id=tc_id,
                test_case_code=item.get("test_case_code") or "",
                sort_order=item.get("sort_order") or (idx * 1000),
                created_by=actor,
                updated_by=actor,
            )

    return extra_update_fields


# ------------------------------------------------------------------------------
# 关联测试用例 & 关联风险
# ------------------------------------------------------------------------------


def _locked_editable_customer_requirement(project_id, customer_requirement_id):
    row = (
        Requirement.objects.select_for_update()
        .filter(project_id=project_id, pk=customer_requirement_id)
        .first()
    )
    if row is None:
        raise CustomerRequirementError(
            "客户需求不存在或不属于本项目",
            code="CUSTOMER_REQUIREMENT_NOT_FOUND",
        )
    if row.status == RequirementItemStatus.CLOSED:
        raise CustomerRequirementError(
            "已关闭的客户需求不能修改关联，请先重新打开",
            code="CUSTOMER_REQUIREMENT_CLOSED",
        )
    return row


def _map_execution_result_key(cn_result):
    if cn_result == PlanCase.Result.SUCCESS:
        return "passed"
    if cn_result == PlanCase.Result.FAIL:
        return "failed"
    if cn_result == PlanCase.Result.BLOCK:
        return "blocked"
    return "pending"


def annotate_test_cases_latest_result(queryset):
    latest_exec = PlanCase.objects.filter(
        case_id=OuterRef("pk"),
        deleted_at__isnull=True,
        plan__deleted_at__isnull=True,
    ).order_by("-updated_at", "-created_at")
    return queryset.annotate(
        latest_execution_result=Coalesce(
            Subquery(latest_exec.values("result")[:1], output_field=CharField()),
            Value(PlanCase.Result.NOT_START, output_field=CharField()),
        )
    )


def serialize_linked_test_case_rows(cases):
    results = []
    for tc in cases:
        raw_res = getattr(tc, "latest_execution_result", PlanCase.Result.NOT_START)
        results.append(
            {
                "id": str(tc.id),
                "code": tc.code,
                "name": tc.name,
                "priority": tc.priority,
                "type": tc.type,
                "repository_id": str(tc.repository_id),
                "repository_name": tc.repository.name if tc.repository_id and tc.repository else "",
                "product_id": (
                    str(tc.repository.product_id)
                    if tc.repository_id and tc.repository and tc.repository.product_id
                    else None
                ),
                "product_name": (
                    tc.repository.product.name
                    if tc.repository_id and tc.repository and tc.repository.product
                    else ""
                ),
                "module_id": str(tc.module_id) if tc.module_id else None,
                "module_name": tc.module.name if tc.module_id and tc.module else None,
                "latest_execution_result": raw_res,
                "execution_status": _map_execution_result_key(raw_res),
            }
        )
    return results


def list_linked_test_cases(*, project_id, customer_requirement_id):
    qs = annotate_test_cases_latest_result(
        TestCase.objects.filter(
            customer_requirement_links__project_id=project_id,
            customer_requirement_links__customer_requirement_id=customer_requirement_id,
            customer_requirement_links__deleted_at__isnull=True,
            repository__deleted_at__isnull=True,
        ).select_related("repository", "repository__product", "module")
    ).order_by("-customer_requirement_links__created_at")
    return serialize_linked_test_case_rows(qs)


def list_candidate_test_cases(
    *,
    project_id,
    customer_requirement_id=None,
    product_id=None,
    repository_id=None,
    search="",
    limit=100,
):
    repo_ids = list(project_case_repository_ids(project_id, product_id=product_id))
    if not repo_ids:
        return []
    qs = TestCase.objects.filter(
        repository_id__in=repo_ids,
        repository__deleted_at__isnull=True,
    ).select_related("repository", "repository__product", "module")
    if repository_id:
        qs = qs.filter(repository_id=repository_id)
    if customer_requirement_id:
        linked_ids = CustomerRequirementTestCase.objects.filter(
            project_id=project_id,
            customer_requirement_id=customer_requirement_id,
        ).values_list("test_case_id", flat=True)
        qs = qs.exclude(id__in=linked_ids)
    q = (search or "").strip()
    if q:
        qs = qs.filter(Q(code__icontains=q) | Q(name__icontains=q))
    qs = annotate_test_cases_latest_result(qs.order_by("-updated_at", "-created_at")[:limit])
    return serialize_linked_test_case_rows(qs)


def link_test_cases(*, project_id, customer_requirement_id, test_case_ids, actor):
    wanted = list(dict.fromkeys(str(item) for item in test_case_ids if item))
    if not wanted:
        return []
    with transaction.atomic():
        req = _locked_editable_customer_requirement(project_id, customer_requirement_id)
        allowed_repo_ids = set(project_case_repository_ids(project_id))
        cases = list(
            TestCase.objects.filter(
                pk__in=wanted,
                repository_id__in=allowed_repo_ids,
                repository__deleted_at__isnull=True,
            )
        )
        found = {str(c.pk) for c in cases}
        missing = [cid for cid in wanted if cid not in found]
        if missing:
            raise CustomerRequirementError(
                "部分测试用例不存在或不属于本项目已关联产品的用例库",
                code="CUSTOMER_REQUIREMENT_TEST_CASE_INVALID",
                detail={"test_case_ids": missing},
            )
        existing = set(
            CustomerRequirementTestCase.objects.filter(
                customer_requirement=req, test_case__in=cases
            ).values_list("test_case_id", flat=True)
        )
        added_codes = []
        for tc in cases:
            if tc.pk in existing:
                continue
            CustomerRequirementTestCase.objects.create(
                workspace_id=req.workspace_id,
                project_id=project_id,
                customer_requirement=req,
                test_case=tc,
                created_by=actor,
                updated_by=actor,
            )
            added_codes.append(tc.code)
        if added_codes:
            record_customer_lifecycle_log(
                req,
                actor=actor,
                action=f"关联测试用例 {'、'.join(added_codes)}",
                tone=CustomerRequirementAuditTone.INFO,
                verb="linked",
                field="test_case",
            )
    return list_linked_test_cases(
        project_id=project_id, customer_requirement_id=customer_requirement_id
    )


def unlink_test_case(*, project_id, customer_requirement_id, test_case_id, actor):
    with transaction.atomic():
        req = _locked_editable_customer_requirement(project_id, customer_requirement_id)
        link = (
            CustomerRequirementTestCase.objects.filter(
                customer_requirement=req, test_case_id=test_case_id
            )
            .select_related("test_case")
            .first()
        )
        if link is None:
            return False
        tc_code = link.test_case.code if link.test_case else str(test_case_id)
        CustomerRequirementTestCase.objects.filter(pk=link.pk).delete(soft=False)
        record_customer_lifecycle_log(
            req,
            actor=actor,
            action=f"取消关联测试用例 {tc_code}",
            tone=CustomerRequirementAuditTone.WARN,
            verb="unlinked",
            field="test_case",
        )
    return True


def list_linked_risks(*, project_id, customer_requirement_id):
    from plane.app.serializers.risk import RiskListSerializer

    risks = (
        Risk.objects.filter(
            project_id=project_id,
            customer_requirement_links__customer_requirement_id=customer_requirement_id,
            customer_requirement_links__deleted_at__isnull=True,
        )
        .select_related("proposer", "owner")
        .prefetch_related("stakeholders")
        .order_by("-customer_requirement_links__created_at")
    )
    return RiskListSerializer(risks, many=True).data


def link_risks(*, project_id, customer_requirement_id, risk_ids, actor):
    wanted = list(dict.fromkeys(str(item) for item in risk_ids if item))
    if not wanted:
        return []
    with transaction.atomic():
        req = _locked_editable_customer_requirement(project_id, customer_requirement_id)
        risks = list(Risk.objects.filter(project_id=project_id, pk__in=wanted))
        found = {str(r.pk) for r in risks}
        missing = [rid for rid in wanted if rid not in found]
        if missing:
            raise CustomerRequirementError(
                "部分风险不存在或不属于本项目",
                code="CUSTOMER_REQUIREMENT_RISK_INVALID",
                detail={"risk_ids": missing},
            )
        existing = set(
            CustomerRequirementRisk.objects.filter(
                customer_requirement=req, risk__in=risks
            ).values_list("risk_id", flat=True)
        )
        added_labels = []
        for risk in risks:
            if risk.pk in existing:
                continue
            CustomerRequirementRisk.objects.create(
                workspace_id=req.workspace_id,
                project_id=project_id,
                customer_requirement=req,
                risk=risk,
                created_by=actor,
                updated_by=actor,
            )
            added_labels.append(risk.code or risk.name)
        if added_labels:
            record_customer_lifecycle_log(
                req,
                actor=actor,
                action=f"关联风险 {'、'.join(added_labels)}",
                tone=CustomerRequirementAuditTone.WARN,
                verb="linked",
                field="risk",
            )
    return list_linked_risks(
        project_id=project_id, customer_requirement_id=customer_requirement_id
    )


def unlink_risk(*, project_id, customer_requirement_id, risk_id, actor):
    with transaction.atomic():
        req = _locked_editable_customer_requirement(project_id, customer_requirement_id)
        link = (
            CustomerRequirementRisk.objects.filter(
                customer_requirement=req, risk_id=risk_id
            )
            .select_related("risk")
            .first()
        )
        if link is None:
            return False
        label = (link.risk.code or link.risk.name) if link.risk else str(risk_id)
        CustomerRequirementRisk.objects.filter(pk=link.pk).delete(soft=False)
        record_customer_lifecycle_log(
            req,
            actor=actor,
            action=f"取消关联风险 {label}",
            tone=CustomerRequirementAuditTone.WARN,
            verb="unlinked",
            field="risk",
        )
    return True
