# Generated for bidirectional project document <-> entity relations

import uuid

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0037_page_version_named_fields"),
    ]

    operations = [
        migrations.CreateModel(
            name="PageEntityRelation",
            fields=[
                ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="Created At")),
                ("updated_at", models.DateTimeField(auto_now=True, verbose_name="Last Modified At")),
                ("deleted_at", models.DateTimeField(blank=True, null=True, verbose_name="Deleted At")),
                (
                    "id",
                    models.UUIDField(
                        db_index=True,
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                        unique=True,
                    ),
                ),
                (
                    "entity_type",
                    models.CharField(
                        choices=[
                            ("issue", "工作项"),
                            ("requirement", "研发需求"),
                            ("customer_requirement", "客户需求"),
                            ("cycle", "迭代"),
                        ],
                        max_length=32,
                    ),
                ),
                ("entity_id", models.UUIDField()),
                ("is_manual", models.BooleanField(default=False)),
                ("has_inline_ref", models.BooleanField(default=False)),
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
                    "page",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="entity_relations",
                        to="db.page",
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
                "verbose_name": "Page Entity Relation",
                "verbose_name_plural": "Page Entity Relations",
                "db_table": "page_entity_relations",
                "ordering": ("-created_at",),
            },
        ),
        migrations.AddIndex(
            model_name="pageentityrelation",
            index=models.Index(
                fields=["project", "page", "entity_type"],
                name="page_rel_proj_page_type_idx",
            ),
        ),
        migrations.AddIndex(
            model_name="pageentityrelation",
            index=models.Index(
                fields=["project", "entity_type", "entity_id"],
                name="page_rel_proj_ent_idx",
            ),
        ),
        migrations.AddIndex(
            model_name="pageentityrelation",
            index=models.Index(
                fields=["entity_type", "entity_id"],
                name="page_rel_ent_idx",
            ),
        ),
        migrations.AddConstraint(
            model_name="pageentityrelation",
            constraint=models.UniqueConstraint(
                condition=models.Q(("deleted_at__isnull", True)),
                fields=("project", "page", "entity_type", "entity_id"),
                name="page_entity_relation_unique_active",
            ),
        ),
    ]
