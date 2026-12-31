"""客户需求全生命周期工作台专属 API 视图。

提供：
- 单条客户需求全周期工作台聚合详情（/workbench/）
- 手动切换/恢复 6 阶段生命周期（/lifecycle-stage/）
- 多人需求分析 CRUD 与一键绑定已创建的需求澄清（/analyses/）
- 结构化验收标准 CRUD 与验收结论判定（/acceptance-criteria/）
- 关联测试用例与项目候选池检索（/test-cases/ & /customer-requirement-candidate-cases/）
- 关联项目风险（/risks/）
- 全周期客户需求台账 UTF-8 CSV 导出（/csv/）
"""

import csv
import io

from django.db import transaction
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission
from plane.app.serializers.customer_requirement_workbench import (
    CustomerRequirementAcceptanceCriterionCreateSerializer,
    CustomerRequirementAcceptanceCriterionSerializer,
    CustomerRequirementAcceptanceCriterionUpdateSerializer,
    CustomerRequirementAnalysisClarificationLinkSerializer,
    CustomerRequirementAnalysisSerializer,
    CustomerRequirementAnalysisWriteSerializer,
    CustomerRequirementLifecycleLogSerializer,
    CustomerRequirementLifecycleStageWriteSerializer,
)
from plane.app.serializers.requirement import RequirementSerializer
from plane.app.serializers.requirement_change import (
    RequirementChangeRequestDetailSerializer,
    RequirementVersionSerializer,
)
from plane.app.serializers.user import UserLiteSerializer
from plane.app.views.base import BaseAPIView, BaseViewSet
from plane.app.views.customer_requirement.base import EDIT, VIEW, error_response
from plane.app.views.requirement.base import ProjectCustomerRequirementViewSet
from plane.app.views.requirement.change import change_requests_with_relations
from plane.app.views.requirement.issue import lightweight_issue_rows
from plane.app.views.requirement.mixins import (
    can_view_customer_requirements,
    can_write_customer_requirements,
    get_scoped_project,
    resolve_row_layer,
)
from plane.app.views.requirement.row_base import annotate_pending
from plane.db.models import (
    CustomerRequirementAcceptanceCriterion,
    CustomerRequirementAnalysis,
    CustomerRequirementAuditTone,
    CustomerRequirementDevRequirement,
    CustomerRequirementLifecycleLog,
    CustomerRequirementLifecycleStage,
    CustomerRequirementVerifyStatus,
    Issue,
    Requirement,
    RequirementChangeStatus,
    RequirementClarification,
    RequirementClarificationCustomerRequirement,
    RequirementItemStatus,
    RequirementVersion,
    TestCase,
    User,
)
from plane.utils.customer_requirement import CustomerRequirementError
from plane.utils.customer_requirement_workbench import (
    APPROVAL_CN_LABELS,
    DEFECT_CATEGORY_NAME,
    LIFECYCLE_STAGE_META,
    PRIORITY_CN_LABELS,
    VERIFY_METHOD_LABELS,
    bump_customer_requirement_for_ac_change,
    compute_live_baseline_diffs,
    format_origin_ref,
    link_risks,
    link_test_cases,
    list_candidate_test_cases,
    list_linked_risks,
    list_linked_test_cases,
    prefetch_customer_workbench_metrics,
    record_customer_lifecycle_log,
    resolve_member_role_label,
    unlink_risk,
    unlink_test_case,
)
from plane.utils.qa import project_case_repository_ids
from plane.utils.requirement import RequirementScopeHandle
from plane.utils.requirement_clarification import (
    annotate_customer_requirement_clarification_count,
)


def _get_customer_requirement_or_none(project_id, requirement_id, *, for_update=False):
    qs = Requirement.objects.filter(project_id=project_id, pk=requirement_id)
    if for_update:
        qs = qs.select_for_update()
    return qs.first()


def _fmt_short_time(dt):
    if not dt:
        return "—"
    local_dt = timezone.localtime(dt)
    return local_dt.strftime("%m-%d %H:%M")


def _user_name(user):
    if not user:
        return "未分配"
    return user.display_name or user.first_name or user.email or "成员"


def _build_lifecycle_steps(
    row, *, metrics, analyses, versions, assignee_user, creator_user, test_cases=None
):
    stage_key = metrics["lifecycle_stage"]
    active_meta = next(
        (m for m in LIFECYCLE_STAGE_META if m["key"] == stage_key),
        LIFECYCLE_STAGE_META[0],
    )
    active_num = active_meta["num"]
    cs = metrics["consensus_summary"]
    ac = metrics["acceptance_summary"]
    im = metrics["implementation_summary"]
    c_cnt = metrics.get("clarification_count") or 0

    latest_analysis = analyses[-1] if analyses else None
    latest_version = versions[0] if versions else None

    is_closed = row.status == RequirementItemStatus.CLOSED
    close_reason_label = (
        (row.close_reason.label or "").strip()
        if is_closed and row.close_reason_id and row.close_reason
        else ""
    )
    is_completed_close = is_closed and close_reason_label in ("", "已完成")

    linked_tcs = test_cases or []
    tc_total = len(linked_tcs) if test_cases is not None else (im.get("test_case_count") or 0)
    tc_passed = sum(1 for tc in linked_tcs if tc.get("execution_status") == "passed")
    tc_failed = sum(1 for tc in linked_tcs if tc.get("execution_status") == "failed")

    def _resolve_step_state(step_key, step_num):
        """关闭前后统一的阶段状态判定：确实已完成标 done，未完成/缺失且已被跳过或已关闭标 skipped。"""
        if step_key == "closed":
            if is_closed:
                return "done" if is_completed_close else "closed"
            return "pending"

        missing_state = (
            "skipped"
            if (is_closed or step_num < active_num)
            else ("active" if step_num == active_num else "pending")
        )

        if step_key == "intake":
            return "active" if (not is_closed and active_num == 1) else "done"

        if step_key == "align":
            if cs["total"] > 0:
                if not is_closed and cs["question"] > 0:
                    return "active"
                return "done"
            if c_cnt > 0:
                return "done" if (is_closed or step_num < active_num) else "active"
            return missing_state

        if step_key == "review":
            eff_approval = row.effective_approval_state
            if eff_approval == "rejected":
                return "rejected"
            if row.pending_change_item_id is not None:
                return "active"
            if row.approved_version is not None:
                return "done"
            return missing_state

        if step_key == "implement":
            if im["total"] > 0:
                if im["pct"] == 100:
                    return "done"
                return "skipped" if is_closed else "active"
            return missing_state

        if step_key == "verify":
            ac_done = ac["total"] > 0 and ac["passed"] == ac["total"]
            tc_done = tc_total > 0 and tc_passed == tc_total
            if ac_done or tc_done:
                return "done"
            if ac["total"] > 0 or tc_total > 0:
                return "skipped" if is_closed else "active"
            return missing_state

        return missing_state

    steps = []
    for meta in LIFECYCLE_STAGE_META:
        key = meta["key"]
        num = meta["num"]
        state = _resolve_step_state(key, num)
        state_label = (close_reason_label or "已完成") if (is_closed and key == "closed") else None

        owner_name = _user_name(assignee_user)
        time_label = "—"
        summary = "—"

        if key == "intake":
            owner_name = _user_name(creator_user)
            time_label = _fmt_short_time(row.created_at)
            origin_txt = format_origin_ref(row.origin_ref)
            summary = origin_txt if origin_txt else "已录入需求"
        elif key == "align":
            acpl = metrics.get("analysis_completion") or {}
            missing_cnt = len(acpl.get("missing_ids") or [])
            assignee_cnt = len(acpl.get("assignee_ids") or [])
            if latest_analysis and latest_analysis.author:
                owner_name = _user_name(latest_analysis.author)
                time_label = _fmt_short_time(latest_analysis.updated_at)
            if not acpl.get("is_complete"):
                if assignee_cnt == 0:
                    summary = "待指派负责人"
                else:
                    summary = f"缺 {missing_cnt} 人分析"
                    if cs["question"] > 0:
                        summary += f" · {cs['question']} 疑问"
            elif cs["total"] > 0:
                summary = f"{cs['aligned']}/{cs['total']} 已一致"
                if cs["question"] > 0:
                    summary += f" · {cs['question']} 疑问"
            elif c_cnt > 0:
                summary = f"关联 {c_cnt} 单澄清"
            else:
                summary = "待撰写需求分析"
        elif key == "review":
            if row.pending_change_item_id:
                time_label = "评审中"
                summary = "变更单待审批"
            elif latest_version:
                if latest_version.created_by:
                    owner_name = _user_name(latest_version.created_by)
                time_label = _fmt_short_time(latest_version.created_at)
                if row.effective_approval_state == "rejected":
                    summary = f"v{row.approved_version} 基线（新变更已驳回）"
                elif row.effective_approval_state == "modified":
                    summary = f"v{row.approved_version} 基线（有未提改动）"
                else:
                    summary = f"v{row.approved_version} 基线已通过"
            elif row.effective_approval_state == "rejected":
                time_label = "未通过"
                summary = "待修订重提"
            else:
                time_label = "待提交"
                summary = "草稿态"
        elif key == "implement":
            if im["total"] > 0:
                time_label = "已完成" if im["pct"] == 100 else "进行中"
                summary = f"研发进度 {im['pct']}%（{im['done']}/{im['total']}）"
            else:
                time_label = "待拆解" if state == "active" else "未开始"
                summary = "待拆解研发需求/任务"
        elif key == "verify":
            if ac["total"] > 0 and tc_total > 0:
                if (ac["passed"] == ac["total"]) or (tc_passed == tc_total):
                    time_label = "已达标"
                elif (ac["passed"] + ac["failed"] + tc_passed + tc_failed) > 0:
                    time_label = "测试验收中"
                else:
                    time_label = "待验收"
                summary = f"验收 {ac['passed']}/{ac['total']} · 用例 {tc_passed}/{tc_total}"
            elif ac["total"] > 0:
                time_label = (
                    "全部通过"
                    if ac["passed"] == ac["total"]
                    else ("验收中" if (ac["passed"] + ac["failed"]) > 0 else "待验收")
                )
                summary = f"已验 {ac['passed']}/{ac['total']}"
                if ac["failed"] > 0:
                    summary += f" · {ac['failed']} 未过"
            elif tc_total > 0:
                time_label = (
                    "全部通过"
                    if tc_passed == tc_total
                    else ("测试中" if (tc_passed + tc_failed) > 0 else "待测试")
                )
                summary = f"用例 {tc_passed}/{tc_total} 成功"
                if tc_failed > 0:
                    summary += f" · {tc_failed} 失败"
            else:
                time_label = "未规划"
                summary = "暂无用例或验收标准"
        elif key == "closed":
            if is_closed:
                time_label = _fmt_short_time(row.closed_at or row.updated_at)
                note = (row.close_reason_note or "").strip()
                if note:
                    summary = note
                elif is_completed_close:
                    summary = "已完成并归档"
                elif close_reason_label == "重复":
                    summary = "重复需求，已关闭归档"
                elif close_reason_label == "不做":
                    summary = "确认不做，已关闭归档"
                elif close_reason_label == "已取消":
                    summary = "需求已取消并归档"
                else:
                    summary = f"以「{close_reason_label}」关闭归档"
            else:
                time_label = "未关闭"
                summary = "待验收闭环"

        step_payload = {
            "key": key,
            "num": num,
            "name": meta["name"],
            "state": state,
            "owner_name": owner_name,
            "time_label": time_label,
            "summary": summary,
        }
        if state_label:
            step_payload["state_label"] = state_label
        steps.append(step_payload)
    return steps


class CustomerRequirementWorkbenchAPIView(BaseAPIView):
    """一次请求返回单条客户需求的全生命周期工作台详情。"""

    def get(self, request, slug, project_id, pk):
        project = get_scoped_project(request.user, slug=slug, project_id=project_id)
        if project is None:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        if not can_view_customer_requirements(request.user, project):
            return Response({"error": "您没有查看客户需求的权限。"}, status=status.HTTP_403_FORBIDDEN)

        scope = RequirementScopeHandle.for_project(project)
        layer = resolve_row_layer(scope)
        row = (
            annotate_customer_requirement_clarification_count(
                annotate_pending(layer.queryset)
            )
            .select_related("assignee", "created_by", "close_reason")
            .filter(id=pk)
            .first()
        )
        if row is None:
            return Response({"error": "Requirement not found."}, status=status.HTTP_404_NOT_FOUND)

        viewset_helper = ProjectCustomerRequirementViewSet()
        viewset_helper.request = request
        viewset_helper.kwargs = {"slug": slug, "project_id": project_id}
        row_ctx = viewset_helper._row_context(layer, scope, [row])
        serialized_req = RequirementSerializer(row, context=row_ctx).data
        metrics = (row_ctx.get("customer_workbench_metrics") or {}).get(str(row.id)) or (
            prefetch_customer_workbench_metrics([row]).get(str(row.id))
        )

        # 1. 多人需求分析
        analyses = list(
            CustomerRequirementAnalysis.objects.filter(requirement_id=row.id)
            .select_related("author", "linked_clarification")
            .order_by("created_at", "id")
        )

        # 2. 结构化验收标准
        acceptance_criteria = list(
            CustomerRequirementAcceptanceCriterion.objects.filter(requirement_id=row.id)
            .select_related("verifier", "test_case")
            .order_by("sort_order", "created_at", "id")
        )

        # 3. 关联研发需求、任务、测试用例、缺陷、风险
        dev_links = list(
            CustomerRequirementDevRequirement.objects.filter(
                project_id=project.id,
                customer_requirement_id=row.id,
                requirement__deleted_at__isnull=True,
            )
            .select_related("requirement", "requirement__product", "requirement__assignee")
            .order_by("-created_at")
        )
        dev_requirements = []
        for link in dev_links:
            dreq = link.requirement
            prod_ident = dreq.product.identifier if dreq.product_id and dreq.product else "RD"
            dev_requirements.append(
                {
                    "id": str(dreq.id),
                    "display_id": f"{prod_ident}-{dreq.sequence_id}",
                    "title": dreq.title,
                    "status": dreq.status,
                    "priority": dreq.priority,
                    "product_id": str(dreq.product_id) if dreq.product_id else None,
                    "product_name": dreq.product.name if dreq.product_id and dreq.product else "",
                    "assignee_id": str(dreq.assignee_id) if dreq.assignee_id else None,
                    "assignee_detail": (
                        UserLiteSerializer(dreq.assignee).data if dreq.assignee_id and dreq.assignee else None
                    ),
                    "target_date": dreq.target_date.isoformat() if dreq.target_date else None,
                }
            )

        raw_issues = list(
            lightweight_issue_rows(
                Issue.objects.filter(
                    workspace_id=project.workspace_id,
                    project_id=project.id,
                    customer_requirement_links__customer_requirement_id=row.id,
                    customer_requirement_links__deleted_at__isnull=True,
                )
            )
        )
        issue_user_ids = {
            uid
            for item in raw_issues
            for uid in (item.get("assignee_ids") or [])
            if uid
        }
        issue_users = {
            str(u.id): UserLiteSerializer(u).data
            for u in User.objects.filter(id__in=issue_user_ids)
        } if issue_user_ids else {}

        tasks = []
        defects = []
        for item in raw_issues:
            assignees_detail = [
                issue_users[str(uid)]
                for uid in (item.get("assignee_ids") or [])
                if str(uid) in issue_users
            ]
            formatted_issue = {
                "id": str(item["id"]),
                "sequence_id": item["sequence_id"],
                "code": f"{project.identifier}-{item['sequence_id']}",
                "name": item["name"],
                "priority": item["priority"],
                "project_id": str(item["project_id"]),
                "type_id": str(item["type_id"]) if item.get("type_id") else None,
                "type_name": item.get("type_name") or "任务",
                "type_category_name": item.get("type_category_name") or "",
                "state_id": str(item["state_id"]) if item.get("state_id") else None,
                "state_name": item.get("state_name") or "",
                "state_group": item.get("state_group") or "unstarted",
                "state_color": item.get("state_color") or "#94a3b8",
                "assignee_ids": [str(uid) for uid in (item.get("assignee_ids") or [])],
                "assignees_detail": assignees_detail,
                "target_date": (
                    item["target_date"].isoformat() if item.get("target_date") else None
                ),
                "archived_at": item.get("archived_at"),
            }
            if item.get("type_category_name") == DEFECT_CATEGORY_NAME:
                defects.append(formatted_issue)
            else:
                tasks.append(formatted_issue)

        test_cases = list_linked_test_cases(
            project_id=project.id, customer_requirement_id=row.id
        )
        risks = list_linked_risks(
            project_id=project.id, customer_requirement_id=row.id
        )

        # 4. 关联需求澄清
        clarif_rows = list(
            RequirementClarification.objects.filter(
                customer_requirement_links__customer_requirement_id=row.id,
                customer_requirement_links__deleted_at__isnull=True,
            )
            .select_related("assignee", "proposer")
            .order_by("-created_at")
        )
        clarifications = [
            {
                "id": str(c.id),
                "code": c.code,
                "question_stripped": c.question_stripped or "",
                "answer_stripped": c.answer_stripped or "",
                "status": c.status,
                "open_date": c.open_date.isoformat() if c.open_date else None,
                "close_date": c.close_date.isoformat() if c.close_date else None,
                "assignee_id": str(c.assignee_id) if c.assignee_id else None,
                "assignee_detail": (
                    UserLiteSerializer(c.assignee).data if c.assignee_id and c.assignee else None
                ),
            }
            for c in clarif_rows
        ]

        # 5. 版本链、待审变更单、基线字段级差异与操作动态
        versions_qs = list(
            RequirementVersion.objects.filter(
                project_id=project.id, target_id=row.id
            )
            .select_related("created_by", "change_request", "schema_revision")
            .order_by("-version")
        )
        snap_ctx = {
            "request": request,
            "scope_identifier": f"{project.identifier}-UR",
            "is_customer_scope": True,
        }
        versions_data = RequirementVersionSerializer(
            versions_qs, many=True, context=snap_ctx
        ).data

        pending_cr_data = None
        pending_cr_id = getattr(row, "pending_change_request_id", None)
        if pending_cr_id:
            pending_cr = (
                change_requests_with_relations()
                .filter(project_id=project.id, id=pending_cr_id)
                .first()
            )
            if pending_cr is not None:
                pending_cr_data = RequirementChangeRequestDetailSerializer(
                    pending_cr, context=snap_ctx
                ).data

        baseline_diffs = compute_live_baseline_diffs(row)
        activities = list(
            CustomerRequirementLifecycleLog.objects.filter(requirement_id=row.id)
            .select_related("actor")
            .order_by("-created_at", "-id")[:100]
        )
        lifecycle_steps = _build_lifecycle_steps(
            row,
            metrics=metrics,
            analyses=analyses,
            versions=versions_qs,
            assignee_user=row.assignee if row.assignee_id else None,
            creator_user=row.created_by if row.created_by_id else None,
            test_cases=test_cases,
        )

        return Response(
            {
                "requirement": serialized_req,
                "lifecycle_steps": lifecycle_steps,
                "baseline_diffs": baseline_diffs,
                "analyses": CustomerRequirementAnalysisSerializer(
                    analyses, many=True
                ).data,
                "acceptance_criteria": CustomerRequirementAcceptanceCriterionSerializer(
                    acceptance_criteria, many=True
                ).data,
                "implementation": {
                    "summary": metrics["implementation_summary"],
                    "dev_requirements": dev_requirements,
                    "tasks": tasks,
                    "test_cases": test_cases,
                    "defects": defects,
                    "risks": risks,
                },
                "clarifications": clarifications,
                "versions": versions_data,
                "pending_change_request": pending_cr_data,
                "activities": CustomerRequirementLifecycleLogSerializer(
                    activities, many=True
                ).data,
            },
            status=status.HTTP_200_OK,
        )


class CustomerRequirementLifecycleStageAPIView(BaseAPIView):
    """手动调整客户需求所处的生命周期阶段（传 null 恢复自动派生）。不触发基线重审。"""

    def patch(self, request, slug, project_id, pk):
        project = get_scoped_project(request.user, slug=slug, project_id=project_id)
        if project is None:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        if not can_write_customer_requirements(request.user, project):
            return Response({"error": "您没有编辑项目客户需求的权限。"}, status=status.HTTP_403_FORBIDDEN)

        serializer = CustomerRequirementLifecycleStageWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        stage_val = serializer.validated_data.get("lifecycle_stage")

        with transaction.atomic():
            row = _get_customer_requirement_or_none(project.id, pk, for_update=True)
            if row is None:
                return Response({"error": "Requirement not found."}, status=status.HTTP_404_NOT_FOUND)
            if row.status == RequirementItemStatus.CLOSED:
                return Response(
                    {"error": "已关闭的需求固定处于「关闭与归档」阶段，请先重新打开。"},
                    status=status.HTTP_409_CONFLICT,
                )
            if stage_val == CustomerRequirementLifecycleStage.CLOSED:
                return Response(
                    {"error": "切换至「关闭与归档」请通过关闭需求填写关闭原因。"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            row.lifecycle_stage_override = stage_val or None
            row.save(update_fields=["lifecycle_stage_override", "updated_at"])
            stage_name = dict(CustomerRequirementLifecycleStage.choices).get(
                stage_val, "自动推导"
            )
            record_customer_lifecycle_log(
                row,
                actor=request.user,
                action=(
                    f"将生命周期阶段设为「{stage_name}」"
                    if stage_val
                    else "恢复生命周期阶段为按业务实况自动推导"
                ),
                tone=CustomerRequirementAuditTone.INFO,
                verb="stage_changed",
                field="lifecycle_stage",
                new_value=stage_val or "auto",
            )

        metrics = prefetch_customer_workbench_metrics([row]).get(str(row.id)) or {}
        return Response(
            {
                "id": str(row.id),
                "lifecycle_stage": metrics.get("lifecycle_stage"),
                "lifecycle_stage_override": row.lifecycle_stage_override,
            },
            status=status.HTTP_200_OK,
        )


class CustomerRequirementAnalysisViewSet(BaseViewSet):
    """多人需求分析卡片读写与一键绑定需求澄清。"""

    model = CustomerRequirementAnalysis

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, requirement_id):
        rows = CustomerRequirementAnalysis.objects.filter(
            project_id=project_id, requirement_id=requirement_id
        ).select_related("author", "linked_clarification")
        return Response(
            CustomerRequirementAnalysisSerializer(rows, many=True).data,
            status=status.HTTP_200_OK,
        )

    def upsert(self, request, slug, project_id, requirement_id):
        """任何持有客户需求查看或编辑权限的项目活跃成员均可撰写/更新本人需求分析。"""
        project = get_scoped_project(request.user, slug=slug, project_id=project_id)
        if project is None:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        if not can_view_customer_requirements(request.user, project):
            return Response({"error": "您没有参与该项目的权限。"}, status=status.HTTP_403_FORBIDDEN)

        serializer = CustomerRequirementAnalysisWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        validated = serializer.validated_data

        with transaction.atomic():
            req = _get_customer_requirement_or_none(
                project.id, requirement_id, for_update=True
            )
            if req is None:
                return Response({"error": "客户需求不存在。"}, status=status.HTTP_404_NOT_FOUND)
            if req.status == RequirementItemStatus.CLOSED:
                return Response(
                    {"error": "客户需求已关闭，无法新增或修改需求分析。"},
                    status=status.HTTP_409_CONFLICT,
                )

            role_label = (validated.get("role_label") or "").strip() or resolve_member_role_label(
                project.workspace_id, project.id, request.user
            )
            existing = (
                CustomerRequirementAnalysis.objects.select_for_update()
                .filter(requirement_id=req.id, author=request.user)
                .first()
            )
            if existing is not None:
                existing.role_label = role_label
                existing.stance = validated["stance"]
                existing.content = validated["content"]
                existing.assumptions = validated["assumptions"]
                existing.updated_by = request.user
                existing.save(
                    update_fields=[
                        "role_label",
                        "stance",
                        "content",
                        "assumptions",
                        "updated_at",
                        "updated_by",
                    ]
                )
                analysis = existing
            else:
                analysis = CustomerRequirementAnalysis.objects.create(
                    workspace_id=project.workspace_id,
                    project_id=project.id,
                    requirement=req,
                    author=request.user,
                    role_label=role_label,
                    stance=validated["stance"],
                    content=validated["content"],
                    assumptions=validated["assumptions"],
                    created_by=request.user,
                    updated_by=request.user,
                )

            stance_lbl = "理解一致" if validated["stance"] == "aligned" else "存在疑问"
            record_customer_lifecycle_log(
                req,
                actor=request.user,
                action=f"在「需求分析」表态：{stance_lbl}",
                tone=(
                    CustomerRequirementAuditTone.OK
                    if validated["stance"] == "aligned"
                    else CustomerRequirementAuditTone.WARN
                ),
                verb="analysis_upserted",
                field="analysis",
                new_value=validated["stance"],
            )

        all_analyses = list(
            CustomerRequirementAnalysis.objects.filter(requirement_id=req.id)
            .select_related("author", "linked_clarification")
            .order_by("created_at", "id")
        )
        metrics = prefetch_customer_workbench_metrics([req]).get(str(req.id)) or {}
        return Response(
            {
                "analysis": CustomerRequirementAnalysisSerializer(analysis).data,
                "analyses": CustomerRequirementAnalysisSerializer(
                    all_analyses, many=True
                ).data,
                "consensus_summary": metrics.get("consensus_summary"),
                "lifecycle_stage": metrics.get("lifecycle_stage"),
            },
            status=status.HTTP_200_OK,
        )

    def destroy(self, request, slug, project_id, requirement_id, analysis_id):
        project = get_scoped_project(request.user, slug=slug, project_id=project_id)
        if project is None:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        analysis = CustomerRequirementAnalysis.objects.filter(
            project_id=project.id, requirement_id=requirement_id, pk=analysis_id
        ).first()
        if analysis is None:
            return Response({"error": "需求分析不存在。"}, status=status.HTTP_404_NOT_FOUND)
        if analysis.author_id != request.user.id and not can_write_customer_requirements(
            request.user, project
        ):
            return Response({"error": "仅作者本人或具有编辑权限的成员可删除。"}, status=status.HTTP_403_FORBIDDEN)

        req = _get_customer_requirement_or_none(project.id, requirement_id)
        if req and req.status == RequirementItemStatus.CLOSED:
            return Response({"error": "客户需求已关闭，无法删除需求分析。"}, status=status.HTTP_409_CONFLICT)

        analysis.delete()
        if req:
            record_customer_lifecycle_log(
                req,
                actor=request.user,
                action="删除了一条需求分析记录",
                tone=CustomerRequirementAuditTone.WARN,
                verb="analysis_deleted",
                field="analysis",
            )
        return Response(status=status.HTTP_204_NO_CONTENT)

    def link_clarification(self, request, slug, project_id, requirement_id, analysis_id):
        """将一键创建（或选择）的需求澄清单绑定回写到该条疑问分析卡片，并确保双向关联与动态留痕。"""
        project = get_scoped_project(request.user, slug=slug, project_id=project_id)
        if project is None:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        if not can_view_customer_requirements(request.user, project):
            return Response({"error": "无权操作。"}, status=status.HTTP_403_FORBIDDEN)

        serializer = CustomerRequirementAnalysisClarificationLinkSerializer(
            data=request.data
        )
        serializer.is_valid(raise_exception=True)
        clarif_id = serializer.validated_data["clarification_id"]

        with transaction.atomic():
            req = _get_customer_requirement_or_none(
                project.id, requirement_id, for_update=True
            )
            if req is None:
                return Response({"error": "客户需求不存在。"}, status=status.HTTP_404_NOT_FOUND)
            if req.status == RequirementItemStatus.CLOSED:
                return Response({"error": "客户需求已关闭。"}, status=status.HTTP_409_CONFLICT)

            analysis = (
                CustomerRequirementAnalysis.objects.select_for_update()
                .filter(project_id=project.id, requirement_id=req.id, pk=analysis_id)
                .first()
            )
            if analysis is None:
                return Response({"error": "需求分析不存在。"}, status=status.HTTP_404_NOT_FOUND)

            clarification = RequirementClarification.objects.filter(
                workspace_id=project.workspace_id, pk=clarif_id
            ).first()
            if clarification is None:
                return Response({"error": "需求澄清单不存在。"}, status=status.HTTP_404_NOT_FOUND)

            # 确保客户需求与该需求澄清存在多对多关联
            if not RequirementClarificationCustomerRequirement.objects.filter(
                clarification=clarification, customer_requirement=req
            ).exists():
                RequirementClarificationCustomerRequirement.objects.create(
                    workspace_id=project.workspace_id,
                    clarification=clarification,
                    customer_requirement=req,
                    created_by=request.user,
                    updated_by=request.user,
                )

            analysis.linked_clarification = clarification
            analysis.updated_by = request.user
            analysis.save(update_fields=["linked_clarification", "updated_at", "updated_by"])

            record_customer_lifecycle_log(
                req,
                actor=request.user,
                action=f"从「需求分析」疑问发起关联需求澄清 {clarification.code}",
                tone=CustomerRequirementAuditTone.WARN,
                verb="converted_to_clarification",
                field="clarification",
                new_value=clarification.code,
                extra={"clarification_id": str(clarification.id)},
            )

        analysis = CustomerRequirementAnalysis.objects.select_related(
            "author", "linked_clarification"
        ).get(pk=analysis.pk)
        return Response(
            CustomerRequirementAnalysisSerializer(analysis).data,
            status=status.HTTP_200_OK,
        )


class CustomerRequirementAcceptanceCriterionViewSet(BaseViewSet):
    """结构化验收标准（AC）管理与结论判定。"""

    model = CustomerRequirementAcceptanceCriterion

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, requirement_id):
        rows = (
            CustomerRequirementAcceptanceCriterion.objects.filter(
                project_id=project_id, requirement_id=requirement_id
            )
            .select_related("verifier", "test_case")
            .order_by("sort_order", "created_at", "id")
        )
        return Response(
            CustomerRequirementAcceptanceCriterionSerializer(rows, many=True).data,
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(EDIT)
    def create(self, request, slug, project_id, requirement_id):
        serializer = CustomerRequirementAcceptanceCriterionCreateSerializer(
            data=request.data
        )
        serializer.is_valid(raise_exception=True)
        validated = serializer.validated_data

        with transaction.atomic():
            req = _get_customer_requirement_or_none(
                project_id, requirement_id, for_update=True
            )
            if req is None:
                return Response({"error": "客户需求不存在。"}, status=status.HTTP_404_NOT_FOUND)
            if req.pending_change_item_id:
                return Response(
                    {"error": "该客户需求正处于评审中，暂时无法新增验收标准。"},
                    status=status.HTTP_409_CONFLICT,
                )
            if req.status == RequirementItemStatus.CLOSED:
                return Response(
                    {"error": "该客户需求已关闭，无法新增验收标准。"},
                    status=status.HTTP_409_CONFLICT,
                )

            tc = None
            tc_id = validated.get("test_case_id")
            if tc_id:
                allowed_repos = set(project_case_repository_ids(project_id))
                tc = TestCase.objects.filter(
                    pk=tc_id, repository_id__in=allowed_repos
                ).first()
                if tc is None:
                    return Response(
                        {"test_case_id": "测试用例不存在或不属于本项目关联产品的用例库。"},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

            existing = list(
                CustomerRequirementAcceptanceCriterion.objects.filter(
                    requirement_id=req.id
                ).only("code", "sort_order")
            )
            max_idx = 0
            max_sort = 0.0
            for item in existing:
                max_sort = max(max_sort, item.sort_order or 0.0)
                if item.code and item.code.startswith("AC-"):
                    suffix = item.code[3:]
                    if suffix.isdigit():
                        max_idx = max(max_idx, int(suffix))
            next_idx = max(max_idx, len(existing)) + 1
            next_code = f"AC-{next_idx}"

            ac = CustomerRequirementAcceptanceCriterion.objects.create(
                workspace_id=req.workspace_id,
                project_id=project_id,
                requirement=req,
                code=next_code,
                text=validated["text"],
                method=validated["method"],
                test_case=tc,
                test_case_code=(
                    tc.code if tc else (validated.get("test_case_code") or "").strip()
                ),
                status=CustomerRequirementVerifyStatus.PENDING,
                sort_order=max_sort + 1000,
                created_by=request.user,
                updated_by=request.user,
            )
            bump_customer_requirement_for_ac_change(req, actor=request.user)
            record_customer_lifecycle_log(
                req,
                actor=request.user,
                action=f"新增验收标准 {next_code}",
                tone=CustomerRequirementAuditTone.INFO,
                verb="ac_created",
                field="acceptance_criteria",
                new_value=next_code,
            )

        ac = CustomerRequirementAcceptanceCriterion.objects.select_related(
            "verifier", "test_case"
        ).get(pk=ac.pk)
        return Response(
            CustomerRequirementAcceptanceCriterionSerializer(ac).data,
            status=status.HTTP_201_CREATED,
        )

    @allow_fine_permission(EDIT)
    def partial_update(self, request, slug, project_id, requirement_id, ac_id):
        serializer = CustomerRequirementAcceptanceCriterionUpdateSerializer(
            data=request.data
        )
        serializer.is_valid(raise_exception=True)
        validated = serializer.validated_data

        def_keys = {"text", "method", "test_case_id", "test_case_code"} & set(
            validated.keys()
        )
        has_status_change = "status" in validated

        with transaction.atomic():
            req = _get_customer_requirement_or_none(
                project_id, requirement_id, for_update=True
            )
            if req is None:
                return Response({"error": "客户需求不存在。"}, status=status.HTTP_404_NOT_FOUND)
            if req.status == RequirementItemStatus.CLOSED:
                return Response(
                    {"error": "该客户需求已关闭，内容与验收结论只读。"},
                    status=status.HTTP_409_CONFLICT,
                )
            ac = (
                CustomerRequirementAcceptanceCriterion.objects.select_for_update()
                .filter(project_id=project_id, requirement_id=req.id, pk=ac_id)
                .first()
            )
            if ac is None:
                return Response({"error": "验收标准不存在。"}, status=status.HTTP_404_NOT_FOUND)

            def_actually_changed = False
            update_fields = ["updated_at", "updated_by"]
            ac.updated_by = request.user

            if def_keys:
                if req.pending_change_item_id:
                    return Response(
                        {"error": "该客户需求正处于评审中，无法修改验收标准定义。"},
                        status=status.HTTP_409_CONFLICT,
                    )
                if "text" in validated and validated["text"] != ac.text:
                    ac.text = validated["text"]
                    update_fields.append("text")
                    def_actually_changed = True
                if "method" in validated and validated["method"] != ac.method:
                    ac.method = validated["method"]
                    update_fields.append("method")
                    def_actually_changed = True
                if "test_case_id" in validated:
                    tc_id = validated["test_case_id"]
                    tc = None
                    if tc_id:
                        allowed_repos = set(project_case_repository_ids(project_id))
                        tc = TestCase.objects.filter(
                            pk=tc_id, repository_id__in=allowed_repos
                        ).first()
                        if tc is None:
                            return Response(
                                {"test_case_id": "测试用例不存在或不属于本项目关联产品。"},
                                status=status.HTTP_400_BAD_REQUEST,
                            )
                    if ac.test_case_id != (tc.id if tc else None):
                        ac.test_case = tc
                        ac.test_case_code = tc.code if tc else ""
                        update_fields.extend(["test_case", "test_case_code"])
                        def_actually_changed = True
                elif "test_case_code" in validated:
                    next_code = (validated["test_case_code"] or "").strip()
                    if next_code != ac.test_case_code:
                        ac.test_case_code = next_code
                        if not next_code:
                            ac.test_case = None
                            update_fields.append("test_case")
                        update_fields.append("test_case_code")
                        def_actually_changed = True

            status_actually_changed = False
            if has_status_change and validated["status"] != ac.status:
                ac.status = validated["status"]
                if ac.status == CustomerRequirementVerifyStatus.PENDING:
                    ac.verifier = None
                    ac.verified_at = None
                else:
                    ac.verifier = request.user
                    ac.verified_at = timezone.now()
                update_fields.extend(["status", "verifier", "verified_at"])
                status_actually_changed = True

            ac.save(update_fields=list(dict.fromkeys(update_fields)))

            if def_actually_changed:
                bump_customer_requirement_for_ac_change(req, actor=request.user)
                record_customer_lifecycle_log(
                    req,
                    actor=request.user,
                    action=f"编辑验收标准 {ac.code} 定义（{VERIFY_METHOD_LABELS.get(ac.method, ac.method)}）",
                    tone=CustomerRequirementAuditTone.WARN,
                    verb="ac_updated",
                    field="acceptance_criteria",
                    new_value=ac.code,
                )

            if status_actually_changed:
                st_lbl = dict(CustomerRequirementVerifyStatus.choices).get(
                    ac.status, ac.status
                )
                tone = (
                    CustomerRequirementAuditTone.OK
                    if ac.status == CustomerRequirementVerifyStatus.PASSED
                    else (
                        CustomerRequirementAuditTone.DANGER
                        if ac.status == CustomerRequirementVerifyStatus.FAILED
                        else CustomerRequirementAuditTone.INFO
                    )
                )
                record_customer_lifecycle_log(
                    req,
                    actor=request.user,
                    action=f"将验收标准 {ac.code} 标记为「{st_lbl}」",
                    tone=tone,
                    verb="ac_verified",
                    field="acceptance_criteria",
                    new_value=ac.status,
                )

        ac = CustomerRequirementAcceptanceCriterion.objects.select_related(
            "verifier", "test_case"
        ).get(pk=ac.pk)
        return Response(
            CustomerRequirementAcceptanceCriterionSerializer(ac).data,
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(EDIT)
    def destroy(self, request, slug, project_id, requirement_id, ac_id):
        with transaction.atomic():
            req = _get_customer_requirement_or_none(
                project_id, requirement_id, for_update=True
            )
            if req is None:
                return Response({"error": "客户需求不存在。"}, status=status.HTTP_404_NOT_FOUND)
            if req.pending_change_item_id:
                return Response(
                    {"error": "该客户需求正处于评审中，无法删除验收标准。"},
                    status=status.HTTP_409_CONFLICT,
                )
            if req.status == RequirementItemStatus.CLOSED:
                return Response(
                    {"error": "该客户需求已关闭，无法删除验收标准。"},
                    status=status.HTTP_409_CONFLICT,
                )
            ac = CustomerRequirementAcceptanceCriterion.objects.filter(
                project_id=project_id, requirement_id=req.id, pk=ac_id
            ).first()
            if ac is None:
                return Response({"error": "验收标准不存在。"}, status=status.HTTP_404_NOT_FOUND)
            code = ac.code
            ac.delete()
            bump_customer_requirement_for_ac_change(req, actor=request.user)
            record_customer_lifecycle_log(
                req,
                actor=request.user,
                action=f"删除验收标准 {code}",
                tone=CustomerRequirementAuditTone.WARN,
                verb="ac_deleted",
                field="acceptance_criteria",
                old_value=code,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class CustomerRequirementTestCaseViewSet(BaseViewSet):
    """客户需求 ↔ 测试用例关联接口。"""

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, requirement_id):
        return Response(
            list_linked_test_cases(
                project_id=project_id, customer_requirement_id=requirement_id
            ),
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(EDIT)
    def create(self, request, slug, project_id, requirement_id):
        ids = request.data.get("test_cases")
        if not isinstance(ids, list) or not ids:
            return Response(
                {"error": "test_cases is required."}, status=status.HTTP_400_BAD_REQUEST
            )
        try:
            rows = link_test_cases(
                project_id=project_id,
                customer_requirement_id=requirement_id,
                test_case_ids=ids,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response(rows, status=status.HTTP_201_CREATED)

    @allow_fine_permission(EDIT)
    def destroy(self, request, slug, project_id, requirement_id, case_id):
        try:
            found = unlink_test_case(
                project_id=project_id,
                customer_requirement_id=requirement_id,
                test_case_id=case_id,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        if not found:
            return Response({"error": "Link not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(status=status.HTTP_204_NO_CONTENT)


class CustomerRequirementCandidateTestCasesAPIView(BaseAPIView):
    """检索本项目关联产品用例库中的可关联测试用例（带最新执行状态）。"""

    def get(self, request, slug, project_id):
        project = get_scoped_project(request.user, slug=slug, project_id=project_id)
        if project is None:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        if not can_view_customer_requirements(request.user, project):
            return Response({"error": "无权查看。"}, status=status.HTTP_403_FORBIDDEN)

        rows = list_candidate_test_cases(
            project_id=project.id,
            customer_requirement_id=request.query_params.get("customer_requirement_id"),
            product_id=request.query_params.get("product_id"),
            repository_id=request.query_params.get("repository_id"),
            search=request.query_params.get("search", ""),
            limit=min(int(request.query_params.get("limit") or 100), 200),
        )
        return Response(rows, status=status.HTTP_200_OK)


class CustomerRequirementRiskViewSet(BaseViewSet):
    """客户需求 ↔ 项目风险关联接口。"""

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, requirement_id):
        return Response(
            list_linked_risks(
                project_id=project_id, customer_requirement_id=requirement_id
            ),
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(EDIT)
    def create(self, request, slug, project_id, requirement_id):
        ids = request.data.get("risks")
        if not isinstance(ids, list) or not ids:
            return Response(
                {"error": "risks is required."}, status=status.HTTP_400_BAD_REQUEST
            )
        try:
            rows = link_risks(
                project_id=project_id,
                customer_requirement_id=requirement_id,
                risk_ids=ids,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response(rows, status=status.HTTP_201_CREATED)

    @allow_fine_permission(EDIT)
    def destroy(self, request, slug, project_id, requirement_id, risk_id):
        try:
            found = unlink_risk(
                project_id=project_id,
                customer_requirement_id=requirement_id,
                risk_id=risk_id,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        if not found:
            return Response({"error": "Link not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(status=status.HTTP_204_NO_CONTENT)


class CustomerRequirementCsvExportAPIView(BaseAPIView):
    """导出客户需求全周期台账（UTF-8 with BOM CSV），所见即所得跟随列表筛选条件。"""

    def get(self, request, slug, project_id):
        project = get_scoped_project(request.user, slug=slug, project_id=project_id)
        if project is None:
            return Response({"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        if not can_write_customer_requirements(
            request.user, project, PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_EXPORT
        ):
            return Response(
                {"error": "您没有导出项目客户需求的权限。"},
                status=status.HTTP_403_FORBIDDEN,
            )

        viewset = ProjectCustomerRequirementViewSet()
        viewset.request = request
        viewset.kwargs = {"slug": slug, "project_id": project_id}
        owner = RequirementScopeHandle.for_project(project)
        layer = viewset.resolve_layer(owner)
        query, error = viewset._row_query(request, owner, layer)
        if error is not None:
            return error

        qs = viewset.apply_scope_filters(
            request,
            annotate_customer_requirement_clarification_count(
                annotate_pending(viewset.list_base_queryset(owner, layer))
            ).select_related("module", "customer_category", "customer_source", "assignee"),
        )
        qs = query.apply(qs, layer)
        rows = list(qs[:5000])
        metrics_map = prefetch_customer_workbench_metrics(rows)
        stage_name_map = {m["key"]: m["name"] for m in LIFECYCLE_STAGE_META}
        csv_user_ids = {
            uid
            for m in metrics_map.values()
            for uid in (m.get("assignee_ids") or [])
        }
        csv_user_name_map = (
            {str(u.id): _user_name(u) for u in User.objects.filter(id__in=csv_user_ids)}
            if csv_user_ids
            else {}
        )
        from plane.db.models import DataDictionaryItem

        csv_stakeholder_ids = {
            str(sid)
            for r in rows
            for sid in (getattr(r, "customer_stakeholder_ids", None) or [])
            if sid
        }
        csv_stakeholder_label_map = (
            {
                str(item.id): item.label
                for item in DataDictionaryItem.objects.filter(
                    id__in=csv_stakeholder_ids
                ).only("id", "label")
            }
            if csv_stakeholder_ids
            else {}
        )

        buf = io.StringIO()
        buf.write("\ufeff")
        writer = csv.writer(buf)
        writer.writerow(
            [
                "编号",
                "标题",
                "所属模块",
                "需求分类",
                "需求来源",
                "需求相关方",
                "原始需求出处",
                "当前生命周期",
                "需求分析共识",
                "需求分析是否全员完成",
                "未填分析负责人",
                "验收标准通过率",
                "综合实现进度",
                "审批状态",
                "基线版本",
                "优先级",
                "负责人",
                "计划开始日期",
                "期望完成日期",
            ]
        )

        prefix = f"{project.identifier}-UR"
        for r in rows:
            m = metrics_map.get(str(r.id)) or {}
            cs = m.get("consensus_summary") or {"total": 0, "aligned": 0, "question": 0}
            acpl = m.get("analysis_completion") or {
                "assignee_ids": [],
                "missing_ids": [],
                "is_complete": False,
            }
            ac = m.get("acceptance_summary") or {"total": 0, "passed": 0}
            im = m.get("implementation_summary") or {"pct": 0}
            eff_app = r.effective_approval_state
            ver_str = f"v{r.approved_version}" if r.approved_version else "草稿(v1)"
            assignee_names = "、".join(
                csv_user_name_map.get(uid, "")
                for uid in (acpl.get("assignee_ids") or [])
                if csv_user_name_map.get(uid)
            ) or (_user_name(r.assignee) if r.assignee_id else "")
            missing_names = "、".join(
                csv_user_name_map.get(uid, "")
                for uid in (acpl.get("missing_ids") or [])
                if csv_user_name_map.get(uid)
            )
            stakeholder_names = "、".join(
                csv_stakeholder_label_map[str(sid)]
                for sid in (getattr(r, "customer_stakeholder_ids", None) or [])
                if str(sid) in csv_stakeholder_label_map
            )
            writer.writerow(
                [
                    f"{prefix}-{r.sequence_id}",
                    r.title or "",
                    r.module.name if r.module_id and r.module else "未归类",
                    r.customer_category.label if r.customer_category_id and r.customer_category else "",
                    r.customer_source.label if r.customer_source_id and r.customer_source else "",
                    stakeholder_names,
                    format_origin_ref(r.origin_ref),
                    stage_name_map.get(m.get("lifecycle_stage"), "提出与录入"),
                    f"{cs['aligned']}/{cs['total']}" + (f" ({cs['question']}疑问)" if cs["question"] else ""),
                    "已完成" if acpl.get("is_complete") else "未完成",
                    missing_names,
                    f"{ac['passed']}/{ac['total']}",
                    f"{im['pct']}%",
                    APPROVAL_CN_LABELS.get(eff_app, eff_app),
                    ver_str,
                    PRIORITY_CN_LABELS.get(r.priority, r.priority),
                    assignee_names,
                    r.start_date.isoformat() if r.start_date else "",
                    r.target_date.isoformat() if r.target_date else "",
                ]
            )

        filename = f"{project.identifier}_客户需求台账_{timezone.localtime().strftime('%Y%m%d')}.csv"
        response = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        from plane.utils.requirement_excel import attach_download_filename

        return attach_download_filename(response, filename)
