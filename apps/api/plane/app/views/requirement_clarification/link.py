"""需求澄清 ↔ 研发需求 / 客户需求 双向关联视图。"""

import uuid

from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey
from plane.app.permissions.base import PROJECT_DENIED, PRODUCT_DENIED, resolve_project_grant
from plane.app.serializers.requirement_clarification import RequirementClarificationListSerializer
from plane.app.views.base import BaseViewSet
from plane.app.views.requirement.mixins import get_scoped_product
from plane.db.models import (
    CustomerRequirement,
    Project,
    Requirement,
    RequirementClarification,
    RequirementClarificationCustomerRequirement,
    RequirementClarificationDevRequirement,
    RequirementProject,
    Workspace,
)
from plane.utils.product import has_product_permission
from plane.utils.requirement_clarification import (
    RequirementClarificationError,
    with_clarification_relations,
)
from plane.utils.requirement_clarification_link import (
    candidate_clarifications_for_customer_requirement,
    candidate_clarifications_for_dev_requirement,
    link_clarifications_to_customer_requirement,
    link_clarifications_to_dev_requirement,
    link_customer_requirements,
    link_dev_requirements,
    unlink_customer_requirement,
    unlink_dev_requirement,
)
from .base import ClarificationScopeMixin, EDIT, VIEW, _not_found, error_response

CR_VIEW = PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW
CR_EDIT = PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_EDIT


class ClarificationDevRequirementLinkViewSet(ClarificationScopeMixin, BaseViewSet):
    """需求澄清详情侧：管理本条澄清关联的研发需求。"""

    def create(self, request, slug, clarification_id, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(EDIT,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        req_ids = request.data.get("requirement_ids") or []
        if not isinstance(req_ids, list) or not req_ids:
            return Response({"error": "请选择至少一条研发需求。"}, status=status.HTTP_400_BAD_REQUEST)
        req_qs = Requirement.objects.filter(
            id__in=req_ids,
            workspace=scope["workspace"],
            deleted_at__isnull=True,
            product__isnull=False,
        ).select_related("product", "origin_product")
        if scope["kind"] == "product":
            req_qs = req_qs.filter(product=scope["product"])
        else:
            req_qs = req_qs.filter(
                requirement_projects__project=scope["project"],
                requirement_projects__deleted_at__isnull=True,
            ).distinct()
        reqs = list(req_qs)
        if len(reqs) != len(set(str(i) for i in req_ids)):
            return Response({"error": "包含不存在或不在当前范围内的研发需求。"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            link_dev_requirements(clarif, reqs, actor=request.user)
        except RequirementClarificationError as exc:
            return error_response(exc)
        fresh = with_clarification_relations(
            RequirementClarification.objects.filter(pk=clarif.pk), include_detail=True
        ).first()
        return Response(self._serialize_detail(request, scope, fresh), status=status.HTTP_200_OK)

    def destroy(self, request, slug, clarification_id, requirement_id, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(EDIT,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        req = Requirement.objects.filter(
            id=requirement_id,
            workspace=scope["workspace"],
            deleted_at__isnull=True,
            product__isnull=False,
        ).first()
        if req is None:
            return Response({"error": "研发需求不存在。"}, status=status.HTTP_404_NOT_FOUND)
        if scope["kind"] == "product":
            if req.product_id != scope["product"].id:
                return Response(
                    {"error": "包含不存在或不在当前范围内的研发需求。"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        elif not RequirementProject.objects.filter(
            project=scope["project"],
            requirement_id=req.id,
            deleted_at__isnull=True,
        ).exists():
            return Response(
                {"error": "包含不存在或不在当前范围内的研发需求。"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        unlink_dev_requirement(clarif, requirement_id, actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ClarificationCustomerRequirementLinkViewSet(ClarificationScopeMixin, BaseViewSet):
    """需求澄清详情侧（项目路由）：管理本条澄清关联的客户需求。"""

    def create(self, request, slug, project_id, clarification_id):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, required_keys=(EDIT,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        cr_ids = request.data.get("customer_requirement_ids") or []
        if not isinstance(cr_ids, list) or not cr_ids:
            return Response({"error": "请选择至少一条客户需求。"}, status=status.HTTP_400_BAD_REQUEST)
        crs = list(
            CustomerRequirement.objects.filter(
                id__in=cr_ids, workspace=scope["workspace"], project=scope["project"], deleted_at__isnull=True
            )
        )
        if len(crs) != len(set(str(i) for i in cr_ids)):
            return Response({"error": "包含不存在的客户需求。"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            link_customer_requirements(clarif, crs, actor=request.user)
        except RequirementClarificationError as exc:
            return error_response(exc)
        fresh = with_clarification_relations(
            RequirementClarification.objects.filter(pk=clarif.pk), include_detail=True
        ).first()
        return Response(self._serialize_detail(request, scope, fresh), status=status.HTTP_200_OK)

    def destroy(self, request, slug, project_id, clarification_id, customer_requirement_id):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, required_keys=(EDIT,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        try:
            unlink_customer_requirement(clarif, customer_requirement_id, actor=request.user)
        except RequirementClarificationError as exc:
            return error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)


class DevRequirementClarificationsViewSet(BaseViewSet):
    """研发需求详情侧：查看 / 候选搜索 / 关联 / 解除关联需求澄清（项目侧与产品侧共用）。"""

    def _get_requirement_and_check(self, request, slug, product_id, requirement_id, *, need_edit=False):
        product = get_scoped_product(request.user, slug=slug, product_id=product_id)
        if product is None:
            return None, None, None, set(), _not_found("产品")

        req = (
            Requirement.objects.filter(
                id=requirement_id, workspace__slug=slug, product=product, deleted_at__isnull=True
            )
            .select_related("product", "origin_product")
            .first()
        )
        if req is None:
            return None, None, None, set(), _not_found("研发需求")

        raw_project_id = request.query_params.get("project_id") or request.data.get("project_id")
        perm_needed = EDIT if need_edit else VIEW
        visible_cr_project_ids = set()

        if raw_project_id:
            try:
                scoped_project_uuid = uuid.UUID(str(raw_project_id))
            except (ValueError, TypeError):
                return None, None, None, set(), Response({"error": "项目参数无效。"}, status=status.HTTP_400_BAD_REQUEST)
            # 必须确认该研发需求确实已关联到传入项目，且当前用户对该项目具备对应权限
            if not RequirementProject.objects.filter(
                workspace__slug=slug,
                project_id=scoped_project_uuid,
                requirement_id=req.id,
                deleted_at__isnull=True,
            ).exists():
                return None, None, None, set(), Response({"error": PROJECT_DENIED}, status=status.HTTP_403_FORBIDDEN)
            grant_keys = set(resolve_project_grant(request.user, slug, str(scoped_project_uuid)).keys)
            if perm_needed.value not in grant_keys:
                return None, None, None, set(), Response({"error": PROJECT_DENIED}, status=status.HTTP_403_FORBIDDEN)
            if CR_VIEW.value in grant_keys:
                visible_cr_project_ids.add(scoped_project_uuid)
            return product, req, scoped_project_uuid, visible_cr_project_ids, None

        if not has_product_permission(request.user, product, perm_needed):
            return None, None, None, set(), Response({"error": PRODUCT_DENIED}, status=status.HTTP_403_FORBIDDEN)
        return product, req, None, visible_cr_project_ids, None

    def list(self, request, slug, product_id, requirement_id):
        product, req, scoped_project_uuid, vis_proj_ids, err = self._get_requirement_and_check(
            request, slug, product_id, requirement_id, need_edit=False
        )
        if err:
            return err
        if request.query_params.get("candidates") in ("1", "true", "True"):
            qs = with_clarification_relations(
                candidate_clarifications_for_dev_requirement(
                    slug, product.id, req.id, project_id=scoped_project_uuid
                )
            ).order_by("-created_at")
        else:
            clarif_ids = RequirementClarificationDevRequirement.objects.filter(
                requirement_id=req.id, deleted_at__isnull=True
            ).values("clarification_id")
            qs = with_clarification_relations(
                RequirementClarification.objects.filter(id__in=clarif_ids)
            ).order_by("-created_at")

        return Response(
            RequirementClarificationListSerializer(
                qs, many=True, context={"request": request, "visible_project_ids": vis_proj_ids}
            ).data,
            status=status.HTTP_200_OK,
        )

    def create(self, request, slug, product_id, requirement_id):
        product, req, scoped_project_uuid, vis_proj_ids, err = self._get_requirement_and_check(
            request, slug, product_id, requirement_id, need_edit=True
        )
        if err:
            return err
        clarif_ids = request.data.get("clarification_ids") or []
        if not isinstance(clarif_ids, list) or not clarif_ids:
            return Response({"error": "请选择至少一条需求澄清。"}, status=status.HTTP_400_BAD_REQUEST)
        allowed_qs = candidate_clarifications_for_dev_requirement(
            slug, product.id, req.id, project_id=scoped_project_uuid
        )
        # 兼容幂等：若已关联也可放过
        already_ids = RequirementClarificationDevRequirement.objects.filter(
            requirement_id=req.id, deleted_at__isnull=True
        ).values_list("clarification_id", flat=True)
        clarifs = list(
            RequirementClarification.objects.filter(
                id__in=clarif_ids, workspace_id=req.workspace_id
            ).filter(id__in=list(allowed_qs.values_list("id", flat=True)) + list(already_ids))
        )
        if len(clarifs) != len(set(str(i) for i in clarif_ids)):
            return Response({"error": "包含无权访问或不存在的需求澄清。"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            link_clarifications_to_dev_requirement(req, clarifs, actor=request.user)
        except RequirementClarificationError as exc:
            return error_response(exc)
        linked_ids = RequirementClarificationDevRequirement.objects.filter(
            requirement_id=req.id, deleted_at__isnull=True
        ).values("clarification_id")
        qs = with_clarification_relations(RequirementClarification.objects.filter(id__in=linked_ids)).order_by("-created_at")
        return Response(
            RequirementClarificationListSerializer(
                qs, many=True, context={"request": request, "visible_project_ids": vis_proj_ids}
            ).data,
            status=status.HTTP_200_OK,
        )

    def destroy(self, request, slug, product_id, requirement_id, clarification_id):
        _product, req, _proj_uuid, _vis, err = self._get_requirement_and_check(
            request, slug, product_id, requirement_id, need_edit=True
        )
        if err:
            return err
        clarif = RequirementClarification.objects.filter(id=clarification_id, workspace_id=req.workspace_id).first()
        if clarif is not None:
            unlink_dev_requirement(clarif, req.id, actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class CustomerRequirementClarificationsViewSet(BaseViewSet):
    """客户需求详情侧（项目路由）：查看 / 候选搜索 / 关联 / 解除关联需求澄清。"""

    def _get_cr_and_check(self, request, slug, project_id, customer_requirement_id, *, need_edit=False):
        workspace = Workspace.objects.filter(slug=slug).first()
        if workspace is None:
            return None, _not_found("工作区")
        project = Project.objects.filter(id=project_id, workspace=workspace).first()
        if project is None:
            return None, _not_found("项目")
        keys = set(resolve_project_grant(request.user, slug, project_id).keys)
        wanted = {EDIT.value, CR_EDIT.value} if need_edit else {VIEW.value, CR_VIEW.value}
        if not (keys & wanted):
            return None, Response({"error": PROJECT_DENIED}, status=status.HTTP_403_FORBIDDEN)
        cr = CustomerRequirement.objects.filter(
            id=customer_requirement_id, workspace=workspace, project=project, deleted_at__isnull=True
        ).first()
        if cr is None:
            return None, _not_found("客户需求")
        return cr, None

    def list(self, request, slug, project_id, customer_requirement_id):
        cr, err = self._get_cr_and_check(request, slug, project_id, customer_requirement_id, need_edit=False)
        if err:
            return err
        if request.query_params.get("candidates") in ("1", "true", "True"):
            qs = with_clarification_relations(
                candidate_clarifications_for_customer_requirement(slug, project_id, cr.id)
            ).order_by("-created_at")
        else:
            clarif_ids = RequirementClarificationCustomerRequirement.objects.filter(
                customer_requirement_id=cr.id, deleted_at__isnull=True
            ).values("clarification_id")
            qs = with_clarification_relations(
                RequirementClarification.objects.filter(id__in=clarif_ids)
            ).order_by("-created_at")
        return Response(
            RequirementClarificationListSerializer(
                qs, many=True, context={"request": request, "visible_project_ids": {cr.project_id}}
            ).data,
            status=status.HTTP_200_OK,
        )

    def create(self, request, slug, project_id, customer_requirement_id):
        cr, err = self._get_cr_and_check(request, slug, project_id, customer_requirement_id, need_edit=True)
        if err:
            return err
        clarif_ids = request.data.get("clarification_ids") or []
        if not isinstance(clarif_ids, list) or not clarif_ids:
            return Response({"error": "请选择至少一条需求澄清。"}, status=status.HTTP_400_BAD_REQUEST)
        allowed_ids = set(
            candidate_clarifications_for_customer_requirement(slug, project_id, cr.id).values_list("id", flat=True)
        )
        already_ids = set(
            RequirementClarificationCustomerRequirement.objects.filter(
                customer_requirement_id=cr.id, deleted_at__isnull=True
            ).values_list("clarification_id", flat=True)
        )
        clarifs = list(
            RequirementClarification.objects.filter(id__in=clarif_ids).filter(id__in=(allowed_ids | already_ids))
        )
        if len(clarifs) != len(set(str(i) for i in clarif_ids)):
            return Response({"error": "包含无权访问或不存在的需求澄清。"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            link_clarifications_to_customer_requirement(cr, clarifs, actor=request.user)
        except RequirementClarificationError as exc:
            return error_response(exc)
        linked_ids = RequirementClarificationCustomerRequirement.objects.filter(
            customer_requirement_id=cr.id, deleted_at__isnull=True
        ).values("clarification_id")
        qs = with_clarification_relations(RequirementClarification.objects.filter(id__in=linked_ids)).order_by("-created_at")
        return Response(
            RequirementClarificationListSerializer(
                qs, many=True, context={"request": request, "visible_project_ids": {cr.project_id}}
            ).data,
            status=status.HTTP_200_OK,
        )

    def destroy(self, request, slug, project_id, customer_requirement_id, clarification_id):
        cr, err = self._get_cr_and_check(request, slug, project_id, customer_requirement_id, need_edit=True)
        if err:
            return err
        clarif = RequirementClarification.objects.filter(id=clarification_id, workspace_id=cr.workspace_id).first()
        if clarif is not None:
            try:
                unlink_customer_requirement(clarif, cr.id, actor=request.user)
            except RequirementClarificationError as exc:
                return error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)
