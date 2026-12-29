"""评审裁剪的接口层。

视图刻意保持薄：取对象、锁行、调 ``utils/review_tailoring``、把结果序列化回去。
所有状态机与生效编排都在 utils 里，这里只负责 HTTP 语义。

**每个改状态的动作都在 ``transaction.atomic()`` 里对表头行
``select_for_update(of=("self",))``** —— 表头是聚合根，通过判定要跨多条签批行聚合，
只锁签批行挡不住并发。``of=("self",)`` 是必须的：queryset 上带了 nullable FK 的
``select_related`` 时，Postgres 不允许对外连接的可空侧加锁。
"""

from django.db import transaction
from django.db.models import Count, IntegerField, OuterRef, Subquery
from django.db.models.functions import Coalesce
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission, allow_workspace_member
from plane.app.serializers.review_tailoring import (
    ReviewTailoringActSerializer,
    ReviewTailoringActivitySerializer,
    ReviewTailoringAxesSerializer,
    ReviewTailoringCellsSerializer,
    ReviewTailoringCommentSerializer,
    ReviewTailoringCreateSerializer,
    ReviewTailoringDetailSerializer,
    ReviewTailoringHeaderSerializer,
    ReviewTailoringListSerializer,
    ReviewTailoringProductsSerializer,
    ReviewTailoringReviewsSerializer,
    ReviewTailoringSubmitSerializer,
)
from plane.app.views.base import BaseAPIView, BaseViewSet
from plane.db.models import (
    Product,
    Project,
    ReviewTailoring,
    ReviewTailoringActivity,
    ReviewTailoringApproval,
    ReviewTailoringComment,
    ReviewTailoringItem,
    ReviewTailoringProduct,
    ReviewTailoringTemplate,
    StageReviewTemplate,
)
from plane.db.models.stage_review import (
    is_o_stage_type,
    stage_scoped_title,
    template_kind_allowed,
)
from plane.utils.review_tailoring import (
    ReviewTailoringError,
    act_on_tailoring,
    add_products,
    add_reviews,
    attach_detail_progress,
    attach_effective_stage,
    attach_list_progress,
    cancel_revision,
    create_tailoring,
    delete_tailoring,
    detail_rows,
    last_skipped_moves,
    project_stages,
    stage_rank,
    remove_product,
    remove_review,
    revision_changes,
    save_cells,
    stage_template_ids,
    start_revision,
    submit_for_approval,
    tailoring_stages,
    update_header,
    withdraw,
)
from plane.utils.visibility import visible_projects_q

#: 读裁剪表：查看或维护任一即可（只配了维护的角色不该被读挡住，口径同评审模板库）
TAILORING_READ_KEYS = (
    PermissionKey.PROJECT_REVIEW_TAILORING_VIEW,
    PermissionKey.PROJECT_REVIEW_TAILORING_MANAGE,
)
TAILORING_MANAGE_KEY = PermissionKey.PROJECT_REVIEW_TAILORING_MANAGE


def has_tailoring_read_permission(user, slug, project_id) -> bool:
    from plane.app.permissions.base import resolve_project_grant

    keys = resolve_project_grant(user, slug, str(project_id)).keys
    return any(key.value in keys for key in TAILORING_READ_KEYS)


def is_tailoring_approver(tailoring_id, user) -> bool:
    return ReviewTailoringApproval.objects.filter(
        tailoring_id=tailoring_id, approver_id=user.id
    ).exists()


def can_access_tailoring(user, slug, project_id, tailoring) -> bool:
    if has_tailoring_read_permission(user, slug, project_id):
        return True
    if tailoring is None or tailoring.project.archived_at is not None:
        return False
    return is_tailoring_approver(tailoring.id, user)


def _get_accessible_tailoring(user, slug, project_id, tailoring_id, queryset=None):
    qs = (
        queryset
        if queryset is not None
        else ReviewTailoring.objects.filter(
            workspace__slug=slug,
            project_id=project_id,
            project__archived_at__isnull=True,
        ).select_related("project")
    )
    tailoring = qs.filter(pk=tailoring_id).first()
    if tailoring is None:
        return None, Response(
            {"error": "Review tailoring not found."}, status=status.HTTP_404_NOT_FOUND
        )
    if not can_access_tailoring(user, slug, project_id, tailoring):
        return None, Response(
            {"error": "您没有访问该评审裁剪表的权限。", "code": "FORBIDDEN"},
            status=status.HTTP_403_FORBIDDEN,
        )
    return tailoring, None

#: 这些错误是「当前状态不允许」而不是「请求写错了」，回 409 让前端能区分对待
CONFLICT_CODES = {
    "REVIEW_TAILORING_NOT_EDITABLE",
    "REVIEW_TAILORING_NOT_PENDING",
    "REVIEW_TAILORING_NOT_APPROVED",
    "REVIEW_TAILORING_NOT_REVISING",
    "REVIEW_TAILORING_NOT_APPROVER",
    "REVIEW_TAILORING_NOT_SUBMITTER",
    "REVIEW_TAILORING_ALREADY_ACTED",
    "REVIEW_TAILORING_PRODUCT_NOT_LINKED",
    "REVIEW_TAILORING_APPROVER_INVALID",
    "REVIEW_TAILORING_TEMPLATE_DISABLED",
    "REVIEW_TAILORING_AXIS_IN_USE",
    "REVIEW_TAILORING_EFFECTIVE_UNDELETABLE",
    "REVIEW_TAILORING_PENDING_UNDELETABLE",
    "REVIEW_TAILORING_MOVE_CONFLICT",
    "REVIEW_TAILORING_MOVE_COMPLETED",
}


def _child_count(model, **filters):
    """按裁剪单数一张子表的行数，用子查询而不是在主查询上连表。

    格子和两个轴一起连进主查询的话，数据库要先乘出「格子 × 产品 × 模板」再去重，
    一张大表就是几万行，只为了算这几个数。
    """
    return Coalesce(
        Subquery(
            model.objects.filter(tailoring_id=OuterRef("pk"), **filters)
            .order_by()
            .values("tailoring_id")
            .annotate(n=Count("id"))
            .values("n"),
            output_field=IntegerField(),
        ),
        0,
    )


def tailoring_error_response(exc):
    http_status = (
        status.HTTP_409_CONFLICT
        if exc.code in CONFLICT_CODES
        else status.HTTP_400_BAD_REQUEST
    )
    return Response(
        {"error": exc.message, "code": exc.code, **exc.detail}, status=http_status
    )


class ReviewTailoringViewSet(BaseViewSet):
    """裁剪表：项目级资源，按 project.review_tailoring.* 鉴权。

    列表不带格子（一张表可能有几百个格子），详情才展开矩阵。
    """

    model = ReviewTailoring
    serializer_class = ReviewTailoringListSerializer
    search_fields = ["title"]
    filterset_fields = {"status": ["exact"], "tailoring_kind": ["exact"]}

    def _base_queryset(self):
        return (
            super()
            .get_queryset()
            .filter(workspace__slug=self.kwargs.get("slug"))
            .filter(project_id=self.kwargs.get("project_id"))
            .filter(project__archived_at__isnull=True)
            .select_related(
                "created_by",
                "created_by__avatar_asset",
                "submitted_by",
                "submitted_by__avatar_asset",
                "project",
                "stage",
            )
            .annotate(
                item_count=_child_count(ReviewTailoringItem),
                selected_count=_child_count(ReviewTailoringItem, selected=True),
                # 两个轴各自数自己的行数：从格子反推的话，只加了一个轴的表会显示成 0
                product_count=_child_count(ReviewTailoringProduct),
                # 数的是纵轴上的模板节点数。详情页的 review_count 是**展开后的行数**，
                # 一个节点被模式里两个同类型阶段都勾上时会比这里多 —— 列表只要个体量感，
                # 为它把每张表的行都展开一遍不划算。
                review_count=_child_count(ReviewTailoringTemplate),
            )
            .distinct()
            # 列表默认最新建的在前。模型 Meta 里也是这个顺序，这里写死是不让它随 Meta 改动悄悄变
            .order_by("-created_at")
        )

    def get_queryset(self):
        return self.filter_queryset(
            self._base_queryset().filter(
                visible_projects_q(self.request.user, self.kwargs.get("slug"), "project")
            )
        )

    # --- 详情组装 ---------------------------------------------------------

    def _detail_response(self, tailoring, http_status=status.HTTP_200_OK):
        """一次查完格子 / 产品 / 本轮签批，再喂给序列化器，避免逐条反查。"""
        # 绑了阶段的 O 表只有那一个阶段：「移到阶段」候选、阶段筛选都跟着收窄
        stages = tailoring_stages(tailoring)
        rank = stage_rank(stages)
        items = list(
            ReviewTailoringItem.objects.filter(tailoring=tailoring)
            .select_related(
                "template__stage",
                "stage",
                "origin_stage",
                "stage_review",
                "created_by",
                "created_by__avatar_asset",
            )
            .order_by("template__sort_order", "template__created_at", "id")
        )
        # 阶段顺序是项目阶段的树先序（父子阶段的 sort_order 跨层不可比），DB 排不了，取出后再排
        items.sort(key=lambda item: rank.get(item.stage_id, len(rank)))
        # 两个轴都单独查：只加了一个轴的表没有任何格子，从格子反推会画出一张空表。
        # 行在纵轴展开的基础上补上「评审活动挪进来才有的行」
        rows = detail_rows(tailoring, items)
        products = list(
            Product.objects.filter(
                id__in=ReviewTailoringProduct.objects.filter(
                    tailoring=tailoring
                ).values_list("product_id", flat=True)
            ).order_by("identifier", "name")
        )
        approvals = list(
            ReviewTailoringApproval.objects.filter(
                tailoring=tailoring, round=tailoring.round
            )
            .select_related("approver", "approver__avatar_asset")
            .order_by("created_at")
        )
        # 计数字段在列表 queryset 上 annotate，单条读取时补上，前端两处形状一致
        tailoring.item_count = len(items)
        tailoring.selected_count = sum(1 for item in items if item.selected)
        tailoring.product_count = len(products)
        # 评审与活动各占一行，轴上每个节点都算一行
        tailoring.review_count = len(rows)
        attach_detail_progress(tailoring, items, approvals)
        attach_effective_stage(tailoring, items)
        serializer = ReviewTailoringDetailSerializer(
            tailoring,
            context={
                "items": items,
                "rows": rows,
                "products": products,
                "approvals": approvals,
                "pending_changes": revision_changes(tailoring, items),
                "mode_stages": stages,
                "stage_rank": rank,
                "stage_depth": {stage.id: stage.depth for stage in stages},
                "stage_parent": {stage.id: stage.parent_id for stage in stages},
                "last_skipped_moves": last_skipped_moves(tailoring),
            },
        )
        return Response(serializer.data, status=http_status)

    def _locked(self, pk):
        """取表头行并加锁。所有改状态的动作都从这里拿对象。"""
        return (
            ReviewTailoring.objects.filter(
                pk=pk,
                project_id=self.kwargs.get("project_id"),
                workspace__slug=self.kwargs.get("slug"),
            )
            .select_for_update(of=("self",))
            .first()
        )

    @staticmethod
    def _not_found():
        return Response(
            {"error": "Review tailoring not found."}, status=status.HTTP_404_NOT_FOUND
        )

    # --- 读 ---------------------------------------------------------------

    @allow_fine_permission(*TAILORING_READ_KEYS)
    def list(self, request, slug, project_id):
        rows = attach_list_progress(self.get_queryset(), user=request.user)
        serializer = self.get_serializer(rows, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_fine_permission(*TAILORING_READ_KEYS)
    def stage_options(self, request, slug, project_id):
        """新建 O阶段评审裁剪时可绑定的阶段：本项目里阶段类型为「O阶段」的阶段，树先序。

        单独出接口而不让前端拿项目阶段列表自己筛：候选规则只在后端留一份
        （``is_o_stage_type``，与 ``create_tailoring`` 的校验同源），也不依赖阶段页的权限。
        """
        stages = [
            stage
            for stage in project_stages(project_id)
            if is_o_stage_type(stage.stage_type)
        ]
        ids = {stage.id for stage in stages}
        return Response(
            [
                {
                    "id": str(stage.id),
                    "name": stage.name,
                    # 父不是候选时按顶层画，缩进只表达候选之间的父子
                    "parent_id": (
                        str(stage.parent_id) if stage.parent_id in ids else None
                    ),
                    "status": stage.status,
                    "start_date": stage.start_date,
                    "end_date": stage.end_date,
                }
                for stage in stages
            ],
            status=status.HTTP_200_OK,
        )

    @allow_workspace_member
    def retrieve(self, request, slug, project_id, pk):
        tailoring, err = _get_accessible_tailoring(
            request.user, slug, project_id, pk, queryset=self._base_queryset()
        )
        if err is not None:
            return err
        return self._detail_response(tailoring)

    # --- 写 ---------------------------------------------------------------

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def create(self, request, slug, project_id):
        serializer = ReviewTailoringCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = Project.objects.filter(
            id=project_id, workspace__slug=slug
        ).first()
        if project is None:
            return Response(
                {"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND
            )
        try:
            with transaction.atomic():
                tailoring = create_tailoring(
                    project=project,
                    title=serializer.validated_data["title"],
                    tailoring_kind=serializer.validated_data["tailoring_kind"],
                    stage_id=serializer.validated_data.get("stage_id"),
                    description_html=serializer.validated_data.get("description_html"),
                    actor=request.user,
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(tailoring, status.HTTP_201_CREATED)

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def partial_update(self, request, slug, project_id, pk):
        serializer = ReviewTailoringHeaderSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                update_header(
                    tailoring=tailoring,
                    title=serializer.validated_data.get("title"),
                    description_html=serializer.validated_data.get("description_html"),
                    actor=request.user,
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def destroy(self, request, slug, project_id, pk):
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                delete_tailoring(tailoring=tailoring)
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def cells(self, request, slug, project_id, pk):
        """批量存勾选与裁剪原因。前端攒够一批再发，不做逐格自动保存。"""
        serializer = ReviewTailoringCellsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                save_cells(
                    tailoring=tailoring,
                    cells=serializer.validated_data["cells"],
                    actor=request.user,
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def products(self, request, slug, project_id, pk):
        serializer = ReviewTailoringProductsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                add_products(
                    tailoring=tailoring,
                    product_ids=serializer.validated_data["product_ids"],
                    actor=request.user,
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def remove_product(self, request, slug, project_id, pk, product_id):
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                remove_product(
                    tailoring=tailoring, product_id=product_id, actor=request.user
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def reviews(self, request, slug, project_id, pk):
        """加纵轴。评审与评审活动各自独立，挑谁加谁，不会连带父子。"""
        serializer = ReviewTailoringReviewsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                add_reviews(
                    tailoring=tailoring,
                    template_ids=serializer.validated_data["template_ids"],
                    actor=request.user,
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(*TAILORING_READ_KEYS)
    def axis_options(self, request, slug, project_id, pk):
        """「添加评审与产品」弹窗左栏的候选清单。

        候选不是整棵评审树，而是**本项目各阶段可选的节点**：有来源的阶段按研发模式的勾选
        （硬边界），自建阶段按阶段类型取全部节点（POST 上去也照此被 ``add_reviews`` 校验）。

        返回形状按「阶段（树先序，父子皆有）→ 节点」铺平，同一个节点在父子 / 同类型阶段下
        各出一条，前端照着画那张平铺清单；``in_matrix`` 告诉它哪几条已经在表上了。

        再按表的 ``tailoring_kind`` 挑族：O 表只出 O 系列节点，过程表只出其余。口径与
        ``add_reviews`` 一致，存量混合表里已在轴上的异族节点在这里看不到，矩阵行不受影响。
        """
        tailoring = self.get_queryset().filter(pk=pk).first()
        if tailoring is None:
            return self._not_found()

        stages = tailoring_stages(tailoring)
        selected_by_stage = stage_template_ids(stages)
        picked_ids = {tid for picked in selected_by_stage.values() for tid in picked}
        templates = {
            template.id: template
            for template in StageReviewTemplate.objects.filter(
                id__in=picked_ids, is_active=True
            ).select_related("stage")
            if template_kind_allowed(tailoring.tailoring_kind, template.kind)
        }
        in_matrix = set(
            ReviewTailoringTemplate.objects.filter(tailoring=tailoring).values_list(
                "template_id", flat=True
            )
        )

        options = []
        for stage in stages:
            nodes = [
                templates[tid]
                for tid in selected_by_stage.get(stage.id, ())
                if tid in templates
            ]
            nodes.sort(key=lambda t: (t.sort_order, t.created_at, str(t.id)))
            for template in nodes:
                options.append(
                    {
                        "stage_id": str(stage.id),
                        "stage_label": stage.name,
                        "stage_sort_order": stage.rank,
                        "stage_parent_id": str(stage.parent_id) if stage.parent_id else None,
                        "stage_depth": stage.depth,
                        "template_id": str(template.id),
                        "parent_template_id": (
                            str(template.parent_id) if template.parent_id else None
                        ),
                        "kind": template.kind,
                        # 与进表之后的行名同口径
                        "title": stage_scoped_title(
                            template.title, stage.name, template.stage.name
                        ),
                        "standard_code": template.standard_code,
                        "sort_order": template.sort_order,
                        # 纵轴是按节点加的，所以「已在表中」也是按节点判定 —— 一个节点
                        # 进表就意味着它在模式的每个阶段下都有了行
                        "in_matrix": template.id in in_matrix,
                    }
                )
        return Response({"rows": options})

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def axes(self, request, slug, project_id, pk):
        """评审与产品一次加完，只回一份详情。

        先加行再加列：add_products 按全部纵轴铺格子，会连刚加的行一起铺；
        add_reviews 只展开这次新加的根，两边不会重复建格。
        """
        serializer = ReviewTailoringAxesSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        template_ids = serializer.validated_data["template_ids"]
        product_ids = serializer.validated_data["product_ids"]
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                if template_ids:
                    add_reviews(
                        tailoring=tailoring,
                        template_ids=template_ids,
                        actor=request.user,
                    )
                if product_ids:
                    add_products(
                        tailoring=tailoring,
                        product_ids=product_ids,
                        actor=request.user,
                    )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def remove_review(self, request, slug, project_id, pk, template_id):
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                remove_review(
                    tailoring=tailoring, template_id=template_id, actor=request.user
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def submit(self, request, slug, project_id, pk):
        serializer = ReviewTailoringSubmitSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                submit_for_approval(
                    tailoring=tailoring,
                    approver_ids=serializer.validated_data["approver_ids"],
                    approval_type=serializer.validated_data["approval_type"],
                    required_count=serializer.validated_data.get("required_count"),
                    actor=request.user,
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def withdraw(self, request, slug, project_id, pk):
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                withdraw(tailoring=tailoring, actor=request.user)
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_workspace_member
    def act(self, request, slug, project_id, pk):
        """签批表态。

        有裁剪表查看/维护权限，或本身是该表签批人（即使不在项目成员/白名单中）均可直通；
        实际能否表态仍由 utils 校验「是不是本轮未表态签批人」。
        """
        serializer = ReviewTailoringActSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                if not can_access_tailoring(request.user, slug, project_id, tailoring):
                    return Response(
                        {"error": "您没有签批该评审裁剪表的权限。"},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                _, result = act_on_tailoring(
                    tailoring=tailoring,
                    approver=request.user,
                    action=serializer.validated_data["action"],
                    comment=serializer.validated_data.get("comment", ""),
                )
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        response = self._detail_response(self._base_queryset().filter(pk=pk).first())
        # 这一次表态让表生效了才有：签批人当场就能看到哪些移动被跳过
        response.data["apply_result"] = (
            {
                "created_count": len(result["created_ids"]),
                "deleted_count": len(result["deleted_ids"]),
                "moved_count": len(result["moved_ids"]),
                "skipped": result["skipped"],
            }
            if result
            else None
        )
        return response

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def revise(self, request, slug, project_id, pk):
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                start_revision(tailoring=tailoring, actor=request.user)
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())

    @allow_fine_permission(TAILORING_MANAGE_KEY)
    def cancel_revision(self, request, slug, project_id, pk):
        try:
            with transaction.atomic():
                tailoring = self._locked(pk)
                if tailoring is None:
                    return self._not_found()
                cancel_revision(tailoring=tailoring, actor=request.user)
        except ReviewTailoringError as exc:
            return tailoring_error_response(exc)
        return self._detail_response(self.get_queryset().filter(pk=pk).first())


class ReviewTailoringCommentViewSet(BaseViewSet):
    """裁剪表下的评论。发布后不可编辑，只允许作者本人删 —— 口径同发布单评论。"""

    model = ReviewTailoringComment
    serializer_class = ReviewTailoringCommentSerializer

    def get_queryset(self):
        return (
            super()
            .get_queryset()
            .filter(workspace__slug=self.kwargs.get("slug"))
            .filter(project_id=self.kwargs.get("project_id"))
            .filter(tailoring_id=self.kwargs.get("tailoring_id"))
            .filter(project__archived_at__isnull=True)
            .select_related("project", "workspace", "tailoring", "actor")
            .order_by("created_at")
            .distinct()
        )

    @allow_workspace_member
    def list(self, request, slug, project_id, tailoring_id):
        _, err = _get_accessible_tailoring(request.user, slug, project_id, tailoring_id)
        if err is not None:
            return err
        serializer = self.get_serializer(self.get_queryset(), many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_workspace_member
    def create(self, request, slug, project_id, tailoring_id):
        tailoring, err = _get_accessible_tailoring(
            request.user, slug, project_id, tailoring_id
        )
        if err is not None:
            return err
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            comment = serializer.save(
                workspace_id=tailoring.workspace_id,
                project_id=project_id,
                tailoring=tailoring,
                actor=request.user,
            )
            # 评论也进变更历史：一条时间线读得完「谁改了什么、谁说了什么」
            ReviewTailoringActivity.objects.create(
                workspace_id=tailoring.workspace_id,
                project_id=tailoring.project_id,
                tailoring=tailoring,
                actor=request.user,
                created_by=request.user,
                updated_by=request.user,
                verb="created",
                field="comment",
                tailoring_comment=comment,
                comment=comment.comment_stripped[:255],
            )
        return Response(
            self.get_serializer(comment).data, status=status.HTTP_201_CREATED
        )

    @allow_workspace_member
    def destroy(self, request, slug, project_id, tailoring_id, pk):
        _, err = _get_accessible_tailoring(request.user, slug, project_id, tailoring_id)
        if err is not None:
            return err
        comment = ReviewTailoringComment.objects.filter(
            workspace__slug=slug,
            project_id=project_id,
            tailoring_id=tailoring_id,
            pk=pk,
        ).first()
        if comment is None:
            return Response(
                {"error": "Comment not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if comment.actor_id != request.user.id:
            return Response(
                {"error": "Only the comment author can delete this comment."},
                status=status.HTTP_403_FORBIDDEN,
            )
        comment.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ReviewTailoringActivityEndpoint(BaseAPIView):
    """变更历史。按时间升序全量返回 —— 一张表的活动量级是几十到几百条。"""

    @allow_workspace_member
    def get(self, request, slug, project_id, tailoring_id):
        _, err = _get_accessible_tailoring(request.user, slug, project_id, tailoring_id)
        if err is not None:
            return err
        activities = (
            ReviewTailoringActivity.objects.filter(
                workspace__slug=slug,
                project_id=project_id,
                tailoring_id=tailoring_id,
            )
            .select_related("actor")
            .order_by("created_at")
        )
        serializer = ReviewTailoringActivitySerializer(activities, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)
