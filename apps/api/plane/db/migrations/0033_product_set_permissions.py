"""拆分产品集工作区权限的平滑过渡迁移。

现有已勾选 workspace.product.create / edit / delete 的工作区权限组，自动补齐对应的
workspace.product_set.create / edit / delete，避免升级后已有管理员或业务角色突然失去产品集权限。
permissions 字典表的新 key 由 post_migrate 钩子（permission_bootstrap）按 registry 自动补齐。
"""

from django.db import migrations

PRODUCT_TO_SET_KEY_PAIRS = (
    ("workspace.product.create", "workspace.product_set.create"),
    ("workspace.product.edit", "workspace.product_set.edit"),
    ("workspace.product.delete", "workspace.product_set.delete"),
)


def backfill_product_set_permissions(apps, schema_editor):
    WorkspaceRole = apps.get_model("db", "WorkspaceRole")
    updated = []
    for role in WorkspaceRole.objects.filter(kind="workspace", deleted_at__isnull=True).iterator():
        perms = role.permissions if isinstance(role.permissions, dict) else None
        if not perms:
            continue
        raw_keys = perms.get("permission_keys")
        if not isinstance(raw_keys, list) or not raw_keys:
            continue
        key_set = set(raw_keys)
        additions = [
            target
            for source, target in PRODUCT_TO_SET_KEY_PAIRS
            if source in key_set and target not in key_set
        ]
        if not additions:
            continue
        role.permissions = {**perms, "permission_keys": [*raw_keys, *additions]}
        updated.append(role)
    if updated:
        WorkspaceRole.objects.bulk_update(updated, ["permissions"], batch_size=200)


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0032_requirement_library_module"),
    ]

    operations = [
        migrations.RunPython(backfill_product_set_permissions, migrations.RunPython.noop),
    ]
