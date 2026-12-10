"""评审裁剪的接口契约。

三层输出：列表行（不带格子，靠 annotate 出计数）、详情（带产品列、格子、本轮签批）、
以及活动与评论。输入按动作拆成几个小序列化器，形状校验都留在这里，需要查库的规则
（产品是否关联、签批人是否本项目成员）在 ``utils/review_tailoring.py``。
"""

from rest_framework import serializers

from plane.app.serializers.user import UserLiteSerializer
from plane.db.models import (
    ReviewTailoring,
    ReviewTailoringActivity,
    ReviewTailoringApproval,
    ReviewTailoringApprovalAction,
    ReviewTailoringApprovalType,
    ReviewTailoringComment,
    ReviewTailoringItem,
    ReviewTailoringKind,
)

from .base import BaseSerializer


class ReviewTailoringApprovalSerializer(BaseSerializer):
    approver_detail = UserLiteSerializer(source="approver", read_only=True)

    class Meta:
        model = ReviewTailoringApproval
        fields = [
            "id",
            "approver",
            "approver_detail",
            "round",
            "action",
            "comment",
            "acted_at",
            "created_at",
        ]
        read_only_fields = fields


class ReviewTailoringItemSerializer(BaseSerializer):
    """矩阵里的一个格子。

    ``parent_template_id`` 是给前端建树用的（纵轴要把评审活动缩进到它所属的评审下），
    ``stage_*`` 三件套是给前端分组用的。

    **``stage_id`` 是格子自己那一列（``ProjectStage``），不是模板节点的阶段类型。**
    格子的身份是 (产品 × 项目阶段 × 节点)，同一个节点在父子 / 同类型阶段下各有一个格子，
    前端的行键也要靠这一列才分得开。``stage_sort_order`` 吐的是项目阶段树先序的 rank
    （``context["stage_rank"]``），父子阶段的 ``sort_order`` 跨层不可比。
    """

    product_id = serializers.UUIDField(read_only=True)
    template_id = serializers.UUIDField(read_only=True)
    parent_template_id = serializers.UUIDField(
        source="template.parent_id", read_only=True
    )
    stage_id = serializers.UUIDField(read_only=True)
    stage_label = serializers.CharField(source="stage.name", read_only=True)
    stage_sort_order = serializers.SerializerMethodField()
    stage_parent_id = serializers.UUIDField(source="stage.parent_id", read_only=True, allow_null=True)
    stage_depth = serializers.SerializerMethodField()
    kind = serializers.CharField(source="template.kind", read_only=True)
    template_is_active = serializers.BooleanField(
        source="template.is_active", read_only=True
    )
    template_sort_order = serializers.FloatField(
        source="template.sort_order", read_only=True
    )
    # 模板节点当前的标准编号（读的是模板，不是快照 —— 格子还没生成评审时也要显示）
    standard_code = serializers.CharField(
        source="template.standard_code", read_only=True
    )
    # 挪过阶段的评审活动：纵轴上本来那一格的阶段。没挪过为空
    origin_stage_id = serializers.UUIDField(read_only=True, allow_null=True)
    origin_stage_label = serializers.CharField(
        source="origin_stage.name", read_only=True, default=None
    )
    # 生效快照里这一格的阶段（视图 ``attach_effective_stage`` 挂上来），从未生效为空
    effective_stage_id = serializers.CharField(read_only=True, default=None)
    stage_review_id = serializers.UUIDField(read_only=True)
    # 已生成的评审做到哪一步了：修订时「已评审完的不许裁掉」，前端要据此锁住格子
    stage_review_status = serializers.CharField(
        source="stage_review.status", read_only=True, default=None
    )
    created_by_detail = UserLiteSerializer(source="created_by", read_only=True)

    def get_stage_sort_order(self, obj):
        rank = self.context.get("stage_rank")
        if rank is not None and obj.stage_id in rank:
            return rank[obj.stage_id]
        return obj.stage.sort_order

    def get_stage_depth(self, obj):
        depth = self.context.get("stage_depth")
        return depth.get(obj.stage_id, 0) if depth else 0

    class Meta:
        model = ReviewTailoringItem
        fields = [
            "id",
            "product_id",
            "template_id",
            "parent_template_id",
            "stage_id",
            "stage_label",
            "stage_sort_order",
            "stage_parent_id",
            "stage_depth",
            "origin_stage_id",
            "origin_stage_label",
            "effective_stage_id",
            "kind",
            "template_is_active",
            "template_sort_order",
            "standard_code",
            "title",
            "selected",
            "reason",
            "stage_review_id",
            "stage_review_status",
            "created_by_detail",
            "created_at",
        ]
        read_only_fields = fields


class ReviewTailoringProductSerializer(serializers.Serializer):
    """矩阵横轴的一列。手写而不是复用 ProductSerializer：这里只要够画表头的字段。"""

    id = serializers.UUIDField(read_only=True)
    name = serializers.CharField(read_only=True)
    short_name = serializers.CharField(read_only=True, allow_null=True)
    code = serializers.CharField(read_only=True)
    identifier = serializers.CharField(read_only=True)


class ReviewTailoringRowSerializer(serializers.Serializer):
    """矩阵纵轴的一行 = **项目阶段 × 模板节点**（``utils.review_tailoring.TailoringRow``）。

    **不从格子反推**：一张刚加完评审、还没加产品的表没有任何格子，但它的行必须画得出来。
    前端按这份行清单建阶段分组与父子缩进，格子只负责填每一格的勾选与原因。

    输入对象不是 ``StageReviewTemplate`` 而是 ``TailoringRow`` —— 同一个节点在两个同类型
    阶段下是两行，光靠模板节点表达不了。字段名保持前端契约不变。
    """

    template_id = serializers.UUIDField(source="template.id", read_only=True)
    parent_template_id = serializers.UUIDField(
        source="template.parent_id", read_only=True
    )
    stage_id = serializers.UUIDField(source="stage.id", read_only=True)
    stage_label = serializers.CharField(source="stage.name", read_only=True)
    stage_sort_order = serializers.SerializerMethodField()
    stage_parent_id = serializers.UUIDField(source="stage.parent_id", read_only=True, allow_null=True)
    stage_depth = serializers.SerializerMethodField()
    kind = serializers.CharField(source="template.kind", read_only=True)
    title = serializers.CharField(read_only=True)
    standard_code = serializers.CharField(
        source="template.standard_code", read_only=True
    )
    sort_order = serializers.FloatField(source="template.sort_order", read_only=True)
    # 「挪进来才有的行」（``detail_rows``）：格子都是从这个阶段挪来的。纵轴本来的行为空
    origin_stage_id = serializers.UUIDField(
        source="origin_stage.id", read_only=True, default=None
    )
    origin_stage_label = serializers.CharField(
        source="origin_stage.name", read_only=True, default=None
    )

    def get_stage_sort_order(self, obj):
        rank = self.context.get("stage_rank")
        if rank is not None and obj.stage_id in rank:
            return rank[obj.stage_id]
        return getattr(obj.stage, "rank", obj.stage.sort_order)

    def get_stage_depth(self, obj):
        depth = self.context.get("stage_depth")
        if depth is not None and obj.stage_id in depth:
            return depth[obj.stage_id]
        return getattr(obj.stage, "depth", 0)


class ReviewTailoringListSerializer(BaseSerializer):
    """列表行。计数字段全部由 view 的 queryset annotate 出来，不在这里反查。"""

    created_by_detail = UserLiteSerializer(source="created_by", read_only=True)
    submitted_by_detail = UserLiteSerializer(source="submitted_by", read_only=True)
    # 只有绑了阶段的 O 表有值
    stage_id = serializers.UUIDField(read_only=True, allow_null=True)
    stage_label = serializers.CharField(source="stage.name", read_only=True, default=None)
    product_count = serializers.IntegerField(read_only=True, default=0)
    review_count = serializers.IntegerField(read_only=True, default=0)
    item_count = serializers.IntegerField(read_only=True, default=0)
    selected_count = serializers.IntegerField(read_only=True, default=0)
    # 以下四个由 view 就地挂到对象上：列表走 ``attach_list_progress``，详情走 ``attach_detail_progress``
    approval_total = serializers.IntegerField(read_only=True, default=0)
    approval_approved = serializers.IntegerField(read_only=True, default=0)
    generated_count = serializers.IntegerField(read_only=True, default=0)
    pending_change_count = serializers.IntegerField(read_only=True, default=0)
    # 按请求人算，只有列表会挂（attach_list_progress(user=...)）；详情里前端直接看 approvals
    my_approval_pending = serializers.BooleanField(read_only=True, default=False)
    my_approval_action = serializers.CharField(read_only=True, default=None, allow_null=True)

    class Meta:
        model = ReviewTailoring
        fields = [
            "id",
            "project_id",
            "workspace_id",
            "title",
            "status",
            "tailoring_kind",
            "stage_id",
            "stage_label",
            "revision",
            "round",
            "approval_type",
            "required_count",
            "product_count",
            "review_count",
            "item_count",
            "selected_count",
            "approval_total",
            "approval_approved",
            "generated_count",
            "pending_change_count",
            "my_approval_pending",
            "my_approval_action",
            "created_by_detail",
            "submitted_by_detail",
            "created_at",
            "updated_at",
            "submitted_at",
            "approved_at",
        ]
        read_only_fields = fields


class ReviewTailoringDetailSerializer(ReviewTailoringListSerializer):
    """详情：列表字段 + 描述 + 横轴产品 + 全部格子 + 本轮签批。

    格子与产品由 view 塞进 context（一次查完再分发），避免序列化器里逐条反查。
    """

    description_html = serializers.CharField(read_only=True)
    items = serializers.SerializerMethodField()
    products = serializers.SerializerMethodField()
    rows = serializers.SerializerMethodField()
    approvals = serializers.SerializerMethodField()
    # 修订相对生效快照的逐条改动（``revision_changes``），签批弹窗「改动明细」用
    pending_changes = serializers.SerializerMethodField()
    # 最近一次生效时被跳过的移动（``last_skipped_moves``），详情页横幅用
    last_skipped_moves = serializers.SerializerMethodField()
    # 本项目的全部阶段（父子皆有，树先序）：「移到阶段」弹窗的候选。键名沿用 mode_stages，
    # 免得前端契约跟着改；``sort_order`` 吐的是树先序 rank
    mode_stages = serializers.SerializerMethodField()

    class Meta(ReviewTailoringListSerializer.Meta):
        fields = ReviewTailoringListSerializer.Meta.fields + [
            "description_html",
            "items",
            "products",
            "rows",
            "approvals",
            "pending_changes",
            "last_skipped_moves",
            "mode_stages",
        ]
        read_only_fields = fields

    def get_pending_changes(self, obj):
        return self.context.get("pending_changes", [])

    def get_last_skipped_moves(self, obj):
        return self.context.get("last_skipped_moves", [])

    def get_mode_stages(self, obj):
        return [
            {
                "id": str(stage.id),
                "name": stage.name,
                # 编码来自阶段类型
                "code": stage.stage_type.code,
                "sort_order": stage.rank,
                "stage_type_name": stage.stage_type.name,
                "parent_id": str(stage.parent_id) if stage.parent_id else None,
                "depth": stage.depth,
            }
            for stage in self.context.get("mode_stages", [])
        ]

    def get_items(self, obj):
        return ReviewTailoringItemSerializer(
            self.context.get("items", []), many=True
        ).data

    def get_rows(self, obj):
        return ReviewTailoringRowSerializer(
            self.context.get("rows", []), many=True
        ).data

    def get_products(self, obj):
        return ReviewTailoringProductSerializer(
            self.context.get("products", []), many=True
        ).data

    def get_approvals(self, obj):
        return ReviewTailoringApprovalSerializer(
            self.context.get("approvals", []), many=True
        ).data


class ReviewTailoringActivitySerializer(BaseSerializer):
    actor_detail = UserLiteSerializer(source="actor", read_only=True)

    class Meta:
        model = ReviewTailoringActivity
        fields = [
            "id",
            "tailoring",
            "actor",
            "actor_detail",
            "verb",
            "field",
            "old_value",
            "new_value",
            "comment",
            "tailoring_comment",
            "old_identifier",
            "new_identifier",
            "epoch",
            "extra",
            "created_at",
        ]
        read_only_fields = fields


class ReviewTailoringCommentSerializer(BaseSerializer):
    actor_detail = UserLiteSerializer(source="actor", read_only=True)

    class Meta:
        model = ReviewTailoringComment
        fields = [
            "id",
            "workspace",
            "project",
            "tailoring",
            "actor",
            "actor_detail",
            "comment_stripped",
            "comment_json",
            "comment_html",
            "parent",
            "edited_at",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
        ]
        read_only_fields = [
            "workspace",
            "project",
            "tailoring",
            "actor",
            "comment_stripped",
            "edited_at",
            "created_by",
            "updated_by",
            "created_at",
            "updated_at",
        ]


# --- 输入 -----------------------------------------------------------------


class ReviewTailoringCreateSerializer(serializers.Serializer):
    """建表只问标题、裁剪类型，O 表再多问一个阶段。

    产品由详情页逐列添加 —— 建表这一步问得越少越好。裁剪类型与阶段建完不可改
    （``ReviewTailoringHeaderSerializer`` 不收它们）。阶段该不该给、给的对不对由
    ``create_tailoring`` 按项目校验，这里只管形状。
    """

    title = serializers.CharField(max_length=255)
    tailoring_kind = serializers.ChoiceField(choices=ReviewTailoringKind.choices)
    stage_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    description_html = serializers.CharField(
        required=False, allow_blank=True, allow_null=True, default=""
    )


class ReviewTailoringHeaderSerializer(serializers.Serializer):
    """改标题 / 描述。两个都可选，但不能一个都不给。"""

    title = serializers.CharField(max_length=255, required=False)
    description_html = serializers.CharField(
        required=False, allow_blank=True, allow_null=True
    )

    def validate(self, attrs):
        if not attrs:
            raise serializers.ValidationError(
                "Provide a title or a description to update."
            )
        return attrs


class ReviewTailoringCellSerializer(serializers.Serializer):
    """一个格子的改动：勾选、原因、阶段（挪评审活动）三者至少给一个。

    ``reason`` 不给默认值 —— 给了的话只挪阶段 / 只改勾选的请求会被当成「把原因清空」。
    """

    id = serializers.UUIDField()
    selected = serializers.BooleanField(required=False)
    reason = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    stage_id = serializers.UUIDField(required=False)

    def validate(self, attrs):
        if not {"selected", "reason", "stage_id"} & set(attrs):
            raise serializers.ValidationError(
                "A cell update needs selected, reason or stage_id."
            )
        return attrs


class ReviewTailoringCellsSerializer(serializers.Serializer):
    cells = ReviewTailoringCellSerializer(many=True, allow_empty=False)


class ReviewTailoringProductsSerializer(serializers.Serializer):
    product_ids = serializers.ListField(
        child=serializers.UUIDField(), allow_empty=False
    )

    def validate_product_ids(self, value):
        return list(dict.fromkeys(value))


class ReviewTailoringReviewsSerializer(serializers.Serializer):
    """加纵轴。评审或评审活动的 id 都收，属不属于本工作区、是否启用在 utils 里查。"""

    template_ids = serializers.ListField(
        child=serializers.UUIDField(), allow_empty=False
    )

    def validate_template_ids(self, value):
        return list(dict.fromkeys(value))


class ReviewTailoringAxesSerializer(serializers.Serializer):
    """一次加纵轴与横轴。两边都可以为空，但不能同时为空。"""

    template_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, default=list
    )
    product_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, default=list
    )

    def validate_template_ids(self, value):
        return list(dict.fromkeys(value))

    def validate_product_ids(self, value):
        return list(dict.fromkeys(value))

    def validate(self, attrs):
        if not attrs.get("template_ids") and not attrs.get("product_ids"):
            raise serializers.ValidationError(
                "Pick at least one review or product."
            )
        return attrs


class ReviewTailoringSubmitSerializer(serializers.Serializer):
    """一次提交的签批人与通过规则。

    与需求变更单那套（``RequirementChangeApprovalSpecSerializer``）同形，但**没有
    none** —— 裁剪表必须有人签批。成员资格在 utils 里查，这里只做形状校验。
    """

    approval_type = serializers.ChoiceField(
        choices=ReviewTailoringApprovalType.choices,
        default=ReviewTailoringApprovalType.ANY,
    )
    required_count = serializers.IntegerField(
        required=False, allow_null=True, default=None, min_value=1
    )
    approver_ids = serializers.ListField(
        child=serializers.UUIDField(), allow_empty=False
    )

    def validate_approver_ids(self, value):
        return list(dict.fromkeys(value))

    def validate(self, attrs):
        attrs = super().validate(attrs)
        approval_type = attrs["approval_type"]
        required_count = attrs.get("required_count")
        approver_ids = attrs["approver_ids"]

        if approval_type == ReviewTailoringApprovalType.N_OF_M:
            if required_count is None:
                raise serializers.ValidationError(
                    {"required_count": "This field is required for n_of_m approval."}
                )
            if required_count > len(approver_ids):
                raise serializers.ValidationError(
                    {
                        "required_count": (
                            "The required count cannot exceed the number of approvers."
                        )
                    }
                )
        elif required_count is not None:
            raise serializers.ValidationError(
                {
                    "required_count": (
                        "This field must be null unless approval_type is n_of_m."
                    )
                }
            )
        return attrs


class ReviewTailoringActSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=ReviewTailoringApprovalAction.choices)
    comment = serializers.CharField(
        required=False, allow_blank=True, allow_null=True, default=""
    )
