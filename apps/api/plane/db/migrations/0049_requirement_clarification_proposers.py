import uuid

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def backfill_proposer_links(apps, schema_editor):
    RequirementClarification = apps.get_model("db", "RequirementClarification")
    RequirementClarificationProposer = apps.get_model("db", "RequirementClarificationProposer")

    rows = []
    for clarif in RequirementClarification.objects.filter(proposer_id__isnull=False).only(
        "id", "workspace_id", "proposer_id"
    ):
        rows.append(
            RequirementClarificationProposer(
                workspace_id=clarif.workspace_id,
                clarification_id=clarif.id,
                user_id=clarif.proposer_id,
            )
        )
    if rows:
        RequirementClarificationProposer.objects.bulk_create(rows, ignore_conflicts=True)


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0048_migrate_customer_requirements_to_unified"),
    ]

    operations = [
        migrations.AlterField(
            model_name="requirementclarification",
            name="proposer",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="proposed_requirement_clarifications",
                to=settings.AUTH_USER_MODEL,
                verbose_name="提出人（主/兼容）",
            ),
        ),
        migrations.AlterField(
            model_name="requirementclarification",
            name="status",
            field=models.CharField(
                choices=[("open", "Open"), ("pending", "Pending"), ("closed", "Closed")],
                db_index=True,
                default="open",
                max_length=16,
                verbose_name="状态",
            ),
        ),
        migrations.CreateModel(
            name="RequirementClarificationProposer",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="创建时间")),
                (
                    "clarification",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="proposer_links",
                        to="db.requirementclarification",
                        verbose_name="需求澄清",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="clarification_proposer_links",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="提出人",
                    ),
                ),
                (
                    "workspace",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="requirement_clarification_proposers",
                        to="db.workspace",
                        verbose_name="所属工作区",
                    ),
                ),
            ],
            options={
                "verbose_name": "Requirement Clarification Proposer",
                "verbose_name_plural": "Requirement Clarification Proposers",
                "db_table": "requirement_clarification_proposers",
                "ordering": ("created_at",),
                "constraints": [
                    models.UniqueConstraint(
                        fields=("clarification", "user"),
                        name="req_clarif_proposer_unique",
                    ),
                ],
            },
        ),
        migrations.RunPython(backfill_proposer_links, migrations.RunPython.noop),
    ]
