"""标准库模块（RequirementLibraryModule）与标准库顺序的领域工具。

模块树口径照用例库模块（utils.case_repository_module）：树一次 GET 带回全部节点、子树累加计数、
「全部」总数与「未归类」数。标准库顺序是工作区内一套 sort_order，「调整顺序」整组重编号。
"""

from collections import defaultdict

from django.db import transaction
from django.db.models import Count, Q

from plane.db.models import RequirementLibrary, RequirementLibraryModule

#: 重编号步长，与 sort_order 默认值一致
SORT_ORDER_STEP = 65535


def expand_library_module_subtree_ids(module_id):
    """把模块 id 展开为含全部后代的 id 列表（BFS），与树计数口径一致。"""
    expanded = {str(module_id)}
    frontier = [str(module_id)]
    while frontier:
        children = RequirementLibraryModule.objects.filter(parent_id__in=frontier).values_list("id", flat=True)
        new_children = [str(c) for c in children if str(c) not in expanded]
        if not new_children:
            break
        expanded.update(new_children)
        frontier = new_children
    return list(expanded)


def build_library_module_tree_payload(workspace_id):
    """工作区的标准库模块树：节点带子树累加计数 + 「全部」总数 + 「未归类」数。"""
    modules = list(
        RequirementLibraryModule.objects.filter(workspace_id=workspace_id)
        .annotate(direct_count=Count("libraries", filter=Q(libraries__deleted_at__isnull=True)))
        .order_by("sort_order", "created_at", "id")
    )

    children_map = defaultdict(list)
    for module in modules:
        if module.parent_id:
            children_map[module.parent_id].append(module)

    memo = {}

    def subtree_count(module):
        if module.id in memo:
            return memo[module.id]
        total = int(module.direct_count or 0)
        for child in children_map.get(module.id, []):
            total += subtree_count(child)
        memo[module.id] = total
        return total

    def node_payload(module):
        return {
            "id": str(module.id),
            "name": module.name,
            "parent": str(module.parent_id) if module.parent_id else None,
            "sort_order": module.sort_order,
            "count": subtree_count(module),
            "children": [node_payload(child) for child in children_map.get(module.id, [])],
        }

    libraries = RequirementLibrary.objects.filter(workspace_id=workspace_id)
    return {
        "modules": [node_payload(module) for module in modules if module.parent_id is None],
        "total": libraries.count(),
        "unassigned": libraries.filter(module_id__isnull=True).count(),
    }


def next_library_sort_order(workspace_id):
    """新建标准库排到最后。"""
    last = (
        RequirementLibrary.objects.filter(workspace_id=workspace_id)
        .order_by("-sort_order")
        .values_list("sort_order", flat=True)
        .first()
    )
    return (last or 0) + SORT_ORDER_STEP


def reorder_libraries(workspace_id, library_ids):
    """按 library_ids 的顺序重排这些库，其余库位置不动，然后整个工作区重编号。

    library_ids 可以是全部库（「全部」下排序），也可以是某个模块下的子集：子集在全量顺序里
    占的那几个位置不变，只是这几个位置上的库换成新顺序。返回 False 表示有 id 不属于本工作区或重复。
    """
    ordered = list(
        RequirementLibrary.objects.filter(workspace_id=workspace_id).order_by("sort_order", "created_at", "id")
    )
    by_id = {str(library.id): library for library in ordered}
    requested = [str(library_id) for library_id in library_ids]
    if len(set(requested)) != len(requested) or any(library_id not in by_id for library_id in requested):
        return False

    requested_set = set(requested)
    slots = [index for index, library in enumerate(ordered) if str(library.id) in requested_set]
    for slot, library_id in zip(slots, requested):
        ordered[slot] = by_id[library_id]

    for index, library in enumerate(ordered):
        library.sort_order = (index + 1) * SORT_ORDER_STEP
    with transaction.atomic():
        RequirementLibrary.objects.bulk_update(ordered, ["sort_order"])
    return True
