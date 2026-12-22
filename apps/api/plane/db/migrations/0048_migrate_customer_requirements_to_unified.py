# 保 UUID 将存量 CustomerRequirement / CustomerRequirementModule / CustomerRequirementField
# 迁入统一的 Requirement(project=...) 引擎，随后切换三张关联表的外键指向 db.Requirement。
# 旧表暂不 DROP，作为灰度只读备份留待后续清理迁移处理。

from collections import defaultdict
from uuid import uuid4

from django.db import migrations, models
import django.db.models.deletion


DEFAULT_CUSTOMER_TYPE_NAME = "通用客户需求"

DEFAULT_SOURCE_OPTIONS = ["竞品", "研发", "测试", "标书", "客户反馈", "售前", "其他"]
DEFAULT_CATEGORY_OPTIONS = ["功能需求", "安全需求", "技术需求", "认证需求", "体验优化"]

PRIORITY_LABEL_MAP = {
    "紧急": "urgent",
    "高": "high",
    "中": "medium",
    "低": "low",
    "urgent": "urgent",
    "high": "high",
    "medium": "medium",
    "low": "low",
}

STATUS_MAP = {
    "not_started": "not_started",
    "initiated": "projected",
    "in_progress": "in_progress",
    "closed": "closed",
}


def _dict_labels(DataDictionary, DataDictionaryItem, workspace_id, key, fallback):
    dictionary = (
        DataDictionary._base_manager.filter(
            workspace_id=workspace_id, key=key, deleted_at__isnull=True
        )
        .only("id")
        .first()
    )
    if dictionary is None:
        return list(fallback)
    labels = list(
        DataDictionaryItem._base_manager.filter(
            dictionary_id=dictionary.id, deleted_at__isnull=True
        )
        .order_by("sort_order", "created_at", "id")
        .values_list("label", flat=True)
    )
    return labels or list(fallback)


def _field_tree_snapshot(fields):
    by_parent = defaultdict(list)
    for f in fields:
        by_parent[f.parent_field_id].append(f)
    tree = []
    for root in by_parent.get(None, []):
        node = {
            "id": str(root.id),
            "name": root.name,
            "field_type": root.field_type,
            "is_required": root.is_required,
            "is_active": root.is_active,
            "sort_order": root.sort_order,
            "config": root.config or {},
            "default_value": root.default_value,
            "show_in_library": root.show_in_library,
            "requirement_type_id": str(root.requirement_type_id),
            "children": [
                {
                    "id": str(sub.id),
                    "name": sub.name,
                    "field_type": sub.field_type,
                    "is_required": sub.is_required,
                    "is_active": sub.is_active,
                    "sort_order": sub.sort_order,
                    "config": sub.config or {},
                    "default_value": sub.default_value,
                    "show_in_library": sub.show_in_library,
                    "requirement_type_id": str(sub.requirement_type_id),
                    "children": [],
                }
                for sub in by_parent.get(root.id, [])
            ],
        }
        tree.append(node)
    return tree


def migrate_customer_requirements_forward(apps, schema_editor):
    Workspace = apps.get_model("db", "Workspace")
    WorkspaceMember = apps.get_model("db", "WorkspaceMember")
    User = apps.get_model("db", "User")
    DataDictionary = apps.get_model("db", "DataDictionary")
    DataDictionaryItem = apps.get_model("db", "DataDictionaryItem")
    RequirementType = apps.get_model("db", "RequirementType")
    RequirementTypeSchemaRevision = apps.get_model("db", "RequirementTypeSchemaRevision")
    RequirementField = apps.get_model("db", "RequirementField")
    RequirementModule = apps.get_model("db", "RequirementModule")
    Requirement = apps.get_model("db", "Requirement")
    RequirementVersion = apps.get_model("db", "RequirementVersion")
    FileAsset = apps.get_model("db", "FileAsset")

    CustomerRequirement = apps.get_model("db", "CustomerRequirement")
    CustomerRequirementModule = apps.get_model("db", "CustomerRequirementModule")
    CustomerRequirementField = apps.get_model("db", "CustomerRequirementField")

    # 1. 保 UUID 迁移 CustomerRequirementModule -> RequirementModule(project=...)
    existing_mod_ids = set(
        RequirementModule._base_manager.values_list("id", flat=True)
    )
    old_mods = list(
        CustomerRequirementModule._base_manager.all().order_by("created_at", "id")
    )
    if old_mods:
        # 拓扑序插入：父节点先落库
        pending = {m.id: m for m in old_mods if m.id not in existing_mod_ids}
        inserted = set(existing_mod_ids)
        inserted_mod_timestamps = []
        while pending:
            progressed = False
            batch = []
            for mid, m in list(pending.items()):
                if m.parent_id is None or m.parent_id in inserted:
                    batch.append(
                        RequirementModule(
                            id=m.id,
                            workspace_id=m.workspace_id,
                            project_id=m.project_id,
                            parent_id=m.parent_id,
                            name=m.name,
                            sort_order=m.sort_order,
                            dev_mode_module_id=m.dev_mode_module_id,
                            created_at=m.created_at,
                            updated_at=m.updated_at,
                            deleted_at=m.deleted_at,
                            created_by_id=m.created_by_id,
                            updated_by_id=m.updated_by_id,
                        )
                    )
                    inserted_mod_timestamps.append((m.id, m.created_at, m.updated_at))
                    inserted.add(mid)
                    del pending[mid]
                    progressed = True
            if batch:
                RequirementModule._base_manager.bulk_create(batch, batch_size=500)
            if not progressed:
                # 兜底：若存在指向缺失父节点的孤儿，断父后写入避免死循环
                orphan_batch = []
                for mid, m in list(pending.items()):
                    orphan_batch.append(
                        RequirementModule(
                            id=m.id,
                            workspace_id=m.workspace_id,
                            project_id=m.project_id,
                            parent_id=None,
                            name=m.name,
                            sort_order=m.sort_order,
                            dev_mode_module_id=m.dev_mode_module_id,
                            created_at=m.created_at,
                            updated_at=m.updated_at,
                            deleted_at=m.deleted_at,
                            created_by_id=m.created_by_id,
                            updated_by_id=m.updated_by_id,
                        )
                    )
                    inserted_mod_timestamps.append((m.id, m.created_at, m.updated_at))
                    inserted.add(mid)
                    del pending[mid]
                if orphan_batch:
                    RequirementModule._base_manager.bulk_create(orphan_batch, batch_size=500)
        # bulk_create 会被 auto_now_add/auto_now 改写为当前时间，用 update 还原原历史时间戳
        for mid, orig_created_at, orig_updated_at in inserted_mod_timestamps:
            RequirementModule._base_manager.filter(pk=mid).update(
                created_at=orig_created_at,
                updated_at=orig_updated_at,
            )

    # 2. 为每个工作区初始化默认「通用客户需求」模板，并迁移存量自定义字段与客户需求行
    dict_item_labels = dict(
        DataDictionaryItem._base_manager.values_list("id", "label")
    )
    fallback_user_id = User._base_manager.values_list("id", flat=True).first()
    existing_req_ids = set(Requirement._base_manager.values_list("id", flat=True))

    for ws in Workspace._base_manager.filter(deleted_at__isnull=True):
        owner_id = (
            ws.owner_id
            or WorkspaceMember._base_manager.filter(
                workspace_id=ws.id, is_active=True, deleted_at__isnull=True
            )
            .values_list("member_id", flat=True)
            .first()
            or fallback_user_id
        )
        if not owner_id:
            continue

        default_type = (
            RequirementType._base_manager.filter(
                workspace_id=ws.id,
                scope="customer",
                deleted_at__isnull=True,
            )
            .order_by("sort_order", "created_at", "id")
            .first()
        )
        if default_type is None:
            default_type = RequirementType._base_manager.create(
                workspace_id=ws.id,
                scope="customer",
                name=DEFAULT_CUSTOMER_TYPE_NAME,
                description="",
                owner_id=owner_id,
                is_active=True,
                sort_order=1000,
                logo_props={},
            )

        existing_type_fields = list(
            RequirementField._base_manager.filter(
                requirement_type_id=default_type.id, deleted_at__isnull=True
            ).order_by("sort_order", "created_at", "id")
        )
        existing_by_name = {
            f.name.casefold(): f
            for f in existing_type_fields
            if f.parent_field_id is None
        }
        next_order = (
            max((f.sort_order for f in existing_type_fields), default=0) + 1000
        )

        # 预置 3 个客户需求常用字段：验收标准 / 来源 / 需求分类
        source_labels = _dict_labels(
            DataDictionary,
            DataDictionaryItem,
            ws.id,
            "customer_requirement_source",
            DEFAULT_SOURCE_OPTIONS,
        )
        category_labels = _dict_labels(
            DataDictionary,
            DataDictionaryItem,
            ws.id,
            "customer_requirement_type",
            DEFAULT_CATEGORY_OPTIONS,
        )

        if "验收标准".casefold() in existing_by_name:
            acc_field = existing_by_name["验收标准".casefold()]
        else:
            acc_field = RequirementField._base_manager.create(
                requirement_type_id=default_type.id,
                name="验收标准",
                field_type="rich_text",
                is_required=False,
                is_active=True,
                sort_order=next_order,
                config={},
                default_value=None,
                show_in_library=True,
            )
            next_order += 1000
            existing_by_name[acc_field.name.casefold()] = acc_field
            existing_type_fields.append(acc_field)

        if "来源".casefold() in existing_by_name:
            source_field = existing_by_name["来源".casefold()]
        else:
            source_field = RequirementField._base_manager.create(
                requirement_type_id=default_type.id,
                name="来源",
                field_type="select",
                is_required=False,
                is_active=True,
                sort_order=next_order,
                config={
                    "selection_mode": "single",
                    "options": [{"id": str(uuid4()), "label": lbl} for lbl in source_labels],
                },
                default_value=None,
                show_in_library=True,
            )
            next_order += 1000
            existing_by_name[source_field.name.casefold()] = source_field
            existing_type_fields.append(source_field)

        if "需求分类".casefold() in existing_by_name:
            category_field = existing_by_name["需求分类".casefold()]
        else:
            category_field = RequirementField._base_manager.create(
                requirement_type_id=default_type.id,
                name="需求分类",
                field_type="select",
                is_required=False,
                is_active=True,
                sort_order=next_order,
                config={
                    "selection_mode": "single",
                    "options": [{"id": str(uuid4()), "label": lbl} for lbl in category_labels],
                },
                default_value=None,
                show_in_library=True,
            )
            next_order += 1000
            existing_by_name[category_field.name.casefold()] = category_field
            existing_type_fields.append(category_field)

        # 迁移存量 CustomerRequirementField（保留原 UUID 以便原 data JSON 直接命中）
        existing_field_ids = {f.id for f in existing_type_fields}
        old_fields = list(
            CustomerRequirementField._base_manager.filter(
                workspace_id=ws.id, deleted_at__isnull=True
            ).order_by("parent_field_id", "sort_order", "created_at", "id")
        )
        # 根字段先建，子字段后建
        for is_child in (False, True):
            for of in old_fields:
                if (of.parent_field_id is not None) != is_child:
                    continue
                if of.id in existing_field_ids:
                    continue
                fname = of.name
                if not is_child and fname.casefold() in existing_by_name:
                    candidate = f"{fname}（原自定义）"
                    suffix = 2
                    while candidate.casefold() in existing_by_name:
                        candidate = f"{fname}（原自定义{suffix}）"
                        suffix += 1
                    fname = candidate
                created = RequirementField._base_manager.create(
                    id=of.id,
                    requirement_type_id=default_type.id,
                    parent_field_id=of.parent_field_id,
                    name=fname,
                    field_type=of.field_type,
                    is_required=of.is_required,
                    is_active=of.is_active,
                    sort_order=next_order if not is_child else of.sort_order,
                    config=of.config or {},
                    default_value=of.default_value,
                    show_in_library=True,
                )
                if not is_child:
                    next_order += 1000
                    existing_by_name[fname.casefold()] = created
                existing_field_ids.add(created.id)
                existing_type_fields.append(created)

        source_opt_by_label = {
            opt.get("label"): opt.get("id")
            for opt in (source_field.config or {}).get("options", [])
            if isinstance(opt, dict) and opt.get("label") and opt.get("id")
        }
        category_opt_by_label = {
            opt.get("label"): opt.get("id")
            for opt in (category_field.config or {}).get("options", [])
            if isinstance(opt, dict) and opt.get("label") and opt.get("id")
        }

        # 迁移本工作区存量 CustomerRequirement（保 UUID，按项目内创建时间顺序编号）
        old_reqs = list(
            CustomerRequirement._base_manager.filter(workspace_id=ws.id).order_by(
                "project_id", "created_at", "id"
            )
        )
        if not old_reqs:
            continue

        # 收集附件（CUSTOMER_REQUIREMENT_FILE）
        old_req_ids = [r.id for r in old_reqs]
        assets_by_cr = defaultdict(list)
        for asset in FileAsset._base_manager.filter(
            customer_requirement_id__in=old_req_ids,
            deleted_at__isnull=True,
            is_uploaded=True,
        ).order_by("created_at", "id"):
            assets_by_cr[asset.customer_requirement_id].append(asset)

        seq_by_project = defaultdict(int)
        for pid, max_seq in (
            Requirement._base_manager.filter(
                workspace_id=ws.id, project_id__isnull=False
            )
            .values_list("project_id")
            .annotate(max_seq=models.Max("sequence_id"))
        ):
            seq_by_project[pid] = max_seq or 0

        schema_rev = None
        approved_to_version = []

        for idx, cr in enumerate(old_reqs):
            if cr.id in existing_req_ids:
                continue
            seq_by_project[cr.project_id] += 1
            seq_id = seq_by_project[cr.project_id]

            data = dict(cr.data or {})
            if cr.acceptance_criteria_html:
                data[str(acc_field.id)] = cr.acceptance_criteria_html
            if cr.source_id:
                lbl = dict_item_labels.get(cr.source_id)
                if lbl and lbl in source_opt_by_label:
                    data[str(source_field.id)] = source_opt_by_label[lbl]
            if cr.requirement_type_id:
                lbl = dict_item_labels.get(cr.requirement_type_id)
                if lbl and lbl in category_opt_by_label:
                    data[str(category_field.id)] = category_opt_by_label[lbl]

            priority = "none"
            if cr.priority_id:
                p_lbl = (dict_item_labels.get(cr.priority_id) or "").strip()
                priority = PRIORITY_LABEL_MAP.get(p_lbl, PRIORITY_LABEL_MAP.get(p_lbl.lower(), "none"))

            attachments = []
            for asset in assets_by_cr.get(cr.id, []):
                attrs = asset.attributes or {}
                attachments.append(
                    {
                        "asset_id": str(asset.id),
                        "name": attrs.get("name") or "",
                        "type": attrs.get("type") or "",
                        "size": int(asset.size or attrs.get("size") or 0),
                        "created_by": str(asset.created_by_id) if asset.created_by_id else None,
                        "created_at": asset.created_at.isoformat() if asset.created_at else None,
                    }
                )
                # 同步切到 REQUIREMENT_ATTACHMENT + entity_identifier=project_id，确保统一读链路与 OnlyOffice 预览无缝承接
                FileAsset._base_manager.filter(pk=asset.id).update(
                    entity_type="REQUIREMENT_ATTACHMENT",
                    entity_identifier=str(cr.project_id),
                )

            is_approved = cr.review_status == "approved" and cr.deleted_at is None
            req = Requirement._base_manager.create(
                id=cr.id,
                workspace_id=cr.workspace_id,
                project_id=cr.project_id,
                requirement_type_id=default_type.id,
                sequence_id=seq_id,
                title=cr.title,
                description_html=cr.description_html or "",
                status=STATUS_MAP.get(cr.status, "not_started"),
                close_reason_id=cr.close_reason_id if cr.status == "closed" else None,
                close_reason_note=cr.close_reason_note if cr.status == "closed" else "",
                closed_at=cr.closed_at if cr.status == "closed" else None,
                priority=priority,
                assignee_id=cr.owner_id,
                module_id=cr.module_id,
                data=data,
                attachments=attachments,
                sort_order=(idx + 1) * 1000,
                version=1,
                approved_version=1 if is_approved else None,
                approved_row_version=1 if is_approved else None,
                created_at=cr.created_at,
                updated_at=cr.updated_at,
                deleted_at=cr.deleted_at,
                created_by_id=cr.created_by_id,
                updated_by_id=cr.updated_by_id,
            )
            # create() 会被 auto_now_add/auto_now 覆盖为当前时刻，用 update 还原原历史时间戳
            Requirement._base_manager.filter(pk=req.id).update(
                created_at=cr.created_at,
                updated_at=cr.updated_at,
            )
            if is_approved:
                approved_to_version.append(req)

        if approved_to_version:
            if default_type.current_schema_revision == 0:
                schema_rev = RequirementTypeSchemaRevision._base_manager.create(
                    requirement_type_id=default_type.id,
                    revision=1,
                    fields=_field_tree_snapshot(existing_type_fields),
                    diff=[],
                )
                RequirementType._base_manager.filter(pk=default_type.id).update(
                    current_schema_revision=1
                )
            else:
                schema_rev = RequirementTypeSchemaRevision._base_manager.get(
                    requirement_type_id=default_type.id,
                    revision=default_type.current_schema_revision,
                )
            for req in approved_to_version:
                RequirementVersion._base_manager.create(
                    workspace_id=req.workspace_id,
                    project_id=req.project_id,
                    target_id=req.id,
                    requirement_type_id=default_type.id,
                    schema_revision_id=schema_rev.id,
                    version=1,
                    change_type="create",
                    snapshot={
                        "id": str(req.id),
                        "requirement_type_id": str(default_type.id),
                        "sequence_id": req.sequence_id,
                        "source_library_id": None,
                        "source_sequence_id": None,
                        "title": req.title,
                        "description_html": req.description_html,
                        "status": req.status,
                        "priority": req.priority,
                        "assignee_id": str(req.assignee_id) if req.assignee_id else None,
                        "start_date": None,
                        "target_date": None,
                        "parent_id": None,
                        "data": req.data or {},
                        "attachments": req.attachments or [],
                        "sort_order": req.sort_order,
                    },
                    sort_order=req.sort_order,
                    approved_by=[],
                )


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0047_requirement_project_customer_schema"),
    ]

    operations = [
        migrations.RunPython(
            migrate_customer_requirements_forward,
            migrations.RunPython.noop,
        ),
        migrations.AlterField(
            model_name="customerrequirementissue",
            name="customer_requirement",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="customer_issue_links",
                to="db.requirement",
                verbose_name="客户需求",
            ),
        ),
        migrations.AlterField(
            model_name="customerrequirementdevrequirement",
            name="customer_requirement",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="dev_requirement_links",
                to="db.requirement",
                verbose_name="客户需求",
            ),
        ),
        migrations.AlterField(
            model_name="requirementclarificationcustomerrequirement",
            name="customer_requirement",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="customer_clarification_links",
                to="db.requirement",
                verbose_name="客户需求",
            ),
        ),
    ]
