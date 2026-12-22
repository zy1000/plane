# Generated manually for customer requirement unification onto Requirement engine

from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0046_requirement_clarification"),
    ]

    operations = [
        # 1. RequirementType: 新增 scope 区分研发需求 / 客户需求，唯一约束改为 (workspace, scope, name)
        migrations.AddField(
            model_name="requirementtype",
            name="scope",
            field=models.CharField(
                choices=[("dev", "研发需求"), ("customer", "客户需求")],
                db_index=True,
                default="dev",
                max_length=20,
                verbose_name="需求模板作用域",
            ),
        ),
        migrations.RemoveConstraint(
            model_name="requirementtype",
            name="requirement_type_unique_workspace_name_active",
        ),
        migrations.AddConstraint(
            model_name="requirementtype",
            constraint=models.UniqueConstraint(
                condition=models.Q(("deleted_at__isnull", True)),
                fields=("workspace", "scope", "name"),
                name="requirement_type_unique_workspace_name_active",
            ),
        ),
        # 2. RequirementModule: 扩展支持 project 作用域与研发模式受控模块跟随
        migrations.AddField(
            model_name="requirementmodule",
            name="project",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="requirement_modules",
                to="db.project",
                verbose_name="所属项目",
            ),
        ),
        migrations.AddField(
            model_name="requirementmodule",
            name="dev_mode_module",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="project_requirement_modules",
                to="db.devmodecustomerrequirementmodule",
                verbose_name="来源研发模式模块",
            ),
        ),
        migrations.RemoveConstraint(
            model_name="requirementmodule",
            name="req_module_owner_exactly_one",
        ),
        migrations.AddConstraint(
            model_name="requirementmodule",
            constraint=models.CheckConstraint(
                check=(
                    models.Q(
                        ("library__isnull", False),
                        ("product__isnull", True),
                        ("project__isnull", True),
                    )
                    | models.Q(
                        ("library__isnull", True),
                        ("product__isnull", False),
                        ("project__isnull", True),
                    )
                    | models.Q(
                        ("library__isnull", True),
                        ("product__isnull", True),
                        ("project__isnull", False),
                    )
                ),
                name="req_module_owner_exactly_one",
            ),
        ),
        migrations.AddConstraint(
            model_name="requirementmodule",
            constraint=models.UniqueConstraint(
                condition=models.Q(
                    ("deleted_at__isnull", True),
                    ("parent__isnull", True),
                    ("project__isnull", False),
                ),
                fields=("project", "name"),
                name="req_module_unique_project_root_name",
            ),
        ),
        migrations.AddConstraint(
            model_name="requirementmodule",
            constraint=models.UniqueConstraint(
                condition=models.Q(
                    ("deleted_at__isnull", True),
                    ("parent__isnull", False),
                    ("project__isnull", False),
                ),
                fields=("project", "name", "parent"),
                name="req_module_unique_project_child_name",
            ),
        ),
        migrations.AddConstraint(
            model_name="requirementmodule",
            constraint=models.UniqueConstraint(
                condition=models.Q(
                    ("deleted_at__isnull", True),
                    ("dev_mode_module__isnull", False),
                ),
                fields=("project", "dev_mode_module"),
                name="req_module_unique_project_dev_mode_mod",
            ),
        ),
        # 3. Requirement: 补齐关单原因三列与 project+type 复合索引
        migrations.AddField(
            model_name="requirement",
            name="close_reason",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="+",
                to="db.datadictionaryitem",
                verbose_name="关闭原因",
            ),
        ),
        migrations.AddField(
            model_name="requirement",
            name="close_reason_note",
            field=models.TextField(blank=True, default="", verbose_name="关闭原因说明"),
        ),
        migrations.AddField(
            model_name="requirement",
            name="closed_at",
            field=models.DateTimeField(blank=True, null=True, verbose_name="关闭时间"),
        ),
        migrations.AddIndex(
            model_name="requirement",
            index=models.Index(
                fields=["project", "requirement_type", "sort_order"],
                name="req_project_type_sort",
            ),
        ),
    ]
