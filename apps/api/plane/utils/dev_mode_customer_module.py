"""研发模式 → 项目客户需求模块的实时跟随与受控锁定规则。

核心规则：
1. 研发模式下维护多级客户需求模块树（``DevModeCustomerRequirementModule``）；每次在研发模式中新增、批量新增、
   重命名、换上级、排序或删除，均在同一事务内实时同步至使用该研发模式的全部项目。
2. 项目内的受控模块（``CustomerRequirementModule.dev_mode_module`` 非空）处于锁定状态：
   不可在项目内改名、移动或删除；当所属研发模式已配置客户需求模块时，项目内不可自建一级模块、也不可将子模块移至一级，
   但允许项目成员在受控模块下继续自建项目私有子模块。
3. 当项目所属研发模式未配置任何客户需求模块时，项目内不受控，可自由维护模块。
4. 存量项目同步时，同级同名未受控模块自动收编为受控模块（保留已归属的客户需求与子模块），其余项目原有模块保留不变。
5. 在研发模式中删除模块时，允许在提示影响后直接删除：同步移除各项目对应受控子树，原归属该子树的客户需求自动移至「未归类」。
"""

from collections import defaultdict
import uuid

from django.db import transaction
from django.db.models import Count
from django.utils import timezone

from plane.db.models import (
    CustomerRequirement,
    CustomerRequirementModule,
    DevMode,
    DevModeCustomerRequirementModule,
    Project,
)

CUSTOMER_REQUIREMENT_MODULE_LOCKED_CODE = "CUSTOMER_REQUIREMENT_MODULE_LOCKED"
_ORDER = ("sort_order", "created_at", "id")
_BATCH_SIZE = 1000


def lock_dev_mode(dev_mode_id):
    """锁住研发模式行（须在事务内调用），确保模板写入与项目同步顺序排队。"""
    list(DevMode.objects.filter(pk=dev_mode_id).select_for_update().values_list("id", flat=True))


def project_controlling_dev_mode(project):
    """返回项目客户需求模块受控时的研发模式实例；不受控（无模式或模式未配置任何模块）返回 None。"""
    if project is None or not project.dev_mode_id:
        return None
    if not DevModeCustomerRequirementModule.objects.filter(dev_mode_id=project.dev_mode_id).exists():
        return None
    cached = getattr(project, "dev_mode", None)
    if cached is not None and str(cached.id) == str(project.dev_mode_id):
        return cached
    return DevMode.objects.filter(pk=project.dev_mode_id).first()


def _same_id(left, right):
    if not left and not right:
        return True
    try:
        return uuid.UUID(str(left)) == uuid.UUID(str(right))
    except (TypeError, ValueError, AttributeError):
        return str(left or "") == str(right or "")


def _module_source_mode_name(module, fallback_project=None):
    if module.dev_mode_module_id:
        dev_mode = (
            DevMode.objects.filter(customer_requirement_modules__id=module.dev_mode_module_id).only("name").first()
        )
        if dev_mode is not None:
            return dev_mode.name
    if fallback_project is not None and fallback_project.dev_mode_id:
        dev_mode = DevMode.objects.filter(pk=fallback_project.dev_mode_id).only("name").first()
        if dev_mode is not None:
            return dev_mode.name
    return "研发模式"


def check_project_customer_module_lock(project, *, module=None, data=None, deleting=False):
    """检查项目侧对客户需求模块的写操作是否触碰受控锁定规则。违反返回中文错误提示，合法返回 None。"""
    data = data or {}

    # 1. 目标模块本身是受控模块：禁删、禁改名、禁换上级、禁改排序
    if module is not None and bool(module.dev_mode_module_id):
        mode_name = _module_source_mode_name(module, fallback_project=project)
        if deleting:
            return f"该模块由研发模式「{mode_name}」统一维护，不能在项目内删除。"
        if "name" in data and str(data.get("name") or "").strip() != module.name:
            return f"该模块由研发模式「{mode_name}」统一维护，不能在项目内重命名。"
        if "parent" in data:
            incoming_parent = data.get("parent")
            incoming_parent_id = getattr(incoming_parent, "id", incoming_parent)
            if not _same_id(incoming_parent_id, module.parent_id):
                return f"该模块由研发模式「{mode_name}」统一维护，不能在项目内移动。"
        if "sort_order" in data:
            try:
                if float(data.get("sort_order")) != float(module.sort_order):
                    return f"该模块由研发模式「{mode_name}」统一维护，不能在项目内调整顺序。"
            except (TypeError, ValueError):
                return f"该模块由研发模式「{mode_name}」统一维护，不能在项目内调整顺序。"
        return None

    # 2. 项目当前受研发模式管控时：禁止新建一级模块，也禁止将项目自建子模块移至一级
    controlling_mode = project_controlling_dev_mode(project)
    if controlling_mode is None:
        return None

    if module is None:
        incoming_parent = data.get("parent")
        if not incoming_parent:
            return f"一级模块由研发模式「{controlling_mode.name}」统一维护，请在已有模块下新建子模块。"
        return None

    if not deleting and "parent" in data:
        incoming_parent = data.get("parent")
        if not incoming_parent and module.parent_id is not None:
            return f"一级模块由研发模式「{controlling_mode.name}」统一维护，不能将子模块移至一级。"

    return None


def _ordered_template_tree(dev_mode_id):
    """按父先子后的拓扑序返回研发模式下的全部客户需求模块。"""
    all_tpls = list(DevModeCustomerRequirementModule.objects.filter(dev_mode_id=dev_mode_id).order_by(*_ORDER))
    children_by_parent = defaultdict(list)
    for item in all_tpls:
        children_by_parent[item.parent_id].append(item)

    ordered = []

    def walk(nodes):
        for node in nodes:
            ordered.append(node)
            children = children_by_parent.get(node.id)
            if children:
                walk(children)

    walk(children_by_parent.get(None, []))
    return ordered


def _merge_unmanaged_into_bound(source_id, target_id):
    """把同名未受控模块下的客户需求与子模块无损并入受控模块，并硬删空壳未受控模块。"""
    CustomerRequirement.all_objects.filter(module_id=source_id).update(module_id=target_id)
    target_children = {
        row.name.lower(): row.id
        for row in CustomerRequirementModule.objects.filter(parent_id=target_id)
    }
    for child in list(CustomerRequirementModule.objects.filter(parent_id=source_id)):
        dup_target_child_id = target_children.get(child.name.lower())
        if dup_target_child_id:
            _merge_unmanaged_into_bound(child.id, dup_target_child_id)
        else:
            CustomerRequirementModule.objects.filter(pk=child.id).update(parent_id=target_id)
            target_children[child.name.lower()] = child.id
    CustomerRequirementModule.all_objects.filter(pk=source_id).delete()


def reconcile_dev_mode_modules_to_projects(dev_mode_id, *, project_ids=None, actor=None):
    """把研发模式的多级客户需求模块集合化同步至关联项目（须在事务内并已锁 dev_mode）。

    - 未绑定的同级同名项目模块自动收编为受控（保留其下需求与子模块）；
    - 缺失模块按父先子后批量生成；
    - 已绑定模块的名称 / 上级 / 排序变化批量更新。
    """
    ordered_tpls = _ordered_template_tree(dev_mode_id)
    if not ordered_tpls:
        return

    proj_qs = Project.objects.filter(dev_mode_id=dev_mode_id, is_template=False)
    if project_ids is not None:
        proj_qs = proj_qs.filter(id__in=list(project_ids))
    projects = list(proj_qs.values("id", "workspace_id"))
    if not projects:
        return

    target_proj_ids = [p["id"] for p in projects]
    existing_rows = list(CustomerRequirementModule.objects.filter(project_id__in=target_proj_ids))

    bound_by_key = {}
    unmanaged_by_slot = {}
    for row in existing_rows:
        if row.dev_mode_module_id:
            bound_by_key[(row.project_id, row.dev_mode_module_id)] = row
        else:
            unmanaged_by_slot[(row.project_id, row.parent_id, row.name.lower())] = row

    now = timezone.now()
    to_create = []
    to_update = []
    updated_ids = set()
    merges = []

    for tpl in ordered_tpls:
        tpl_name_lower = tpl.name.lower()
        for proj in projects:
            proj_id = proj["id"]
            ws_id = proj["workspace_id"]
            expected_parent_id = None
            if tpl.parent_id is not None:
                parent_bound = bound_by_key.get((proj_id, tpl.parent_id))
                if parent_bound is None:
                    continue
                expected_parent_id = parent_bound.id

            row = bound_by_key.get((proj_id, tpl.id))
            if row is not None:
                if (
                    row.name != tpl.name
                    or row.parent_id != expected_parent_id
                    or float(row.sort_order) != float(tpl.sort_order)
                ):
                    conflict = unmanaged_by_slot.pop((proj_id, expected_parent_id, tpl_name_lower), None)
                    if conflict is not None and conflict.id != row.id:
                        merges.append((conflict.id, row.id))
                    row.name = tpl.name
                    row.parent_id = expected_parent_id
                    row.sort_order = tpl.sort_order
                    row.updated_at = now
                    if row.id not in updated_ids:
                        updated_ids.add(row.id)
                        to_update.append(row)
                continue

            # 尚未绑定：优先收编同级同名未受控模块
            adopt = unmanaged_by_slot.pop((proj_id, expected_parent_id, tpl_name_lower), None)
            if adopt is not None:
                adopt.dev_mode_module_id = tpl.id
                adopt.name = tpl.name
                adopt.sort_order = tpl.sort_order
                adopt.updated_at = now
                bound_by_key[(proj_id, tpl.id)] = adopt
                if adopt.id not in updated_ids:
                    updated_ids.add(adopt.id)
                    to_update.append(adopt)
                continue

            new_row = CustomerRequirementModule(
                id=uuid.uuid4(),
                project_id=proj_id,
                workspace_id=ws_id,
                name=tpl.name,
                parent_id=expected_parent_id,
                dev_mode_module_id=tpl.id,
                sort_order=tpl.sort_order,
                created_by=actor,
                updated_by=actor,
            )
            bound_by_key[(proj_id, tpl.id)] = new_row
            to_create.append(new_row)

    for source_id, target_id in merges:
        _merge_unmanaged_into_bound(source_id, target_id)

    if to_create:
        CustomerRequirementModule.objects.bulk_create(to_create, batch_size=_BATCH_SIZE)
    if to_update:
        CustomerRequirementModule.objects.bulk_update(
            to_update,
            ["name", "parent_id", "sort_order", "dev_mode_module_id", "updated_at"],
            batch_size=_BATCH_SIZE,
        )


def seed_project_customer_modules_from_dev_mode(project, *, actor=None):
    """新建项目时按项目所属研发模式初始化受控客户需求模块树。"""
    if project is None or not project.dev_mode_id:
        return
    with transaction.atomic():
        lock_dev_mode(project.dev_mode_id)
        reconcile_dev_mode_modules_to_projects(project.dev_mode_id, project_ids=[project.id], actor=actor)


def _expand_template_subtree_ids(root_id):
    expanded = {root_id}
    frontier = [root_id]
    while frontier:
        children = list(
            DevModeCustomerRequirementModule.objects.filter(parent_id__in=frontier).values_list("id", flat=True)
        )
        fresh = [cid for cid in children if cid not in expanded]
        if not fresh:
            break
        expanded.update(fresh)
        frontier = fresh
    return expanded


def preview_delete_dev_mode_module(dev_mode_module):
    """删除研发模式模块前的影响预览：统计连带删除的模板子模块、受影响项目数、将移至「未归类」的客户需求条数与项目自建子模块数。"""
    tpl_subtree_ids = _expand_template_subtree_ids(dev_mode_module.id)
    template_child_count = max(0, len(tpl_subtree_ids) - 1)

    proj_roots = list(
        CustomerRequirementModule.objects.filter(
            dev_mode_module_id=dev_mode_module.id,
            project__deleted_at__isnull=True,
            project__is_template=False,
        ).values("id", "project_id", "project__name")
    )
    if not proj_roots:
        return {
            "template_child_count": template_child_count,
            "synced_project_count": 0,
            "affected_project_count": 0,
            "affected_requirement_count": 0,
            "custom_child_module_count": 0,
            "projects": [],
        }

    proj_ids = [row["project_id"] for row in proj_roots]
    proj_name_by_id = {row["project_id"]: row["project__name"] for row in proj_roots}
    root_id_by_proj = {row["project_id"]: row["id"] for row in proj_roots}

    all_proj_mods = list(
        CustomerRequirementModule.objects.filter(project_id__in=proj_ids).values(
            "id", "parent_id", "project_id", "dev_mode_module_id"
        )
    )
    children_by_parent = defaultdict(list)
    mod_meta = {}
    for mod in all_proj_mods:
        mod_meta[mod["id"]] = mod
        if mod["parent_id"]:
            children_by_parent[mod["parent_id"]].append(mod["id"])

    subtree_ids_by_proj = {}
    custom_count_by_proj = {}
    all_affected_mod_ids = []

    for proj_id, root_id in root_id_by_proj.items():
        visited = []
        custom_count = 0
        stack = [root_id]
        seen = set()
        while stack:
            cur_id = stack.pop()
            if cur_id in seen:
                continue
            seen.add(cur_id)
            visited.append(cur_id)
            meta = mod_meta.get(cur_id)
            if meta and meta["dev_mode_module_id"] is None:
                custom_count += 1
            stack.extend(children_by_parent.get(cur_id, []))
        subtree_ids_by_proj[proj_id] = visited
        custom_count_by_proj[proj_id] = custom_count
        all_affected_mod_ids.extend(visited)

    req_count_by_proj = dict(
        CustomerRequirement.objects.filter(
            module_id__in=all_affected_mod_ids,
            project__deleted_at__isnull=True,
        )
        .values("project_id")
        .annotate(n=Count("id"))
        .values_list("project_id", "n")
    )

    affected_projects = []
    for proj_id in proj_ids:
        req_count = int(req_count_by_proj.get(proj_id, 0))
        custom_mod_count = int(custom_count_by_proj.get(proj_id, 0))
        if req_count > 0 or custom_mod_count > 0:
            affected_projects.append(
                {
                    "id": str(proj_id),
                    "name": proj_name_by_id.get(proj_id) or "",
                    "requirement_count": req_count,
                    "custom_module_count": custom_mod_count,
                }
            )
    affected_projects.sort(key=lambda item: (-item["requirement_count"], -item["custom_module_count"], item["name"]))

    return {
        "template_child_count": template_child_count,
        "synced_project_count": len(proj_roots),
        "affected_project_count": len(affected_projects),
        "affected_requirement_count": sum(item["requirement_count"] for item in affected_projects),
        "custom_child_module_count": sum(item["custom_module_count"] for item in affected_projects),
        "projects": affected_projects[:10],
    }


def delete_dev_mode_module_and_sync(dev_mode_module):
    """删除研发模式客户需求模块，并同步硬删所有项目的对应受控子树；已挂客户需求自动置回「未归类」。"""
    with transaction.atomic():
        lock_dev_mode(dev_mode_module.dev_mode_id)
        tpl_subtree_ids = _expand_template_subtree_ids(dev_mode_module.id)
        bound_rows = list(
            CustomerRequirementModule.all_objects.filter(dev_mode_module_id__in=tpl_subtree_ids).values(
                "id", "project_id"
            )
        )
        if bound_rows:
            proj_ids = list({row["project_id"] for row in bound_rows})
            seed_ids = [row["id"] for row in bound_rows]
            all_proj_mods = list(
                CustomerRequirementModule.all_objects.filter(project_id__in=proj_ids).values("id", "parent_id")
            )
            children_by_parent = defaultdict(list)
            for mod in all_proj_mods:
                if mod["parent_id"]:
                    children_by_parent[mod["parent_id"]].append(mod["id"])

            all_to_delete_ids = set()
            stack = list(seed_ids)
            while stack:
                cur_id = stack.pop()
                if cur_id in all_to_delete_ids:
                    continue
                all_to_delete_ids.add(cur_id)
                stack.extend(children_by_parent.get(cur_id, []))

            if all_to_delete_ids:
                CustomerRequirement.all_objects.filter(module_id__in=all_to_delete_ids).update(module=None)
                CustomerRequirementModule.all_objects.filter(id__in=all_to_delete_ids).delete()

        dev_mode_module.delete(soft=False)
