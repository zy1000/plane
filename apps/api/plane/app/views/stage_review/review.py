"""阶段评审实例的接口层。

视图保持薄：取对象、锁行、调 ``utils/stage_review``、序列化回去。状态机、结论校验与
负责人解析都在 utils 里。

**评审与评审活动是同一张表的两行**，所以只有一套 CRUD 与一套状态动作，靠 ``kind`` 与
``parent`` 区分层级 —— 列表扁平返回，前端按产品分组后把活动缩进到所属评审下。

推进状态的动作一律在 ``transaction.atomic()`` 里对评审行
``select_for_update(of=("self",))``：两个人同时点「提交审核」时，后一个必须看到前一个
写完的状态，否则会写出两条同样的活动记录。``of=("self",)`` 是必须的 —— queryset 上带
了 ``select_related`` 与成员可见性的跨表过滤，不限定的话会连带锁住项目 / 产品 / 成员的行。
"""

from django.conf import settings
from django.db import transaction
from django.db.models import Count, OuterRef, Prefetch, Q, Subquery
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission, allow_workspace_member
from plane.app.serializers.stage_review import (
    StageReviewActivitySerializer,
    StageReviewCommentSerializer,
    StageReviewCreateSerializer,
    StageReviewDetailSerializer,
    StageReviewListSerializer,
    StageReviewApproveSerializer,
    StageReviewBulkUpdateSerializer,
    StageReviewComponentVersionSerializer,
    StageReviewFinishedGoodSerializer,
    StageReviewRollbackSerializer,
    StageReviewSubmitSerializer,
    StageReviewUpdateSerializer,
)
from plane.app.serializers.user import UserLiteSerializer
from plane.app.views.base import BaseAPIView, BaseViewSet
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import (
    ProjectStage,
    FileAsset,
    Product,
    ProductProject,
    Project,
    ReviewTailoringItem,
    StageReview,
    StageReviewActivity,
    StageReviewComment,
    StageReviewStatus,
    User,
    Workspace,
)
from plane.settings.storage import S3Storage
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, can_download_asset, download_disposition
from plane.utils.asset_upload import presigned_post_for_asset
from plane.utils.review_tailoring import cut_activities, project_stages
from plane.utils.stage_review import (
    ROW_TABLES,
    StageReviewError,
    add_row,
    advance as advance_review,
    assert_not_locked,
    bulk_update_reviews,
    create_manual_review,
    delete_review,
    delete_row,
    resolve_role_candidates,
    rollback as rollback_review,
    update_review,
    update_row,
    write_activity,
)
from plane.utils.visibility import visible_projects_q

#: 读评审：查看或维护任一即可（只配了维护的角色不该被读挡住，口径同评审裁剪）
STAGE_REVIEW_READ_KEYS = (
    PermissionKey.PROJECT_STAGE_REVIEW_VIEW,
    PermissionKey.PROJECT_STAGE_REVIEW_EDIT,
)
STAGE_REVIEW_MANAGE_KEY = PermissionKey.PROJECT_STAGE_REVIEW_EDIT


def _has_stage_review_manage(user, slug, project_id) -> bool:
    from plane.app.permissions.base import resolve_project_grant

    return STAGE_REVIEW_MANAGE_KEY.value in resolve_project_grant(user, slug, str(project_id)).keys


def has_stage_review_read_permission(user, slug, project_id) -> bool:
    from plane.app.permissions.base import resolve_project_grant

    keys = resolve_project_grant(user, slug, str(project_id)).keys
    return any(key.value in keys for key in STAGE_REVIEW_READ_KEYS)


def _is_review_leader(review, user) -> bool:
    return review.leaders.filter(id=user.id).exists()


def _is_review_participant(review, user) -> bool:
    return review.leaders.filter(id=user.id).exists() or review.auditors.filter(id=user.id).exists()


def can_access_stage_review(user, slug, project_id, review) -> bool:
    if has_stage_review_read_permission(user, slug, project_id):
        return True
    if review is None or review.project.archived_at is not None:
        return False
    return _is_review_participant(review, user)


def _get_accessible_review(user, slug, project_id, review_id, queryset=None):
    qs = (
        queryset
        if queryset is not None
        else StageReview.objects.filter(
            workspace__slug=slug,
            project_id=project_id,
            project__archived_at__isnull=True,
        ).select_related("project")
    )
    review = qs.filter(pk=review_id).first()
    if review is None:
        return None, Response(
            {"error": "Stage review not found."}, status=status.HTTP_404_NOT_FOUND
        )
    if not can_access_stage_review(user, slug, project_id, review):
        return None, Response(
            {"error": "您没有访问该阶段评审的权限。", "code": "FORBIDDEN"},
            status=status.HTTP_403_FORBIDDEN,
        )
    return review, None

STAGE_REVIEW_FILE_ENTITY_TYPE = FileAsset.EntityTypeContext.STAGE_REVIEW_FILE

#: 成品 / 组件版本两张表各自的行序列化器，表名由 URL 固定传入（见 urls）
ROW_SERIALIZERS = {
    "finished_goods": StageReviewFinishedGoodSerializer,
    "component_versions": StageReviewComponentVersionSerializer,
}

#: 这些是「当前状态不允许」而不是「请求写错了」，回 409 让前端能区分对待
CONFLICT_CODES = {
    "STAGE_REVIEW_LOCKED",
    "STAGE_REVIEW_ROWS_ONLY_O_STAGE",
    "STAGE_REVIEW_ALREADY_COMPLETED",
    "STAGE_REVIEW_NO_PREVIOUS_STATUS",
    "STAGE_REVIEW_FROM_TAILORING_UNDELETABLE",
}

#: 「不是这一步的主人」：有管理权限但不是负责人 / 审核者本人，回 403
FORBIDDEN_CODES = {
    "STAGE_REVIEW_NOT_LEADER",
    "STAGE_REVIEW_NOT_AUDITOR",
}


def owner_prefetches():
    """负责人 / 审核者名单的预取，列表、详情、产品页共用。

    头像走 User.avatar_url → avatar_asset，不跟着 join 的话每个人都要单查一次 file_assets。
    """
    users = User.objects.select_related("avatar_asset").order_by("display_name")
    return [Prefetch("leaders", queryset=users), Prefetch("auditors", queryset=users)]


def stage_review_error_response(exc):
    if exc.code in CONFLICT_CODES:
        http_status = status.HTTP_409_CONFLICT
    elif exc.code in FORBIDDEN_CODES:
        http_status = status.HTTP_403_FORBIDDEN
    else:
        http_status = status.HTTP_400_BAD_REQUEST
    return Response(
        {"error": exc.message, "code": exc.code, **exc.detail}, status=http_status
    )


def _attachment_count_annotation():
    """已上传且未删除的附件数。列表里的回形针数字就是它。"""
    return Count(
        "assets",
        filter=Q(
            assets__entity_type=STAGE_REVIEW_FILE_ENTITY_TYPE,
            assets__is_deleted=False,
            assets__is_uploaded=True,
        ),
        distinct=True,
    )


def _tailoring_annotations():
    """来源裁剪表的 id 与标题。列表里区分同名评审用 —— 同一产品的同一评审在多张裁剪表
    里都保留时会各生成一条，标题一模一样。

    是反向关系（``ReviewTailoringItem.stage_review``），一条评审最多被一个格子指向，
    所以取第一条即可。手工新建的评审不来自裁剪表，两个字段都是 NULL。
    """
    items = ReviewTailoringItem.objects.filter(
        stage_review_id=OuterRef("pk"), deleted_at__isnull=True
    )
    return {
        "tailoring_id": Subquery(items.values("tailoring_id")[:1]),
        "tailoring_title": Subquery(items.values("tailoring__title")[:1]),
    }


class StageReviewViewSet(BaseViewSet):
    """阶段评审：项目级资源，按 project.stage_review.* 鉴权。

    列表按阶段取全量（一个阶段下的评审是几十条量级，分页只会让「按产品分组 + 四个
    状态计数」变成需要翻页才算得准的东西）。
    """

    model = StageReview
    serializer_class = StageReviewListSerializer
    search_fields = ["title"]

    def _base_queryset(self):
        return (
            super()
            .get_queryset()
            .filter(workspace__slug=self.kwargs.get("slug"))
            .filter(project_id=self.kwargs.get("project_id"))
            .filter(project__archived_at__isnull=True)
            .select_related(
                "product",
                "stage",
                "stage__stage_type",
                "project",
            )
            .prefetch_related(*owner_prefetches())
        )

    def _scoped_queryset(self):
        """项目 + 成员可见性的基础 queryset。

        聚合查询（左栏的阶段进度）必须从这里出发而不是 ``get_queryset()`` ——
        ``.values().annotate()`` 会把先前的 annotate 一起塞进 GROUP BY，附件数那一条
        会把阶段计数打散。
        """
        return self._base_queryset().filter(
            visible_projects_q(self.request.user, self.kwargs.get("slug"), "project")
        )

    @staticmethod
    def _annotated_queryset(queryset):
        return (
            queryset.annotate(
                attachment_count=_attachment_count_annotation(),
                # 列表的「评论数量」列与详情共用这一份计数
                comment_count=Count(
                    "comments",
                    filter=Q(comments__deleted_at__isnull=True),
                    distinct=True,
                ),
                **_tailoring_annotations(),
            )
            .distinct()
        )

    def get_queryset(self):
        return self._annotated_queryset(self._scoped_queryset())

    def _locked(self, pk):
        """取评审行并加锁。所有改状态的动作都从这里拿对象。"""
        return (
            StageReview.objects.filter(
                pk=pk,
                project_id=self.kwargs.get("project_id"),
                workspace__slug=self.kwargs.get("slug"),
                project__archived_at__isnull=True,
            )
            .select_related("project")
            .select_for_update(of=("self",))
            .first()
        )

    def _detail_response(self, pk, http_status=status.HTTP_200_OK):
        review = (
            self._annotated_queryset(self._base_queryset())
            .filter(pk=pk)
            .prefetch_related(
                "finished_goods",
                "component_versions",
                # 父评审详情里的「评审活动」区块，顺序同列表
                Prefetch(
                    "children",
                    queryset=StageReview.objects.prefetch_related(
                        owner_prefetches()[0]
                    ).order_by("sort_order", "created_at", "id"),
                ),
            )
            .first()
        )
        if review is None:
            return self._not_found()
        review.cut_children = cut_activities(review)
        return Response(StageReviewDetailSerializer(review).data, status=http_status)

    @staticmethod
    def _not_found():
        return Response(
            {"error": "Stage review not found."}, status=status.HTTP_404_NOT_FOUND
        )

    # --- 读 ---------------------------------------------------------------

    @allow_fine_permission(*STAGE_REVIEW_READ_KEYS)
    def list(self, request, slug, project_id):
        """一个阶段下的全部评审，扁平返回。

        产品 / 状态 / 负责人这些筛选留在前端 —— 四个状态计数与产品分组头的「x / y
        已评审」都要基于同一份未筛选的数据算，服务端再筛一遍反而要把计数单独再查。
        """
        queryset = self.get_queryset()
        stage_id = request.query_params.get("stage_id")
        if stage_id:
            queryset = queryset.filter(stage_id=stage_id)
        queryset = queryset.order_by(
            "product__name", "sort_order", "created_at", "id"
        )
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_workspace_member
    def retrieve(self, request, slug, project_id, pk):
        _, err = _get_accessible_review(request.user, slug, project_id, pk)
        if err is not None:
            return err
        return self._detail_response(pk)

    @allow_fine_permission(*STAGE_REVIEW_READ_KEYS)
    def stages(self, request, slug, project_id):
        """左栏的阶段列表：**本项目的全部阶段（父子皆有）**，带四个状态各自的条数。

        阶段来自项目阶段表而不是评审实例自己 —— 一条评审都还没生成的阶段也要列出来，
        否则裁剪表刚生效前左栏是空的。顺序是树先序（``sort_order`` 吐的是 rank），
        ``parent_id`` / ``depth`` 给左栏缩进。四个状态计数给分段进度条用。
        """
        counted = (
            self._scoped_queryset()
            .values("stage_id")
            .annotate(
                total=Count("id", distinct=True),
                not_started=Count(
                    "id",
                    filter=Q(status=StageReviewStatus.NOT_STARTED),
                    distinct=True,
                ),
                in_review=Count(
                    "id",
                    filter=Q(status=StageReviewStatus.IN_REVIEW),
                    distinct=True,
                ),
                in_approval=Count(
                    "id",
                    filter=Q(status=StageReviewStatus.IN_APPROVAL),
                    distinct=True,
                ),
                completed=Count(
                    "id",
                    filter=Q(status=StageReviewStatus.COMPLETED),
                    distinct=True,
                ),
            )
        )
        by_stage = {row["stage_id"]: row for row in counted}
        empty = {
            "total": 0,
            "not_started": 0,
            "in_review": 0,
            "in_approval": 0,
            "completed": 0,
        }
        return Response(
            [
                {
                    "stage_id": str(stage.id),
                    "label": stage.name,
                    # 抽屉里改阶段的下拉要显示编码
                    "code": stage.stage_type.code,
                    "parent_id": str(stage.parent_id) if stage.parent_id else None,
                    "depth": stage.depth,
                    "sort_order": stage.rank,
                    **{
                        key: by_stage.get(stage.id, empty)[key]
                        for key in empty
                    },
                }
                for stage in project_stages(project_id)
            ],
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(*STAGE_REVIEW_READ_KEYS)
    def candidates(self, request, slug, project_id, pk):
        """负责人 / 审核者的候选人。三级回退：产品角色 → 工作区角色 → 全部项目成员。

        ``source`` 告诉前端这批人是从哪一层找出来的，好提示「产品下没有这个角色，
        列的是工作区 / 全部项目成员」，而不是给一个看不出所以然的名单。
        """
        role = request.query_params.get("role", "leader")
        if role not in ("leader", "auditor"):
            return Response(
                {"error": "role must be leader or auditor."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        review = self.get_queryset().filter(pk=pk).first()
        if review is None:
            return self._not_found()
        users, source = resolve_role_candidates(review, role)
        return Response(
            {
                "role_name": getattr(review, f"{role}_role", "") or "",
                "source": source,
                "results": UserLiteSerializer(users, many=True).data,
            },
            status=status.HTTP_200_OK,
        )

    # --- 写 ---------------------------------------------------------------

    @allow_fine_permission(STAGE_REVIEW_MANAGE_KEY)
    def create(self, request, slug, project_id):
        """手工新建一条评审。``template`` 为空，**不回写任何裁剪格子**。"""
        serializer = StageReviewCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        project = Project.objects.filter(id=project_id, workspace__slug=slug).first()
        if project is None:
            return Response(
                {"error": "Project not found."}, status=status.HTTP_404_NOT_FOUND
            )
        # 产品必须已经和项目建过关联（ProductProject），否则评审会挂在一个本项目
        # 根本引用不到的产品上。这条跨表规则 DB 表达不了，只能在写入口挡。
        if not ProductProject.objects.filter(
            project_id=project.id, product_id=data["product_id"]
        ).exists():
            return Response(
                {
                    "error": "该产品还没有关联到本项目",
                    "code": "STAGE_REVIEW_PRODUCT_NOT_LINKED",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        product = Product.objects.filter(id=data["product_id"]).first()
        # 阶段必须是**本项目**的阶段（父子皆可）：别的项目的阶段 id 传上来会让这条评审落在
        # 一个项目里根本看不到的分组里。前端目前没有手工新建入口，只有脚本 / 接口直调会
        # 走到这里，更要在入口挡住。
        stage = ProjectStage.objects.filter(
            id=data["stage_id"], project_id=project.id
        ).first()
        if product is None or stage is None:
            return Response(
                {"error": "Product or stage not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        try:
            with transaction.atomic():
                review = create_manual_review(
                    project=project,
                    product=product,
                    stage=stage,
                    actor=request.user,
                    data=data,
                )
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        return self._detail_response(review.id, status.HTTP_201_CREATED)

    @allow_workspace_member
    def partial_update(self, request, slug, project_id, pk):
        review, err = _get_accessible_review(
            request.user, slug, project_id, pk, queryset=self._base_queryset()
        )
        if err is not None:
            return err
        has_manage = _has_stage_review_manage(request.user, slug, project_id)
        if not has_manage and not _is_review_leader(review, request.user):
            return Response({"error": "您没有编辑该阶段评审的权限。"}, status=status.HTTP_403_FORBIDDEN)
        serializer = StageReviewUpdateSerializer(
            review, data=request.data, partial=True
        )
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        if not has_manage and ({"leaders", "auditors", "stage_id"} & set(data.keys())):
            return Response(
                {"error": "仅阶段评审管理员可调整负责人、审核人或所属阶段。"},
                status=status.HTTP_403_FORBIDDEN,
            )
        stage_id = data.pop("stage_id", None)
        if stage_id is not None:
            # 同新建：只认本项目的阶段
            data["stage"] = ProjectStage.objects.filter(
                id=stage_id, project_id=review.project_id
            ).first()
            if data["stage"] is None:
                return Response(
                    {
                        "error": "目标阶段不属于本项目",
                        "code": "STAGE_REVIEW_STAGE_NOT_IN_PROJECT",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
        try:
            with transaction.atomic():
                update_review(review, actor=request.user, validated_data=data)
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        return self._detail_response(pk)

    # --- 成品 / 组件版本的表格行 --------------------------------------------
    # 三个动作的响应都是完整详情，与 partial_update 同口径：前端整块替换。

    @allow_workspace_member
    def create_row(self, request, slug, project_id, pk, table):
        serializer = ROW_SERIALIZERS[table](data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                review = self._locked(pk)
                if review is None:
                    return self._not_found()
                if not _has_stage_review_manage(request.user, slug, project_id) and not _is_review_leader(
                    review, request.user
                ):
                    return Response({"error": "您没有编辑该阶段评审的权限。"}, status=status.HTTP_403_FORBIDDEN)
                add_row(
                    review,
                    actor=request.user,
                    table=table,
                    data=serializer.validated_data,
                )
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        return self._detail_response(pk, status.HTTP_201_CREATED)

    def _row(self, review, table, row_id):
        return ROW_TABLES[table][0].objects.filter(
            id=row_id, stage_review_id=review.id
        ).first()

    @allow_workspace_member
    def update_row(self, request, slug, project_id, pk, table, row_id):
        try:
            with transaction.atomic():
                review = self._locked(pk)
                row = review and self._row(review, table, row_id)
                if row is None:
                    return self._not_found()
                if not _has_stage_review_manage(request.user, slug, project_id) and not _is_review_leader(
                    review, request.user
                ):
                    return Response({"error": "您没有编辑该阶段评审的权限。"}, status=status.HTTP_403_FORBIDDEN)
                serializer = ROW_SERIALIZERS[table](
                    row, data=request.data, partial=True
                )
                serializer.is_valid(raise_exception=True)
                update_row(
                    review,
                    row,
                    actor=request.user,
                    table=table,
                    data=serializer.validated_data,
                )
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        return self._detail_response(pk)

    @allow_workspace_member
    def destroy_row(self, request, slug, project_id, pk, table, row_id):
        try:
            with transaction.atomic():
                review = self._locked(pk)
                row = review and self._row(review, table, row_id)
                if row is None:
                    return self._not_found()
                if not _has_stage_review_manage(request.user, slug, project_id) and not _is_review_leader(
                    review, request.user
                ):
                    return Response({"error": "您没有编辑该阶段评审的权限。"}, status=status.HTTP_403_FORBIDDEN)
                delete_row(review, row, actor=request.user, table=table)
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        return self._detail_response(pk)

    @allow_fine_permission(STAGE_REVIEW_MANAGE_KEY)
    def bulk_update(self, request, slug, project_id):
        """列表勾选后批量改负责人 / 审核者 / 计划日期 / 生产方式 / 出货评估。

        id 只在本项目、当前用户可见的范围里找，别处的 id 静默忽略。逐条走 ``update_review``，
        已评审的跳过、校验不过的单条失败，其余照改；回改到的行给前端就地替换。
        """
        serializer = StageReviewBulkUpdateSerializer(
            data=request.data, context={"project_id": project_id, "workspace_slug": slug}
        )
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        review_ids = [str(review_id) for review_id in data.pop("review_ids")]

        with transaction.atomic():
            # 成员可见性是跨表过滤，行锁又不能配 DISTINCT，按 id 去重兜住重复行
            reviews = {
                review.id: review
                for review in self._scoped_queryset()
                .filter(id__in=review_ids)
                .select_for_update(of=("self",))
                .order_by("id")
            }.values()
            updated, skipped_locked, failed = bulk_update_reviews(
                reviews, actor=request.user, changes=data
            )

        updated_ids = [review.id for review in updated]
        rows = self.get_queryset().filter(id__in=updated_ids) if updated_ids else []
        return Response(
            {
                "updated": len(updated_ids),
                "skipped_locked": skipped_locked,
                "failed": failed,
                "reviews": StageReviewListSerializer(rows, many=True).data,
            },
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(STAGE_REVIEW_MANAGE_KEY)
    def destroy(self, request, slug, project_id, pk):
        try:
            with transaction.atomic():
                review = self._locked(pk)
                if review is None:
                    return self._not_found()
                delete_review(review)
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)

    # --- 状态推进 ---------------------------------------------------------

    @allow_workspace_member
    def advance(self, request, slug, project_id, pk):
        """推进一步。``评审中 → 审核中`` 这一跳要带结论，``审核中 → 已评审`` 可带审核意见。"""
        payload = {}
        try:
            with transaction.atomic():
                review = self._locked(pk)
                if review is None:
                    return self._not_found()
                if not can_access_stage_review(request.user, slug, project_id, review):
                    return Response(
                        {"error": "您没有操作该阶段评审的权限。"},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                if review.status == StageReviewStatus.IN_REVIEW:
                    serializer = StageReviewSubmitSerializer(data=request.data)
                    serializer.is_valid(raise_exception=True)
                    payload = serializer.validated_data
                elif review.status == StageReviewStatus.IN_APPROVAL:
                    serializer = StageReviewApproveSerializer(data=request.data)
                    serializer.is_valid(raise_exception=True)
                    payload = serializer.validated_data
                advance_review(review, actor=request.user, payload=payload)
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        return self._detail_response(pk)

    @allow_workspace_member
    def rollback(self, request, slug, project_id, pk):
        """退回上一步。只回一步，且必须带理由。"""
        serializer = StageReviewRollbackSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                review = self._locked(pk)
                if review is None:
                    return self._not_found()
                if not can_access_stage_review(request.user, slug, project_id, review):
                    return Response(
                        {"error": "您没有操作该阶段评审的权限。"},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                rollback_review(
                    review, actor=request.user, reason=serializer.validated_data["reason"]
                )
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        return self._detail_response(pk)


class StageReviewCommentViewSet(BaseViewSet):
    """评审下的评论。发布后不可编辑，只允许作者本人删 —— 口径同裁剪表评论。"""

    model = StageReviewComment
    serializer_class = StageReviewCommentSerializer

    def get_queryset(self):
        return (
            super()
            .get_queryset()
            .filter(workspace__slug=self.kwargs.get("slug"))
            .filter(project_id=self.kwargs.get("project_id"))
            .filter(stage_review_id=self.kwargs.get("stage_review_id"))
            .filter(project__archived_at__isnull=True)
            .select_related("project", "workspace", "stage_review", "actor")
            .order_by("created_at")
            .distinct()
        )

    @allow_workspace_member
    def list(self, request, slug, project_id, stage_review_id):
        _, err = _get_accessible_review(request.user, slug, project_id, stage_review_id)
        if err is not None:
            return err
        serializer = self.get_serializer(self.get_queryset(), many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_workspace_member
    def create(self, request, slug, project_id, stage_review_id):
        review, err = _get_accessible_review(request.user, slug, project_id, stage_review_id)
        if err is not None:
            return err
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            comment = serializer.save(
                workspace_id=review.workspace_id,
                project_id=project_id,
                stage_review=review,
                actor=request.user,
            )
            # 评论也进变更历史：一条时间线读得完「谁推进了什么、谁说了什么」
            write_activity(
                review,
                actor=request.user,
                verb="created",
                field="comment",
                comment=comment.comment_stripped[:255],
                review_comment=comment,
            )
        return Response(
            self.get_serializer(comment).data, status=status.HTTP_201_CREATED
        )

    @allow_workspace_member
    def destroy(self, request, slug, project_id, stage_review_id, pk):
        _, err = _get_accessible_review(request.user, slug, project_id, stage_review_id)
        if err is not None:
            return err
        comment = StageReviewComment.objects.filter(
            workspace__slug=slug,
            project_id=project_id,
            stage_review_id=stage_review_id,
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


class StageReviewActivityEndpoint(BaseAPIView):
    """变更历史。按时间升序全量返回 —— 一条评审的活动量级是几条到几十条。"""

    @allow_workspace_member
    def get(self, request, slug, project_id, stage_review_id):
        _, err = _get_accessible_review(request.user, slug, project_id, stage_review_id)
        if err is not None:
            return err
        activities = (
            StageReviewActivity.objects.filter(
                workspace__slug=slug,
                project_id=project_id,
                stage_review_id=stage_review_id,
            )
            .select_related("actor")
            .order_by("created_at")
        )
        serializer = StageReviewActivitySerializer(activities, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)


class StageReviewFileAPI(BaseViewSet):
    """评审附件，走 FileAsset 的两步预签名上传，口径同迭代附件。"""

    model = FileAsset

    def _review(self, slug, project_id, stage_review_id):
        return StageReview.objects.filter(
            id=stage_review_id,
            project_id=project_id,
            workspace__slug=slug,
            project__archived_at__isnull=True,
        ).select_related("project").first()

    @staticmethod
    def _serialize(asset, request=None):
        from plane.utils.attachment_field import user_display_name

        attributes = asset.attributes or {}
        return {
            "can_download": can_download_asset(request, asset) if request is not None else True,
            "id": str(asset.id),
            "name": attributes.get("name") or "",
            "description": getattr(asset, "description", "") or "",
            "size": int(asset.size or 0),
            "type": attributes.get("type") or "",
            "is_uploaded": bool(asset.is_uploaded),
            "created_at": asset.created_at,
            "updated_at": asset.updated_at,
            "created_by_id": str(asset.created_by_id) if asset.created_by_id else None,
            "created_by_name": user_display_name(asset.created_by) if asset.created_by_id else "",
            "created_by_detail": UserLiteSerializer(asset.created_by).data
            if asset.created_by_id
            else None,
        }

    @allow_workspace_member
    def list(self, request, slug, project_id, stage_review_id):
        _, err = _get_accessible_review(request.user, slug, project_id, stage_review_id)
        if err is not None:
            return err
        assets = (
            FileAsset.objects.filter(
                stage_review_id=stage_review_id,
                workspace__slug=slug,
                project_id=project_id,
                entity_type=STAGE_REVIEW_FILE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .select_related("created_by")
            .order_by("created_at")
        )
        return Response(
            [self._serialize(asset, request) for asset in assets], status=status.HTTP_200_OK
        )

    @allow_workspace_member
    def upload(self, request, slug, project_id, stage_review_id):
        review = self._review(slug, project_id, stage_review_id)
        if review is None:
            return Response(
                {"error": "Stage review not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if not _has_stage_review_manage(request.user, slug, project_id) and not _is_review_participant(
            review, request.user
        ):
            return Response({"error": "您没有上传该阶段评审附件的权限。"}, status=status.HTTP_403_FORBIDDEN)
        try:
            assert_not_locked(review)
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        name = request.data.get("name")
        if not name:
            return Response(
                {"error": "name is required"}, status=status.HTTP_400_BAD_REQUEST
            )
        file_type = request.data.get("type") or "application/octet-stream"
        size = int(request.data.get("size", settings.FILE_SIZE_LIMIT))
        size_limit = min(size, settings.FILE_SIZE_LIMIT)
        workspace = Workspace.objects.get(slug=slug)

        description = str(request.data.get("description") or "").strip()[:500]
        asset = FileAsset.objects.create(
            attributes={"name": name, "type": file_type, "size": size_limit},
            description=description,
            size=size_limit,
            workspace_id=workspace.id,
            project_id=project_id,
            stage_review_id=review.id,
            created_by=request.user,
            entity_type=STAGE_REVIEW_FILE_ENTITY_TYPE,
        )
        upload_data = presigned_post_for_asset(
            request=request, asset=asset, file_type=file_type, file_size=size_limit
        )
        return Response(
            {
                "upload_data": upload_data,
                "asset_id": str(asset.id),
                "asset": self._serialize(asset),
            },
            status=status.HTTP_200_OK,
        )

    @allow_workspace_member
    def mark_uploaded(self, request, slug, project_id, stage_review_id, asset_id):
        review = self._review(slug, project_id, stage_review_id)
        if review is None:
            return Response(
                {"error": "Stage review not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if not _has_stage_review_manage(request.user, slug, project_id) and not _is_review_participant(
            review, request.user
        ):
            return Response({"error": "您没有操作该阶段评审附件的权限。"}, status=status.HTTP_403_FORBIDDEN)
        try:
            assert_not_locked(review)
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        asset = FileAsset.objects.filter(
            pk=asset_id,
            workspace__slug=slug,
            project_id=project_id,
            stage_review_id=stage_review_id,
            entity_type=STAGE_REVIEW_FILE_ENTITY_TYPE,
            is_deleted=False,
        ).first()
        if asset is None:
            return Response(
                {"error": "File not found"}, status=status.HTTP_404_NOT_FOUND
            )
        asset.is_uploaded = True
        if not asset.storage_metadata:
            get_asset_object_metadata.delay(asset_id=str(asset.id))
        asset.save(update_fields=["is_uploaded"])

        write_activity(
            review,
            actor=request.user,
            verb="created",
            field="attachment",
            new_value=(asset.attributes or {}).get("name") or "",
            extra={"asset_id": str(asset.id)},
        )
        return Response(self._serialize(asset), status=status.HTTP_200_OK)

    @allow_workspace_member
    def update_metadata(self, request, slug, project_id, stage_review_id, asset_id):
        from plane.utils.attachment_field import update_file_asset_metadata

        review = self._review(slug, project_id, stage_review_id)
        if review is None:
            return Response(
                {"error": "Stage review not found."}, status=status.HTTP_404_NOT_FOUND
            )
        if not _has_stage_review_manage(request.user, slug, project_id) and not _is_review_participant(
            review, request.user
        ):
            return Response({"error": "您没有修改该阶段评审附件信息的权限。"}, status=status.HTTP_403_FORBIDDEN)
        try:
            assert_not_locked(review)
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        asset = (
            FileAsset.objects.select_related("created_by")
            .filter(
                pk=asset_id,
                workspace__slug=slug,
                project_id=project_id,
                stage_review_id=stage_review_id,
                entity_type=STAGE_REVIEW_FILE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .first()
        )
        if asset is None:
            return Response({"error": "File not found"}, status=status.HTTP_404_NOT_FOUND)
        _, meta_err = update_file_asset_metadata(
            asset,
            name=request.data.get("name"),
            description=request.data.get("description"),
            has_name="name" in request.data,
            has_description="description" in request.data,
            actor=request.user,
        )
        if meta_err:
            return Response({"error": meta_err}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self._serialize(asset, request), status=status.HTTP_200_OK)

    @allow_workspace_member
    def destroy(self, request, slug, project_id, stage_review_id, asset_id):
        review = self._review(slug, project_id, stage_review_id)
        if review is None:
            return Response(
                {"error": "Stage review not found."}, status=status.HTTP_404_NOT_FOUND
            )
        has_manage = _has_stage_review_manage(request.user, slug, project_id)
        if not has_manage and not _is_review_participant(review, request.user):
            return Response({"error": "您没有删除该阶段评审附件的权限。"}, status=status.HTTP_403_FORBIDDEN)
        try:
            assert_not_locked(review)
        except StageReviewError as exc:
            return stage_review_error_response(exc)
        asset = FileAsset.objects.filter(
            pk=asset_id,
            workspace__slug=slug,
            project_id=project_id,
            stage_review_id=stage_review_id,
            entity_type=STAGE_REVIEW_FILE_ENTITY_TYPE,
            is_deleted=False,
        ).first()
        if asset is None:
            return Response(
                {"error": "File not found"}, status=status.HTTP_404_NOT_FOUND
            )
        if not has_manage and asset.created_by_id != request.user.id:
            return Response({"error": "只能删除自己上传的评审附件。"}, status=status.HTTP_403_FORBIDDEN)
        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        asset.save(update_fields=["is_deleted", "deleted_at"])

        write_activity(
            review,
            actor=request.user,
            verb="deleted",
            field="attachment",
            old_value=(asset.attributes or {}).get("name") or "",
            extra={"asset_id": str(asset.id)},
        )
        # 物理删除对象，避免 MinIO 累积孤儿（口径同迭代附件）
        try:
            S3Storage(request=request).delete_files(object_names=[asset.storage_key])
        except Exception:
            pass
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_workspace_member
    def download(self, request, slug, project_id, stage_review_id, asset_id):
        _, err = _get_accessible_review(request.user, slug, project_id, stage_review_id)
        if err is not None:
            return err
        asset = FileAsset.objects.filter(
            pk=asset_id,
            workspace__slug=slug,
            project_id=project_id,
            stage_review_id=stage_review_id,
            entity_type=STAGE_REVIEW_FILE_ENTITY_TYPE,
            is_uploaded=True,
            is_deleted=False,
        ).first()
        if asset is None:
            return Response(
                {"error": "File not found"}, status=status.HTTP_404_NOT_FOUND
            )
        # 大网 / 小网：前端预览图片也走这里，受限图片给 inline；受限非图片 403
        disposition = download_disposition(request, asset)
        if disposition is None:
            return Response(
                {"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN
            )
        storage = S3Storage(request=request)
        signed_url = storage.generate_presigned_url(
            object_name=asset.storage_key,
            disposition=disposition,
            filename=(asset.attributes or {}).get("name"),
        )
        return Response({"download_url": signed_url}, status=status.HTTP_200_OK)
