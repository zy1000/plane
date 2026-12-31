# Generated manually for customer requirement lifecycle workbench refactoring

import html
import re
import uuid
from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


STANDARD_CATEGORIES = ("整机", "硬件", "软件", "机构", "认证", "测试", "其他")
STANDARD_SOURCES = (
    "客户标书",
    "行业标准",
    "竞品",
    "客户反馈",
    "售前",
    "研发",
    "测试",
    "其他",
)

LEGACY_SOURCE_ALIAS = {
    "标书": "客户标书",
}

TAG_RE = re.compile(r"<[^>]+>")


def _strip_html(raw):
    if not raw or not isinstance(raw, str):
        return ""
    text = raw.replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n")
    text = re.sub(r"</(p|div|li|h[1-6])>", "\n", text, flags=re.IGNORECASE)
    text = TAG_RE.sub("", text)
    text = html.unescape(text)
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return "\n".join(lines).strip()


def _ensure_dict_items(DataDictionary, DataDictionaryItem, workspace_id, key, name, standard_labels):
    dictionary = (
        DataDictionary._base_manager.filter(
            workspace_id=workspace_id, key=key, deleted_at__isnull=True
        ).first()
    )
    if dictionary is None:
        max_order = (
            DataDictionary._base_manager.filter(
                workspace_id=workspace_id, deleted_at__isnull=True
            )
            .aggregate(m=models.Max("sort_order"))
            .get("m")
            or 0
        )
        dictionary = DataDictionary._base_manager.create(
            workspace_id=workspace_id,
            key=key,
            name=name,
            description="",
            is_system=True,
            is_colored=False,
            sort_order=max_order + 10000,
        )
    elif dictionary.name in ("客户需求类型",) and name == "客户需求分类":
        DataDictionary._base_manager.filter(pk=dictionary.pk).update(name=name)

    existing_items = list(
        DataDictionaryItem._base_manager.filter(
            dictionary_id=dictionary.id, deleted_at__isnull=True
        ).order_by("sort_order", "created_at", "id")
    )
    by_label = {item.label: item for item in existing_items}

    # 确保标准项齐全且排在前列
    for idx, label in enumerate(standard_labels):
        order = (idx + 1) * 10000
        if label in by_label:
            item = by_label[label]
            if item.sort_order != order:
                DataDictionaryItem._base_manager.filter(pk=item.pk).update(sort_order=order)
        else:
            item = DataDictionaryItem._base_manager.create(
                workspace_id=workspace_id,
                dictionary_id=dictionary.id,
                label=label,
                color="",
                sort_order=order,
            )
            by_label[label] = item

    # 非标准存量项顺延排序，保持不删不丢
    extra_idx = len(standard_labels)
    standard_set = set(standard_labels)
    for item in existing_items:
        if item.label not in standard_set:
            extra_idx += 1
            order = extra_idx * 10000
            if item.sort_order != order:
                DataDictionaryItem._base_manager.filter(pk=item.pk).update(sort_order=order)

    return by_label


def forwards(apps, schema_editor):
    Workspace = apps.get_model("db", "Workspace")
    DataDictionary = apps.get_model("db", "DataDictionary")
    DataDictionaryItem = apps.get_model("db", "DataDictionaryItem")
    Requirement = apps.get_model("db", "Requirement")
    RequirementField = apps.get_model("db", "RequirementField")
    CustomerRequirementAcceptanceCriterion = apps.get_model(
        "db", "CustomerRequirementAcceptanceCriterion"
    )

    for ws in Workspace._base_manager.filter(deleted_at__isnull=True):
        cat_by_label = _ensure_dict_items(
            DataDictionary,
            DataDictionaryItem,
            ws.id,
            "customer_requirement_type",
            "客户需求分类",
            STANDARD_CATEGORIES,
        )
        src_by_label = _ensure_dict_items(
            DataDictionary,
            DataDictionaryItem,
            ws.id,
            "customer_requirement_source",
            "客户需求来源",
            STANDARD_SOURCES,
        )

        # 回填存量项目级客户需求的分类、来源与首条验收标准
        customer_reqs = list(
            Requirement._base_manager.filter(
                workspace_id=ws.id, project_id__isnull=False
            )
        )
        if not customer_reqs:
            continue

        type_ids = {r.requirement_type_id for r in customer_reqs if r.requirement_type_id}
        fields = list(
            RequirementField._base_manager.filter(
                requirement_type_id__in=type_ids,
                parent_field_id__isnull=True,
                deleted_at__isnull=True,
            )
        )
        cat_fields = {}
        src_fields = {}
        acc_fields = {}
        for f in fields:
            key_name = (f.name or "").strip()
            opts = {
                opt.get("id"): opt.get("label")
                for opt in (f.config or {}).get("options", [])
                if isinstance(opt, dict) and opt.get("id") and opt.get("label")
            }
            if key_name in ("需求分类", "需求类型"):
                cat_fields[str(f.id)] = opts
            elif key_name in ("来源", "需求来源"):
                src_fields[str(f.id)] = opts
            elif key_name == "验收标准":
                acc_fields[str(f.id)] = f

        existing_ac_req_ids = set(
            CustomerRequirementAcceptanceCriterion._base_manager.filter(
                requirement_id__in=[r.id for r in customer_reqs],
                deleted_at__isnull=True,
            ).values_list("requirement_id", flat=True)
        )

        for req in customer_reqs:
            data = req.data if isinstance(req.data, dict) else {}
            updates = {}

            if req.customer_category_id is None:
                for fid, opt_map in cat_fields.items():
                    raw_val = data.get(fid)
                    lbl = opt_map.get(raw_val) if isinstance(raw_val, str) else None
                    if lbl and lbl in cat_by_label:
                        updates["customer_category_id"] = cat_by_label[lbl].id
                        break

            if req.customer_source_id is None:
                for fid, opt_map in src_fields.items():
                    raw_val = data.get(fid)
                    lbl = opt_map.get(raw_val) if isinstance(raw_val, str) else None
                    if lbl:
                        mapped = LEGACY_SOURCE_ALIAS.get(lbl, lbl)
                        if mapped in src_by_label:
                            updates["customer_source_id"] = src_by_label[mapped].id
                            break

            if updates:
                Requirement._base_manager.filter(pk=req.pk).update(**updates)

            if req.id not in existing_ac_req_ids:
                for fid in acc_fields:
                    raw_html = data.get(fid)
                    plain = _strip_html(raw_html)
                    if plain:
                        lines = [ln.lstrip("0123456789.、)）-• ").strip() or ln for ln in plain.splitlines() if ln.strip()]
                        for idx, line in enumerate(lines[:20], start=1):
                            CustomerRequirementAcceptanceCriterion._base_manager.create(
                                workspace_id=req.workspace_id,
                                project_id=req.project_id,
                                requirement_id=req.id,
                                code=f"AC-{idx}",
                                text=line,
                                method="internal",
                                status="pending",
                                sort_order=idx * 1000,
                                created_by_id=req.created_by_id,
                                updated_by_id=req.updated_by_id,
                            )
                        break


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0052_requirement_field_parsed_attachment"),
    ]

    operations = [
        migrations.AddField(
            model_name="requirement",
            name="customer_category",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="+",
                to="db.datadictionaryitem",
                verbose_name="客户需求分类",
            ),
        ),
        migrations.AddField(
            model_name="requirement",
            name="customer_source",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="+",
                to="db.datadictionaryitem",
                verbose_name="客户需求来源",
            ),
        ),
        migrations.AddField(
            model_name="requirement",
            name="origin_ref",
            field=models.JSONField(
                blank=True,
                default=dict,
                verbose_name="原始需求出处（doc / section / link_url）",
            ),
        ),
        migrations.AddField(
            model_name="requirement",
            name="lifecycle_stage_override",
            field=models.CharField(
                blank=True,
                choices=[
                    ("intake", "提出与录入"),
                    ("align", "分析与澄清"),
                    ("review", "需求评审"),
                    ("implement", "拆解与实现"),
                    ("verify", "测试与验收"),
                    ("closed", "关闭与归档"),
                ],
                max_length=20,
                null=True,
                verbose_name="生命周期阶段手动覆盖",
            ),
        ),
        migrations.AddField(
            model_name="requirement",
            name="last_change_rejected",
            field=models.BooleanField(
                default=False,
                verbose_name="最近一次评审是否被驳回",
            ),
        ),
        migrations.AddField(
            model_name="requirementchangerequest",
            name="impact",
            field=models.TextField(
                blank=True,
                default="",
                verbose_name="影响范围评估",
            ),
        ),
        migrations.CreateModel(
            name="CustomerRequirementAnalysis",
            fields=[
                ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="Created At")),
                ("updated_at", models.DateTimeField(auto_now=True, verbose_name="Last Modified At")),
                ("deleted_at", models.DateTimeField(blank=True, null=True, verbose_name="Deleted At")),
                ("id", models.UUIDField(db_index=True, default=uuid.uuid4, editable=False, primary_key=True, serialize=False, unique=True)),
                ("role_label", models.CharField(blank=True, default="", max_length=64, verbose_name="角色标签")),
                (
                    "stance",
                    models.CharField(
                        choices=[("aligned", "理解一致"), ("question", "存在疑问")],
                        db_index=True,
                        default="aligned",
                        max_length=20,
                        verbose_name="理解立场",
                    ),
                ),
                ("content", models.TextField(verbose_name="需求分析内容")),
                ("assumptions", models.JSONField(blank=True, default=list, verbose_name="关键前提与假设")),
                (
                    "author",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="customer_requirement_analyses",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="分析人",
                    ),
                ),
                (
                    "created_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_created_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Created By",
                    ),
                ),
                (
                    "linked_clarification",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="source_customer_analyses",
                        to="db.requirementclarification",
                        verbose_name="已转需求澄清",
                    ),
                ),
                (
                    "project",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="project_%(class)s",
                        to="db.project",
                    ),
                ),
                (
                    "requirement",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="customer_analyses",
                        to="db.requirement",
                        verbose_name="客户需求",
                    ),
                ),
                (
                    "updated_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_updated_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Last Modified By",
                    ),
                ),
                (
                    "workspace",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="workspace_%(class)s",
                        to="db.workspace",
                    ),
                ),
            ],
            options={
                "verbose_name": "Customer Requirement Analysis",
                "verbose_name_plural": "Customer Requirement Analyses",
                "db_table": "customer_requirement_analyses",
                "ordering": ("created_at", "id"),
            },
        ),
        migrations.CreateModel(
            name="CustomerRequirementAcceptanceCriterion",
            fields=[
                ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="Created At")),
                ("updated_at", models.DateTimeField(auto_now=True, verbose_name="Last Modified At")),
                ("deleted_at", models.DateTimeField(blank=True, null=True, verbose_name="Deleted At")),
                ("id", models.UUIDField(db_index=True, default=uuid.uuid4, editable=False, primary_key=True, serialize=False, unique=True)),
                ("code", models.CharField(max_length=20, verbose_name="验收标准编号")),
                ("text", models.TextField(verbose_name="验收标准描述")),
                (
                    "method",
                    models.CharField(
                        choices=[
                            ("internal", "内部验证"),
                            ("demo", "实机演示"),
                            ("joint", "联合验收"),
                            ("third_party", "第三方检测"),
                            ("doc_review", "文档审查"),
                            ("simulation", "仿真分析"),
                        ],
                        default="internal",
                        max_length=30,
                        verbose_name="验收方式",
                    ),
                ),
                ("test_case_code", models.CharField(blank=True, default="", max_length=50, verbose_name="关联用例编号备注")),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("pending", "待验收"),
                            ("passed", "已通过"),
                            ("failed", "未通过"),
                        ],
                        db_index=True,
                        default="pending",
                        max_length=20,
                        verbose_name="验收状态",
                    ),
                ),
                ("verified_at", models.DateTimeField(blank=True, null=True, verbose_name="验证时间")),
                ("sort_order", models.FloatField(default=65535, verbose_name="排序")),
                (
                    "created_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_created_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Created By",
                    ),
                ),
                (
                    "project",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="project_%(class)s",
                        to="db.project",
                    ),
                ),
                (
                    "requirement",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="customer_acceptance_criteria",
                        to="db.requirement",
                        verbose_name="客户需求",
                    ),
                ),
                (
                    "test_case",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="customer_acceptance_criteria",
                        to="db.testcase",
                        verbose_name="关联测试用例",
                    ),
                ),
                (
                    "updated_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_updated_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Last Modified By",
                    ),
                ),
                (
                    "verifier",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="verified_customer_acceptance_criteria",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="验证人",
                    ),
                ),
                (
                    "workspace",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="workspace_%(class)s",
                        to="db.workspace",
                    ),
                ),
            ],
            options={
                "verbose_name": "Customer Requirement Acceptance Criterion",
                "verbose_name_plural": "Customer Requirement Acceptance Criteria",
                "db_table": "customer_requirement_acceptance_criteria",
                "ordering": ("sort_order", "created_at", "id"),
            },
        ),
        migrations.CreateModel(
            name="CustomerRequirementTestCase",
            fields=[
                ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="Created At")),
                ("updated_at", models.DateTimeField(auto_now=True, verbose_name="Last Modified At")),
                ("deleted_at", models.DateTimeField(blank=True, null=True, verbose_name="Deleted At")),
                ("id", models.UUIDField(db_index=True, default=uuid.uuid4, editable=False, primary_key=True, serialize=False, unique=True)),
                (
                    "created_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_created_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Created By",
                    ),
                ),
                (
                    "customer_requirement",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="customer_test_case_links",
                        to="db.requirement",
                        verbose_name="客户需求",
                    ),
                ),
                (
                    "project",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="project_%(class)s",
                        to="db.project",
                    ),
                ),
                (
                    "test_case",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="customer_requirement_links",
                        to="db.testcase",
                        verbose_name="测试用例",
                    ),
                ),
                (
                    "updated_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_updated_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Last Modified By",
                    ),
                ),
                (
                    "workspace",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="workspace_%(class)s",
                        to="db.workspace",
                    ),
                ),
            ],
            options={
                "verbose_name": "Customer Requirement Test Case",
                "verbose_name_plural": "Customer Requirement Test Cases",
                "db_table": "customer_requirement_test_cases",
                "ordering": ("-created_at",),
            },
        ),
        migrations.CreateModel(
            name="CustomerRequirementRisk",
            fields=[
                ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="Created At")),
                ("updated_at", models.DateTimeField(auto_now=True, verbose_name="Last Modified At")),
                ("deleted_at", models.DateTimeField(blank=True, null=True, verbose_name="Deleted At")),
                ("id", models.UUIDField(db_index=True, default=uuid.uuid4, editable=False, primary_key=True, serialize=False, unique=True)),
                (
                    "created_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_created_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Created By",
                    ),
                ),
                (
                    "customer_requirement",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="customer_risk_links",
                        to="db.requirement",
                        verbose_name="客户需求",
                    ),
                ),
                (
                    "project",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="project_%(class)s",
                        to="db.project",
                    ),
                ),
                (
                    "risk",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="customer_requirement_links",
                        to="db.risk",
                        verbose_name="项目风险",
                    ),
                ),
                (
                    "updated_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_updated_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Last Modified By",
                    ),
                ),
                (
                    "workspace",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="workspace_%(class)s",
                        to="db.workspace",
                    ),
                ),
            ],
            options={
                "verbose_name": "Customer Requirement Risk",
                "verbose_name_plural": "Customer Requirement Risks",
                "db_table": "customer_requirement_risks",
                "ordering": ("-created_at",),
            },
        ),
        migrations.CreateModel(
            name="CustomerRequirementLifecycleLog",
            fields=[
                ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="Created At")),
                ("updated_at", models.DateTimeField(auto_now=True, verbose_name="Last Modified At")),
                ("deleted_at", models.DateTimeField(blank=True, null=True, verbose_name="Deleted At")),
                ("id", models.UUIDField(db_index=True, default=uuid.uuid4, editable=False, primary_key=True, serialize=False, unique=True)),
                ("action", models.TextField(verbose_name="操作动态描述")),
                (
                    "tone",
                    models.CharField(
                        choices=[
                            ("info", "信息"),
                            ("ok", "通过"),
                            ("warn", "提示"),
                            ("danger", "警示"),
                        ],
                        default="info",
                        max_length=16,
                        verbose_name="状态色调",
                    ),
                ),
                ("verb", models.CharField(blank=True, default="", max_length=64, verbose_name="动作标识")),
                ("field", models.CharField(blank=True, default="", max_length=64, verbose_name="关联字段")),
                ("old_value", models.TextField(blank=True, default="", verbose_name="旧值")),
                ("new_value", models.TextField(blank=True, default="", verbose_name="新值")),
                ("extra", models.JSONField(blank=True, default=dict, verbose_name="附加元数据")),
                (
                    "actor",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="customer_requirement_lifecycle_logs",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="操作人",
                    ),
                ),
                (
                    "created_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_created_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Created By",
                    ),
                ),
                (
                    "project",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="project_%(class)s",
                        to="db.project",
                    ),
                ),
                (
                    "requirement",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="customer_lifecycle_logs",
                        to="db.requirement",
                        verbose_name="客户需求",
                    ),
                ),
                (
                    "updated_by",
                    models.ForeignKey(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_updated_by",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="Last Modified By",
                    ),
                ),
                (
                    "workspace",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="workspace_%(class)s",
                        to="db.workspace",
                    ),
                ),
            ],
            options={
                "verbose_name": "Customer Requirement Lifecycle Log",
                "verbose_name_plural": "Customer Requirement Lifecycle Logs",
                "db_table": "customer_requirement_lifecycle_logs",
                "ordering": ("-created_at", "-id"),
            },
        ),
        migrations.AddIndex(
            model_name="customerrequirementanalysis",
            index=models.Index(fields=["requirement", "stance"], name="cust_req_analysis_req_stance"),
        ),
        migrations.AddConstraint(
            model_name="customerrequirementanalysis",
            constraint=models.UniqueConstraint(
                condition=models.Q(("deleted_at__isnull", True)),
                fields=("requirement", "author"),
                name="cust_req_analysis_unique_author_active",
            ),
        ),
        migrations.AddIndex(
            model_name="customerrequirementacceptancecriterion",
            index=models.Index(fields=["requirement", "sort_order"], name="cust_req_ac_req_sort"),
        ),
        migrations.AddIndex(
            model_name="customerrequirementtestcase",
            index=models.Index(fields=["test_case", "customer_requirement"], name="cust_req_tc_by_case"),
        ),
        migrations.AddConstraint(
            model_name="customerrequirementtestcase",
            constraint=models.UniqueConstraint(
                condition=models.Q(("deleted_at__isnull", True)),
                fields=("customer_requirement", "test_case"),
                name="cust_req_tc_unique_active",
            ),
        ),
        migrations.AddIndex(
            model_name="customerrequirementrisk",
            index=models.Index(fields=["risk", "customer_requirement"], name="cust_req_risk_by_risk"),
        ),
        migrations.AddConstraint(
            model_name="customerrequirementrisk",
            constraint=models.UniqueConstraint(
                condition=models.Q(("deleted_at__isnull", True)),
                fields=("customer_requirement", "risk"),
                name="cust_req_risk_unique_active",
            ),
        ),
        migrations.AddIndex(
            model_name="customerrequirementlifecyclelog",
            index=models.Index(fields=["requirement", "-created_at"], name="cust_req_lclog_req_time"),
        ),
        migrations.RunPython(forwards, migrations.RunPython.noop),
    ]
