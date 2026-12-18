from enum import IntEnum

from django.core.exceptions import ValidationError
from django.core.validators import RegexValidator
from django.db import IntegrityError
from django.db import transaction
from django.db import models
from django.db.models import Q
from django.conf import settings
from django.utils.html import strip_tags

from . import BaseModel, Issue


class ReviewApprovalType(models.TextChoices):
    """测试计划复核的通过规则。

    不复用 workflow 的 ApprovalType：那里的 any 与本处「至少 1 人通过」语义重复，
    产品决策是只保留 all 与 n_of_m 两种。
    """

    ALL = "all", "全部通过"
    N_OF_M = "n_of_m", "至少 N 人通过"


def generate_case_code(*, prefix, product_id=None, repository_id=None):
    """生成用例编号 `{prefix}{n}`（prefix 含结尾分隔符）。

    产品库在该产品所有库内流水；没有产品的库（模板库）只在本库内流水。
    """
    queryset = TestCase.objects.filter(deleted_at__isnull=True, code__startswith=prefix)
    if product_id:
        queryset = queryset.filter(repository__product_id=product_id)
    elif repository_id:
        queryset = queryset.filter(repository_id=repository_id)

    max_number = 0
    for code in queryset.values_list("code", flat=True):
        suffix = code[len(prefix) :]
        if suffix.isdigit():
            max_number = max(max_number, int(suffix))

    return f"{prefix}{max_number + 1}"


class CaseRepositoryModule(BaseModel):
    """用例库模块：产品下给用例库分组的一棵树。

    只用来归类用例库，与库内的用例模块（CaseModule）、产品需求模块（RequirementModule）都无关。
    删模块连带删整棵子树（parent CASCADE）；挂在上面的用例库走 TestCaseRepository.module 的
    SET_NULL 回到「未归类」，库和用例都不受影响。
    """

    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="case_repository_modules",
        verbose_name="所属工作区",
    )
    product = models.ForeignKey(
        "db.Product",
        on_delete=models.CASCADE,
        related_name="case_repository_modules",
        verbose_name="所属产品",
    )
    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        related_name="children",
        null=True,
        blank=True,
        verbose_name="父模块",
    )
    name = models.CharField(max_length=30, verbose_name="模块名称")
    sort_order = models.FloatField(default=65535, verbose_name="排序")
    # 设置了产品模板的产品：第一层来自产品模板的用例一级模块（只有一级模块会有值）
    category_module = models.ForeignKey(
        "db.ProductCategoryModule",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="case_repository_modules",
        verbose_name="来源产品模板模块",
    )

    class Meta:
        db_table = "test_repository_modules"
        ordering = ("sort_order", "created_at", "id")
        constraints = [
            # 同级不重名：根级与子级分开判（parent 为 NULL 时不参与唯一索引比较）
            models.UniqueConstraint(
                fields=["product", "name"],
                condition=Q(parent__isnull=True, deleted_at__isnull=True),
                name="case_repo_module_unique_root_name",
            ),
            models.UniqueConstraint(
                fields=["product", "name", "parent"],
                condition=Q(parent__isnull=False, deleted_at__isnull=True),
                name="case_repo_module_unique_child_name",
            ),
            models.UniqueConstraint(
                fields=["product", "category_module"],
                condition=Q(category_module__isnull=False, deleted_at__isnull=True),
                name="case_repo_module_unique_product_category_module",
            ),
        ]

    def clean(self):
        super().clean()
        if self.category_module_id and self.parent_id:
            raise ValidationError({"category_module": "只有产品的根模块可以来自产品大类。"})

    def __str__(self):
        return str(self.name)


class TestCaseRepository(BaseModel):
    name = models.CharField(max_length=255, verbose_name="TestCaseRepository Name")
    description = models.TextField(
        verbose_name="TestCaseRepository Description", blank=True
    )

    project = models.ForeignKey(
        "db.Project",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="project_%(class)s",
    )
    workspace = models.ForeignKey(
        "db.Workspace", on_delete=models.CASCADE, related_name="workspace_%(class)s"
    )
    # 用例库归属产品（2026-11 起用例从项目挪到产品）；模板库为空。
    # project 列只为存量迁移保留、代码不再读；迁移命令写产品时会把它清空（断开项目级联删除）。
    product = models.ForeignKey(
        "db.Product",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="test_repositories",
    )
    # 模板库：工作区级的模板用例容器（is_template=True 时 project 必为空）。
    # 注意不能拿 project 为空当模板语义——存量“跨项目共享库”同样 project 为空。
    is_template = models.BooleanField(
        default=False, verbose_name="Is Template Repository"
    )
    # 只有模板库可选、可改：只用于导入配对 —— 产品只能从同产品模板的模板库导入用例。
    # 模板库与产品用例库内部的用例模块均不受控；受控的是产品下的用例库分组模块（CaseRepositoryModule），
    # 跟随所属产品的产品模板（Product.product_template），见 utils.product_category。
    product_category = models.ForeignKey(
        "db.ProductCategory",
        on_delete=models.RESTRICT,
        null=True,
        blank=True,
        related_name="case_repositories",
        verbose_name="产品模板",
    )
    # 所属用例库模块（产品下的分组）；为空 = 未归类。模板库不挂。
    module = models.ForeignKey(
        CaseRepositoryModule,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="repositories",
        verbose_name="所属用例库模块",
    )

    class Meta:
        db_table = "test_repository"
        ordering = ("-created_at",)

    def clean(self):
        super().clean()
        if self.module_id and self.module.product_id != self.product_id:
            raise ValidationError({"module": "用例库模块必须属于用例库所在的产品。"})
        if self.product_category_id:
            if not self.is_template:
                raise ValidationError(
                    {"product_category": "只有模板用例库可以选择产品模板。"}
                )
            if self.workspace_id != self.product_category.workspace_id:
                raise ValidationError(
                    {"product_category": "只能选择当前工作区内的产品模板。"}
                )


class CaseLabel(BaseModel):
    name = models.CharField(max_length=20)
    repository = models.ForeignKey(
        TestCaseRepository,
        on_delete=models.CASCADE,
        verbose_name="TestCaseRepository",
        related_name="labels",
    )

    class Meta:
        constraints = [
            # Enforce uniqueness of project and name when project is not NULL and deleted_at is NULL
            models.UniqueConstraint(
                fields=["repository", "name"],
                condition=Q(repository__isnull=False, deleted_at__isnull=True),
                name="unique_test_label_name_when_not_deleted",
            ),
        ]
        verbose_name = "CaseLabel"
        verbose_name_plural = "CaseLabels"
        db_table = "test_labels"
        ordering = ("-created_at",)

    def __str__(self):
        return str(self.name)


class CaseModule(BaseModel):
    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="children",
    )
    name = models.CharField(max_length=30)
    sort_order = models.FloatField(default=65535)
    repository = models.ForeignKey(
        TestCaseRepository,
        on_delete=models.CASCADE,
        verbose_name="TestCaseRepository",
        related_name="modules",
    )

    @property
    def get_all_children(self) -> list:
        """获取当前模块及其所有子模块的ID（包括多层嵌套的子模块）"""

        def get_children_ids(module):
            ids = [module.id]
            for child in module.children.all():
                ids.extend(get_children_ids(child))
            return ids

        return get_children_ids(self)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["repository", "name"],
                condition=Q(
                    repository__isnull=False,
                    parent__isnull=True,
                    deleted_at__isnull=True,
                ),
                name="unique_case_module_root_repo_name_not_deleted",
            ),
            models.UniqueConstraint(
                fields=["repository", "name", "parent"],
                condition=Q(
                    repository__isnull=False,
                    parent__isnull=False,
                    deleted_at__isnull=True,
                ),
                name="unique_case_module_child_repo_name_parent_not_deleted",
            ),
        ]
        db_table = "test_modules"
        ordering = (
            "sort_order",
            "-created_at",
        )


class TestCase(BaseModel):
    class State(models.IntegerChoices):
        PENDING_REVIEW = 0, "待评审"
        APPROVED = 1, "已通过"
        REJECTED = 2, "已拒绝"

    class Type(models.IntegerChoices):
        FUNCTIONAL = 0, "功能测试"
        PERFORMANCE = 1, "性能测试"
        SECURITY = 2, "安全测试"
        COMPATIBILITY = 4, "兼容测试"
        REGRESSION = 5, "回归测试"
        INTEGRATION = 7, "集成测试"
        OTHER = 99, "其他"

    class Priority(models.IntegerChoices):
        LOW = 0, "L"
        MEDIUM = 1, "M"
        HIGH = 2, "H"

    class TestType(models.IntegerChoices):
        MANUAL = 0, "手动"
        AUTO = 1, "自动"

    class StepType(models.IntegerChoices):
        STEP = 0
        TEXT = 1

    code = models.CharField(max_length=50, verbose_name="TestCase Code", blank=True)
    name = models.CharField(max_length=255, verbose_name="TestCase Name")

    precondition = models.TextField(
        verbose_name="TestCase Precondition", blank=True, default="<p></p>"
    )
    steps = models.JSONField(
        verbose_name="TestCase Steps", blank=True, default=dict, null=True
    )
    # 新增文本描述模式
    mode = models.IntegerField(choices=StepType.choices, default=StepType.STEP)
    text_description = models.TextField(null=True, blank=True, default="<p></p>")
    text_result = models.TextField(null=True, blank=True, default="<p></p>")

    remark = models.TextField(
        verbose_name="TestCase Remark", blank=True, default="<p></p>"
    )
    type = models.IntegerField(
        choices=Type.choices, default=Type.FUNCTIONAL, verbose_name="TestCase Type"
    )
    test_type = models.IntegerField(
        choices=TestType.choices, default=TestType.AUTO, verbose_name="TestType Type"
    )
    priority = models.IntegerField(
        choices=Priority.choices,
        default=Priority.MEDIUM,
        verbose_name="TestCase Priority",
    )

    repository = models.ForeignKey(
        TestCaseRepository,
        on_delete=models.CASCADE,
        verbose_name="TestCaseRepository",
        related_name="cases",
    )
    module = models.ForeignKey(
        CaseModule,
        on_delete=models.CASCADE,
        blank=True,
        null=True,
        related_name="cases",
    )
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="cases",
    )
    labels = models.ManyToManyField(CaseLabel, blank=True, related_name="cases")
    issues = models.ManyToManyField(Issue, blank=True, related_name="cases")
    # 转为自有：由产品集里哪条用例转来（utils/case_product_scope.py）。编号 = 来源编号-副编号
    # （MP01-TC-4 → MP01-TC-4-1），副编号在同一条来源用例下流水
    origin_case = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="converted_cases",
        verbose_name="转自产品集用例",
    )
    sub_sequence_id = models.PositiveIntegerField(blank=True, null=True, verbose_name="副编号")

    @property
    def review(self):
        last_record = (
            CaseReviewRecord.objects.filter(crt__case=self)
            .select_related("crt")
            .order_by("-created_at")
            .first()
        )
        if last_record:
            return last_record.crt.result

        crt = (
            CaseReviewThrough.objects.filter(case=self).order_by("-created_at").first()
        )
        return crt.result if crt else CaseReviewThrough.Result.NOT_START

    def save(self, *args, **kwargs):
        if self.code:
            return super().save(*args, **kwargs)

        product_id = None
        prefix = "NA-"
        if self.repository_id:
            repository = self.repository
            if repository and repository.product_id:
                product_id = repository.product_id
                prefix = f"{repository.product.identifier}-TC-"

        max_attempts = 5
        for attempt in range(max_attempts):
            try:
                with transaction.atomic():
                    self.code = generate_case_code(
                        prefix=prefix,
                        product_id=product_id,
                        repository_id=self.repository_id,
                    )
                    return super().save(*args, **kwargs)
            except IntegrityError:
                if attempt == max_attempts - 1:
                    raise
                self.code = ""

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["repository", "code"],
                condition=Q(repository__isnull=False, deleted_at__isnull=True),
                name="unique_case_repository_code_when_not_deleted",
            ),
        ]
        db_table = "test_case"
        ordering = ("-created_at",)


class TestCaseProductScope(BaseModel):
    """使用范围：产品集里的一条用例给集内哪个产品用，一行 = 一个产品对这条用例的引用。

    用例内容只有产品集里那一份，引用方实时跟随、只读；产品要改就先转为自有。用例没有
    「每个产品一份状态」（执行结果记在测试计划里），这一行只表达「给这个产品用」。
    取消勾选、产品移出产品集、转为自有都直接硬删这一行（同 RequirementProductScope）。
    """

    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="case_product_scopes",
    )
    case = models.ForeignKey(
        TestCase,
        on_delete=models.CASCADE,
        related_name="product_scopes",
        verbose_name="产品集用例",
    )
    product = models.ForeignKey(
        "db.Product",
        on_delete=models.CASCADE,
        related_name="case_scopes",
        verbose_name="引用它的产品",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["case", "product"],
                condition=Q(deleted_at__isnull=True),
                name="case_product_scope_unique_active",
            )
        ]
        indexes = [models.Index(fields=["product", "case"], name="case_scope_product_case")]
        verbose_name = "Test Case Product Scope"
        verbose_name_plural = "Test Case Product Scopes"
        db_table = "test_case_product_scopes"


class TestCaseVersion(BaseModel):
    case = models.ForeignKey(
        TestCase, on_delete=models.CASCADE, related_name="versions"
    )
    version = models.FloatField(default=1)
    repository_id = models.CharField(max_length=36)
    module_id = models.CharField(max_length=36, null=True, blank=True)
    assignee_id = models.CharField(max_length=36, null=True, blank=True)
    code = models.CharField(max_length=50, blank=True)
    name = models.CharField(max_length=255)
    precondition = models.TextField(blank=True, default="<p></p>")
    mode = models.IntegerField(
        choices=TestCase.StepType.choices, default=TestCase.StepType.STEP
    )
    text_description = models.TextField(null=True, blank=True, default="<p></p>")
    text_result = models.TextField(null=True, blank=True, default="<p></p>")
    steps = models.JSONField(blank=True, default=dict)
    remark = models.TextField(blank=True, default="<p></p>")
    type = models.IntegerField(choices=TestCase.Type.choices)
    test_type = models.IntegerField(choices=TestCase.TestType.choices)
    priority = models.IntegerField(choices=TestCase.Priority.choices)
    state = models.IntegerField(
        choices=TestCase.State.choices, default=TestCase.State.PENDING_REVIEW
    )
    label_ids = models.JSONField(blank=True, default=list)
    issue_ids = models.JSONField(blank=True, default=list)
    updated_at = models.DateTimeField(verbose_name="Last Modified At")

    class Meta:
        db_table = "test_case_versions"
        ordering = ("-created_at",)
        unique_together = ("case", "version")

    @classmethod
    def create_from_case(cls, case: TestCase) -> "TestCaseVersion":
        from django.db.models import Max

        latest = (
            cls.objects.filter(case_id=str(case.id))
            .aggregate(max_version=Max("version"))
            .get("max_version")
        )
        next_version = 1.0 if latest is None else round(latest + 0.1, 1)

        label_ids = list(map(str, case.labels.values_list("id", flat=True)))
        issue_ids = list(map(str, case.issues.values_list("id", flat=True)))

        return cls.objects.create(
            case=case,
            version=next_version,
            repository_id=str(case.repository_id),
            module_id=str(case.module_id) if case.module_id else None,
            assignee_id=str(case.assignee_id) if case.assignee_id else None,
            code=case.code or "",
            name=case.name,
            precondition=case.precondition,
            steps=case.steps,
            remark=case.remark,
            type=case.type,
            test_type=case.test_type,
            priority=case.priority,
            state=getattr(case, "state", TestCase.State.PENDING_REVIEW),
            label_ids=label_ids,
            issue_ids=issue_ids,
            mode=case.mode,
            text_description=case.text_description,
            text_result=case.text_result,
            updated_at=case.updated_at,
        )

    @classmethod
    def rollback_case(cls, case: TestCase, version: int) -> TestCase:
        from plane.db.models import CaseLabel as CaseLabelModel, Issue as IssueModel

        snapshot = cls.objects.get(case=case, version=version)

        with transaction.atomic():
            case.repository_id = snapshot.repository_id
            case.module_id = snapshot.module_id
            case.assignee_id = snapshot.assignee_id
            case.code = snapshot.code
            case.name = snapshot.name
            case.precondition = snapshot.precondition
            case.steps = snapshot.steps
            case.remark = snapshot.remark
            case.type = snapshot.type
            case.test_type = snapshot.test_type
            case.priority = snapshot.priority
            case.state = snapshot.state

            labels_qs = CaseLabelModel.objects.filter(id__in=snapshot.label_ids)
            issues_qs = IssueModel.objects.filter(id__in=snapshot.issue_ids)

            case.save()
            case.labels.set(labels_qs)
            case.issues.set(issues_qs)

        return case


class PlanModule(BaseModel):
    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="children",
    )
    name = models.CharField(max_length=30)
    project = models.ForeignKey(
        "db.Project",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="project_%(class)s",
    )
    is_default = models.BooleanField(default=False)

    class Meta:
        # constraints = [
        #     # Enforce uniqueness of project and name when project is not NULL and deleted_at is NULL
        #     models.UniqueConstraint(
        #         fields=["repository", "name"],
        #         condition=Q(repository__isnull=False, deleted_at__isnull=True),
        #         name="unique_plane_module_repository_name_when_not_deleted",
        #     ),
        # ]
        db_table = "test_plan_modules"
        ordering = ("created_at",)


class TestPlan(BaseModel):
    class State(models.TextChoices):
        NOT_START = "未开始", "gray"
        PROGRESS = "进行中", "blue"
        COMPLETED = "已完成", "green"

    name = models.CharField(max_length=255, verbose_name="TestPlan Name")
    description = models.TextField(
        verbose_name="TestPlan Description", blank=True, null=True
    )
    begin_time = models.DateField(
        null=True, blank=True, verbose_name="TestPlan Begin Time"
    )
    end_time = models.DateField(null=True, blank=True, verbose_name="TestPlan End Time")
    state = models.CharField(
        choices=State.choices, default=State.NOT_START, verbose_name="TestPlan State"
    )
    result = models.CharField(
        max_length=30, default="-", verbose_name="TestPlan execute result"
    )
    threshold = models.IntegerField(
        null=True, blank=True, default=100, verbose_name="TestPlan Threshold"
    )

    # 复核人（可多人）：只有复核人本人可以复核本计划下各条用例的执行结果
    reviewers = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="reviewed_test_plans",
        db_table="test_plan_reviewers",
    )
    # 多人复核的通过规则；单人时规则没有意义，存 all（语义等价）。
    # 判定实现见 plane/utils/qa.py::compute_plan_case_review_status
    review_approval_type = models.CharField(
        max_length=10,
        choices=ReviewApprovalType.choices,
        default=ReviewApprovalType.ALL,
        verbose_name="TestPlan Review Approval Type",
    )
    # 仅 n_of_m 规则时必填，表示至少需要多少人通过
    review_required_count = models.PositiveSmallIntegerField(
        null=True,
        blank=True,
        verbose_name="TestPlan Review Required Count",
    )

    module = models.ForeignKey(
        PlanModule,
        null=True,
        on_delete=models.SET_NULL,
        verbose_name="PlanModule",
        related_name="plans",
    )
    project = models.ForeignKey(
        "db.Project",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="project_%(class)s",
    )
    # 被测产品：从项目已关联的产品（ProductProject）里单选。新建 / 编辑必填由序列化器保证，
    # 库里可空（存量计划、产品被删后 SET_NULL）
    product = models.ForeignKey(
        "db.Product",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="test_plans",
        verbose_name="TestPlan Product",
    )
    cases = models.ManyToManyField(
        TestCase,
        blank=True,
        related_name="plans",
        through="PlanCase",
        through_fields=("plan", "case"),
    )

    cycle = models.ForeignKey(
        "db.Cycle",
        null=True,
        blank=True,
        related_name="plans",
        on_delete=models.DO_NOTHING,
    )
    modules = models.ManyToManyField(
        "db.Module", blank=True, related_name="plans", db_table="plan_modules_relations"
    )
    releases = models.ManyToManyField(
        "db.Release",
        blank=True,
        related_name="plans",
        db_table="plan_releases_relations",
    )

    @property
    def state_display(self):
        return self.get_state_display()

    class Meta:
        constraints = [
            # n_of_m 必须带人数且至少 1；其余规则必须为空
            models.CheckConstraint(
                check=(
                    Q(review_approval_type=ReviewApprovalType.N_OF_M)
                    & Q(review_required_count__gte=1)
                )
                | (
                    ~Q(review_approval_type=ReviewApprovalType.N_OF_M)
                    & Q(review_required_count__isnull=True)
                ),
                name="test_plan_review_required_count_consistent",
            ),
        ]
        db_table = "test_plan"
        ordering = ("-created_at",)


class PlanCase(BaseModel):
    class Result(models.TextChoices):
        SUCCESS = "成功", "green"
        FAIL = "失败", "red"
        BLOCK = "阻塞", "gold"
        NOT_START = "未执行", "gray"
        INVALID = "无效", "gray"

    class ReviewStatus(models.TextChoices):
        NOT_START = "未复核", "gray"
        PROCESS = "复核中", "blue"
        PASS = "通过", "green"
        FAIL = "不通过", "red"

    case = models.ForeignKey(
        TestCase, on_delete=models.CASCADE, related_name="plan_cases"
    )
    plan = models.ForeignKey(
        TestPlan, on_delete=models.CASCADE, related_name="plan_cases"
    )
    # 执行人（单选）：只有执行人本人可以提交执行结果，后一次执行覆盖前一次
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="plan_case_assignees",
    )
    result = models.CharField(
        choices=Result.choices,
        default=Result.NOT_START,
        verbose_name="PlanCase Execute Result",
    )
    # 复核状态：由计划的复核人对本条用例的「执行结果」复核，重新执行后重置为未复核
    review_status = models.CharField(
        choices=ReviewStatus.choices,
        default=ReviewStatus.NOT_START,
        verbose_name="PlanCase Review Status",
    )
    issue = models.ManyToManyField(Issue, related_name="plan_cases")

    class Meta:
        verbose_name = "PlanCase"
        verbose_name_plural = "PlanCases"
        db_table = "test_plan_cases"
        ordering = ("-created_at",)


class PlanCaseRecord(BaseModel):
    class Result(models.TextChoices):
        SUCCESS = "成功", "green"
        FAIL = "失败", "red"
        BLOCK = "阻塞", "gold"
        INVALID = "无效", "gray"

    result = models.CharField(
        choices=Result.choices,
        default=Result.SUCCESS,
        verbose_name="PlanCaseRecord Result",
    )
    reason = models.TextField(
        verbose_name="PlanCaseRecord Reason", blank=True, null=True
    )
    steps = models.JSONField(verbose_name="TestCase Steps", blank=True, default=dict)
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="plan_case_records",
    )

    plan_case = models.ForeignKey(
        PlanCase,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="plan_case_records",
    )
    files = models.ManyToManyField(
        "db.File", blank=True, related_name="plan_case_records"
    )

    class Meta:
        db_table = "test_plan_case_records"
        ordering = ("-created_at",)


class PlanCaseReviewRecord(BaseModel):
    """计划用例的单次复核记录。

    复核对象是该用例的「执行结果」，只有所属计划的复核人可以写入；
    PlanCase.review_status 只存最新状态，历史留在本表。
    """

    class Result(models.TextChoices):
        PASS = "通过", "green"
        FAIL = "不通过", "red"

    result = models.CharField(
        choices=Result.choices,
        default=Result.PASS,
        verbose_name="PlanCaseReviewRecord Result",
    )
    reason = models.TextField(
        verbose_name="PlanCaseReviewRecord Reason", blank=True, null=True
    )
    reviewer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="plan_case_review_records",
    )
    plan_case = models.ForeignKey(
        PlanCase,
        on_delete=models.CASCADE,
        related_name="review_records",
    )
    # 本次复核针对的那一次执行；用于把复核记录挂到对应的执行记录下展示。
    # 历史数据可能为空（该字段晚于复核功能本身加入）
    plan_case_record = models.ForeignKey(
        PlanCaseRecord,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="review_records",
    )
    # 用例重新执行后此前的复核结论作废：聚合只看 invalidated_at 为空的记录，
    # 但历史仍然保留可查
    invalidated_at = models.DateTimeField(
        null=True, blank=True, verbose_name="PlanCaseReviewRecord Invalidated At"
    )

    class Meta:
        db_table = "test_plan_case_review_records"
        ordering = ("-created_at",)


class TestCaseComment(BaseModel):
    # 保留旧纯文本字段以兼容历史数据
    content = models.TextField(verbose_name="Comment Content", blank=True, default="")
    # 富文本字段
    comment_html = models.TextField(blank=True, default="<p></p>")
    comment_json = models.JSONField(blank=True, default=dict)
    comment_stripped = models.TextField(blank=True, default="")
    edited_at = models.DateTimeField(null=True, blank=True)
    creator = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="testcase_comments",
        verbose_name="Creator",
    )
    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="children",
        verbose_name="Parent Comment",
    )
    case = models.ForeignKey(
        TestCase,
        on_delete=models.CASCADE,
        related_name="comments",
        verbose_name="TestCase",
    )

    def save(self, *args, **kwargs):
        self.comment_stripped = (
            strip_tags(self.comment_html) if self.comment_html else ""
        )
        super().save(*args, **kwargs)

    class Meta:
        verbose_name = "测试用例评论"
        verbose_name_plural = "测试用例评论"
        db_table = "test_case_comments"
        ordering = ("-created_at",)

    def __str__(self):
        return str(self.comment_html)[:50]


class TestCaseActivity(BaseModel):
    """用例操作活动记录，仿 CycleActivity 设计"""

    case = models.ForeignKey(
        TestCase,
        on_delete=models.CASCADE,
        related_name="activities",
        verbose_name="TestCase",
    )
    verb = models.CharField(max_length=255, verbose_name="Action", default="created")
    field = models.CharField(
        max_length=255, verbose_name="Field Name", blank=True, null=True
    )
    old_value = models.TextField(verbose_name="Old Value", blank=True, null=True)
    new_value = models.TextField(verbose_name="New Value", blank=True, null=True)
    comment = models.TextField(verbose_name="Comment", blank=True)
    test_case_comment = models.ForeignKey(
        "db.TestCaseComment",
        on_delete=models.SET_NULL,
        related_name="comment_activities",
        null=True,
        blank=True,
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="test_case_activities",
    )
    old_identifier = models.UUIDField(null=True, blank=True)
    new_identifier = models.UUIDField(null=True, blank=True)
    epoch = models.FloatField(null=True, blank=True)
    extra = models.JSONField(default=dict, blank=True)

    class Meta:
        verbose_name = "TestCase Activity"
        verbose_name_plural = "TestCase Activities"
        db_table = "test_case_activities"
        ordering = ("-created_at",)
        indexes = [
            models.Index(fields=["case", "created_at"], name="tc_activity_case_ts"),
        ]


class CaseReviewModule(BaseModel):
    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="children",
    )
    name = models.CharField(max_length=30)
    project = models.ForeignKey(
        "db.Project",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="project_%(class)s",
    )
    # 评审归属产品（2026-11 起）；project 列只为存量迁移保留。
    product = models.ForeignKey(
        "db.Product",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="case_review_modules",
    )
    is_default = models.BooleanField(default=False)

    class Meta:
        # constraints = [
        #     # Enforce uniqueness of project and name when project is not NULL and deleted_at is NULL
        #     models.UniqueConstraint(
        #         fields=["repository", "name"],
        #         condition=Q(repository__isnull=False, deleted_at__isnull=True),
        #         name="unique_review_module_repository_name_when_not_deleted",
        #     ),
        # ]
        verbose_name = "CaseReviewModule"
        verbose_name_plural = "CaseReviewModule"
        db_table = "test_review_module"
        ordering = ("-created_at",)


class CaseReview(BaseModel):
    class State(models.TextChoices):
        NOT_START = "未开始", "gray"
        PROGRESS = "进行中", "blue"
        COMPLETED = "已完成", "green"

    class ReviewMode(models.TextChoices):
        SINGLE = "单人评审", "green"
        MULTIPLE = "多人评审", "blue"

    name = models.CharField(max_length=255)
    description = models.TextField(verbose_name="CaseReview Description", blank=True)
    state = models.CharField(
        choices=State.choices, default=State.NOT_START, verbose_name="CaseReview State"
    )
    assignees = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="review_assignee",
    )
    mode = models.CharField(
        choices=ReviewMode.choices,
        default=ReviewMode.SINGLE,
        verbose_name="CaseReview Mode",
    )

    module = models.ForeignKey(
        CaseReviewModule,
        null=True,
        on_delete=models.SET_NULL,
        verbose_name="CaseReviewModule",
        related_name="reviews",
    )
    started_at = models.DateField(
        null=True, blank=True, verbose_name="CaseReview Started Time"
    )
    ended_at = models.DateField(
        null=True, blank=True, verbose_name="CaseReview Ended Time"
    )

    project = models.ForeignKey(
        "db.Project",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="project_%(class)s",
    )
    # 评审归属产品（2026-11 起）；project 列只为存量迁移保留。
    product = models.ForeignKey(
        "db.Product",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="case_reviews",
    )
    cases = models.ManyToManyField(
        TestCase,
        blank=True,
        related_name="reviews",
        through="CaseReviewThrough",
        through_fields=("review", "case"),
    )

    class Meta:
        verbose_name = "CaseReview"
        verbose_name_plural = "CaseReview"
        constraints = [
            # 同产品同模块下不允许重名（module 有值时）
            models.UniqueConstraint(
                fields=["product", "module", "name"],
                condition=Q(
                    product__isnull=False, deleted_at__isnull=True, module__isnull=False
                ),
                name="unique_review_product_module_name_when_not_deleted",
            ),
            # 同产品下未指定模块时不允许重名（module 为 null 时）
            models.UniqueConstraint(
                fields=["product", "name"],
                condition=Q(
                    product__isnull=False, deleted_at__isnull=True, module__isnull=True
                ),
                name="unique_review_product_name_when_module_null_not_deleted",
            ),
        ]
        db_table = "test_case_review"
        ordering = ("-created_at",)


class CaseReviewThrough(BaseModel):
    class Result(models.TextChoices):
        PASS = "通过", "green"
        FAIL = "不通过", "red"
        RE_REVIEW = "重新提审", "gold"
        PROCESS = "评审中", "blue"
        NOT_START = "未评审", "gray"

    case = models.ForeignKey(
        TestCase, on_delete=models.CASCADE, related_name="review_cases"
    )
    review = models.ForeignKey(
        CaseReview, on_delete=models.CASCADE, related_name="review_cases"
    )
    # 评审人（多选）：每条评审用例独立指定，聚合规则见 utils/qa.update_case_review_status
    assignees = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="assigned_review_cases",
    )
    result = models.CharField(
        choices=Result.choices,
        default=Result.NOT_START,
        verbose_name="CaseReview Result",
    )

    class Meta:
        verbose_name = "CaseReviewThrough"
        verbose_name_plural = "CaseReviewThrough"
        db_table = "test_review_through"
        ordering = ("-created_at",)


class CaseReviewRecord(BaseModel):
    class Result(models.TextChoices):
        PASS = "通过", "green"
        FAIL = "不通过", "red"
        RE_REVIEW = "重新提审", "gold"
        SUGGEST = "建议", "gold"

    result = models.CharField(
        choices=Result.choices, default=Result.PASS, verbose_name="CaseReview Result"
    )
    reason = models.TextField(verbose_name="CaseReview Reason", blank=True, null=True)
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="review_records",
    )
    confirmed = models.BooleanField(
        default=False, verbose_name="已确认", help_text="标记该评审记录是否已被确认"
    )

    crt = models.ForeignKey(
        CaseReviewThrough,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="review_records",
    )

    class Meta:
        ordering = ("-created_at",)


class ReportModule(BaseModel):
    """测试报告的目录树：项目自己的一份，不挂用例库，与 PlanModule / CaseReviewModule 同构。"""

    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="children",
    )
    name = models.CharField(max_length=30)
    project = models.ForeignKey(
        "db.Project",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="project_%(class)s",
    )

    class Meta:
        verbose_name = "ReportModule"
        verbose_name_plural = "ReportModule"
        db_table = "test_report_modules"
        ordering = ("created_at",)


class TestReport(BaseModel):
    """测试报告：聚合一个或多个测试计划的执行数据，统计实时计算。"""

    class ReportType(models.TextChoices):
        PLAN = "计划报告", "blue"
        EXTERNAL = "对外报告", "gold"

    name = models.CharField(max_length=255, verbose_name="TestReport Name")
    report_type = models.CharField(
        choices=ReportType.choices,
        default=ReportType.PLAN,
        verbose_name="TestReport Type",
    )
    summary_html = models.TextField(
        blank=True, default="<p></p>", verbose_name="TestReport Summary HTML"
    )
    summary_json = models.JSONField(
        blank=True, default=dict, verbose_name="TestReport Summary JSON"
    )

    project = models.ForeignKey(
        "db.Project",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="project_%(class)s",
    )
    plans = models.ManyToManyField(
        TestPlan, blank=True, related_name="reports", db_table="test_report_plans"
    )
    module = models.ForeignKey(
        ReportModule,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        verbose_name="ReportModule",
        related_name="reports",
    )

    class Meta:
        verbose_name = "TestReport"
        verbose_name_plural = "TestReport"
        db_table = "test_report"
        ordering = ("-created_at",)
