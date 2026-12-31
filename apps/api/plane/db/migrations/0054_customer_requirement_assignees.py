import uuid
from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


def backfill_customer_requirement_assignees(apps, schema_editor):
    Requirement = apps.get_model("db", "Requirement")
    CustomerRequirementAssignee = apps.get_model("db", "CustomerRequirementAssignee")

    rows = list(
        Requirement.objects.filter(
            project_id__isnull=False,
            assignee_id__isnull=False,
            deleted_at__isnull=True,
        ).values("id", "workspace_id", "project_id", "assignee_id", "created_by_id")
    )
    if not rows:
        return

    existing_pairs = set(
        CustomerRequirementAssignee.objects.filter(deleted_at__isnull=True).values_list(
            "requirement_id", "assignee_id"
        )
    )
    to_create = []
    for r in rows:
        pair = (r["id"], r["assignee_id"])
        if pair in existing_pairs:
            continue
        existing_pairs.add(pair)
        to_create.append(
            CustomerRequirementAssignee(
                workspace_id=r["workspace_id"],
                project_id=r["project_id"],
                requirement_id=r["id"],
                assignee_id=r["assignee_id"],
                created_by_id=r["created_by_id"],
                updated_by_id=r["created_by_id"],
            )
        )
    if to_create:
        CustomerRequirementAssignee.objects.bulk_create(to_create, batch_size=500)


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0053_customer_requirement_lifecycle_workbench"),
    ]

    operations = [
        migrations.CreateModel(
            name="CustomerRequirementAssignee",
            fields=[
                (
                    "created_at",
                    models.DateTimeField(auto_now_add=True, verbose_name="Created At"),
                ),
                (
                    "updated_at",
                    models.DateTimeField(auto_now=True, verbose_name="Last Modified At"),
                ),
                (
                    "deleted_at",
                    models.DateTimeField(
                        blank=True, null=True, verbose_name="Deleted At"
                    ),
                ),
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
                    "assignee",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="assigned_customer_requirement_links",
                        to=settings.AUTH_USER_MODEL,
                        verbose_name="需求负责人",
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
                        related_name="customer_assignees",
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
                "verbose_name": "Customer Requirement Assignee",
                "verbose_name_plural": "Customer Requirement Assignees",
                "db_table": "customer_requirement_assignees",
                "ordering": ("created_at", "id"),
                "indexes": [
                    models.Index(
                        fields=["project", "assignee"],
                        name="cust_req_assignee_proj_user",
                    )
                ],
                "constraints": [
                    models.UniqueConstraint(
                        condition=models.Q(("deleted_at__isnull", True)),
                        fields=("requirement", "assignee"),
                        name="cust_req_assignee_unique_active",
                    )
                ],
            },
        ),
        migrations.RunPython(
            backfill_customer_requirement_assignees,
            migrations.RunPython.noop,
        ),
    ]
