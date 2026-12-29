from collections import defaultdict
from decimal import Decimal


from django.db import transaction
from django.db.models import Count
from django.db.models.expressions import result
from django.utils import timezone
from rest_framework import serializers
from rest_framework.serializers import ModelSerializer

from plane.app.serializers import (
    UserLiteSerializer,
    BaseSerializer,
    IssueAssigneeSerializer,
    ProjectDetailSerializer,
)
from plane.db.models import (
    ReviewApprovalType,
    TestPlan,
    TestCaseRepository,
    User,
    TestCase,
    CaseLabel,
    CaseModule,
    FileAsset,
    Issue,
    CaseReviewModule,
    CaseReview,
    CaseReviewThrough,
    TestCaseComment,
    TestCaseActivity,
    CaseReviewRecord,
    PlanModule,
    PlanCase,
    TestCaseVersion,
    TestReport,
    ProductCategory,
    CaseRepositoryModule,
)
from plane.utils.issue_product import is_product_linked
from plane.utils.qa import (
    compute_plan_result,
    invalid_workspace_member_ids,
    re_approval_case,
    recompute_plan_case_review_statuses,
    sync_plan_states,
)

from .plan import *
from .report import *


class CaseLabelListSerializer(serializers.ModelSerializer):
    class Meta:
        model = CaseLabel
        fields = "__all__"


class CaseModuleListSerializer(serializers.ModelSerializer):
    children = serializers.SerializerMethodField()

    class Meta:
        model = CaseModule
        fields = [
            "id",
            "name",
            "sort_order",
            "created_at",
            "updated_at",
            "children",  # 递归显示所有子节点
            "repository",
        ]

    def get_children(self, obj):
        """
        递归获取所有子节点
        """
        # 获取直接子节点（未删除的）
        direct_children = obj.children.filter(deleted_at__isnull=True).order_by(
            "sort_order", "-created_at"
        )

        # 使用相同的序列化器递归序列化子节点
        serializer = CaseModuleListSerializer(
            direct_children, many=True, context=self.context
        )
        return serializer.data


class TestPlanCreateUpdateSerializer(ModelSerializer):
    """
    Serializer for creating a TestPlan.
    """

    cases = serializers.PrimaryKeyRelatedField(
        queryset=TestCase.objects.all(), many=True, required=False
    )

    def validate_reviewers(self, users):
        """复核人必须是本工作区的活跃成员；去重保序"""
        users = list(dict.fromkeys(users or []))
        slug = self.context.get("workspace_slug")
        if slug and users and invalid_workspace_member_ids(slug, [u.id for u in users]):
            raise serializers.ValidationError("复核人必须是工作区的活跃成员")
        return users

    def validate(self, attrs):
        """通过规则与复核人数必须自洽（约束同 DB 层 test_plan_review_required_count_consistent）。

        partial 更新时只传了其中一个字段，另一个按实例现值补齐后再校验。
        """
        attrs = super().validate(attrs)
        instance = self.instance

        def current(field, default):
            if field in attrs:
                return attrs[field]
            if instance is not None:
                value = getattr(instance, field)
                # reviewers 是 M2M，实例上要查库
                return list(value.all()) if field == "reviewers" else value
            return default

        approval_type = current("review_approval_type", ReviewApprovalType.ALL)
        required_count = current("review_required_count", None)
        reviewers = current("reviewers", [])

        if approval_type == ReviewApprovalType.N_OF_M:
            if required_count is None:
                raise serializers.ValidationError(
                    {"review_required_count": "选择「至少 N 人通过」时必须填写人数"}
                )
            if required_count > len(reviewers):
                raise serializers.ValidationError(
                    {"review_required_count": "最少通过人数不能超过复核人数"}
                )
        elif required_count is not None:
            raise serializers.ValidationError(
                {"review_required_count": "只有「至少 N 人通过」规则才能填写人数"}
            )

        begin_time = current("begin_time", None)
        end_time = current("end_time", None)
        date_errors = {}
        if self.instance is None or "begin_time" in attrs:
            if not begin_time:
                date_errors["begin_time"] = "请填写开始日期"
        if self.instance is None or "end_time" in attrs:
            if not end_time:
                date_errors["end_time"] = "请填写结束日期"
        if (
            (self.instance is None or "begin_time" in attrs or "end_time" in attrs)
            and begin_time
            and end_time
            and end_time < begin_time
        ):
            date_errors["end_time"] = "结束日期不能早于开始日期"
        if date_errors:
            raise serializers.ValidationError(date_errors)

        # 产品必须在计划所在项目的产品池（ProductProject）内
        if "product" in attrs:
            project = attrs.get("project") or (instance.project if instance else None)
            if not is_product_linked(getattr(project, "id", None), attrs["product"].id):
                raise serializers.ValidationError({"product": "所选产品未关联到本项目"})
        return attrs

    def create(self, validated_data):
        # 请求没带复核人时，默认用创建人。显式传空列表表示不指定，不在这里补。
        if "reviewers" not in validated_data:
            request = self.context.get("request")
            user = getattr(request, "user", None) if request is not None else None
            if user is not None and getattr(user, "is_authenticated", False):
                validated_data["reviewers"] = [user]
        return super().create(validated_data)

    def update(self, instance, validated_data):
        cases = validated_data.pop("cases", None)
        # 复核人或规则变了，老票要按新规则重算
        review_rule_changed = any(
            field in validated_data
            for field in ("reviewers", "review_approval_type", "review_required_count")
        )
        instance = super().update(instance, validated_data)
        if review_rule_changed:
            recompute_plan_case_review_statuses(instance)
        if cases is not None:
            current_ids = set(
                PlanCase.objects.filter(plan=instance).values_list("case_id", flat=True)
            )
            new_ids = set([c.id for c in cases])
            add_ids = new_ids - current_ids
            remove_ids = current_ids - new_ids
            if add_ids:
                for case in TestCase.objects.filter(id__in=add_ids):
                    PlanCase.objects.get_or_create(plan=instance, case=case)
            if remove_ids:
                PlanCase.objects.filter(plan=instance, case_id__in=remove_ids).delete()
            # 用例集合变了，计划状态要跟着重算
            sync_plan_states([instance.id])
        return instance

    class Meta:
        model = TestPlan
        fields = [
            "name",
            "description",
            "module",
            "begin_time",
            "end_time",
            "project",
            "product",
            "threshold",
            "cases",
            "cycle",
            "reviewers",
            "review_approval_type",
            "review_required_count",
        ]
        extra_kwargs = {
            # 新建必填；PUT 是 partial，不传不校验，但不能清空
            "product": {
                "required": True,
                "allow_null": False,
                "error_messages": {"required": "请选择产品", "null": "请选择产品"},
            },
            "begin_time": {
                "required": True,
                "allow_null": False,
                "error_messages": {"required": "请填写开始日期", "null": "请填写开始日期"},
            },
            "end_time": {
                "required": True,
                "allow_null": False,
                "error_messages": {"required": "请填写结束日期", "null": "请填写结束日期"},
            },
        }


def _plan_product_name(obj: TestPlan):
    """调用方需 select_related("product")；产品已软删时不显示"""
    product = obj.product
    return product.name if product and product.deleted_at is None else None


class PlanListSerializer(ModelSerializer):
    module_path = serializers.SerializerMethodField()
    product_name = serializers.SerializerMethodField()

    def get_product_name(self, obj: TestPlan):
        return _plan_product_name(obj)

    def get_module_path(self, obj: TestPlan):
        """根 → 计划所属模块的 [{id, name}]；依赖 context["module_map"]（id -> (name, parent_id)），缺省返回 []。"""
        module_map = self.context.get("module_map") or {}
        path, visited, current = [], set(), obj.module_id
        while current and current in module_map and current not in visited:
            visited.add(current)
            name, parent_id = module_map[current]
            path.append({"id": str(current), "name": name})
            current = parent_id
        path.reverse()
        return path

    class Meta:
        model = TestPlan
        fields = [
            "name",
            "id",
            "begin_time",
            "end_time",
            "state",
            "module",
            "module_path",
            "product",
            "product_name",
            "reviewers",
            "review_approval_type",
            "review_required_count",
        ]


class CaseDetailSerializer(ModelSerializer):
    """
    Serializer for creating a TestPlan.
    """

    review = serializers.SerializerMethodField()

    def get_review(self, obj):
        return obj.review

    class Meta:
        model = TestCase
        fields = "__all__"


class TestPlanDetailSerializer(ModelSerializer):
    """
    Serializer for creating a TestPlan.
    """

    case_count = serializers.SerializerMethodField()
    pass_rate = serializers.SerializerMethodField()
    repository_name = serializers.SlugRelatedField(
        source="repository", read_only=True, slug_field="name"
    )

    def get_case_count(self, obj: TestPlan):
        return obj.plan_cases.count()

    def get_pass_rate(self, obj: TestPlan):
        queryset = obj.plan_cases.all().values("result").annotate(count=Count("result"))
        statis = {label: 0 for label in PlanCase.Result.values}
        for annotate_result in queryset:
            statis[annotate_result["result"]] = annotate_result["count"]
        return statis

    def execute_result(self, obj: TestPlan):
        success_count = PlanCase.objects.filter(
            plan=obj, result=PlanCase.Result.SUCCESS
        ).count()
        total_count = obj.plan_cases.count()
        return compute_plan_result(obj.state, success_count, total_count, obj.threshold)

    def to_representation(self, instance):
        result = self.execute_result(instance)
        instance.result = result
        instance.save()

        data = super().to_representation(instance)
        # 假设你想把所有的 result 改成 BLOCK
        return data

    class Meta:
        model = TestPlan
        fields = "__all__"


def build_plan_stats_map(plan_ids):
    """一次聚合拿到列表页所有 plan 的用例统计，避免 N+1。"""
    empty_pass_rate = {label: 0 for label in PlanCase.Result.values}
    stats = {
        plan_id: {
            "case_count": 0,
            "success_count": 0,
            "pass_rate": dict(empty_pass_rate),
            "assignee_ids": [],
        }
        for plan_id in plan_ids
    }
    if not plan_ids:
        return stats

    rows = (
        PlanCase.objects.filter(plan_id__in=plan_ids)
        .values("plan_id", "result")
        .annotate(count=Count("id"))
    )
    for row in rows:
        entry = stats[row["plan_id"]]
        entry["case_count"] += row["count"]
        if row["result"] in entry["pass_rate"]:
            entry["pass_rate"][row["result"]] = row["count"]
        if row["result"] == PlanCase.Result.SUCCESS:
            entry["success_count"] += row["count"]

    # 计划下所有计划用例的执行人集合，同样整页一次查询，避免逐计划取。
    # order_by 必须显式覆盖：PlanCase.Meta.ordering 的 created_at 会被带进
    # DISTINCT 的 SELECT 列，导致去重按 (plan_id, assignee_id, created_at) 生效。
    assignee_rows = (
        PlanCase.objects.filter(plan_id__in=plan_ids, assignee_id__isnull=False)
        .values_list("plan_id", "assignee_id")
        .order_by("plan_id", "assignee_id")
        .distinct()
    )
    for plan_id, assignee_id in assignee_rows:
        stats[plan_id]["assignee_ids"].append(str(assignee_id))
    return stats


class TestPlanListSerializer(ModelSerializer):
    """测试计划列表专用序列化器，避免返回大体量 cases 字段。

    统计字段依赖 `context['plan_stats']`，需由调用方提前批量聚合好。
    """

    case_count = serializers.SerializerMethodField()
    pass_rate = serializers.SerializerMethodField()
    result = serializers.SerializerMethodField()
    assignee_ids = serializers.SerializerMethodField()
    repository_name = serializers.SlugRelatedField(
        source="repository", read_only=True, slug_field="name"
    )
    # 列表展示用名称；调用方需 select_related("cycle") + prefetch_related("releases")
    cycle_name = serializers.SerializerMethodField()
    release_names = serializers.SerializerMethodField()
    # 调用方需 select_related("product")
    product_name = serializers.SerializerMethodField()

    def _stats(self, obj: TestPlan):
        plan_stats = self.context.get("plan_stats") or {}
        return plan_stats.get(obj.id) or {
            "case_count": 0,
            "success_count": 0,
            "pass_rate": {label: 0 for label in PlanCase.Result.values},
            "assignee_ids": [],
        }

    def get_case_count(self, obj: TestPlan):
        return self._stats(obj)["case_count"]

    def get_pass_rate(self, obj: TestPlan):
        return dict(self._stats(obj)["pass_rate"])

    def get_assignee_ids(self, obj: TestPlan):
        return list(self._stats(obj)["assignee_ids"])

    def get_cycle_name(self, obj: TestPlan):
        cycle = obj.cycle
        return cycle.name if cycle and cycle.deleted_at is None else None

    def get_release_names(self, obj: TestPlan):
        return [release.name for release in obj.releases.all()]

    def get_product_name(self, obj: TestPlan):
        return _plan_product_name(obj)

    def get_result(self, obj: TestPlan):
        stats = self._stats(obj)
        return compute_plan_result(
            obj.state, stats["success_count"], stats["case_count"], obj.threshold
        )

    class Meta:
        model = TestPlan
        exclude = ["cases"]


class TestCaseRepositorySerializer(ModelSerializer):
    """
    Serializer for creating a TestPlan.
    """

    # 只有模板库可选、可改：只用于导入配对（产品只能从同产品模板的模板库导入用例）
    product_category_id = serializers.PrimaryKeyRelatedField(
        source="product_category",
        queryset=ProductCategory.objects.all(),
        allow_null=True,
        required=False,
    )
    # 所属用例库模块（产品下的分组）；null = 未归类
    module_id = serializers.PrimaryKeyRelatedField(
        source="module",
        queryset=CaseRepositoryModule.objects.all(),
        allow_null=True,
        required=False,
    )

    class Meta:
        model = TestCaseRepository
        fields = [
            "name",
            "description",
            "product",
            "workspace",
            "is_template",
            "product_category_id",
            "module_id",
        ]
        # workspace 由 view 按 URL slug 注入，不信任客户端传值
        extra_kwargs = {"workspace": {"required": False}}

    def validate(self, attrs):
        is_template = attrs.get("is_template", getattr(self.instance, "is_template", False))
        product = attrs.get("product", getattr(self.instance, "product", None))
        if is_template and product is not None:
            raise serializers.ValidationError({"product": "模板库不能关联产品"})
        if not is_template and product is None:
            raise serializers.ValidationError({"product": "用例库必须属于一个产品"})
        module = attrs.get("module")
        if module is not None and (is_template or module.product_id != product.id):
            raise serializers.ValidationError({"module_id": "用例库模块必须属于用例库所在的产品。"})
        product_category = attrs.get("product_category")
        if product_category is not None:
            if not is_template:
                raise serializers.ValidationError(
                    {"product_category_id": "只有模板用例库可以选择产品模板。"}
                )
            # 拿不到工作区（调用方漏传 context）时一律拒绝，不能放过别的工作区的模板
            workspace = self.context.get("workspace") or getattr(self.instance, "workspace", None)
            if workspace is None or product_category.workspace_id != workspace.id:
                raise serializers.ValidationError(
                    {"product_category_id": "只能选择当前工作区内的产品模板。"}
                )
        return attrs


class TestCaseRepositoryDetailSerializer(ModelSerializer):
    """
    Serializer for creating a TestPlan.
    """

    created_by = UserLiteSerializer(read_only=True)
    # 必须显式声明：不声明的话 depth=1 会把整行用户记录展开进响应，连密码哈希、token、邮箱、登录 IP 一起吐出去
    updated_by = UserLiteSerializer(read_only=True)
    # 不让 depth=1 把整个产品模板对象嵌进来，与标准库同形：id + {id, name}
    product_category_id = serializers.UUIDField(read_only=True, allow_null=True)
    product_category_detail = serializers.SerializerMethodField()
    # 所属用例库模块只给 id，名称路径由前端从模块树里取（不让 depth=1 展开整行）
    module_id = serializers.UUIDField(read_only=True, allow_null=True)
    # 只有列表接口 annotate 了这个值；新建 / 修改的返回里没有，字段自动省略
    case_count = serializers.IntegerField(read_only=True, required=False)
    module_count = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = TestCaseRepository
        exclude = ["product_category", "module"]
        depth = 1

    def get_product_category_detail(self, obj):
        if not obj.product_category_id:
            return None
        return {"id": str(obj.product_category_id), "name": obj.product_category.name}


class CaseLabelSerializer(ModelSerializer):
    """
    Serializer for creating a TestPlan.
    """

    class Meta:
        model = CaseLabel
        fields = "__all__"


class CaseCreateUpdateSerializer(ModelSerializer):
    labels = serializers.PrimaryKeyRelatedField(
        queryset=CaseLabel.objects.all(), many=True, required=False
    )
    issues = serializers.PrimaryKeyRelatedField(
        queryset=Issue.objects.all(), many=True, required=False
    )
    code = serializers.CharField(required=False, allow_blank=True)

    review = serializers.SerializerMethodField()

    def get_review(self, obj):
        return obj.review

    class Meta:
        model = TestCase
        fields = [
            "code",
            "name",
            "precondition",
            "steps",
            "remark",
            "type",
            "priority",
            "repository",
            "labels",
            "module",
            "assignee",
            "issues",
            "test_type",
            "review",
            "mode",
            "text_description",
            "text_result",
        ]

        validators = []

    def create(self, validated_data):
        labels = validated_data.pop("labels", [])
        issues = validated_data.pop("issues", [])
        instance = super().create(validated_data)
        if labels:
            instance.labels.set(labels)
        if issues:
            instance.issues.set(issues)
        # TestCaseVersion.create_from_case(instance)
        return instance

    def update(self, instance, validated_data):
        labels = validated_data.pop("labels", None)
        issues = validated_data.pop("issues", None)
        if any(
            [
                validated_data.get("name") and validated_data["name"] != instance.name,
                validated_data.get("precondition")
                and validated_data["precondition"] != instance.precondition,
                validated_data.get("steps")
                and validated_data["steps"] != instance.steps,
            ]
        ):
            re_approval_case(instance)
        instance = super().update(instance, validated_data)
        if labels is not None:
            instance.labels.set(labels)
        if issues is not None:
            for issue in issues:
                instance.issues.add(issue)
        return instance


class _CaseModuleInCaseSerializer(serializers.ModelSerializer):
    """用例里嵌的所属模块：不带 children，CaseModuleListSerializer 的递归子树每行都会查一次库"""

    class Meta:
        model = CaseModule
        fields = ["id", "name", "sort_order", "created_at", "updated_at", "repository"]


class CaseListSerializer(ModelSerializer):
    """用例查询"""

    # 替换 depth=1，改为显式序列化需要的关联字段
    module = _CaseModuleInCaseSerializer(read_only=True)
    assignee = UserLiteSerializer(read_only=True)
    labels = CaseLabelListSerializer(many=True, read_only=True)
    repository_name = serializers.CharField(source="repository.name", read_only=True)
    # 用例所属产品（2026-11 起用例归产品）：项目侧打开用例详情时据此调产品作用域接口
    product_id = serializers.UUIDField(source="repository.product_id", read_only=True)
    version = serializers.SerializerMethodField(read_only=True)
    latest_execution_result = serializers.SerializerMethodField(read_only=True)
    latest_execution_plan_id = serializers.SerializerMethodField(read_only=True)
    # 最近一次执行所在计划的项目（用例归产品后，跳执行页要知道是哪个项目）
    latest_execution_project_id = serializers.SerializerMethodField(read_only=True)

    # 保持原有的 review 字段
    review = serializers.SerializerMethodField()

    def get_review(self, obj):
        # 列表视图已用子查询注解了同口径的 _review_result，优先用它免得每行查两次评审表
        annotated_review = getattr(obj, "_review_result", None)
        if annotated_review is not None:
            return annotated_review
        return obj.review

    def get_version(self, obj: TestCase):
        # .all() 能吃到视图的 prefetch；没 prefetch 时也只查一次
        versions = list(obj.versions.all())
        if not versions:
            return 1.0
        last_version = max(versions, key=lambda v: v.version)
        if obj.updated_at == last_version.updated_at:
            return last_version.version
        else:
            return str(Decimal(str(last_version.version)) + Decimal(str(0.1)))

    def _get_latest_execution_data(self, obj: TestCase) -> dict:
        cached = getattr(obj, "_latest_execution_data_cache", None)
        if cached is not None:
            return cached

        latest_plan_case = (
            PlanCase.objects.filter(
                case_id=obj.id,
                deleted_at__isnull=True,
                plan__deleted_at__isnull=True,
            )
            .order_by("-updated_at", "-created_at")
            .values("result", "plan_id", "plan__project_id")
            .first()
        )
        cached = {
            "result": (
                latest_plan_case.get("result")
                if latest_plan_case
                else PlanCase.Result.NOT_START
            ),
            "plan_id": latest_plan_case.get("plan_id") if latest_plan_case else None,
            "project_id": latest_plan_case.get("plan__project_id") if latest_plan_case else None,
        }
        setattr(obj, "_latest_execution_data_cache", cached)
        return cached

    def get_latest_execution_result(self, obj: TestCase):
        annotated_result = getattr(obj, "_latest_execution_result", None)
        if annotated_result is not None:
            return annotated_result
        return self._get_latest_execution_data(obj).get("result")

    def get_latest_execution_plan_id(self, obj: TestCase):
        # 视图注解过就以注解为准（没有执行记录时注解本身就是 None），不再逐行回查
        if hasattr(obj, "_latest_execution_plan_id"):
            annotated_plan_id = obj._latest_execution_plan_id
            return str(annotated_plan_id) if annotated_plan_id else None
        plan_id = self._get_latest_execution_data(obj).get("plan_id")
        return str(plan_id) if plan_id else None

    def get_latest_execution_project_id(self, obj: TestCase):
        if hasattr(obj, "_latest_execution_project_id"):
            annotated_project_id = obj._latest_execution_project_id
            return str(annotated_project_id) if annotated_project_id else None
        project_id = self._get_latest_execution_data(obj).get("project_id")
        return str(project_id) if project_id else None

    class Meta:
        model = TestCase
        fields = "__all__"


class CaseTableLiteSerializer(CaseListSerializer):
    """用例列表页轻量序列化器：跳过列表不展示的富文本/步骤/关联工作项"""

    class Meta:
        model = TestCase
        fields = [
            "id",
            "code",
            "name",
            "type",
            "priority",
            "module",
            "assignee",
            "labels",
            "repository",
            "repository_name",
            "product_id",
            "version",
            "review",
            "latest_execution_result",
            "latest_execution_plan_id",
            "latest_execution_project_id",
            "created_at",
            "updated_at",
        ]


class _CaseModuleBriefSerializer(serializers.ModelSerializer):
    class Meta:
        model = CaseModule
        fields = ["id", "name"]


class ProjectCaseListSerializer(serializers.ModelSerializer):
    """用例列表轻量序列化器，只输出前端列表实际使用的字段"""

    repository_name = serializers.CharField(source="repository.name", read_only=True)
    module = _CaseModuleBriefSerializer(read_only=True)

    class Meta:
        model = TestCase
        fields = [
            "id",
            "name",
            "code",
            "type",
            "priority",
            "repository_id",
            "repository_name",
            "module",
            "created_at",
        ]


class ProjectCasePoolSerializer(ProjectCaseListSerializer):
    """项目用例池（project-cases）：多带用例库所属产品，工时「选择任务」按产品区分用"""

    product_id = serializers.UUIDField(source="repository.product_id", read_only=True)
    product_name = serializers.CharField(source="repository.product.name", read_only=True, default=None)

    class Meta(ProjectCaseListSerializer.Meta):
        fields = [*ProjectCaseListSerializer.Meta.fields, "product_id", "product_name"]


def is_module_self_or_descendant(module_id, candidate):
    """candidate 是否为 module_id 自身或其子孙模块：沿 candidate 的父链向上找。"""
    visited = set()
    current = candidate
    while current is not None and current.id not in visited:
        if current.id == module_id:
            return True
        visited.add(current.id)
        current = current.parent
    return False


class CaseModuleCreateUpdateSerializer(ModelSerializer):
    """创建和更新用例"""

    def validate(self, attrs):
        name = attrs.get("name", getattr(self.instance, "name", None))
        repository = attrs.get("repository", getattr(self.instance, "repository", None))
        parent = attrs.get("parent", getattr(self.instance, "parent", None))

        if isinstance(name, str):
            name = name.strip()
            attrs["name"] = name

        if parent and repository and parent.repository_id != repository.id:
            raise serializers.ValidationError({"error": "父模块不属于当前用例库"})

        if self.instance and "parent" in attrs and parent and is_module_self_or_descendant(self.instance.id, parent):
            raise serializers.ValidationError({"error": "不能移动到自身或其子模块下"})

        if name and repository:
            duplicate_modules = CaseModule.objects.filter(
                repository=repository,
                name=name,
                parent=parent,
                deleted_at__isnull=True,
            )
            if self.instance:
                duplicate_modules = duplicate_modules.exclude(id=self.instance.id)
            if duplicate_modules.exists():
                raise serializers.ValidationError({"error": "同级模块名称已存在"})

        return attrs

    class Meta:
        model = CaseModule
        fields = ["name", "sort_order", "parent", "repository"]
        extra_kwargs = {
            "parent": {"required": False, "allow_null": True, "default": None}
        }


class CaseModuleMoveSerializer(serializers.Serializer):
    """移动模块（库内或同产品内跨用例库）：改父级与所属库，并按锚点插到同级的前/后（无锚点追加到末尾）。

    context 需要 slug；校验通过后 validated_data 里是模型实例：
    module / target_parent / target_repository / anchor。
    """

    module_id = serializers.UUIDField()
    target_parent_id = serializers.UUIDField(required=False, allow_null=True)
    target_repository_id = serializers.UUIDField(required=False, allow_null=True)
    anchor_id = serializers.UUIDField(required=False, allow_null=True)
    placement = serializers.ChoiceField(choices=["before", "after"], required=False, default="after")

    def _get_module(self, module_id, error):
        module = (
            CaseModule.objects.filter(
                id=module_id,
                repository__workspace__slug=self.context["slug"],
                deleted_at__isnull=True,
            )
            .select_related("parent", "repository")
            .first()
        )
        if module is None:
            raise serializers.ValidationError({"error": error})
        return module

    def validate(self, attrs):
        module = self._get_module(attrs["module_id"], "模块不存在")

        target_parent = None
        target_repository = module.repository
        target_repo_id = attrs.get("target_repository_id")

        if attrs.get("target_parent_id"):
            target_parent = self._get_module(attrs["target_parent_id"], "目标模块不存在")
            if target_repo_id and str(target_parent.repository_id) != str(target_repo_id):
                raise serializers.ValidationError({"error": "目标模块不属于目标用例库"})
            target_repository = target_parent.repository
            if is_module_self_or_descendant(module.id, target_parent):
                raise serializers.ValidationError({"error": "不能移动到自身或其子模块下"})
        elif target_repo_id:
            target_repository = TestCaseRepository.objects.filter(
                id=target_repo_id,
                workspace__slug=self.context["slug"],
            ).first()
            if target_repository is None:
                raise serializers.ValidationError({"error": "目标用例库不存在"})

        if target_repository.id != module.repository_id:
            if module.repository.is_template or target_repository.is_template:
                raise serializers.ValidationError({"error": "不支持跨用例库移动模板模块"})
            if not module.repository.product_id or module.repository.product_id != target_repository.product_id:
                raise serializers.ValidationError({"error": "只能在同一个产品的用例库之间移动模块"})

        anchor = None
        if attrs.get("anchor_id"):
            anchor = self._get_module(attrs["anchor_id"], "目标位置不存在")
            target_parent_pk = target_parent.id if target_parent else None
            if (
                anchor.id == module.id
                or anchor.repository_id != target_repository.id
                or anchor.parent_id != target_parent_pk
            ):
                raise serializers.ValidationError({"error": "目标位置无效"})

        if (
            CaseModule.objects.filter(
                repository_id=target_repository.id,
                parent=target_parent,
                name=module.name,
                deleted_at__isnull=True,
            )
            .exclude(id=module.id)
            .exists()
        ):
            raise serializers.ValidationError({"error": "目标位置已存在同名模块"})

        attrs["module"] = module
        attrs["target_parent"] = target_parent
        attrs["target_repository"] = target_repository
        attrs["anchor"] = anchor
        return attrs


class CaseLabelCreateSerializer(serializers.ModelSerializer):
    """"""

    class Meta:
        model = CaseLabel
        fields = ["name", "repository"]


# 新增：测试用例附件序列化器（复用 FileAsset）
class CaseAttachmentSerializer(BaseSerializer):
    asset_url = serializers.CharField(read_only=True)
    created_by_name = serializers.SerializerMethodField()

    def get_created_by_name(self, obj):
        from plane.utils.attachment_field import user_display_name

        return user_display_name(obj.created_by) if obj.created_by_id else ""

    class Meta:
        model = FileAsset
        fields = "__all__"
        read_only_fields = [
            "created_by",
            "updated_by",
            "created_at",
            "updated_at",
            "workspace",
            "project",
            "case",
            "size",
            "storage_metadata",
            "attributes",
        ]


class IssueListSerializer(BaseSerializer):
    project = ProjectDetailSerializer(read_only=True)

    class Meta:
        model = Issue
        fields = "__all__"


class IssueUnselectSerializer(BaseSerializer):
    class Meta:
        model = Issue
        fields = ["id", "name", "state", "type"]
        depth = 1


class CaseIssueSerializer(ModelSerializer):
    issues = IssueListSerializer(many=True, read_only=True)

    class Meta:
        model = TestCase
        fields = ["id", "issues"]


class TestCaseCommentSerializer(BaseSerializer):
    children = serializers.SerializerMethodField()
    actor_detail = UserLiteSerializer(read_only=True, source="creator")

    class Meta:
        model = TestCaseComment
        fields = [
            "id",
            "case",
            "creator",
            "actor_detail",
            "comment_html",
            "comment_json",
            "comment_stripped",
            "content",
            "parent",
            "edited_at",
            "children",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
        ]
        read_only_fields = [
            "creator",
            "comment_stripped",
            "edited_at",
            "created_by",
            "updated_by",
            "created_at",
            "updated_at",
        ]

    def get_children(self, obj):
        current_depth = int(self.context.get("current_depth", 1))
        max_depth = int(self.context.get("max_depth", 5))
        if current_depth >= max_depth:
            return []
        qs = obj.children.filter(deleted_at__isnull=True).order_by("created_at")
        serializer = TestCaseCommentSerializer(
            qs,
            many=True,
            context={"current_depth": current_depth + 1, "max_depth": max_depth},
        )
        return serializer.data


class TestCaseActivitySerializer(BaseSerializer):
    actor_detail = UserLiteSerializer(read_only=True, source="actor")

    class Meta:
        model = TestCaseActivity
        fields = [
            "id",
            "case",
            "actor",
            "actor_detail",
            "verb",
            "field",
            "old_value",
            "new_value",
            "old_identifier",
            "new_identifier",
            "comment",
            "test_case_comment",
            "epoch",
            "extra",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields


# ----- review------
class ReviewModuleCreateUpdateSerializer(ModelSerializer):
    class Meta:
        model = CaseReviewModule
        fields = ["name", "product", "parent"]


class ReviewModuleDetailSerializer(ModelSerializer):
    class Meta:
        model = CaseReviewModule
        fields = "__all__"


class ReviewModuleListSerializer(ModelSerializer):
    review_count = serializers.SerializerMethodField()
    children = serializers.SerializerMethodField()

    def get_review_count(self, obj: CaseReviewModule):
        return obj.reviews.filter(deleted_at__isnull=True).count()

    def get_children(self, obj: CaseReviewModule):
        qs = obj.children.filter(deleted_at__isnull=True).order_by("created_at")
        return ReviewModuleListSerializer(qs, many=True).data

    def to_representation(self, instance):
        # review_count 累加子孙模块（子节点已各自算好子树数），与列表按模块递归过滤、其他模块树同口径
        data = super().to_representation(instance)
        data["review_count"] = data["review_count"] + sum(
            child.get("review_count", 0) for child in data.get("children") or []
        )
        return data

    class Meta:
        model = CaseReviewModule
        fields = "__all__"
        read_only_fields = ["review_count"]


class ReviewCreateUpdateSerializer(ModelSerializer):
    cases = serializers.PrimaryKeyRelatedField(
        queryset=TestCase.objects.all(), many=True, required=False
    )

    def create(self, validated_data):
        cases = validated_data.pop("cases", [])
        instance = super().create(validated_data)
        for case in cases:
            CaseReviewThrough.objects.get_or_create(review=instance, case=case)
        return instance

    def update(self, instance, validated_data):
        cases = validated_data.pop("cases", None)
        instance = super().update(instance, validated_data)
        if cases is not None:
            current_ids = set(
                CaseReviewThrough.objects.filter(review=instance).values_list(
                    "case_id", flat=True
                )
            )
            new_ids = set([c.id for c in cases])
            add_ids = new_ids - current_ids
            remove_ids = current_ids - new_ids
            if add_ids:
                for case in TestCase.objects.filter(id__in=add_ids):
                    CaseReviewThrough.objects.get_or_create(review=instance, case=case)
            if remove_ids:
                CaseReviewThrough.objects.filter(
                    review=instance, case_id__in=remove_ids
                ).delete()
        return instance

    class Meta:
        model = CaseReview
        fields = "__all__"
        # 评审人是用例级的，评审单上的 assignees / mode 只是派生汇总，
        # 由 utils.qa.sync_review_reviewer_summary 维护，不接受直接写入
        read_only_fields = ["assignees", "mode"]


class ReviewListSerializer(ModelSerializer):
    case_count = serializers.SerializerMethodField()
    pass_rate = serializers.SerializerMethodField()
    module_name = serializers.SerializerMethodField()

    def get_case_count(self, obj: CaseReview):
        return obj.cases.count()

    def get_pass_rate(self, obj: CaseReview):
        queryset = (
            CaseReviewThrough.objects.filter(review=obj)
            .values("result")
            .annotate(count=Count("result"))
        )
        statis = {label: 0 for label in CaseReviewThrough.Result.values}

        for annotate_result in queryset:
            statis[annotate_result["result"]] = annotate_result["count"]
        return statis

    def get_module_name(self, obj: CaseReview):
        return obj.module.name if obj.module else ""

    class Meta:
        model = CaseReview
        exclude = ["cases"]


class ReviewSerializer(ModelSerializer):
    module_id = serializers.UUIDField(read_only=True, allow_null=True)
    module_path = serializers.SerializerMethodField()

    def get_module_path(self, obj: CaseReview):
        """根 → 评审所属模块的 [{id, name}]；依赖 context["module_map"]（id -> (name, parent_id)），缺省返回 []。"""
        module_map = self.context.get("module_map") or {}
        path, visited, current = [], set(), obj.module_id
        while current and current in module_map and current not in visited:
            visited.add(current)
            name, parent_id = module_map[current]
            path.append({"id": str(current), "name": name})
            current = parent_id
        path.reverse()
        return path

    class Meta:
        model = CaseReview
        fields = ["id", "name", "module_id", "module_path"]


class ReviewCaseRecordsSerializer(ModelSerializer):
    review_name = serializers.CharField(source="crt.review.name", read_only=True)
    update_time = serializers.SerializerMethodField()

    def get_update_time(self, obj: CaseReviewThrough):
        return timezone.localtime(obj.updated_at).strftime("%Y-%m-%d %H:%M:%S")

    class Meta:
        model = CaseReviewRecord
        fields = "__all__"


class CaseBulkUpdateSerializer(serializers.Serializer):
    """批量改用例属性的请求体。

    属性字段「出现即修改」，不出现就保持不变；assignee 传 null 表示清空维护人。
    标签按加减语义：add_labels 给每条用例加上，remove_labels 从每条用例移除，不覆盖其余标签。
    """

    cases_id = serializers.ListField(child=serializers.UUIDField(), allow_empty=False)
    assignee = serializers.UUIDField(required=False, allow_null=True)
    priority = serializers.ChoiceField(choices=TestCase.Priority.choices, required=False)
    type = serializers.ChoiceField(choices=TestCase.Type.choices, required=False)
    test_type = serializers.ChoiceField(choices=TestCase.TestType.choices, required=False)
    add_labels = serializers.ListField(child=serializers.UUIDField(), required=False)
    remove_labels = serializers.ListField(child=serializers.UUIDField(), required=False)

    def validate_assignee(self, value):
        if value is None:
            return value
        from plane.db.models import WorkspaceMember

        if not WorkspaceMember.objects.filter(
            workspace__slug=self.context["slug"], member_id=value, is_active=True
        ).exists():
            raise serializers.ValidationError("维护人不是本工作区成员")
        return value

    def validate(self, attrs):
        add_labels = set(attrs.get("add_labels") or [])
        remove_labels = set(attrs.get("remove_labels") or [])
        if add_labels & remove_labels:
            raise serializers.ValidationError("同一个标签不能同时添加和移除")
        changed = any(k in attrs for k in ("assignee", "priority", "type", "test_type"))
        if not changed and not add_labels and not remove_labels:
            raise serializers.ValidationError("没有要修改的属性")
        return attrs
