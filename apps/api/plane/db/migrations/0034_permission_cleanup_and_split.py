"""权限体系清理与粗粒度拆分的平滑过渡迁移。

先按规则为存量权限组补齐拆分/独立后的新权限 key，再剔除本次下线的 13 个旧 key，
确保现有工作区权限组、项目权限模板与脱离模板的项目自定义权限组在升级后权限不缩水。
permissions 字典表的新增与删除由 post_migrate 钩子（permission_bootstrap）按 registry 自动同步。
"""

from django.db import migrations

# (来源 key 元组（任一命中即补齐）, 目标新 key)
WORKSPACE_BACKFILL_RULES = (
    (("workspace.data_dictionary.view",), "workspace.job_role.view"),
    (("workspace.data_dictionary.manage",), "workspace.job_role.manage"),
    (
        ("workspace.requirement_library.view", "workspace.case_template.view"),
        "workspace.product_template.view",
    ),
    (
        ("workspace.requirement_library.manage", "workspace.case_template.manage"),
        "workspace.product_template.manage",
    ),
)

PROJECT_BACKFILL_RULES = (
    (("project.review_tailoring.edit",), "project.review_tailoring.manage"),
    (("project.issue.archive",), "project.defect.archive"),
    (("project.issue.export",), "project.defect.export"),
    # 全站「导入」并入「新建」：兜底极少数只勾旧 import 未勾 create 的组
    (("project.issue.import",), "project.issue.create"),
    (("project.requirement.import",), "project.requirement.create"),
    (("project.test_case.import",), "project.test_case.create"),
    # 用例库 & 用例模块树从用例编辑/删除拆分
    (
        ("project.test_case.edit", "project.test_case.delete"),
        "project.test_case_repository.manage",
    ),
    (("project.test_case.edit",), "project.test_case_module.manage"),
    # 客户需求从研发需求拆分
    (("project.requirement.view",), "project.customer_requirement.view"),
    (("project.requirement.create",), "project.customer_requirement.create"),
    (("project.requirement.edit",), "project.customer_requirement.edit"),
    (("project.requirement.delete",), "project.customer_requirement.delete"),
    (("project.requirement.submit",), "project.customer_requirement.submit"),
    (
        ("project.requirement_module.manage",),
        "project.customer_requirement_module.manage",
    ),
)

REMOVED_KEYS = frozenset(
    {
        "workspace.product.view",
        "project.issue.import",
        "project.requirement.import",
        "project.test_case.import",
        "project.requirement.review",
        "project.change_request.approve",
        "project.stage_review.export",
        "project.test_plan.execute",
        "project.review_tailoring.create",
        "project.review_tailoring.edit",
        "project.review_tailoring.delete",
        "project.review_tailoring.submit",
        "project.requirement.submit",
    }
)


def _transform_permissions(perms, *, include_workspace: bool):
    if not isinstance(perms, dict):
        return None
    raw_keys = perms.get("permission_keys")
    if not isinstance(raw_keys, list) or not raw_keys:
        return None

    key_set = set(raw_keys)
    rules = (
        (*WORKSPACE_BACKFILL_RULES, *PROJECT_BACKFILL_RULES)
        if include_workspace
        else PROJECT_BACKFILL_RULES
    )

    additions = []
    for sources, target in rules:
        if target in key_set or target in additions:
            continue
        if any(source in key_set for source in sources):
            additions.append(target)

    # 先保序去重，再剔除本次下线的 13 个旧 key
    merged = []
    seen = set()
    for key in [*raw_keys, *additions]:
        if key in REMOVED_KEYS or key in seen:
            continue
        seen.add(key)
        merged.append(key)

    if merged == raw_keys:
        return None
    return {**perms, "permission_keys": merged}


def migrate_permissions_cleanup_and_split(apps, schema_editor):
    WorkspaceRole = apps.get_model("db", "WorkspaceRole")
    ProjectRole = apps.get_model("db", "ProjectRole")

    ws_updated = []
    for role in WorkspaceRole.objects.filter(
        kind__in=("workspace", "project_template"), deleted_at__isnull=True
    ).iterator():
        next_perms = _transform_permissions(
            role.permissions, include_workspace=(role.kind == "workspace")
        )
        if next_perms is not None:
            role.permissions = next_perms
            ws_updated.append(role)
    if ws_updated:
        WorkspaceRole.objects.bulk_update(ws_updated, ["permissions"], batch_size=200)

    proj_updated = []
    for role in ProjectRole.objects.filter(
        source_template__isnull=True, deleted_at__isnull=True
    ).iterator():
        next_perms = _transform_permissions(role.permissions, include_workspace=False)
        if next_perms is not None:
            role.permissions = next_perms
            proj_updated.append(role)
    if proj_updated:
        ProjectRole.objects.bulk_update(proj_updated, ["permissions"], batch_size=200)


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0033_product_set_permissions"),
    ]

    operations = [
        migrations.RunPython(
            migrate_permissions_cleanup_and_split, migrations.RunPython.noop
        ),
    ]
