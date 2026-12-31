"""客户需求（自研模块）。

客户需求只能在项目里建，放在项目「需求」页里、与研发需求并排的另一类视图。它是一张独立的表：
不复用研发需求（``Requirement``）的类型字段、版本、变更单。与工作项、研发需求是多对多关联
（``CustomerRequirementIssue`` / ``CustomerRequirementDevRequirement``，都限本项目）。

- 编号 ``code`` = ``UR`` + 北京时间 YYMM + 流水号（如 UR2612001），工作区内按月从 001 起，
  由 ``utils/customer_requirement.py::next_code`` 在咨询锁里取。删掉的编号不复用，所以唯一约束
  不带 ``deleted_at`` 条件。前缀不能用 ``CR``：研发需求的变更单已经显示成 CR-001。
- 状态 ``status``（未开始 / 已立项 / 进行中 / 已关闭）全手动，与评审互不派生。关闭要填关闭原因，
  关闭后只读，重新打开时清掉关闭原因。
- 评审 ``review_status``（草稿 / 评审中 / 不通过 / 已通过）：每提交一次是一轮
  （``CustomerRequirementReview``），规则沿用研发需求那一套（``RequirementApprovalType``）。
  评审中内容只读；已通过后再改内容（标题 / 描述 / 验收标准 / 附件）评审回到草稿。
  ``current_review`` 指向「评审人 / 评审时间」两列取数的那一轮：撤回、回到草稿时清空。
- 来源 / 需求类型 / 优先级 / 关闭原因引用数据字典值（四本系统字典，见 ``utils/data_dictionary.py``）；
  字典值被删时这里置空，不拦删除。
- 模块是每个项目自己的一棵树（``CustomerRequirementModule``），与产品需求模块、用例库模块都无关。
- 附件 → ``self.assets``（entity_type=CUSTOMER_REQUIREMENT_FILE 的 FileAsset）；
  变更历史 → ``self.activities``，同步写入。
"""

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from .base import BaseModel
from .project import ProjectBaseModel
from .requirement import RequirementApprovalType, RequirementFieldType


class CustomerRequirementStatus(models.TextChoices):
    NOT_STARTED = "not_started", "未开始"
    INITIATED = "initiated", "已立项"
    IN_PROGRESS = "in_progress", "进行中"
    CLOSED = "closed", "已关闭"


class CustomerRequirementReviewStatus(models.TextChoices):
    DRAFT = "draft", "草稿"
    IN_REVIEW = "in_review", "评审中"
    REJECTED = "rejected", "不通过"
    APPROVED = "approved", "已通过"


class CustomerRequirementReviewRoundStatus(models.TextChoices):
    """一轮评审的结局。撤回的轮次留着记录，但不算结论。"""

    IN_REVIEW = "in_review", "评审中"
    APPROVED = "approved", "已通过"
    REJECTED = "rejected", "不通过"
    WITHDRAWN = "withdrawn", "已撤回"


class CustomerRequirementReviewDecision(models.TextChoices):
    PENDING = "pending", "待评审"
    APPROVED = "approved", "通过"
    REJECTED = "rejected", "不通过"


class CustomerRequirementModule(ProjectBaseModel):
    """客户需求模块：每个项目一棵树，层级不限，同级不重名。只硬删。

    ``dev_mode_module`` 非空表示该节点由项目所属研发模式统一维护并实时跟随（受控锁定：
    项目内不可改名 / 移动 / 删除，但允许在其下继续自建项目私有子模块）。
    """

    name = models.CharField(max_length=30, verbose_name="模块名称")
    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="children",
        verbose_name="上级模块",
    )
    dev_mode_module = models.ForeignKey(
        "db.DevModeCustomerRequirementModule",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="project_modules",
        verbose_name="来源研发模式模块",
    )
    sort_order = models.FloatField(default=65535, verbose_name="排序")

    class Meta:
        db_table = "customer_requirement_modules"
        ordering = ("sort_order", "created_at")
        verbose_name = "Customer Requirement Module"
        verbose_name_plural = "Customer Requirement Modules"
        constraints = [
            models.UniqueConstraint(
                fields=["project", "parent", "name"],
                condition=Q(deleted_at__isnull=True, parent__isnull=False),
                name="cust_req_module_unique_child_name",
            ),
            models.UniqueConstraint(
                fields=["project", "name"],
                condition=Q(deleted_at__isnull=True, parent__isnull=True),
                name="cust_req_module_unique_root_name",
            ),
            models.UniqueConstraint(
                fields=["project", "dev_mode_module"],
                condition=Q(deleted_at__isnull=True, dev_mode_module__isnull=False),
                name="cust_req_module_unique_dev_mode_mod",
            ),
        ]

    def delete(self, using=None, soft=False, *args, **kwargs):
        # 只硬删：软删不走外键的 SET_NULL / CASCADE，子模块和需求会一直挂着一个已删除的模块
        return super().delete(using=using, soft=False, *args, **kwargs)

    def __str__(self):
        return self.name


class CustomerRequirement(ProjectBaseModel):
    code = models.CharField(max_length=20, db_index=True, verbose_name="编号")
    title = models.CharField(max_length=255, verbose_name="标题")
    description_html = models.TextField(blank=True, default="", verbose_name="描述")
    acceptance_criteria_html = models.TextField(blank=True, default="", verbose_name="验收标准")
    module = models.ForeignKey(
        CustomerRequirementModule,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="requirements",
        verbose_name="模块",
    )
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="owned_customer_requirements",
        verbose_name="负责人",
    )
    source = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        verbose_name="来源",
    )
    requirement_type = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        verbose_name="需求类型",
    )
    priority = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        verbose_name="优先级",
    )
    status = models.CharField(
        max_length=20,
        choices=CustomerRequirementStatus.choices,
        default=CustomerRequirementStatus.NOT_STARTED,
        db_index=True,
        verbose_name="状态",
    )
    close_reason = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        verbose_name="关闭原因",
    )
    close_reason_note = models.TextField(blank=True, default="", verbose_name="关闭原因说明")
    closed_at = models.DateTimeField(null=True, blank=True, verbose_name="关闭时间")
    review_status = models.CharField(
        max_length=20,
        choices=CustomerRequirementReviewStatus.choices,
        default=CustomerRequirementReviewStatus.DRAFT,
        db_index=True,
        verbose_name="评审",
    )
    # 「评审人 / 评审时间」两列取数的那一轮；草稿（没提交过、撤回了、通过后又改了内容）时为空
    current_review = models.ForeignKey(
        "db.CustomerRequirementReview",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        verbose_name="当前评审轮次",
    )
    # 结论落定（已通过 / 不通过）的时间
    reviewed_at = models.DateTimeField(null=True, blank=True, verbose_name="评审时间")
    data = models.JSONField(default=dict, blank=True, verbose_name="自定义字段数据")

    class Meta:
        db_table = "customer_requirements"
        ordering = ("-created_at",)
        verbose_name = "Customer Requirement"
        verbose_name_plural = "Customer Requirements"
        indexes = [
            models.Index(fields=["project", "status"], name="cust_req_project_status"),
            models.Index(fields=["project", "review_status"], name="cust_req_project_review"),
        ]
        constraints = [
            # 故意不带 deleted_at 条件：编号一经分配就不复用，软删的也占着号
            models.UniqueConstraint(
                fields=["workspace", "code"], name="cust_req_unique_workspace_code"
            ),
        ]

    def __str__(self):
        return f"{self.code} {self.title}"


class CustomerRequirementReview(ProjectBaseModel):
    """一轮评审：提交时选的评审人和通过规则，以及这一轮的结局。"""

    requirement = models.ForeignKey(
        CustomerRequirement,
        on_delete=models.CASCADE,
        related_name="reviews",
        verbose_name="所属客户需求",
    )
    round = models.PositiveIntegerField(verbose_name="轮次")
    approval_type = models.CharField(
        max_length=20,
        choices=RequirementApprovalType.choices,
        default=RequirementApprovalType.ANY,
        verbose_name="通过规则",
    )
    # 只对 n_of_m 有意义
    required_count = models.PositiveIntegerField(null=True, blank=True, verbose_name="最少通过人数")
    status = models.CharField(
        max_length=20,
        choices=CustomerRequirementReviewRoundStatus.choices,
        default=CustomerRequirementReviewRoundStatus.IN_REVIEW,
        db_index=True,
        verbose_name="结果",
    )
    submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="submitted_customer_requirement_reviews",
        verbose_name="提交人",
    )
    submitted_at = models.DateTimeField(verbose_name="提交时间")
    concluded_at = models.DateTimeField(null=True, blank=True, verbose_name="结束时间")

    class Meta:
        db_table = "customer_requirement_reviews"
        ordering = ("-round",)
        verbose_name = "Customer Requirement Review"
        verbose_name_plural = "Customer Requirement Reviews"
        constraints = [
            models.UniqueConstraint(
                fields=["requirement", "round"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_review_unique_round",
            ),
            models.CheckConstraint(
                check=(
                    Q(approval_type=RequirementApprovalType.N_OF_M, required_count__gte=1)
                    | (~Q(approval_type=RequirementApprovalType.N_OF_M) & Q(required_count__isnull=True))
                ),
                name="cust_req_review_required_count_consistent",
            ),
        ]

    def __str__(self):
        return f"{self.requirement_id} #{self.round} {self.status}"


class CustomerRequirementReviewer(ProjectBaseModel):
    """一轮评审里的一位评审人和他的结论。"""

    review = models.ForeignKey(
        CustomerRequirementReview,
        on_delete=models.CASCADE,
        related_name="reviewers",
        verbose_name="所属评审轮次",
    )
    reviewer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="customer_requirement_reviews",
        verbose_name="评审人",
    )
    decision = models.CharField(
        max_length=20,
        choices=CustomerRequirementReviewDecision.choices,
        default=CustomerRequirementReviewDecision.PENDING,
        db_index=True,
        verbose_name="评审结论",
    )
    comment = models.TextField(blank=True, default="", verbose_name="评审意见")
    decided_at = models.DateTimeField(null=True, blank=True, verbose_name="评审时间")

    class Meta:
        db_table = "customer_requirement_reviewers"
        ordering = ("created_at",)
        verbose_name = "Customer Requirement Reviewer"
        verbose_name_plural = "Customer Requirement Reviewers"
        constraints = [
            models.UniqueConstraint(
                fields=["review", "reviewer"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_reviewer_unique_per_round",
            ),
        ]

    def __str__(self):
        return f"{self.review_id} {self.reviewer_id} {self.decision}"


class CustomerRequirementActivity(ProjectBaseModel):
    """客户需求的变更历史。字段形状对齐 ``RiskActivity``，**同步写入**。"""

    requirement = models.ForeignKey(
        CustomerRequirement,
        on_delete=models.CASCADE,
        related_name="activities",
        verbose_name="所属客户需求",
    )
    verb = models.CharField(max_length=255, default="created", verbose_name="动作")
    field = models.CharField(max_length=255, blank=True, null=True, verbose_name="字段名")
    old_value = models.TextField(blank=True, null=True, verbose_name="旧值")
    new_value = models.TextField(blank=True, null=True, verbose_name="新值")
    comment = models.TextField(blank=True, default="", verbose_name="说明")
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="customer_requirement_activities",
        verbose_name="操作人",
    )
    extra = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "customer_requirement_activities"
        ordering = ("created_at",)
        verbose_name = "Customer Requirement Activity"
        verbose_name_plural = "Customer Requirement Activities"
        indexes = [
            models.Index(fields=["requirement", "created_at"], name="cust_req_act_created"),
        ]

    def __str__(self):
        return f"{self.requirement_id} {self.field} {self.verb}"


class CustomerRequirementIssue(ProjectBaseModel):
    """客户需求 ↔ 工作项，真多对多，纯关联：不派生任何状态。

    两端都限本项目（写入口校验），project 冗余自客户需求。客户需求已关闭时关联只读（两侧入口都拦）。
    规则在 ``utils/customer_requirement_link.py``，三处入口（客户需求 / 工作项 / 研发需求详情）共用。
    """

    customer_requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_issue_links",
        verbose_name="客户需求",
    )
    issue = models.ForeignKey(
        "db.Issue",
        on_delete=models.CASCADE,
        related_name="customer_requirement_links",
        verbose_name="工作项",
    )

    class Meta:
        db_table = "customer_requirement_issues"
        ordering = ("-created_at",)
        verbose_name = "Customer Requirement Issue"
        verbose_name_plural = "Customer Requirement Issues"
        constraints = [
            models.UniqueConstraint(
                fields=["customer_requirement", "issue"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_issue_unique_active",
            )
        ]
        indexes = [models.Index(fields=["issue", "customer_requirement"], name="cust_req_issue_by_issue")]

    def __str__(self):
        return f"{self.customer_requirement_id} @ issue {self.issue_id}"


class CustomerRequirementDevRequirement(ProjectBaseModel):
    """客户需求 ↔ 研发需求，真多对多，纯关联。

    研发需求只能是本项目引用着的（``RequirementProject``）；需求从项目里移除时这些行同步软删。
    已关闭的研发需求不能新挂、可以解除。
    """

    customer_requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="dev_requirement_links",
        verbose_name="客户需求",
    )
    requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_requirement_links",
        verbose_name="研发需求",
    )

    class Meta:
        db_table = "customer_requirement_dev_requirements"
        ordering = ("-created_at",)
        verbose_name = "Customer Requirement Dev Requirement"
        verbose_name_plural = "Customer Requirement Dev Requirements"
        constraints = [
            models.UniqueConstraint(
                fields=["customer_requirement", "requirement"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_dev_req_unique_active",
            )
        ]
        indexes = [
            models.Index(fields=["requirement", "project"], name="cust_req_dev_req_by_req"),
        ]

    def __str__(self):
        return f"{self.customer_requirement_id} @ requirement {self.requirement_id}"


class CustomerRequirementSchemaConfig(BaseModel):
    """工作区级客户需求全局字段配置头（单例：内置字段列序 + 乐观锁 updated_at）。"""

    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="customer_requirement_schema_configs",
        verbose_name="所属工作区",
    )
    builtin_field_layout = models.JSONField(
        default=list, blank=True, verbose_name="内置字段布局"
    )

    class Meta:
        db_table = "customer_requirement_schema_configs"
        verbose_name = "Customer Requirement Schema Config"
        verbose_name_plural = "Customer Requirement Schema Configs"
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_schema_cfg_unique_ws_active",
            )
        ]

    def __str__(self):
        return f"CustomerRequirementSchemaConfig({self.workspace_id})"


class CustomerRequirementField(BaseModel):
    """工作区级客户需求全局自定义字段定义（支持一层 form 子字段与 is_active 字段回收站）。"""

    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="customer_requirement_fields",
        verbose_name="所属工作区",
    )
    parent_field = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="sub_fields",
        verbose_name="所属表单字段",
    )
    name = models.CharField(max_length=255, verbose_name="字段名称")
    field_type = models.CharField(
        max_length=20,
        choices=RequirementFieldType.choices,
        verbose_name="字段类型",
    )
    is_required = models.BooleanField(default=False, verbose_name="是否必填")
    is_active = models.BooleanField(default=True, verbose_name="是否启用")
    sort_order = models.FloatField(default=65535, verbose_name="排序")
    config = models.JSONField(default=dict, blank=True, verbose_name="字段配置")
    default_value = models.JSONField(
        default=None, null=True, blank=True, verbose_name="默认值"
    )

    class Meta:
        db_table = "customer_requirement_fields"
        ordering = ("sort_order", "created_at", "id")
        verbose_name = "Customer Requirement Field"
        verbose_name_plural = "Customer Requirement Fields"
        indexes = [
            models.Index(
                fields=["workspace", "sort_order"],
                name="cust_req_field_ws_order",
            ),
        ]

    def clean(self):
        super().clean()
        if self.parent_field is not None:
            if self.parent_field.workspace_id != self.workspace_id:
                raise ValidationError({"parent_field": "子字段必须属于同一个工作区。"})
            if self.parent_field.parent_field_id is not None:
                raise ValidationError({"parent_field": "表单字段最多只支持一层子字段。"})
            if self.parent_field.field_type != RequirementFieldType.FORM:
                raise ValidationError({"parent_field": "只有表单字段才能包含子字段。"})
            if self.field_type == RequirementFieldType.FORM:
                raise ValidationError({"field_type": "表单子字段不能再是表单类型。"})
        if (
            self.pk
            and not self._state.adding
            and self.field_type != RequirementFieldType.FORM
            and self.sub_fields.exists()
        ):
            raise ValidationError({"field_type": "包含子字段的字段必须保持为表单类型。"})

    def __str__(self):
        return f"{self.name} ({self.field_type})"


# ==============================================================================
# 客户需求全生命周期工作台扩展模型（绑定统一引擎 db.Requirement(project=...)）
# ==============================================================================


class CustomerRequirementAnalysisStance(models.TextChoices):
    ALIGNED = "aligned", "理解一致"
    QUESTION = "question", "存在疑问"


class CustomerRequirementVerifyMethod(models.TextChoices):
    INTERNAL = "internal", "内部验证"
    DEMO = "demo", "实机演示"
    JOINT = "joint", "联合验收"
    THIRD_PARTY = "third_party", "第三方检测"
    DOC_REVIEW = "doc_review", "文档审查"
    SIMULATION = "simulation", "仿真分析"


class CustomerRequirementVerifyStatus(models.TextChoices):
    PENDING = "pending", "待验收"
    PASSED = "passed", "已通过"
    FAILED = "failed", "未通过"


class CustomerRequirementAuditTone(models.TextChoices):
    INFO = "info", "信息"
    OK = "ok", "通过"
    WARN = "warn", "提示"
    DANGER = "danger", "警示"


class CustomerRequirementAssignee(ProjectBaseModel):
    """客户需求多选负责人关联表（第一位同步回写 Requirement.assignee 以兼容单选读写路径）。"""

    requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_assignees",
        verbose_name="客户需求",
    )
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="assigned_customer_requirement_links",
        verbose_name="需求负责人",
    )

    class Meta:
        db_table = "customer_requirement_assignees"
        ordering = ("created_at", "id")
        verbose_name = "Customer Requirement Assignee"
        verbose_name_plural = "Customer Requirement Assignees"
        constraints = [
            models.UniqueConstraint(
                fields=["requirement", "assignee"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_assignee_unique_active",
            )
        ]
        indexes = [
            models.Index(
                fields=["project", "assignee"],
                name="cust_req_assignee_proj_user",
            )
        ]

    def __str__(self):
        return f"{self.requirement_id} -> {self.assignee_id}"


class CustomerRequirementAnalysis(ProjectBaseModel):
    """多人需求分析卡片：每位项目成员对一条客户需求的解读、前提假设与立场，疑问可一键转需求澄清并回链。"""

    requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_analyses",
        verbose_name="客户需求",
    )
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="customer_requirement_analyses",
        verbose_name="分析人",
    )
    role_label = models.CharField(
        max_length=64, blank=True, default="", verbose_name="角色标签"
    )
    stance = models.CharField(
        max_length=20,
        choices=CustomerRequirementAnalysisStance.choices,
        default=CustomerRequirementAnalysisStance.ALIGNED,
        db_index=True,
        verbose_name="理解立场",
    )
    content = models.TextField(verbose_name="需求分析内容")
    assumptions = models.JSONField(
        default=list, blank=True, verbose_name="关键前提与假设"
    )
    linked_clarification = models.ForeignKey(
        "db.RequirementClarification",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="source_customer_analyses",
        verbose_name="已转需求澄清",
    )

    class Meta:
        db_table = "customer_requirement_analyses"
        ordering = ("created_at", "id")
        verbose_name = "Customer Requirement Analysis"
        verbose_name_plural = "Customer Requirement Analyses"
        constraints = [
            models.UniqueConstraint(
                fields=["requirement", "author"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_analysis_unique_author_active",
            )
        ]
        indexes = [
            models.Index(
                fields=["requirement", "stance"],
                name="cust_req_analysis_req_stance",
            )
        ]

    def __str__(self):
        return f"{self.requirement_id} - {self.author_id} ({self.stance})"


class CustomerRequirementAcceptanceCriterion(ProjectBaseModel):
    """结构化验收标准（AC-1, AC-2...）：定义变更受基线版本管控，验收状态切换自动记录验证人与时间。"""

    requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_acceptance_criteria",
        verbose_name="客户需求",
    )
    code = models.CharField(max_length=20, verbose_name="验收标准编号")
    text = models.TextField(verbose_name="验收标准描述")
    method = models.CharField(
        max_length=30,
        choices=CustomerRequirementVerifyMethod.choices,
        default=CustomerRequirementVerifyMethod.INTERNAL,
        verbose_name="验收方式",
    )
    test_case = models.ForeignKey(
        "db.TestCase",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="customer_acceptance_criteria",
        verbose_name="关联测试用例",
    )
    test_case_code = models.CharField(
        max_length=50, blank=True, default="", verbose_name="关联用例编号备注"
    )
    status = models.CharField(
        max_length=20,
        choices=CustomerRequirementVerifyStatus.choices,
        default=CustomerRequirementVerifyStatus.PENDING,
        db_index=True,
        verbose_name="验收状态",
    )
    verifier = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="verified_customer_acceptance_criteria",
        verbose_name="验证人",
    )
    verified_at = models.DateTimeField(null=True, blank=True, verbose_name="验证时间")
    sort_order = models.FloatField(default=65535, verbose_name="排序")

    class Meta:
        db_table = "customer_requirement_acceptance_criteria"
        ordering = ("sort_order", "created_at", "id")
        verbose_name = "Customer Requirement Acceptance Criterion"
        verbose_name_plural = "Customer Requirement Acceptance Criteria"
        indexes = [
            models.Index(
                fields=["requirement", "sort_order"],
                name="cust_req_ac_req_sort",
            )
        ]

    def __str__(self):
        return f"{self.requirement_id} {self.code}"


class CustomerRequirementTestCase(ProjectBaseModel):
    """客户需求 ↔ 测试用例（限本项目关联产品的用例库）。"""

    customer_requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_test_case_links",
        verbose_name="客户需求",
    )
    test_case = models.ForeignKey(
        "db.TestCase",
        on_delete=models.CASCADE,
        related_name="customer_requirement_links",
        verbose_name="测试用例",
    )

    class Meta:
        db_table = "customer_requirement_test_cases"
        ordering = ("-created_at",)
        verbose_name = "Customer Requirement Test Case"
        verbose_name_plural = "Customer Requirement Test Cases"
        constraints = [
            models.UniqueConstraint(
                fields=["customer_requirement", "test_case"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_tc_unique_active",
            )
        ]
        indexes = [
            models.Index(
                fields=["test_case", "customer_requirement"],
                name="cust_req_tc_by_case",
            )
        ]

    def __str__(self):
        return f"{self.customer_requirement_id} @ case {self.test_case_id}"


class CustomerRequirementRisk(ProjectBaseModel):
    """客户需求 ↔ 项目风险（限本项目）。"""

    customer_requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_risk_links",
        verbose_name="客户需求",
    )
    risk = models.ForeignKey(
        "db.Risk",
        on_delete=models.CASCADE,
        related_name="customer_requirement_links",
        verbose_name="项目风险",
    )

    class Meta:
        db_table = "customer_requirement_risks"
        ordering = ("-created_at",)
        verbose_name = "Customer Requirement Risk"
        verbose_name_plural = "Customer Requirement Risks"
        constraints = [
            models.UniqueConstraint(
                fields=["customer_requirement", "risk"],
                condition=Q(deleted_at__isnull=True),
                name="cust_req_risk_unique_active",
            )
        ]
        indexes = [
            models.Index(
                fields=["risk", "customer_requirement"],
                name="cust_req_risk_by_risk",
            )
        ]

    def __str__(self):
        return f"{self.customer_requirement_id} @ risk {self.risk_id}"


class CustomerRequirementLifecycleLog(ProjectBaseModel):
    """客户需求全周期操作动态（涵盖属性、出处、需求分析、需求澄清、验收标准、关联及评审关单）。"""

    requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_lifecycle_logs",
        verbose_name="客户需求",
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="customer_requirement_lifecycle_logs",
        verbose_name="操作人",
    )
    action = models.TextField(verbose_name="操作动态描述")
    tone = models.CharField(
        max_length=16,
        choices=CustomerRequirementAuditTone.choices,
        default=CustomerRequirementAuditTone.INFO,
        verbose_name="状态色调",
    )
    verb = models.CharField(max_length=64, blank=True, default="", verbose_name="动作标识")
    field = models.CharField(max_length=64, blank=True, default="", verbose_name="关联字段")
    old_value = models.TextField(blank=True, default="", verbose_name="旧值")
    new_value = models.TextField(blank=True, default="", verbose_name="新值")
    extra = models.JSONField(default=dict, blank=True, verbose_name="附加元数据")

    class Meta:
        db_table = "customer_requirement_lifecycle_logs"
        ordering = ("-created_at", "-id")
        verbose_name = "Customer Requirement Lifecycle Log"
        verbose_name_plural = "Customer Requirement Lifecycle Logs"
        indexes = [
            models.Index(
                fields=["requirement", "-created_at"],
                name="cust_req_lclog_req_time",
            )
        ]

    def __str__(self):
        return f"{self.requirement_id}: {self.action[:40]}"
