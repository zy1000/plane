"""产品需求「从其他产品导入/复制」核心领域逻辑。

将来源产品（或产品集，含来源产品引用的产品集需求）中选中的需求整条克隆为目标产品的
独立草稿需求：
- 保留：需求类型、标题、描述、自定义字段（含子表单与取值规则/动态取值，按当前有效字段集
  裁剪历史废弃 key，不拦截必填留空）、优先级、需求级附件引用，以及同批勾选内的父子层级；
- 重置：重新分配目标产品 sequence_id（不写 origin_* / source_library_*）、交付状态重置为
  not_started、审批态为 draft、清空开始/结束日期，不带外部关联（项目/迭代/发布/工作项/
  客户需求/测试用例）；
- 负责人：支持 none（默认置空）/ preserve（保留仍为活跃工作区成员的原负责人）/ specify（统一指派）；
- 目录落位：
  - auto（按原目录同名对位）：按源需求实际归属产品解析模块路径；若目标产品第一层受产品模板
    锁定且首段不在目标一级模块中，则安全落入未归类；否则逐级复用或自动新建子目录；
  - manual（放入指定模块）：平铺落入 target_module_id（None 表示未归类），不建子目录。
"""

from copy import deepcopy

from plane.db.models import Product, Requirement, RequirementItemStatus, RequirementModule
from plane.utils.product_category import locked_root_names
from plane.utils.requirement import (
    BUILTIN_PARENT_COLUMN,
    builtin_values_from_row,
    field_specs_for_requirement_types,
    get_requirement_eligible_user_ids,
    prune_requirement_data_to_fields,
    remap_imported_parents,
    save_baseline_requirement_batch,
)
from plane.utils.requirement_module import (
    make_module_path_ensurer,
    module_path_index,
)
from plane.utils.requirement_scope import has_references, product_rows_queryset


class RequirementCopyError(Exception):
    def __init__(self, message: str, *, code: str, status_code: int = 400):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code


def _load_source_rows_for_product(source_product: Product, requirement_ids: list):
    queryset = (
        product_rows_queryset(source_product)
        if has_references(source_product)
        else Requirement.objects.filter(product_id=source_product.id)
    )
    rows = list(
        queryset.filter(id__in=requirement_ids).order_by("sort_order", "created_at", "id")
    )
    found_ids = {row.id for row in rows}
    missing = [req_id for req_id in requirement_ids if req_id not in found_ids]
    if missing:
        raise RequirementCopyError(
            "部分来源需求不存在或已被删除。",
            code="REQUIREMENT_COPY_ITEMS_NOT_FOUND",
            status_code=404,
        )
    return rows


def copy_requirements_from_products(
    *,
    scope,
    target_product: Product,
    source_batches: list,
    placement_mode: str = "auto",
    target_module_id=None,
    assignee_mode: str = "none",
    assignee_id=None,
    actor=None,
):
    """在已持有目标产品写锁的事务内，将多来源产品选中的需求批量复制到目标产品。"""
    staged_pairs = []
    for source_product, req_ids in source_batches:
        rows = _load_source_rows_for_product(source_product, req_ids)
        for row in rows:
            staged_pairs.append((source_product, row))

    if not staged_pairs:
        raise RequirementCopyError(
            "请至少选择一条要导入的需求。",
            code="REQUIREMENT_COPY_EMPTY",
            status_code=400,
        )

    # 1) 校验与解析负责人策略
    resolved_fixed_assignee = None
    eligible_preserved_assignees = set()
    if assignee_mode == "specify":
        eligible = get_requirement_eligible_user_ids(
            workspace_id=target_product.workspace_id,
            user_ids=[assignee_id],
        )
        if assignee_id not in eligible:
            raise RequirementCopyError(
                "所选负责人不是当前工作区的活跃成员。",
                code="REQUIREMENT_COPY_ASSIGNEE_INVALID",
                status_code=400,
            )
        resolved_fixed_assignee = assignee_id
    elif assignee_mode == "preserve":
        candidate_assignees = {
            row.assignee_id for _, row in staged_pairs if row.assignee_id is not None
        }
        if candidate_assignees:
            eligible_preserved_assignees = get_requirement_eligible_user_ids(
                workspace_id=target_product.workspace_id,
                user_ids=candidate_assignees,
            )

    # 2) 准备模块落位策略
    if placement_mode == "manual":
        if target_module_id is not None and not RequirementModule.objects.filter(
            id=target_module_id, product_id=target_product.id
        ).exists():
            raise RequirementCopyError(
                "目标模块不存在。",
                code="REQUIREMENT_COPY_TARGET_MODULE_NOT_FOUND",
                status_code=400,
            )
        root_names = None
        ensure_path = None
        path_index_by_product = {}
    else:
        root_names = locked_root_names(target_product)
        ensure_path = make_module_path_ensurer(
            scope_filter={"product_id": target_product.id},
            workspace_id=target_product.workspace_id,
            actor=actor,
        )
        path_index_by_product = {}

    # 3) 按需求类型一次拉齐有效字段规格，用于清理历史已删字段的残留 key
    type_ids = sorted(
        {row.requirement_type_id for _, row in staged_pairs if row.requirement_type_id}
    )
    _, specs_by_type = field_specs_for_requirement_types(type_ids)

    creates = []
    parent_by_client_id = {}
    for source_product, row in staged_pairs:
        # 复合 client_id：避免跨产品同时勾选某条被引用行及其在产品集原行时父子映射撞键
        client_id = f"{source_product.id}:{row.id}"
        builtin = builtin_values_from_row(row)
        source_parent_id = builtin[BUILTIN_PARENT_COLUMN]
        parent_by_client_id[client_id] = (
            f"{source_product.id}:{source_parent_id}" if source_parent_id else None
        )
        builtin[BUILTIN_PARENT_COLUMN] = None
        builtin["status"] = RequirementItemStatus.NOT_STARTED
        builtin["start_date"] = None
        builtin["target_date"] = None
        if assignee_mode == "specify":
            builtin["assignee_id"] = resolved_fixed_assignee
        elif assignee_mode == "preserve":
            builtin["assignee_id"] = (
                row.assignee_id
                if row.assignee_id in eligible_preserved_assignees
                else None
            )
        else:
            builtin["assignee_id"] = None

        if placement_mode == "manual":
            resolved_module_id = target_module_id
        else:
            resolved_module_id = None
            if row.module_id and row.product_id:
                # 使用 row.product_id 而非 source_product.id，兼容来源产品中引用自产品集的需求
                if row.product_id not in path_index_by_product:
                    path_by_id, _ = module_path_index({"product_id": row.product_id})
                    path_index_by_product[row.product_id] = path_by_id
                src_path = path_index_by_product[row.product_id].get(str(row.module_id))
                if src_path and (root_names is None or src_path[0] in root_names):
                    ensured = ensure_path(src_path)
                    resolved_module_id = ensured.id if ensured else None

        type_specs = specs_by_type.get(str(row.requirement_type_id), [])
        raw_data = deepcopy(row.data or {})
        cleaned_data = (
            prune_requirement_data_to_fields(raw_data, type_specs)
            if type_specs
            else raw_data
        )

        creates.append(
            {
                "client_id": client_id,
                "data": cleaned_data,
                "builtin": builtin,
                "attachments": deepcopy(row.attachments or []),
                "requirement_type_id": row.requirement_type_id,
                "module_id": resolved_module_id,
            }
        )

    created_rows, _, _ = save_baseline_requirement_batch(
        scope=scope,
        creates=creates,
        updates=[],
        deletes=[],
        actor=actor,
    )
    remap_imported_parents(
        model=Requirement,
        created_rows=created_rows,
        parent_by_client_id=parent_by_client_id,
    )
    return [row for _, row in created_rows]
