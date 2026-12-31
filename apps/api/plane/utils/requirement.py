from copy import deepcopy
from dataclasses import dataclass
from typing import Any, NamedTuple, Optional
from uuid import uuid4

from django.db.models import Max, Q
from django.utils import timezone
from django.utils.html import strip_tags

from plane.db.models import (
    CustomerRequirementDevRequirement,
    Product,
    ProjectMember,
    Requirement,
    RequirementChangeItem,
    RequirementChangeStatus,
    RequirementCycle,
    RequirementField,
    RequirementFieldType,
    RequirementIssue,
    RequirementItemStatus,
    RequirementLibrary,
    RequirementModule,
    RequirementPriority,
    RequirementProductScope,
    RequirementProject,
    RequirementRelease,
    RequirementTestCase,
    RequirementType,
    User,
    Workspace,
    WorkspaceMember,
)


SORT_ORDER_STEP = 1000

PARSED_ATTACHMENT_COLUMN_SPECS = (
    ("file_name", "文件名", True),
    ("file_description", "文件描述", True),
    ("file_type", "文件类型", True),
    ("file_size", "文件大小", True),
    ("uploader", "上传人", True),
    ("uploaded_at", "上传时间", False),
)
PARSED_ATTACHMENT_COLUMN_KEYS = tuple(key for key, _, _ in PARSED_ATTACHMENT_COLUMN_SPECS)
_PARSED_ATTACHMENT_DEFAULT_LABELS = {
    key: label for key, label, _ in PARSED_ATTACHMENT_COLUMN_SPECS
}


def normalize_parsed_attachment_columns(raw_columns):
    """校验并归一化解析附件子字段的 config.columns（固定 6 项，file_name 恒为 visible=True）。"""
    by_key = {}
    if isinstance(raw_columns, list):
        for entry in raw_columns:
            if isinstance(entry, dict) and entry.get("key") in _PARSED_ATTACHMENT_DEFAULT_LABELS:
                key = entry["key"]
                if key not in by_key:
                    by_key[key] = entry

    normalized = []
    for index, (key, default_label, default_visible) in enumerate(PARSED_ATTACHMENT_COLUMN_SPECS):
        entry = by_key.get(key)
        if entry is not None:
            visible = True if key == "file_name" else bool(entry.get("visible", default_visible))
            raw_label = str(entry.get("label") or "").strip()[:255]
            raw_order = entry.get("sort_order")
            try:
                order_val = int(round(float(raw_order))) if raw_order is not None else 0
            except (TypeError, ValueError):
                order_val = 0
            sort_order = order_val if order_val > 0 else (index + 1) * SORT_ORDER_STEP
        else:
            visible = default_visible
            raw_label = ""
            sort_order = (1000 + index + 1) * SORT_ORDER_STEP

        col = {
            "key": key,
            "visible": visible,
            "sort_order": sort_order,
        }
        if raw_label and raw_label != default_label:
            col["label"] = raw_label
        normalized.append(col)

    normalized.sort(
        key=lambda item: (item["sort_order"], PARSED_ATTACHMENT_COLUMN_KEYS.index(item["key"]))
    )
    return normalized


def assign_form_children_sort_orders(children_payloads):
    """为可重复表单的子字段计算与解析附件列互补的 sort_order（就地规范化 parsed_attachment.config.columns）。

    - 不含启用中的 parsed_attachment 时：按数组下标赋 (index + 1) * SORT_ORDER_STEP（与历史行为完全一致）；
    - 含启用中的 parsed_attachment 时：6 个解析列与其余启用子字段共享 0..(6 + N - 1) 槽位空间，
      读侧将 config.columns 与其余子字段按 sort_order 归并即可无损还原任意混排列序，零 UUID 耦合。
    """
    children = list(children_payloads or [])
    if not children:
        return []

    parsed_idx = next(
        (
            idx
            for idx, item in enumerate(children)
            if item.get("field_type") == RequirementFieldType.PARSED_ATTACHMENT
            and item.get("is_active", True)
        ),
        None,
    )
    if parsed_idx is None:
        return [(idx + 1) * SORT_ORDER_STEP for idx in range(len(children))]

    parsed_payload = children[parsed_idx]
    other_active_indices = [
        idx
        for idx, item in enumerate(children)
        if idx != parsed_idx and item.get("is_active", True)
    ]
    inactive_indices = [
        idx for idx, item in enumerate(children) if not item.get("is_active", True)
    ]

    raw_config = dict(parsed_payload.get("config") or {})
    cols = normalize_parsed_attachment_columns(raw_config.get("columns"))
    total_slots = len(PARSED_ATTACHMENT_COLUMN_SPECS) + len(other_active_indices)

    taken_slots = set()
    for col in cols:
        desired = int(round(col["sort_order"] / SORT_ORDER_STEP)) - 1
        slot = max(0, min(total_slots - 1, desired))
        if slot in taken_slots:
            # 向后找最近空闲槽位，找不到再从头找
            free_after = next((s for s in range(slot + 1, total_slots) if s not in taken_slots), None)
            slot = (
                free_after
                if free_after is not None
                else next(s for s in range(total_slots) if s not in taken_slots)
            )
        taken_slots.add(slot)
        col["sort_order"] = (slot + 1) * SORT_ORDER_STEP

    cols.sort(
        key=lambda item: (item["sort_order"], PARSED_ATTACHMENT_COLUMN_KEYS.index(item["key"]))
    )
    raw_config["columns"] = cols
    parsed_payload["config"] = raw_config

    free_slots = [s for s in range(total_slots) if s not in taken_slots]
    sort_orders = [0] * len(children)

    file_name_order = next(
        (col["sort_order"] for col in cols if col["key"] == "file_name"),
        SORT_ORDER_STEP,
    )
    sort_orders[parsed_idx] = file_name_order

    for pos_idx, child_idx in enumerate(other_active_indices):
        sort_orders[child_idx] = (free_slots[pos_idx] + 1) * SORT_ORDER_STEP

    for bin_offset, child_idx in enumerate(inactive_indices):
        sort_orders[child_idx] = (total_slots + bin_offset + 1) * SORT_ORDER_STEP

    return sort_orders

# 八个内置字段。它们不是 RequirementField，而是条目表上的真实列 —— 要排序、筛选、
# 建索引，负责人与父项还要靠外键防悬挂，塞进 data 会让这些能力全部退化成 JSONB 取值。
#
# 这里的名字直接是模型属性名（外键用 *_id），因此这份 dict 可以原样当模型 kwargs，
# 也可以原样作为接口里的平铺键。data 从此只装自定义字段。
#
# sequence_id / source_* 不属于这里，别顺手加进来。它们是服务端分配的只读列，
# 而这份 dict 同时是 CONTENT_BUILTIN_COLUMNS 的来源（加进来 → 每次提交评审都显示
# 「编号变了」）、是请求体的平铺键（加进来 → 客户端能自选编号）、也是
# ROLLBACK_RESTORED_COLUMNS 的上游（加进来 → 回滚会把旧编号写回活行）。
# 编号只出现在两个地方：模型字段定义，和 requirement_row_snapshot 的快照顶层。
# code（库条目手填编号）同样不进这里：它是库作用域专属的顶层字段，进 builtin
# 会让产品路径也能写编号。写入口见各 serializer 的 code 字段与两个工厂。
BUILTIN_COLUMN_DEFAULTS = {
    "title": "",
    "description_html": None,
    "status": RequirementItemStatus.NOT_STARTED.value,
    "priority": RequirementPriority.NONE.value,
    "assignee_id": None,
    "start_date": None,
    "target_date": None,
    "parent_id": None,
}

BUILTIN_COLUMNS = tuple(BUILTIN_COLUMN_DEFAULTS)

# 不算「内容」的内置列：不进内容判定（requirement_content_values）、不进变更单 diff、
# 不被回滚倒推。改它们不会把已通过的行推进「已改动·待提交」。
#
# status 是**交付状态轴**（这条需求做到哪了），不是被批准的内容。把它算进内容 diff 会
# 让「标一次已发布」把行推进「已改动·待提交」，还要审批人为研发进度签字。
# 优先级 / 负责人 / 开始结束日期是**排期属性**（谁做、什么时候做、先做哪个），评审看的是
# 需求本身写得对不对，为调一次排期走一轮评审只是噪音（2026-10-20 产品决策）。
#
# 与下面的 LIBRARY_HIDDEN_BUILTIN_COLUMNS 是两个独立常量，含义不同：那个说的是「模板里
# 不该有」，这个说的是「不算内容」。合并会让以后调整任一侧都出错。
NON_CONTENT_BUILTIN_COLUMNS = (
    "status",
    "priority",
    "assignee_id",
    "start_date",
    "target_date",
)

CONTENT_BUILTIN_COLUMNS = tuple(
    column for column in BUILTIN_COLUMNS if column not in NON_CONTENT_BUILTIN_COLUMNS
)

# 内容写路径（partial_update / save_requirement_row_batch / Excel 更新）写的内置列。
# 「不算内容」不等于「不由内容路径写」：排期属性仍在网格 / 详情里随内容一起编辑，
# 只有 status 例外 —— 它只由 utils/requirement_project 的状态 util 写，写集合里带上它
# 会让序列化器阶段无锁读到的旧值盖掉并发的状态改动。
ROW_WRITABLE_BUILTIN_COLUMNS = tuple(
    column for column in BUILTIN_COLUMNS if column != "status"
)

# 父项在批量拷贝（导入、物化）时需要重映射，单独拎出来
BUILTIN_PARENT_COLUMN = "parent_id"

# 标准库缺省不展示、导入也不带过去的四列 —— **这只是布局为空时的缺省**，真正的
# hidden 集合按需求类型的 builtin_field_layout 解析（见 library_hidden_builtin_columns），
# 除 status 外的三列可以在需求类型配置页勾回「纳入标准库」。
#
# 标准库是模板：模板不可能知道某个产品里谁负责、什么时候做，「已实现」这种状态放在
# 模板上更是自相矛盾。真正的麻烦在导入 —— 一旦库条目上留了负责人或截止日期，每一个
# 从这个库导入的产品需求都会带着它落地，然后要人工一条条清掉。
LIBRARY_HIDDEN_BUILTIN_COLUMNS = ("status", "assignee_id", "start_date", "target_date")

# 无论布局怎么配都不纳入标准库的内置列：库条目的状态恒为 not_started（模板没有交付
# 状态，req_library_item_never_approved 之外库作用域也不开状态写入口），配置页对它的
# 勾选框恒置灰。
LIBRARY_LOCKED_HIDDEN_BUILTIN_COLUMNS = ("status",)

# 参与排序的内置列：title 恒定排最前（网格左固定列），不入 builtin_field_layout；
# code（编号）不是内置列（见 BUILTIN_COLUMN_DEFAULTS 头注），同样只在配置页锁定展示。
ORDERABLE_BUILTIN_COLUMNS = tuple(
    column for column in BUILTIN_COLUMNS if column != "title"
)

TITLE_MAX_LENGTH = 255

#: 成对使用的两种字段类型：取值规则（每条需求各填一段表达式）与动态取值（按同级规则填）。
#: 解析与校验在 utils/requirement_rule.py。
RULE_FIELD_TYPES = (RequirementFieldType.RULE, RequirementFieldType.RULE_VALUE)


def field_attr(field, name, default=None):
    """统一读取字段属性，兼容三种来源。

    字段可能来自 DB 行（RequirementField / RequirementFieldSpec）或来自草稿
    快照与请求载荷里的 dict，调用方不应该关心具体是哪一种。
    """
    if isinstance(field, dict):
        return field.get(name, default)
    return getattr(field, name, default)


@dataclass(frozen=True)
class RequirementFieldSpec:
    """字段定义的统一形状，桥接「需求类型表的 DB 行」与「版本快照里的 JSON 树」。

    id / parent_field_id 一律是字符串，让明细 data 里以字段 ID 为 key 的结构在
    两条路径上走同一套索引逻辑。requirement_type_id 让扁平并集能重新分组回各自的
    需求类型。
    """

    id: str
    parent_field_id: Optional[str]
    name: str
    field_type: str
    is_required: bool
    is_active: bool
    sort_order: float
    config: dict
    default_value: Any = None
    show_in_library: bool = True
    requirement_type_id: Optional[str] = None


def field_specs_from_models(fields):
    return [
        RequirementFieldSpec(
            id=str(field.id),
            parent_field_id=(
                str(field.parent_field_id) if field.parent_field_id else None
            ),
            name=field.name,
            field_type=field.field_type,
            is_required=field.is_required,
            is_active=field.is_active,
            sort_order=field.sort_order,
            config=deepcopy(field.config) or {},
            default_value=deepcopy(field.default_value),
            show_in_library=field.show_in_library,
            requirement_type_id=str(field.requirement_type_id),
        )
        for field in fields
    ]


def field_specs_from_tree(tree, *, parent_id=None, requirement_type_id=None):
    """把字段树形状的嵌套结构摊平成 spec 列表。"""
    specs = []
    for index, node in enumerate(tree or []):
        node_id = str(node.get("id") or uuid4())
        node_type_id = node.get("requirement_type_id") or requirement_type_id
        specs.append(
            RequirementFieldSpec(
                id=node_id,
                parent_field_id=parent_id,
                name=node.get("name") or "",
                field_type=node.get("field_type") or RequirementFieldType.TEXT,
                is_required=bool(node.get("is_required", False)),
                is_active=bool(node.get("is_active", True)),
                sort_order=node.get("sort_order", (index + 1) * SORT_ORDER_STEP),
                config=deepcopy(node.get("config") or {}),
                default_value=deepcopy(node.get("default_value")),
                show_in_library=bool(node.get("show_in_library", True)),
                requirement_type_id=str(node_type_id) if node_type_id else None,
            )
        )
        if node.get("children"):
            specs.extend(
                field_specs_from_tree(
                    node["children"],
                    parent_id=node_id,
                    requirement_type_id=node_type_id,
                )
            )
    return specs


def field_tree_from_specs(specs):
    """specs -> 嵌套树，与字段树接口输出同构。

    保持传入顺序，不重新排序 —— 调用方（DB 查询或快照树遍历）已经是有序的。
    """
    children_by_parent = {}
    roots = []
    for spec in specs:
        payload = {
            "id": spec.id,
            "name": spec.name,
            "field_type": spec.field_type,
            "is_required": spec.is_required,
            "is_active": spec.is_active,
            "sort_order": spec.sort_order,
            "config": deepcopy(spec.config),
            "default_value": deepcopy(spec.default_value),
            "show_in_library": spec.show_in_library,
            "requirement_type_id": spec.requirement_type_id,
            "children": [],
        }
        if spec.parent_field_id:
            children_by_parent.setdefault(spec.parent_field_id, []).append(payload)
        else:
            roots.append(payload)

    for payload in roots:
        payload["children"] = children_by_parent.get(payload["id"], [])
    return roots


# --- 内置字段（条目表上的列） --------------------------------------------
#
# 接口契约里内置字段是行上的平铺键，与 data 平级；data 只装自定义字段。


def builtin_values_from_row(row):
    """行 -> 内置列 dict，可直接当模型 kwargs（拷贝行时用）。"""
    return {column: field_attr(row, column) for column in BUILTIN_COLUMNS}


def serialize_builtin_values(row):
    """行 -> JSON 安全的内置列 dict（快照、diff 用）。

    UUID 与 date 直接塞进 JSONField 会在写入时炸，且两侧类型不一致会让 diff
    把「没变」判成「变了」，所以统一在这里落成字符串。
    """
    values = {}
    for column, value in builtin_values_from_row(row).items():
        if value is None:
            values[column] = None
        elif column in ("start_date", "target_date"):
            values[column] = value.isoformat() if hasattr(value, "isoformat") else value
        elif column in ("assignee_id", "parent_id"):
            values[column] = str(value)
        else:
            values[column] = value
    return values


def requirement_content_values(row):
    """行 -> 参与「内容变了没有」判定的值。与提交评审时的内容 diff 用同一套列。

    整份 data 原样比对，**包括子表单的行顺序** —— 顺序是用户能拖着排的数据，改了就该
    判成内容变化。提交评审那侧的 diff（_root_field_changed）用的是同一口径。

    值为 None 的键按「没有这个键」算，与提交那侧（_row_compare_values 按 .get 取值）一致：
    需求通过后类型又加了字段，下一次保存会由 validate_requirement_data 补上 `新字段: None`。
    不剔掉的话只改个优先级也会被判成内容变化，而提交时 diff 又是空的 → REQUIREMENT_NO_CHANGES。
    """
    values = serialize_builtin_values(row)
    extra_sig = None
    if getattr(row, "project_id", None):
        from plane.utils.customer_requirement_workbench import (
            customer_requirement_content_signature,
        )

        extra_sig = customer_requirement_content_signature(row)
    return (
        tuple(values[column] for column in CONTENT_BUILTIN_COLUMNS),
        deepcopy({key: value for key, value in (row.data or {}).items() if value is not None}),
        # 需求级附件算内容但不是内置列，显式带上（见模型字段注释）
        deepcopy(row.attachments or []),
        extra_sig,
    )


def resync_approved_row_version(row, *, before, was_approved):
    """本次写入没动内容，就把行判回「已通过」。

    `approval_state` 的 modified 判定是 `version != approved_row_version`，而 version 是
    乐观锁，**任何**一次保存都会 +1 —— 包括一次什么都没改的保存。不处理的话行会挂在
    「已改动·待提交」上，点提交又被 REQUIREMENT_NO_CHANGES 打回，是个死胡同。

    `was_approved` 必须在 version 自增**之前**、在已上锁的那个实例上算出来。少了它就是
    审批绕过：「先改标题（→modified）、再做一次空保存」会把未审的标题判成已通过，而
    can_submit_review 对 approved 的行返回 False，那份内容再也提交不上去。
    """
    if not was_approved:
        return False
    if requirement_content_values(row) != before:
        return False
    row.approved_row_version = row.version
    return True


def row_was_approved(row):
    """写入前这一行是不是「内容与已批准版本一致」。配合 resync_approved_row_version 用。"""
    return (
        row.approved_version is not None
        and row.version == row.approved_row_version
    )


def builtin_values_from_payload(payload):
    """请求/快照 dict -> 补齐缺省值的完整内置列 dict。

    一定返回全部八列，调用方可以直接展开成模型 kwargs，不用逐列判断有没有传。
    """
    payload = payload or {}
    return {
        column: payload.get(column, default)
        for column, default in BUILTIN_COLUMN_DEFAULTS.items()
    }


def _choice_options(choices):
    return [{"id": value, "label": label} for value, label in choices]


def builtin_filter_specs():
    """把内置列包装成字段形状，喂给搜索与筛选。

    id 用列名而不是 UUID：自定义字段的 key 一定是 UUID，两者不可能撞上，于是
    筛选条件可以用同一个 field_id 维度同时表达内置列与自定义字段。
    """
    common = {"parent_field_id": None, "is_required": False, "is_active": True}
    return [
        {"id": "title", "name": "标题", "field_type": RequirementFieldType.TEXT, "config": {}, **common},
        {
            "id": "description_html",
            "name": "描述",
            "field_type": RequirementFieldType.RICH_TEXT,
            "config": {},
            **common,
        },
        {
            "id": "status",
            "name": "状态",
            "field_type": RequirementFieldType.SELECT,
            "config": {"options": _choice_options(RequirementItemStatus.choices)},
            **common,
        },
        {
            "id": "priority",
            "name": "优先级",
            "field_type": RequirementFieldType.SELECT,
            "config": {"options": _choice_options(RequirementPriority.choices)},
            **common,
        },
        {
            "id": "assignee_id",
            "name": "负责人",
            "field_type": RequirementFieldType.MEMBER,
            "config": {},
            **common,
        },
        {"id": "start_date", "name": "开始日期", "field_type": RequirementFieldType.TEXT, "config": {}, **common},
        {"id": "target_date", "name": "截止日期", "field_type": RequirementFieldType.TEXT, "config": {}, **common},
        {"id": "parent_id", "name": "父项", "field_type": RequirementFieldType.TEXT, "config": {}, **common},
    ]


def _default_builtin_layout_entry(canonical_index, column):
    """空布局的缺省项。sort_order 取 (i+1)*STEP/8（125…875），恒小于第一个自定义
    字段的 (0+1)*STEP=1000 —— 缺省顺序就是现状「内置在前、自定义在后」，不需要特判。"""
    return {
        "key": column,
        "show_in_library": column not in LIBRARY_HIDDEN_BUILTIN_COLUMNS,
        "sort_order": (canonical_index + 1) * SORT_ORDER_STEP / 8,
    }


def resolve_builtin_field_layout(source):
    """需求类型的内置字段布局 -> 归一化的有序 [{key, show_in_library, sort_order}]。

    这是布局的**唯一解析点**：四个配置读出口、库 hidden 集合、Excel 列序都从这里
    拿，多一个执行点就多一处将来会和它对不上的地方（build_sheet_specs 同款理由）。

    source 可以是 RequirementType，也可以是布局 JSON 本身。归一化规则：
    - 恒返回 ORDERABLE_BUILTIN_COLUMNS 全部 7 项：未知 key 丢弃、缺失 key 按缺省补齐
    - LIBRARY_LOCKED_HIDDEN_BUILTIN_COLUMNS（status）的 show_in_library 强制 False
    - 按 sort_order 升序；与自定义字段归并时 sort_order 相等**内置在前**（旧客户端
      不带布局保存后自定义会被重写成 (index+1)*STEP，可能与内置撞值）

    布局不冻结、不进 schema revision：与 logo_props 同规则，历史版本按当前布局渲染。
    """
    if isinstance(source, RequirementType):
        source = source.builtin_field_layout
    stored = {}
    for entry in source or []:
        if not isinstance(entry, dict):
            continue
        key = entry.get("key")
        if key in ORDERABLE_BUILTIN_COLUMNS and key not in stored:
            stored[key] = entry
    resolved = []
    for index, column in enumerate(ORDERABLE_BUILTIN_COLUMNS):
        default = _default_builtin_layout_entry(index, column)
        entry = stored.get(column)
        if entry is not None:
            try:
                default["sort_order"] = float(entry.get("sort_order"))
            except (TypeError, ValueError):
                pass
            default["show_in_library"] = bool(
                entry.get("show_in_library", default["show_in_library"])
            )
        if column in LIBRARY_LOCKED_HIDDEN_BUILTIN_COLUMNS:
            default["show_in_library"] = False
        resolved.append(default)
    # 同 sort_order 时保持 canonical 序，排序稳定即可
    resolved.sort(key=lambda item: item["sort_order"])
    return resolved


def library_hidden_builtin_columns(requirement_type):
    """这个需求类型下，标准库不展示、写入拍回缺省、导入不带过去的内置列集合。"""
    return tuple(
        entry["key"]
        for entry in resolve_builtin_field_layout(requirement_type)
        if not entry["show_in_library"]
    )


class RequirementDataLossError(Exception):
    def __init__(self, affected_row_count):
        self.affected_row_count = affected_row_count
        super().__init__("Saving this field structure will remove existing requirement values.")


class RequirementBatchConflict(Exception):
    def __init__(self, conflicts):
        self.conflicts = conflicts
        super().__init__("One or more requirements changed before the batch was saved.")


def get_requirement_select_mode(field):
    config = field_attr(field, "config") or {}
    return "multiple" if config.get("selection_mode") == "multiple" else "single"


def get_requirement_select_options(field):
    config = field_attr(field, "config") or {}
    options = config.get("options") or []
    return options if isinstance(options, list) else []


def get_requirement_eligible_user_ids(
    *,
    workspace_id,
    user_ids,
    product_id=None,
    project_id=None,
):
    """Return users that can own or approve a requirement in its target scope."""
    candidate_ids = set(user_ids)
    if not candidate_ids:
        return set()

    workspace_member_ids = set(
        WorkspaceMember.objects.filter(
            workspace_id=workspace_id,
            member_id__in=candidate_ids,
            is_active=True,
            deleted_at__isnull=True,
        ).values_list("member_id", flat=True)
    )

    if product_id:
        # 产品没有成员：负责人 / 审批人取产品负责人、评审人、各活跃关联项目的成员，
        # 以及工作区 owner 与持对应编辑权限（产品看 workspace.product.edit，产品集看 workspace.product_set.edit）的人。
        from plane.app.permissions.keys import PermissionKey
        from plane.db.models import ProductProject, WorkspaceMemberRole, WorkspaceRole

        product = Product.objects.filter(id=product_id).only("owner_id", "is_set").first()
        linked_project_ids = ProductProject.objects.filter(
            product_id=product_id, deleted_at__isnull=True
        ).values_list("project_id", flat=True)
        eligible = set(
            ProjectMember.objects.filter(
                project_id__in=linked_project_ids,
                member_id__in=workspace_member_ids,
                is_active=True,
                deleted_at__isnull=True,
            ).values_list("member_id", flat=True)
        )
        if product is not None:
            if product.owner_id in workspace_member_ids:
                eligible.add(product.owner_id)
            eligible |= set(
                product.reviewers.filter(id__in=workspace_member_ids).values_list("id", flat=True)
            )
        workspace_owner_id = Workspace.objects.filter(id=workspace_id).values_list("owner_id", flat=True).first()
        if workspace_owner_id in candidate_ids:
            eligible.add(workspace_owner_id)
        edit_key = (
            PermissionKey.WORKSPACE_PRODUCT_SET_EDIT.value
            if product is not None and product.is_set
            else PermissionKey.WORKSPACE_PRODUCT_EDIT.value
        )
        editor_group_ids = [
            role.id
            for role in WorkspaceRole.objects.filter(workspace_id=workspace_id)
            if edit_key in (role.permissions or {}).get("permission_keys", [])
        ]
        eligible |= set(
            WorkspaceMemberRole.objects.filter(
                workspace_id=workspace_id,
                role_id__in=editor_group_ids,
                member__member_id__in=workspace_member_ids,
                member__is_active=True,
            ).values_list("member__member_id", flat=True)
        )
        # 经角色算在这些组里的人
        from plane.utils.group_job_roles import workspace_job_role_user_ids

        eligible |= workspace_job_role_user_ids(workspace_id, editor_group_ids) & set(workspace_member_ids)
        return eligible

    if project_id:
        from plane.app.permissions.keys import PermissionKey
        from plane.db.models import WorkspaceMemberRole, WorkspaceRole
        from plane.utils.group_job_roles import workspace_job_role_user_ids

        eligible = set(
            ProjectMember.objects.filter(
                project_id=project_id,
                member_id__in=workspace_member_ids,
                is_active=True,
                deleted_at__isnull=True,
            ).values_list("member_id", flat=True)
        )
        workspace_owner_id = (
            Workspace.objects.filter(id=workspace_id)
            .values_list("owner_id", flat=True)
            .first()
        )
        if workspace_owner_id in candidate_ids:
            eligible.add(workspace_owner_id)
        eligible |= set(
            User.objects.filter(
                id__in=workspace_member_ids, is_superuser=True
            ).values_list("id", flat=True)
        )
        # 通过工作区权限组被授予客户需求查看/编辑权限的非项目成员同样可作为审批人
        grant_keys = {
            PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW.value,
            PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_EDIT.value,
        }
        group_ids = [
            role.id
            for role in WorkspaceRole.objects.filter(workspace_id=workspace_id)
            if grant_keys & set((role.permissions or {}).get("permission_keys", []))
        ]
        if group_ids:
            eligible |= set(
                WorkspaceMemberRole.objects.filter(
                    workspace_id=workspace_id,
                    role_id__in=group_ids,
                    member__member_id__in=workspace_member_ids,
                    member__is_active=True,
                ).values_list("member__member_id", flat=True)
            )
            eligible |= (
                workspace_job_role_user_ids(workspace_id, group_ids)
                & set(workspace_member_ids)
            )
        return eligible

    return workspace_member_ids


def rows_affected_by_fields(requirement_type):
    """字段变更会波及的需求行 —— 现在就是引用这个类型的全部行。

    「已发布基线下的正式行不在内」那条豁免删掉了：字段结构变更现在立即生效，正式表里
    再没有任何东西是冻结的。历史版本靠 RequirementTypeSchemaRevision 保住渲染依据，
    不再靠让活行不动。

    因此 affected_row_count 现在也包含已通过审批的行，确认弹窗的文案要跟着改口径。
    """
    return Requirement.objects.filter(requirement_type=requirement_type)


def count_requirement_field_values(requirement_type):
    """每个字段（含子字段）在多少条需求行里有非空值 —— 字段回收站的提示用，只读。

    口径与 RequirementDataLossError 的 affected_requirement_count 一致：同一个
    rows_affected_by_fields 查询集，含标准库条目与已审批行。一次流式扫描 data 列；
    表单子字段的值在 data[parent_id][*]["values"][child_id] 里，同一条需求里任一
    子行非空就算这条需求有值。
    """
    specs = get_requirement_type_field_specs(requirement_type)
    counts = {spec.id: 0 for spec in specs}
    root_ids = [spec.id for spec in specs if spec.parent_field_id is None]
    children_by_parent = {}
    for spec in specs:
        if spec.parent_field_id is not None:
            children_by_parent.setdefault(spec.parent_field_id, []).append(spec.id)

    rows = rows_affected_by_fields(requirement_type).values_list("data", flat=True)
    for data in rows.iterator(chunk_size=1000):
        if not isinstance(data, dict):
            continue
        for root_id in root_ids:
            value = data.get(root_id)
            if _is_empty_requirement_value(value):
                continue
            counts[root_id] += 1
            child_ids = children_by_parent.get(root_id)
            if not child_ids or not isinstance(value, list):
                continue
            hit = set()
            for row in value:
                values = row.get("values") if isinstance(row, dict) else None
                if not isinstance(values, dict):
                    continue
                hit.update(
                    child_id
                    for child_id in child_ids
                    if not _is_empty_requirement_value(values.get(child_id))
                )
            for child_id in hit:
                counts[child_id] += 1
    return counts


def _field_specs_of(owner):
    return field_specs_from_models(
        owner.fields.select_related("parent_field").order_by(
            "sort_order", "created_at", "id"
        )
    )


def get_requirement_type_field_specs(requirement_type):
    """需求类型自己的字段定义 —— 字段只归需求类型所有。"""
    return _field_specs_of(requirement_type)


def serialize_requirement_type_field_tree(requirement_type):
    return field_tree_from_specs(get_requirement_type_field_specs(requirement_type))


def get_library_field_specs(library):
    """标准库的字段实时引用所选需求类型，不拷贝。

    只取 show_in_library 的字段 —— 关掉这个开关的字段是产品需求录入/导入时才填的
    东西，标准库不展示它，这里是这条规则的唯一执行点（网格表头与写入校验都走
    specs）。八个内置字段不受影响，标准库照样有。

    表单本身未纳入、但某个子字段纳入时，仍保留该表单作为容器，避免
    field_tree_from_specs 把子字段变成孤儿。
    """
    specs = get_requirement_type_field_specs(library.requirement_type)
    included_ids = {spec.id for spec in specs if spec.show_in_library}
    parent_ids = {
        spec.parent_field_id
        for spec in specs
        if spec.parent_field_id and spec.id in included_ids
    }
    return [
        spec
        for spec in specs
        if spec.id in included_ids or spec.id in parent_ids
    ]


def serialize_library_field_tree(library):
    return field_tree_from_specs(get_library_field_specs(library))


def get_referenced_requirement_type_ids(*, model, scope, queryset=None):
    """这批需求行引用到的需求类型 ID。

    queryset 给定时用它代替 model.objects.filter(**scope) —— 产品引用了产品集需求时，
    行的范围不是一个简单的 scope 过滤（见 utils/requirement_scope.product_rows_queryset）。

    排序取类型自身的 (sort_order, created_at, id)，而不是「行里首次出现的顺序」——
    后者会随着行的增删改序而变，让 snapshot["fields"] 无谓地重排，diff 里冒出一堆
    并不存在的字段变更。
    """
    requirement_type_ids = (
        (model.objects.filter(**scope) if queryset is None else queryset.order_by())
        .exclude(requirement_type_id=None)
        .values_list("requirement_type_id", flat=True)
        .distinct()
    )
    return list(
        RequirementType.objects.filter(id__in=list(requirement_type_ids))
        .order_by("sort_order", "created_at", "id")
        .values_list("id", flat=True)
    )


def field_specs_for_requirement_types(requirement_type_ids):
    """返回 (扁平并集, 按 requirement_type_id 分组)。

    并集给筛选/搜索/变更快照用 —— 字段 UUID 全局唯一，摊平不会撞 key；分组给逐行
    校验用 —— 每行只能用它自己那个需求类型的字段。
    """
    requirement_type_ids = list(requirement_type_ids)
    if not requirement_type_ids:
        return [], {}

    rows = (
        RequirementField.objects.filter(requirement_type_id__in=requirement_type_ids)
        .select_related("parent_field")
        .order_by("sort_order", "created_at", "id")
    )
    by_requirement_type = {}
    for spec in field_specs_from_models(rows):
        by_requirement_type.setdefault(spec.requirement_type_id, []).append(spec)

    # 保持调用方给定的需求类型顺序
    flat = []
    ordered_by_type = {}
    for requirement_type_id in requirement_type_ids:
        key = str(requirement_type_id)
        specs = by_requirement_type.get(key, [])
        ordered_by_type[key] = specs
        flat.extend(specs)
    return flat, ordered_by_type


def requirement_types_field_payload_from_specs(requirement_type_ids, specs_by_type):
    """产品需求配置接口里的 requirement_types[]：每个类型一份 id/name/图标/字段树。

    字段取调用方给的 specs 而不是自己去查库 —— 已发布的需求传进来的是版本里冻结
    的那份，自己查库会把冻结语义直接绕过去。图标不属于冻结内容，跟着类型走。
    """
    requirement_type_ids = [str(item) for item in requirement_type_ids]
    if not requirement_type_ids:
        return []

    identities = {
        str(key): (name, logo_props, builtin_field_layout)
        for key, name, logo_props, builtin_field_layout in RequirementType.objects.filter(
            id__in=requirement_type_ids
        ).values_list("id", "name", "logo_props", "builtin_field_layout")
    }
    payload = []
    for requirement_type_id in requirement_type_ids:
        specs = specs_by_type.get(requirement_type_id, [])
        name, logo_props, builtin_field_layout = identities.get(
            requirement_type_id, ("", {}, [])
        )
        payload.append(
            {
                "id": requirement_type_id,
                "name": name,
                "logo_props": logo_props or {},
                "fields": field_tree_from_specs(specs),
                # 布局与 logo_props 同类：不属于冻结内容，实时取自类型
                "builtin_fields": resolve_builtin_field_layout(builtin_field_layout),
            }
        )
    return payload


def _clean_requirement_data_for_fields(data, removed_fields):
    cleaned = deepcopy(data)
    changed = False
    removed_root_ids = {
        str(field_attr(field, "id"))
        for field in removed_fields
        if field_attr(field, "parent_field_id") is None
    }
    for field_id in removed_root_ids:
        if field_id in cleaned:
            cleaned.pop(field_id, None)
            changed = True

    removed_children_by_parent = {}
    for field in removed_fields:
        parent_field_id = field_attr(field, "parent_field_id")
        if parent_field_id is not None:
            removed_children_by_parent.setdefault(str(parent_field_id), set()).add(
                str(field_attr(field, "id"))
            )

    for parent_id, child_ids in removed_children_by_parent.items():
        rows = cleaned.get(parent_id)
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get("values"), dict):
                continue
            for child_id in child_ids:
                if child_id in row["values"]:
                    row["values"].pop(child_id, None)
                    changed = True
    return cleaned, changed


def _clear_requirement_value_for_field(data, field, empty_value):
    cleaned = deepcopy(data)
    field_id = str(field_attr(field, "id"))
    parent_field_id = field_attr(field, "parent_field_id")
    changed = False

    if parent_field_id is None:
        if not _is_empty_requirement_value(cleaned.get(field_id)):
            cleaned[field_id] = deepcopy(empty_value)
            changed = True
        return cleaned, changed

    rows = cleaned.get(str(parent_field_id))
    if not isinstance(rows, list):
        return cleaned, changed
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("values"), dict):
            continue
        if not _is_empty_requirement_value(row["values"].get(field_id)):
            row["values"][field_id] = deepcopy(empty_value)
            changed = True
    return cleaned, changed


def select_config_removes_values(field, payload):
    """选择器的模式变化或选项收缩会让已存的值失效。"""
    if (
        field_attr(field, "field_type") != RequirementFieldType.SELECT
        or field_attr(payload, "field_type") != RequirementFieldType.SELECT
    ):
        return False
    old_ids = {
        str(option.get("id"))
        for option in get_requirement_select_options(field)
        if isinstance(option, dict) and option.get("id")
    }
    new_ids = {
        str(option.get("id"))
        for option in get_requirement_select_options(payload)
        if isinstance(option, dict) and option.get("id")
    }
    return (
        get_requirement_select_mode(field) != get_requirement_select_mode(payload)
        or not old_ids.issubset(new_ids)
    )


def apply_field_change_cleanup(
    *,
    rows,
    removed_fields,
    reset_select_fields,
    actor=None,
):
    """清掉因字段被删除 / 换类型 / 选项收缩而失效的字段值。

    正式表与草稿表的行结构一致（data / version / updated_by），所以两条路径
    共用这一份逻辑；调用方各自对自己的模型做 bulk_update。

    内置的标题与描述不会走到这里 —— 它们不可删除也不可改类型，值也不在 data 里。
    """
    changed_rows = []
    if not removed_fields and not reset_select_fields:
        return changed_rows

    now = timezone.now()
    for row in rows:
        cleaned_data, changed = _clean_requirement_data_for_fields(
            row.data, removed_fields
        )
        for field, empty_value in reset_select_fields:
            cleaned_data, select_changed = _clear_requirement_value_for_field(
                cleaned_data,
                field,
                empty_value,
            )
            changed = changed or select_changed
        if changed:
            row.data = cleaned_data
            row.version += 1
            row.updated_at = now
            row.updated_by = actor
            changed_rows.append(row)
    return changed_rows


def resolve_rule_value_sources(saved_fields, created_field_ids):
    """动态取值字段的规则来源（config.rule_field_id）落库后的第二遍处理。

    载荷里的 rule_field_id 可能是已有字段的 id，也可能是同一次保存里新建字段的
    client_id —— 新字段落库前没有真实 id。这里把 client_id 换成真实 id 写回 config，
    并校验它指向**同级、启用中**的取值规则字段（根对根，子字段对同一表单下的子字段）。

    回收站里的动态取值字段不拦：它不参与录入，恢复（重新启用）时会再过一遍这里。
    """
    by_id = {str(field.id): field for field in saved_fields}
    for field in saved_fields:
        if field.field_type != RequirementFieldType.RULE_VALUE:
            continue
        config = field.config or {}
        reference = str(config.get("rule_field_id") or "")
        source_id = created_field_ids.get(reference, reference)
        source = by_id.get(source_id)
        if (
            source is None
            or source.field_type != RequirementFieldType.RULE
            or not source.is_active
            or source.parent_field_id != field.parent_field_id
        ):
            if field.is_active:
                raise ValueError(f"动态取值字段「{field.name}」需要选择规则来源")
            continue
        # 标准库只带纳入库的字段：取值进了库而规则没进，库里那一格就永远没有规则可依
        if field.is_active and field.show_in_library and not source.show_in_library:
            raise ValueError(
                f"动态取值字段「{field.name}」纳入标准库时，"
                f"规则来源「{source.name}」也必须纳入标准库"
            )
        if config.get("rule_field_id") != source_id:
            field.config = {**config, "rule_field_id": source_id}
            field.save(update_fields=["config", "updated_at"])


def sync_requirement_type_fields(
    *,
    requirement_type,
    field_payloads,
    builtin_layout=None,
    actor=None,
    confirm_data_loss=False,
    keep_root_order=False,
):
    """keep_root_order：已有根字段保留原 sort_order，不按数组下标重排。通用字段库同步
    定义时用（utils/requirement_field_library.py）—— 那条路径只改定义，不该动各类型
    自己排的列序和内置字段布局。

    builtin_layout 是可选的内置字段布局 [{key, show_in_library, position}]，
    position 是「7 个可排序内置列 + 自定义根字段」统一列表里的 0 基下标。有布局时
    根字段落到内置项占位之外的互补槽位，两边共用同一个 (slot+1)*STEP 公式，读侧按
    sort_order 归并即还原统一顺序。不传（旧客户端）时保持原行为：根字段按数组下标
    连续占槽，**不清空**已存布局 —— 此时自定义 sort_order 可能与内置撞值，读侧归并
    以「相等内置在前」兜底。
    """
    existing_fields = {
        field.id: field
        for field in RequirementField.objects.filter(
            requirement_type=requirement_type
        ).select_related("parent_field")
    }
    submitted_ids = set()
    created_field_ids = {}
    saved_fields = []
    data_loss_fields = []
    reset_select_fields = {}

    def save_field(payload, parent=None, index=0, explicit_sort_order=None):
        field_id = payload.get("id")
        if field_id:
            field = existing_fields.get(field_id)
            if field is None:
                raise ValueError(
                    "A submitted field does not belong to this requirement type."
                )
            expected_parent_id = parent.id if parent else None
            if field.parent_field_id != expected_parent_id:
                raise ValueError("Existing fields cannot be moved between field levels.")
            if field.field_type != payload["field_type"]:
                data_loss_fields.append(deepcopy(field))
            elif select_config_removes_values(field, payload):
                reset_select_fields[field.id] = (
                    deepcopy(field),
                    [] if get_requirement_select_mode(payload) == "multiple" else None,
                )
            submitted_ids.add(field.id)
        else:
            # 绑定通用字段只发生在建行这一刻；已有行的绑定不随载荷改
            field = RequirementField(
                requirement_type=requirement_type,
                parent_field=parent,
                library_field_id=payload.get("library_field_id"),
            )

        children_payloads = payload.get("children") or []
        child_sort_orders = (
            assign_form_children_sort_orders(children_payloads)
            if payload["field_type"] == RequirementFieldType.FORM and children_payloads
            else []
        )

        field.name = payload["name"]
        field.field_type = payload["field_type"]
        field.is_required = payload["is_required"]
        field.is_active = payload["is_active"]
        if not (keep_root_order and field_id and parent is None):
            field.sort_order = (
                explicit_sort_order
                if explicit_sort_order is not None
                else (index + 1) * SORT_ORDER_STEP
            )
        field.config = deepcopy(payload.get("config") or {})
        field.default_value = deepcopy(payload.get("default_value"))
        field.show_in_library = payload["show_in_library"]
        field.full_clean(exclude=["created_by", "updated_by"])
        if field._state.adding and actor is not None:
            field.created_by = actor
        field.save()
        saved_fields.append(field)

        client_id = payload.get("client_id")
        if client_id:
            created_field_ids[str(client_id)] = str(field.id)

        for child_index, child_payload in enumerate(children_payloads):
            save_field(
                child_payload,
                parent=field,
                index=child_index,
                explicit_sort_order=(
                    child_sort_orders[child_index]
                    if child_index < len(child_sort_orders)
                    else None
                ),
            )
        return field

    if builtin_layout is not None:
        taken = {entry["position"] for entry in builtin_layout}
        total = len(field_payloads) + len(builtin_layout)
        custom_slots = [slot for slot in range(total) if slot not in taken]
    else:
        custom_slots = list(range(len(field_payloads)))

    for root_index, root_payload in enumerate(field_payloads):
        save_field(root_payload, index=custom_slots[root_index])

    # 必须排在写字段结构修订之前：修订快照里要的是真实 id，不是 client_id
    resolve_rule_value_sources(saved_fields, created_field_ids)

    deleted_fields = [
        field for field_id, field in existing_fields.items() if field_id not in submitted_ids
    ]

    cleanup_fields_by_id = {
        field.id: field for field in [*deleted_fields, *data_loss_fields]
    }
    cleanup_fields = list(cleanup_fields_by_id.values())

    changed_rows = []
    if cleanup_fields or reset_select_fields:
        changed_rows = apply_field_change_cleanup(
            # of=("self",) 只锁需求行本身 —— queryset 会 join 到产品或标准库，
            # 不该把那些行一起锁住。
            rows=rows_affected_by_fields(requirement_type).select_for_update(of=("self",)),
            removed_fields=cleanup_fields,
            reset_select_fields=list(reset_select_fields.values()),
            actor=actor,
        )

    if changed_rows and not confirm_data_loss:
        raise RequirementDataLossError(len(changed_rows))

    if deleted_fields:
        RequirementField.objects.filter(
            id__in=[field.id for field in deleted_fields]
        ).delete()
    if changed_rows:
        Requirement.objects.bulk_update(
            changed_rows, ["data", "version", "updated_at", "updated_by"]
        )

    requirement_type.updated_by = actor
    type_update_fields = ["updated_at", "updated_by"]
    if builtin_layout is not None:
        requirement_type.builtin_field_layout = [
            {
                "key": entry["key"],
                "show_in_library": entry["show_in_library"],
                "sort_order": (entry["position"] + 1) * SORT_ORDER_STEP,
            }
            for entry in sorted(builtin_layout, key=lambda entry: entry["position"])
        ]
        type_update_fields.append("builtin_field_layout")
    requirement_type.save(update_fields=type_update_fields)

    # 字段树真的变了才写修订 —— 只改类型名也走到这里，无条件写会往这个类型下每条
    # 需求的变更轨迹里塞一条空变更。
    # 延迟导入：requirement_schema 依赖本模块的字段树 helper，模块级互相 import 会成环。
    from plane.utils.requirement_schema import write_schema_revision

    revision = write_schema_revision(requirement_type, actor=actor)
    if cleanup_fields or reset_select_fields:
        _reprune_pending_change_items(
            requirement_type=requirement_type,
            removed_fields=cleanup_fields,
            reset_select_fields=list(reset_select_fields.values()),
            revision=revision,
        )
    return created_field_ids


def copy_requirement_type_fields(source, target, *, actor=None):
    """把 source 的字段结构复制到刚建好、还没有字段的 target 上。

    带过去：启用中的字段（含表单子字段、通用字段绑定）与内置字段布局，列序不变。
    不带：回收站里的字段。

    落库走 sync_requirement_type_fields，校验与字段结构修订都是同一套。client_id 用来源
    字段的 id —— 动态取值字段 config.rule_field_id 里存的来源字段 id，会在
    resolve_rule_value_sources 里被换成新字段的 id。
    """
    fields = list(
        RequirementField.objects.filter(
            requirement_type=source, is_active=True
        ).order_by("sort_order", "created_at", "id")
    )
    children_by_parent = {}
    for field in fields:
        if field.parent_field_id:
            children_by_parent.setdefault(field.parent_field_id, []).append(field)

    def payload_of(field):
        return {
            "client_id": str(field.id),
            "library_field_id": field.library_field_id,
            "name": field.name,
            "field_type": field.field_type,
            "is_required": field.is_required,
            "is_active": True,
            "config": field.config,
            "default_value": field.default_value,
            "show_in_library": field.show_in_library,
            "children": [
                payload_of(child) for child in children_by_parent.get(field.id, [])
            ],
        }

    roots = [field for field in fields if field.parent_field_id is None]
    # 内置列与自定义根字段按 sort_order 归并（相等内置在前，同读侧），内置列落在第几个
    # 就是它的 position，根字段由 sync 填进剩下的槽位
    merged = sorted(
        [(entry["sort_order"], 0, entry) for entry in resolve_builtin_field_layout(source)]
        + [(field.sort_order, 1, field) for field in roots],
        key=lambda item: item[:2],
    )
    builtin_layout = [
        {
            "key": item["key"],
            "show_in_library": item["show_in_library"],
            "position": position,
        }
        for position, (_, kind, item) in enumerate(merged)
        if kind == 0
    ]
    sync_requirement_type_fields(
        requirement_type=target,
        field_payloads=[payload_of(field) for field in roots],
        builtin_layout=builtin_layout,
        actor=actor,
    )


def _reprune_pending_change_items(
    *, requirement_type, removed_fields, reset_select_fields, revision
):
    """把待审变更项里的快照按新字段结构重裁一遍。

    活行刚被 apply_field_change_cleanup 清过，但待审变更项里的 proposed_snapshot 是
    提交那一刻冻结的。不同步裁剪的话，两边会脱节，而且审批通过时冻结的快照会把一个
    已经不存在的字段的值"复活"回来。

    范围是这个类型下**正在评审中**的需求，比全表小几个数量级。
    """
    if not removed_fields and not reset_select_fields:
        return

    pending_items = list(
        RequirementChangeItem.objects.select_for_update()
        .filter(
            requirement_type=requirement_type,
            change_request__status=RequirementChangeStatus.PENDING,
        )
    )
    if not pending_items:
        return

    touched = []
    for item in pending_items:
        changed = False
        for attribute in ("before_snapshot", "proposed_snapshot"):
            snapshot = getattr(item, attribute)
            if not isinstance(snapshot, dict):
                continue
            cleaned_data, data_changed = _clean_requirement_data_for_fields(
                snapshot.get("data") or {}, removed_fields
            )
            for field, empty_value in reset_select_fields:
                cleaned_data, select_changed = _clear_requirement_value_for_field(
                    cleaned_data, field, empty_value
                )
                data_changed = data_changed or select_changed
            if data_changed:
                snapshot["data"] = cleaned_data
                setattr(item, attribute, snapshot)
                changed = True
        if item.schema_revision_id != revision.id:
            item.schema_revision = revision
            changed = True
        if changed:
            touched.append(item)

    if touched:
        RequirementChangeItem.objects.bulk_update(
            touched, ["before_snapshot", "proposed_snapshot", "schema_revision"]
        )


# 相邻两行 sort_order 之间的最小间隙。低于它就说明浮点精度快用尽了，需要局部重排。
SORT_ORDER_MIN_GAP = 1e-6


def _sort_order_for_insert(*, model, scope, before_id=None, after_id=None):
    """算出插入位置的 sort_order —— 取相邻两行的中值，只读两行、只写一行。

    以前这里把作用域内**全部**行 select_for_update 进内存再整表 bulk_update 一遍，
    即使是追加到末尾也照做。那是这个模块里最后一个 O(N) 写入：几千行需求时每点一次
    「新增」就是一次全表行锁 + 全表 UPDATE，还会去动正在评审中的行的 updated_at。

    留空隙是特性不是缺陷：删除之后不回填，下一次插入照样能在间隙里落脚。
    """
    ordered = model.objects.filter(**scope).order_by("sort_order", "created_at", "id")

    if before_id:
        anchor = ordered.filter(id=before_id).values_list("sort_order", flat=True).first()
        if anchor is None:
            raise ValueError("The insertion anchor was not found.")
        previous = (
            ordered.filter(sort_order__lt=anchor)
            .values_list("sort_order", flat=True)
            .last()
        )
        lower, upper = previous, anchor
    elif after_id:
        anchor = ordered.filter(id=after_id).values_list("sort_order", flat=True).first()
        if anchor is None:
            raise ValueError("The insertion anchor was not found.")
        following = (
            ordered.filter(sort_order__gt=anchor)
            .values_list("sort_order", flat=True)
            .first()
        )
        lower, upper = anchor, following
    else:
        last = ordered.values_list("sort_order", flat=True).last()
        lower, upper = last, None

    if lower is None and upper is None:
        return SORT_ORDER_STEP
    if lower is None:
        return upper - SORT_ORDER_STEP
    if upper is None:
        return lower + SORT_ORDER_STEP
    if upper - lower < SORT_ORDER_MIN_GAP:
        # 精度耗尽：把这批行整体重排一次，再取中值。实践中几乎不会走到。
        _rebalance_sort_orders(model=model, scope=scope)
        return _sort_order_for_insert(
            model=model, scope=scope, before_id=before_id, after_id=after_id
        )
    return (lower + upper) / 2


def _rebalance_sort_orders(*, model, scope):
    """把作用域内的 sort_order 按当前顺序重新拉开间距。只在精度耗尽时调用。"""
    rows = list(
        model.objects.select_for_update()
        .filter(**scope)
        .order_by("sort_order", "created_at", "id")
    )
    now = timezone.now()
    for index, row in enumerate(rows):
        row.sort_order = (index + 1) * SORT_ORDER_STEP
        row.updated_at = now
    if rows:
        model.objects.bulk_update(rows, ["sort_order", "updated_at"])


def insert_requirement_row(
    *,
    model,
    scope,
    new_row,
    data,
    builtin,
    requirement_type_id,
    actor=None,
    before_id=None,
    after_id=None,
    module_id=None,
    code=None,
):
    """在指定位置插入一行需求。

    model / scope / new_row 三个参数让不同归属的表共用同一套插入语义。
    data 只装自定义字段，builtin 是八个内置列的完整 dict。module_id 不属于
    builtin（模块不是内容），单独透传给工厂随行写入。code 只在库作用域有值，
    产品/项目工厂收到非 None 会显式报错。
    """
    if before_id and after_id:
        raise ValueError("Only one insertion anchor can be provided.")

    sort_order = _sort_order_for_insert(
        model=model, scope=scope, before_id=before_id, after_id=after_id
    )

    row = new_row(
        data=deepcopy(data or {}),
        columns=builtin_values_from_payload(builtin),
        sort_order=sort_order,
        actor=actor,
        requirement_type_id=requirement_type_id,
        module_id=module_id,
        code=code,
    )
    row.save()
    return row


@dataclass(frozen=True)
class RequirementSource:
    """一条需求的标准库出处。只有导入路径会构造它。

    存的是库 id + 库内序号，不是编号文本 —— 库条目改手填编号之后已导入需求的
    来源编号要跟着变，编号在读侧解析（source_display_id_map）。
    """

    library_id: Any
    sequence_id: int


def _sequence_allocator(scope):
    """作用域内取号器：每个工厂实例只查一次 Max，之后在内存里自增。

    惰性是刻意的 —— 工厂在 save_requirement_row_batch 的 select_for_update **之前**
    构造，惰性让第一次 allocate() 落在锁之后；顺带让没有 creates 的批次一次查询都不发。

    用 all_objects 而不是 objects：编号永不复用，软删的行也占着号。这与
    Requirement.Meta 里那三条**不带** deleted_at 条件的唯一约束是一对 ——
    用 objects 的话，删掉 ECOM-7 之后下一条新建会拿到 7，然后撞
    req_unique_product_sequence，整批回滚。

    并发正确性完全依赖调用方已经持有该作用域的写锁：产品是 Product 行
    （get_requirement_scope(for_update=True)），标准库是 RequirementLibrary 行
    （get_scoped_library(for_update=True)）。

    计数器活在闭包里，所以**工厂实例必须一次写入用一个**，绝不能提到 RowLayer
    字段上或缓存在按请求复用的对象里 —— 跨事务复用会发出重复的号。
    """
    state = {"next": None}

    def allocate():
        if state["next"] is None:
            current = Requirement.all_objects.filter(**scope).aggregate(
                value=Max("sequence_id")
            )["value"]
            state["next"] = (current or 0) + 1
        value = state["next"]
        state["next"] += 1
        return value

    return allocate


def requirement_display_id(requirement):
    """需求编号（产品需求 ECOM-12，项目客户需求 PROJ-UR-12）。

    product/project 可空（历史行 / 库内草稿）、sequence_id 也可空，此时给 None —— 与
    MultiProductRequirementSerializer.get_display_id 的口径一致。轻量反查列表不走
    序列化器，直接用它拼编号。
    """
    if requirement.sequence_id is None:
        return None
    if requirement.product_id and requirement.product is not None:
        return f"{requirement.product.identifier}-{requirement.sequence_id}"
    if requirement.project_id and requirement.project is not None:
        return f"{requirement.project.identifier}-UR-{requirement.sequence_id}"
    return None


def source_display_id_map(rows):
    """这一批行的来源库条目 -> 当前手填编号（code），用于展示来源编号。

    键是 f"{source_library_id}:{source_sequence_id}"。跟随源条目**当前**的 code
    （实时解析，不是导入时的快照）—— 与旧行为「改库标识号即时生效」口径一致。

    source_* 是裸值不是外键（溯源不该被库的生命周期绑架），所以没有 prefetch
    可用，改成按页批量解析：一页 100 行跨 N 个来源库也只多一次查询，没有来源的
    批次一次都不发。

    用 all_objects：来源条目（或整个库）被软删之后，从它导入的需求仍然该显示
    当年的编号 —— 溯源不能因为源头没了就变成空白。(library, sequence_id) 全域
    唯一（req_unique_library_sequence 不带软删条件），每对至多命中一行。
    """
    pairs = {}
    for row in rows:
        if row.source_library_id:
            pairs.setdefault(row.source_library_id, set()).add(row.source_sequence_id)
    if not pairs:
        return {}
    condition = Q()
    for library_id, sequence_ids in pairs.items():
        condition |= Q(library_id=library_id, sequence_id__in=sequence_ids)
    return {
        f"{library_id}:{sequence_id}": code
        for library_id, sequence_id, code in Requirement.all_objects.filter(
            condition
        ).values_list("library_id", "sequence_id", "code")
    }


def _new_scoped_requirement(*, product=None, project=None):
    if product is not None:
        scope = {"product_id": product.id}
    elif project is not None:
        scope = {"project_id": project.id}
    else:
        raise ValueError("A scoped requirement needs a product or a project.")
    allocate = _sequence_allocator(scope)

    def factory(
        data,
        columns,
        sort_order,
        actor,
        requirement_type_id,
        source=None,
        module_id=None,
        code=None,
    ):
        # 手填编号是库条目专属。产品/项目路径的 serializer 不会产出 code，
        # 走到这里说明有调用方绕过了契约 —— 显式炸掉比静默丢弃更早暴露问题，
        # DB 侧另有 req_code_only_on_library_item 兜底。
        if code is not None:
            raise ValueError("Scoped requirements do not accept a manual code.")
        return Requirement(
            product=product,
            project=project,
            requirement_type_id=requirement_type_id,
            sequence_id=allocate(),
            # 只有从标准库导入才有来源；手工创建恒为 (None, None)
            source_library_id=source.library_id if source else None,
            source_sequence_id=source.sequence_id if source else None,
            module_id=module_id,
            data=data,
            sort_order=sort_order,
            created_by=actor,
            **columns,
        )

    return factory


def _new_library_item(library):
    allocate = _sequence_allocator({"library_id": library.id})

    def factory(
        data,
        columns,
        sort_order,
        actor,
        requirement_type_id,
        source=None,
        module_id=None,
        code=None,
    ):
        # 库内条目的需求类型恒等于库所选的类型，不接受调用方指定。
        # source 同理被**无条件丢弃** —— 库条目是导入的源头，不可能有来源。
        # DB 侧有 req_library_item_has_no_source 兜底。
        sequence_id = allocate()
        return Requirement(
            library=library,
            requirement_type_id=library.requirement_type_id,
            sequence_id=sequence_id,
            # 手填编号非空时由 serializer 保证库内唯一；不带编号（行内新增的空行）
            # 则按「库标识-序号」补一个占位编号，用户之后在格子里改。序号永不复用，
            # 占位编号之间天然不撞；改成手填之前库条目的展示编号就是这个格式
            # （迁移 0341 也按此回填），老数据与占位编号看起来是一体的。
            code=code or f"{library.identifier}-{sequence_id}",
            module_id=module_id,
            data=data,
            sort_order=sort_order,
            created_by=actor,
            **columns,
        )

    return factory


class RequirementScopeHandle(NamedTuple):
    """产品/项目作用域的句柄：需求行、变更单、基线的读写入口都拿它定作用域。

    以前这个角色由 RequirementApprovalPolicy 行兼任（它同时是产品级的取号写锁）。
    审批人与规则下沉到每张变更单后，产品级不再有常驻配置，作用域与写锁改由
    Product / Project 行本身承担 —— 属性名沿用旧的 policy，接收方不用改。
    """

    workspace_id: Any
    product: Any = None
    project: Any = None

    @property
    def product_id(self):
        return self.product.id if self.product is not None else None

    @property
    def project_id(self):
        return self.project.id if self.project is not None else None

    @classmethod
    def for_product(cls, product):
        return cls(workspace_id=product.workspace_id, product=product)

    @classmethod
    def for_project(cls, project):
        return cls(workspace_id=project.workspace_id, project=project)


def scope_row_filter(scope):
    """一个产品/项目作用域下的需求行的过滤条件。标准库的行永远不在其中。"""
    if scope.product_id:
        return {"product_id": scope.product_id}
    return {"project_id": scope.project_id}


def insert_baseline_requirement(
    *,
    scope,
    data,
    builtin,
    requirement_type_id,
    actor=None,
    before_id=None,
    after_id=None,
    module_id=None,
    code=None,
):
    # code 形参只为与库侧 insert 的调用形状对齐；产品/项目工厂对非 None 显式报错
    return insert_requirement_row(
        model=Requirement,
        scope=scope_row_filter(scope),
        new_row=_new_scoped_requirement(
            product=scope.product, project=scope.project
        ),
        data=data,
        builtin=builtin,
        requirement_type_id=requirement_type_id,
        actor=actor,
        before_id=before_id,
        after_id=after_id,
        module_id=module_id,
        code=code,
    )


def insert_library_item(
    *,
    library,
    data,
    builtin,
    requirement_type_id=None,
    actor=None,
    before_id=None,
    after_id=None,
    module_id=None,
    code=None,
):
    return insert_requirement_row(
        model=Requirement,
        scope={"library": library},
        new_row=_new_library_item(library),
        data=data,
        builtin=builtin,
        requirement_type_id=library.requirement_type_id,
        actor=actor,
        before_id=before_id,
        after_id=after_id,
        module_id=module_id,
        code=code,
    )


def soft_delete_requirement_references(requirement_ids):
    """需求软删后，同步清掉指向它们的反向引用。

    SoftDeleteModel.delete() 的级联走 Celery（无 worker 不跑、有窗口期），
    queryset.delete() 则完全不级联；两条路都会留下指向已删需求的活关联行，
    按关联行计数的地方（如解除产品关联）就会把已删需求算进去。这里做的就是
    soft_delete_related_objects 对 Requirement 会做的事：关联表 CASCADE、
    子需求的 parent SET_NULL。
    """
    ids = list(requirement_ids)
    if not ids:
        return
    for link_model in (
        RequirementProject,
        RequirementCycle,
        RequirementRelease,
        RequirementIssue,
        RequirementTestCase,
        CustomerRequirementDevRequirement,
    ):
        link_model.objects.filter(requirement_id__in=ids).delete()
    from plane.db.models import (
        CustomerRequirementAcceptanceCriterion,
        CustomerRequirementAnalysis,
        CustomerRequirementIssue,
        CustomerRequirementLifecycleLog,
        CustomerRequirementRisk,
        CustomerRequirementTestCase,
        RequirementClarificationCustomerRequirement,
        RequirementClarificationDevRequirement,
    )

    CustomerRequirementIssue.objects.filter(customer_requirement_id__in=ids).delete()
    CustomerRequirementDevRequirement.objects.filter(
        customer_requirement_id__in=ids
    ).delete()
    CustomerRequirementTestCase.objects.filter(customer_requirement_id__in=ids).delete()
    CustomerRequirementRisk.objects.filter(customer_requirement_id__in=ids).delete()
    CustomerRequirementAnalysis.objects.filter(requirement_id__in=ids).delete()
    CustomerRequirementAcceptanceCriterion.objects.filter(
        requirement_id__in=ids
    ).delete()
    CustomerRequirementLifecycleLog.objects.filter(requirement_id__in=ids).delete()
    RequirementClarificationDevRequirement.objects.filter(requirement_id__in=ids).delete()
    RequirementClarificationCustomerRequirement.objects.filter(
        customer_requirement_id__in=ids
    ).delete()
    from plane.utils.page_relations import soft_delete_page_entity_relations_for_entities

    soft_delete_page_entity_relations_for_entities("requirement", ids)
    soft_delete_page_entity_relations_for_entities("customer_requirement", ids)
    # 产品集需求的使用范围：引用它的产品不该再看到一条已删的需求
    RequirementProductScope.objects.filter(requirement_id__in=ids).delete(soft=False)
    Requirement.objects.filter(parent_id__in=ids).exclude(id__in=ids).update(
        parent=None
    )


def save_requirement_row_batch(
    *,
    model,
    scope,
    new_row,
    creates,
    updates,
    deletes,
    actor=None,
    hard_delete=False,
):
    """批量保存需求行的新增/修改/删除，并保持 sort_order 连续。

    正式表与草稿表共用这份实现，因此两条路径的响应形状完全一致，前端的网格无需
    为草稿态做任何分支。creates/updates 里 data 只装自定义字段，内置列在 builtin。

    hard_delete 供草稿层使用：草稿行的 UUID 会在物化时复用为正式表主键，也会
    在重新「编辑」时被再次克隆，所以软删除留下的行会撞上 id 的唯一约束。
    """
    existing = list(
        model.objects.select_for_update()
        .filter(**scope)
        .order_by("sort_order", "created_at", "id")
    )
    rows_by_id = {row.id: row for row in existing}
    conflicts = []

    update_ids = {item["id"] for item in updates}
    for item in [*updates, *deletes]:
        row = rows_by_id.get(item["id"])
        if row is None:
            conflicts.append(
                {
                    "id": str(item["id"]),
                    "reason": "not_found",
                }
            )
        elif row.version != item["version"]:
            conflicts.append(
                {
                    "id": str(item["id"]),
                    "reason": "version_conflict",
                    "current_version": row.version,
                }
            )
        elif (
            item["id"] in update_ids
            and row.status == RequirementItemStatus.CLOSED
        ):
            # 已关闭的需求内容只读（closed 保护内容不保护删除，deletes 不拦）。
            # 视图层已前置判过一次，这里是拿到行锁之后的二道闸
            conflicts.append(
                {
                    "id": str(item["id"]),
                    "reason": "closed",
                }
            )

    delete_ids = {item["id"] for item in deletes}
    for item in creates:
        anchor_id = item.get("before_id") or item.get("after_id")
        if anchor_id is None:
            continue
        if anchor_id in delete_ids:
            conflicts.append(
                {
                    "id": str(anchor_id),
                    "reason": "anchor_deleted",
                }
            )
        elif anchor_id not in rows_by_id:
            conflicts.append(
                {
                    "id": str(anchor_id),
                    "reason": "anchor_not_found",
                }
            )

    if conflicts:
        raise RequirementBatchConflict(conflicts)

    now = timezone.now()
    updated_rows = []
    code_touched = False
    for item in updates:
        row = rows_by_id[item["id"]]
        # 前快照与 was_approved 都必须在改动之前抓，且要用这里上了锁的行
        before = requirement_content_values(row)
        was_approved = row_was_approved(row)
        for column, value in builtin_values_from_payload(item.get("builtin")).items():
            # status 不由内容路径写：跳过它，下面的 bulk_update 字段列表
            # 也不含它 —— 否则序列化器阶段无锁读到的旧值会盖掉并发的状态改动
            if column not in ROW_WRITABLE_BUILTIN_COLUMNS:
                continue
            setattr(row, column, value)
        # 手填编号只有库作用域的 serializer 会放进载荷（已 strip + 查重）；
        # 不带 code 的 update 不动这一列，产品路径因此零变化
        if "code" in item:
            row.code = item["code"]
            code_touched = True
        row.data = deepcopy(item["data"] or {})
        row.version += 1
        row.updated_at = now
        row.updated_by = actor
        resync_approved_row_version(row, before=before, was_approved=was_approved)
        updated_rows.append(row)
    if updated_rows:
        model.objects.bulk_update(
            updated_rows,
            [
                *ROW_WRITABLE_BUILTIN_COLUMNS,
                *(["code"] if code_touched else []),
                "data",
                "version",
                "approved_row_version",
                "updated_at",
                "updated_by",
            ],
        )

    ordered_rows = [row for row in existing if row.id not in delete_ids]
    created_rows = []
    after_anchor_offsets = {}
    for item in creates:
        before_id = item.get("before_id")
        after_id = item.get("after_id")
        ordered_ids = [row.id for row in ordered_rows]
        if before_id:
            insert_at = ordered_ids.index(before_id)
        elif after_id:
            anchor_offset = after_anchor_offsets.get(after_id, 0)
            insert_at = ordered_ids.index(after_id) + 1 + anchor_offset
            after_anchor_offsets[after_id] = anchor_offset + 1
        else:
            insert_at = len(ordered_rows)

        # 取相邻两行的中值，而不是「下标 × 步长」—— 后者要求整批重排才自洽
        lower = ordered_rows[insert_at - 1].sort_order if insert_at > 0 else None
        upper = ordered_rows[insert_at].sort_order if insert_at < len(ordered_rows) else None
        if lower is None and upper is None:
            sort_order = SORT_ORDER_STEP
        elif lower is None:
            sort_order = upper - SORT_ORDER_STEP
        elif upper is None:
            sort_order = lower + SORT_ORDER_STEP
        else:
            sort_order = (lower + upper) / 2

        row = new_row(
            data=deepcopy(item["data"] or {}),
            columns=builtin_values_from_payload(item.get("builtin")),
            sort_order=sort_order,
            actor=actor,
            requirement_type_id=item.get("requirement_type_id"),
            # source 只可能由 build_library_import_creates 放进来 ——
            # RequirementBatchSaveSerializer 没有这个字段，所以客户端伪造不了。
            # 别给那个 serializer 加 source 字段，否则溯源就成了可伪造的输入。
            source=item.get("source"),
            # 创建时随行挂模块：来自 create serializer 的 module_id（已校验同
            # 作用域）或导入映射的产物。模块不是内容，不进 builtin。
            module_id=item.get("module_id"),
            # 手填编号：库作用域 serializer 保证必填非空；产品路径不产出这个键，
            # 恒为 None（绕过时工厂 ValueError + DB check 双保险）
            code=item.get("code"),
        )
        # 需求级附件只可能由 build_library_import_creates 放进来 ——
        # RequirementBatchSaveSerializer 没有这个字段，所以客户端伪造不了。
        row.attachments = deepcopy(item.get("attachments") or [])
        row.save()
        ordered_rows.insert(insert_at, row)
        created_rows.append((item["client_id"], row))

    if delete_ids:
        doomed = model.objects.filter(**scope, id__in=delete_ids)
        if hard_delete:
            doomed.delete(soft=False)
        else:
            doomed.delete()
            soft_delete_requirement_references(delete_ids)

    # 不再全量重排 sort_order。新增行在 ordered_rows 里插进位置时已经拿到了中值，
    # 删除留下的空隙是特性 —— 见 _sort_order_for_insert 的说明。
    return created_rows, updated_rows, list(delete_ids)


def save_baseline_requirement_batch(
    *,
    scope,
    creates,
    updates,
    deletes,
    actor=None,
):
    return save_requirement_row_batch(
        model=Requirement,
        scope=scope_row_filter(scope),
        new_row=_new_scoped_requirement(
            product=scope.product, project=scope.project
        ),
        creates=creates,
        updates=updates,
        deletes=deletes,
        actor=actor,
    )


def build_library_import_creates(
    *, library, item_ids, before_id=None, after_id=None, assignee_id=None
):
    """把选中的库条目整理成 (creates, 源父项映射)。

    库条目所在的模块不带过来：导入的需求统一落到调用方指定的产品模块（见 import_library_items）。

    data 直接深拷贝 —— 库条目与目标行引用的是同一个需求类型，字段 UUID 完全一致，
    不做任何重映射；只顺手裁掉不属于当前字段集的残留 key（字段后来被删过）。
    内置列里未纳入标准库的（按类型布局解析，status 恒在其中）拍回缺省值 ——
    标准库不展示它们，历史数据里若有残留也不该跟着漏进产品需求。父项先置空，
    等新行落库后再按 client_id 重映射。
    这里**不重跑必填校验**：库条目本来就允许留空，导入不该因此失败。

    client_id 直接用库条目自己的 id —— 导入结束后要靠它把父项接回同批的新行。
    """
    items_by_id = {
        item.id: item
        for item in Requirement.objects.filter(
            library=library, id__in=item_ids
        ).order_by("sort_order", "created_at", "id")
    }
    missing = [item_id for item_id in item_ids if item_id not in items_by_id]
    if missing:
        raise ValueError("One or more library items were not found.")

    specs = get_library_field_specs(library)
    hidden_columns = library_hidden_builtin_columns(library.requirement_type)
    creates = []
    parent_by_client_id = {}
    for item_id in item_ids:
        item = items_by_id[item_id]
        builtin = builtin_values_from_row(item)
        parent_by_client_id[item_id] = builtin[BUILTIN_PARENT_COLUMN]
        builtin[BUILTIN_PARENT_COLUMN] = None
        for column in hidden_columns:
            builtin[column] = BUILTIN_COLUMN_DEFAULTS[column]
        if assignee_id is not None:
            builtin["assignee_id"] = assignee_id
        creates.append(
            {
                "client_id": item_id,
                "data": prune_requirement_data_to_fields(deepcopy(item.data), specs),
                "builtin": builtin,
                # 需求级附件按引用带过去（asset 只按 workspace 收窄，与附件字段的导入同口径）
                "attachments": deepcopy(item.attachments or []),
                "requirement_type_id": library.requirement_type_id,
                # 溯源：目标行记住自己来自 SEC-12。库条目侧不写任何东西 ——
                # 数据模型上一条库条目可以被导入多次，反向指针没有单值可存。
                # 「同一条不许重复导进同一个作用域」是**端点层**的闸门，见
                # BaseRequirementRowViewSet.import_from_library；这个函数本身不判重。
                "source": RequirementSource(
                    library_id=library.id, sequence_id=item.sequence_id
                ),
                **({"before_id": before_id} if before_id else {}),
                **({"after_id": after_id} if after_id else {}),
            }
        )
    return creates, parent_by_client_id


def remap_imported_parents(*, model, created_rows, parent_by_client_id):
    """把导入进来的行的父项接到同一批的新行上。

    只在本批内部重映射：源条目的父项没被一起选中时保持为空 —— 让产品需求的行指回
    标准库的行会把两个作用域串到一起，父项链上溯就跨出了自己的归属。
    """
    new_id_by_client_id = {client_id: row.id for client_id, row in created_rows}
    changed = []
    for client_id, row in created_rows:
        source_parent_id = parent_by_client_id.get(client_id)
        if source_parent_id is None:
            continue
        new_parent_id = new_id_by_client_id.get(source_parent_id)
        if new_parent_id is None:
            continue
        row.parent_id = new_parent_id
        changed.append(row)
    if changed:
        model.objects.bulk_update(changed, ["parent_id"])
    return changed


def import_library_items(
    *,
    scope,
    library,
    item_ids,
    actor=None,
    before_id=None,
    after_id=None,
    module_id=None,
    include_submodules=False,
    assignee_id=None,
):
    """把标准库条目导入这个作用域的需求表。

    - ``module_id`` 为空时统一落入未归类。
    - ``module_id`` 非空且 ``include_submodules=False`` 时平铺落入该目标模块。
    - ``module_id`` 非空且 ``include_submodules=True`` 时，将源库的完整模块路径挂载到
      目标模块下（同级同名模块直接复用，不存在则自动创建；源条目无模块时直接落入目标模块）。
    """
    from plane.utils.requirement_module import (
        make_submodule_path_ensurer,
        module_path_index,
        module_scope_filter,
    )

    creates, parent_by_client_id = build_library_import_creates(
        library=library,
        item_ids=item_ids,
        before_id=before_id,
        after_id=after_id,
        assignee_id=assignee_id,
    )
    if module_id:
        scope_filter = module_scope_filter(scope)
        base_module = (
            RequirementModule.objects.filter(id=module_id, **scope_filter).first()
            if include_submodules and scope_filter
            else None
        )
        if include_submodules and base_module is not None:
            source_module_by_item = dict(
                Requirement.objects.filter(library=library, id__in=item_ids).values_list(
                    "id", "module_id"
                )
            )
            source_path_by_id, _ = module_path_index({"library_id": library.id})
            ensure_submodule = make_submodule_path_ensurer(
                scope_filter=scope_filter,
                workspace_id=scope.workspace_id,
                base_module=base_module,
                actor=actor,
            )
            for item in creates:
                src_mod_id = source_module_by_item.get(item["client_id"])
                src_path = (
                    source_path_by_id.get(str(src_mod_id), ()) if src_mod_id else ()
                )
                target_mod = ensure_submodule(src_path)
                item["module_id"] = target_mod.id if target_mod else module_id
        else:
            for item in creates:
                item["module_id"] = module_id
    created_rows, updated_rows, deleted_ids = save_baseline_requirement_batch(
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
    return created_rows, updated_rows, deleted_ids


def save_library_item_batch(
    *,
    library,
    creates,
    updates,
    deletes,
    actor=None,
):
    return save_requirement_row_batch(
        model=Requirement,
        scope={"library": library},
        new_row=_new_library_item(library),
        creates=creates,
        updates=updates,
        deletes=deletes,
        actor=actor,
    )


def prune_requirement_data_to_fields(data, fields):
    """丢掉不属于这套字段的 key。

    只是安全网 —— 库条目可能残留着某个后来被删掉的字段的值。**不重跑必填校验**：
    标准库里的条目本来就允许留空，导入不该因为必填而失败。
    """
    roots = {
        str(field_attr(field, "id"))
        for field in fields
        if field_attr(field, "parent_field_id") is None
    }
    children_by_parent = {}
    for field in fields:
        parent_id = field_attr(field, "parent_field_id")
        if parent_id:
            children_by_parent.setdefault(str(parent_id), set()).add(
                str(field_attr(field, "id"))
            )

    pruned = {}
    for key, value in (data or {}).items():
        if key not in roots:
            continue
        allowed_children = children_by_parent.get(key)
        if allowed_children is not None and isinstance(value, list):
            rows = []
            for row in value:
                if not isinstance(row, dict):
                    continue
                values = row.get("values")
                rows.append(
                    {
                        "id": row.get("id"),
                        "values": {
                            child_id: child_value
                            for child_id, child_value in (values or {}).items()
                            if child_id in allowed_children
                        },
                    }
                )
            pruned[key] = rows
        else:
            pruned[key] = deepcopy(value)
    return pruned


REQUIREMENT_FILTER_EMPTY_VALUE = "__empty__"


def _is_empty_requirement_value(value):
    if value is None:
        return True
    if isinstance(value, str):
        return not strip_tags(value).strip()
    if isinstance(value, dict) and "expr" in value:
        # 取值规则字段的值：{expr, multiple, allow_custom}，表达式为空就是没填
        return not str(value.get("expr") or "").strip()
    if isinstance(value, (list, dict)):
        return not value
    return False


def _match_in_values(value, expected, field=None):
    targets = expected if isinstance(expected, list) else [expected]
    want_empty = REQUIREMENT_FILTER_EMPTY_VALUE in targets
    non_empty_targets = [t for t in targets if t != REQUIREMENT_FILTER_EMPTY_VALUE]

    if _is_empty_requirement_value(value):
        return want_empty
    if not non_empty_targets:
        return False

    field_type = field_attr(field, "field_type") if field is not None else None
    if (
        field_type == RequirementFieldType.SELECT
        and get_requirement_select_mode(field) == "multiple"
    ):
        if not isinstance(value, list):
            return False
        target_strs = {str(t) for t in non_empty_targets}
        return any(str(v) in target_strs for v in value)

    if field_type == RequirementFieldType.BOOLEAN:
        return any(isinstance(t, bool) and value is t for t in non_empty_targets)

    if isinstance(value, str):
        val_folded = value.casefold()
        return any(
            isinstance(t, str) and val_folded == t.casefold()
            for t in non_empty_targets
        )
    return value in non_empty_targets


def _value_matches_filter(value, operator, expected, field=None):
    if operator == "is_empty":
        return _is_empty_requirement_value(value)
    if operator == "is_not_empty":
        return not _is_empty_requirement_value(value)
    if operator == "in":
        return _match_in_values(value, expected, field)
    if operator == "not_in":
        return not _match_in_values(value, expected, field)
    if operator in ("contains", "not_contains"):
        if (
            field is not None
            and field_attr(field, "field_type") == RequirementFieldType.SELECT
            and get_requirement_select_mode(field) == "multiple"
        ):
            matched = isinstance(value, list) and expected in value
        else:
            matched = str(expected or "").casefold() in strip_tags(str(value or "")).casefold()
        return matched if operator == "contains" else not matched
    if operator == "equals":
        if expected == REQUIREMENT_FILTER_EMPTY_VALUE:
            return _is_empty_requirement_value(value)
        if isinstance(value, str) and isinstance(expected, str):
            return value.casefold() == expected.casefold()
        return value == expected
    return False


def get_requirement_field_values(row_data, field):
    """取出某个字段在一行需求里的全部值（子表单字段可能有多行）。"""
    parent_field_id = field_attr(field, "parent_field_id")
    field_id = str(field_attr(field, "id"))
    if parent_field_id:
        rows = row_data.get(str(parent_field_id), [])
        if not isinstance(rows, list):
            return []
        return [
            (row.get("values") or {}).get(field_id)
            for row in rows
            if isinstance(row, dict)
        ]
    return [row_data.get(field_id)]


def requirement_matches_id_or_title(row, normalized_search):
    """编号或标题的子串匹配（不区分大小写）。

    编号口径与 requirement_display_id 一致，也就是列表上看到的那串（如 ECOM-12）。
    不扫描述、自定义字段、子表单 —— 给「按编号或标题搜索」的选择器用。
    """
    if not normalized_search:
        return True
    title = str(row.title or "")
    display_id = requirement_display_id(row) or ""
    return (
        normalized_search in title.casefold()
        or normalized_search in display_id.casefold()
    )


def filter_requirement_row_ids(
    *,
    fields,
    rows,
    search="",
    filters=None,
    fields_by_requirement_type=None,
    search_in="all",
):
    """按搜索词与筛选条件筛出命中的需求行 ID。

    fields 是扁平并集，用来解析筛选条件里的 field_id；fields_by_requirement_type
    给定时，每一行只用它自己需求类型的那套字段 —— 针对类型 B 某个字段的筛选不会
    误伤类型 A 的行（那些行根本没有这个字段，判定为不命中）。

    fields 接受任意字段来源（模型行 / spec / dict），rows 接受任意需求行序列，
    因此正式表与草稿表共用同一套搜索与筛选语义。

    内置列在这里被包装成一组「伪字段」（id 就是列名，不是 UUID，与自定义字段的
    key 天然不撞），行数据也按同样的 key 摊平，于是标题、状态、负责人这些和自定义
    字段走完全相同的搜索与筛选路径，不需要任何特例分支。

    search_in="id_title" 时搜索只看编号与标题，不扫其余列。默认 "all" 维持全字段。
    """
    filters = filters or []
    fields = list(fields)
    rows = list(rows)
    builtin_specs = builtin_filter_specs()
    fields_by_id = {spec["id"]: spec for spec in builtin_specs}
    fields_by_id.update({str(field_attr(field, "id")): field for field in fields})

    def row_fields(row):
        if fields_by_requirement_type is None:
            own = fields
        else:
            own = fields_by_requirement_type.get(str(row.requirement_type_id), [])
        # 内置列每一行都有，与需求类型无关
        return [*builtin_specs, *own]

    data_by_row = {
        row.id: {**serialize_builtin_values(row), **(row.data or {})} for row in rows
    }

    member_ids = set()
    for row in rows:
        for field in row_fields(row):
            if field_attr(field, "field_type") != RequirementFieldType.MEMBER:
                continue
            for value in get_requirement_field_values(data_by_row[row.id], field):
                if value:
                    member_ids.add(value)
    members = {}
    for member in User.objects.filter(id__in=member_ids):
        members[str(member.id)] = member.display_name

    def get_field_values(row, field):
        return get_requirement_field_values(data_by_row[row.id], field)

    def searchable_value(field, value):
        field_type = field_attr(field, "field_type")
        if field_type == RequirementFieldType.MEMBER:
            return members.get(str(value), str(value or ""))
        if field_type == RequirementFieldType.SELECT:
            option_labels = {
                str(option.get("id")): str(option.get("label") or "")
                for option in get_requirement_select_options(field)
                if isinstance(option, dict) and option.get("id")
            }
            selected_ids = value if isinstance(value, list) else [value]
            return " ".join(
                option_labels.get(str(option_id), "")
                for option_id in selected_ids
                if option_id
            )
        if field_type in (
            RequirementFieldType.ATTACHMENT,
            RequirementFieldType.PARSED_ATTACHMENT,
            RequirementFieldType.IMAGE,
        ):
            if not isinstance(value, list):
                return ""
            return " ".join(
                f"{item.get('name') or ''} {item.get('description') or ''}".strip()
                for item in value
                if isinstance(item, dict)
            )
        if field_type == RequirementFieldType.RICH_TEXT:
            return strip_tags(str(value or ""))
        if field_type == RequirementFieldType.RULE:
            return str(value.get("expr") or "") if isinstance(value, dict) else ""
        if field_type == RequirementFieldType.RULE_VALUE:
            # 可能是富文本（规则写的是「富文本」），统一剥标签；多选是数组；图片按文件名搜
            items = value if isinstance(value, list) else [value]
            return " ".join(
                str(item.get("name") or "")
                if isinstance(item, dict)
                else strip_tags(str(item))
                for item in items
                if item
            )
        return str(value or "")

    # 预先拆分为根字段条件与按子表单分组的子列条件（同一子表单多条件走同子行 AND 匹配）
    resolved_root_filters = []
    subform_filters_by_form = {}
    has_invalid_filter = False
    for item in filters:
        field = fields_by_id.get(str(item.get("field_id")))
        if (
            field is None
            # 表单、取值规则、动态取值不可筛选（写序列化器同口径，见
            # RequirementFilterSerializer._resolve_field）
            or field_attr(field, "field_type")
            in (RequirementFieldType.FORM, *RULE_FIELD_TYPES)
        ):
            has_invalid_filter = True
            break
        parent_field_id = field_attr(field, "parent_field_id")
        entry = (field, str(field_attr(field, "id")), item.get("operator"), item.get("value"))
        if parent_field_id:
            subform_filters_by_form.setdefault(str(parent_field_id), []).append(entry)
        else:
            resolved_root_filters.append(entry)

    if has_invalid_filter:
        return []

    normalized_search = search.strip().casefold()
    matching_ids = []
    for row in rows:
        own_field_ids = {str(field_attr(field, "id")) for field in row_fields(row)}
        if normalized_search:
            if search_in == "id_title":
                if not requirement_matches_id_or_title(row, normalized_search):
                    continue
            else:
                haystack = []
                for field in row_fields(row):
                    if field_attr(field, "field_type") == RequirementFieldType.FORM:
                        continue
                    haystack.extend(
                        searchable_value(field, value)
                        for value in get_field_values(row, field)
                    )
                if normalized_search not in " ".join(haystack).casefold():
                    continue

        matches = True
        for field, field_id, operator, expected in resolved_root_filters:
            if field_id not in own_field_ids:
                matches = False
                break
            if not _value_matches_filter(
                data_by_row[row.id].get(field_id), operator, expected, field
            ):
                matches = False
                break

        if matches and subform_filters_by_form:
            for form_id, form_filters in subform_filters_by_form.items():
                if any(fid not in own_field_ids for _, fid, _, _ in form_filters):
                    matches = False
                    break
                raw_subrows = data_by_row[row.id].get(form_id)
                subrows = [sr for sr in raw_subrows if isinstance(sr, dict)] if isinstance(raw_subrows, list) else []
                if not subrows:
                    # 无子行时：所有条件对空值（None）均成立才命中（如 is_empty / in:[__empty__,...] / not_in:[Yes]）
                    item_matches = all(
                        _value_matches_filter(None, operator, expected, field)
                        for field, _, operator, expected in form_filters
                    )
                else:
                    # 存在至少一条子行同时满足同一子表单下的全部条件（与前端仅展示命中子行口径一致）
                    item_matches = any(
                        all(
                            _value_matches_filter(
                                (sr.get("values") or {}).get(field_id),
                                operator,
                                expected,
                                field,
                            )
                            for field, field_id, operator, expected in form_filters
                        )
                        for sr in subrows
                    )
                if not item_matches:
                    matches = False
                    break

        if matches:
            matching_ids.append(row.id)
    return matching_ids
