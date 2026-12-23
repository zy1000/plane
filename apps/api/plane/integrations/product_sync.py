"""简道云「产品」表单 → 本工作区产品。

一条远端记录 = 一个本地产品，按远端 ``_id``（存 ``Product.external_id``）认。规则（2026-11-12 拍板）：

- 只同步产品本身，**不同步产品与项目的关联**（远端产品表自带的研发项目、产品-项目关联表都不读）
- 开发编号（identifier）= ``kf_no``，名称 = 产品名称 ``pms_proj_name``，简称 = 产品简称 ``prd_name``，项目代号（code）= ``proj_no``
  （简道云后来把这两个字段的标题从「PMS项目名称」「产品名称」改成了「产品名称」「产品简称」，字段名没变）
- 本地未绑定的产品占着同一个开发编号 / 名称：给**本地**产品改（开发编号末尾加 ``L``、名称加「（本地）」），远端的另建
- 每次同步用远端值覆盖本地（含空值）；远端删了的本地不删，只报告
- 产品类别、产品状态、项目代号缺的值补进字典；三个研发等级按 label 匹配，匹配不上留空并报告
- 产品负责人（owner）= 远端产品负责人，项目负责人 = 远端研发项目负责人，按工号匹配本工作区活跃成员。
  owner 是必填：新建时为空 / 找不到用工作区所有者，更新时为空 / 找不到保持本地原值；项目负责人找不到留空
- 产品大类 = 产品模板（``Product.product_template``，按名称对应，本地没有的模板自动新建成空模板）。
  模板设置后不可更改（同界面规则），所以只在本地还没有模板时关联，同时按模板建受控的一级模块；
  本地已有模板且与远端大类不一致的保持本地，只报告
- 产品阶段、测试负责人、评审人、图标远端没有对应字段，同步不碰

首次要建两千多个产品、每条一个事务（本地实测约 6 s，库慢时会贴近请求超时），所以 ``run_async``：设置页按钮投 Celery 执行。
"""

import logging

from crum import impersonate
from django.conf import settings
from django.db import connection, transaction
from django.db.models import Q
from django.utils import timezone

from plane.app.serializers.product import IDENTIFIER_PATTERN
from plane.db.models import DataDictionaryItem, Product, ProductCategory, Workspace
from plane.utils.data_dictionary import (
    PRODUCT_DICTIONARY_FIELD_KEYS,
    PROJECT_CODE_DICTIONARY_KEY,
    ensure_system_dictionaries,
)
from plane.utils.exception_logger import log_exception
from plane.utils.product_category import seed_product_root_modules

from .base import DIRECTION_PULL, IntegrationSpec
from .jiandaoyun import fetch_entry_rows
from .project_sync import (
    DETAIL_LIMIT,
    LOCAL_RENAME_SUFFIX,
    _date,
    _description_html,
    _dictionary_items,
    _ensure_dictionary_labels,
    _html_to_plain_text,
    _members_by_employee_id,
    _person,
    _remote_date,
    _text,
    _user_employee_id,
)

logger = logging.getLogger("plane")

EXTERNAL_SOURCE = "jiandaoyun_product"

FIELD_IDENTIFIER = "kf_no"  # 开发编号 → identifier
FIELD_NAME = "pms_proj_name"  # 产品名称（原标题「PMS项目名称」）→ 名称
FIELD_SHORT_NAME = "prd_name"  # 产品简称（原标题「产品名称」，大多没填）→ short_name
FIELD_CODE = "proj_no"  # 项目代号
FIELD_CATEGORY = "prd_ty"  # 产品类别
FIELD_STATUS = "prd_rd_stat"  # 产品研发状态
FIELD_HARDWARE_LEVEL = "harw_rd_lv"
FIELD_STRUCTURE_LEVEL = "stru_rd_lv"
FIELD_SOFTWARE_LEVEL = "sofw_rd_lv"
FIELD_START = "star_date"  # 启动日期
FIELD_MODEL = "inr_mono"  # 内部型号 → 产品型号
FIELD_EXTERNAL_MODEL = "ext_mono"  # 外部型号
FIELD_O_CLOSE = "o_pha_clos_date"  # O阶段关闭日期
FIELD_V_CLOSE = "v_pha_clos_date"  # V阶段关闭日期
FIELD_DESCRIPTION = "prd_desc"
FIELD_OWNER = "prd_duty_per"  # 产品负责人（人员字段 {name, username: 工号}）
FIELD_LEAD = "rd_proj_duty_per"  # 研发项目负责人
FIELD_TEMPLATE = "_widget_1791873265511"  # 产品大类 → 产品模板（按名称对应）
REMOTE_FIELDS = (
    FIELD_IDENTIFIER,
    FIELD_NAME,
    FIELD_SHORT_NAME,
    FIELD_CODE,
    FIELD_CATEGORY,
    FIELD_STATUS,
    FIELD_HARDWARE_LEVEL,
    FIELD_STRUCTURE_LEVEL,
    FIELD_SOFTWARE_LEVEL,
    FIELD_START,
    FIELD_MODEL,
    FIELD_EXTERNAL_MODEL,
    FIELD_O_CLOSE,
    FIELD_V_CLOSE,
    FIELD_DESCRIPTION,
    FIELD_OWNER,
    FIELD_LEAD,
    FIELD_TEMPLATE,
)

REQUIRED_SETTINGS = (
    "JIANDAOYUN_API_BASE_URL",
    "JIANDAOYUN_API_TOKEN",
    "JIANDAOYUN_APP_KEY",
    "JIANDAOYUN_PRODUCT_APP_ID",
    "JIANDAOYUN_PRODUCT_ENTRY_ID",
)
OUTBOUND_REQUIRED_SETTINGS = (
    "JIANDAOYUN_API_TOKEN",
    "JIANDAOYUN_APP_KEY",
    "JIANDAOYUN_PRODUCT_APP_ID",
    "JIANDAOYUN_PRODUCT_ENTRY_ID",
    "JIANDAOYUN_API_UPDATE_BASE_URL",
)
# PMS 修改产品后允许反向回写简道云的字段（排除 identifier 开发编号 / code 项目代号 / short_name 只读简称 / product_template 产品大类）
OUTBOUND_FIELDS = (
    "name",
    "category",
    "status",
    "hardware_level",
    "structure_level",
    "software_level",
    "owner",
    "project_lead",
    "start_date",
    "model_number",
    "external_model",
    "o_phase_close_date",
    "v_phase_close_date",
    "description_html",
)

NAME_MAX_LENGTH = Product._meta.get_field("name").max_length
IDENTIFIER_MAX_LENGTH = Product._meta.get_field("identifier").max_length
# 开发编号只允许字母数字，本地让位时没法用中文后缀
LOCAL_IDENTIFIER_SUFFIX = "L"

# 远端补值的字典字段；三个研发等级只匹配不补值
DICTIONARY_ADD_FIELDS = ("category", "status")
DICTIONARY_FIELDS = ("category", "status", "hardware_level", "structure_level", "software_level")
# 覆盖比较的字段；FK 比 *_id
SYNCED_FIELDS = (
    "name",
    "short_name",
    "identifier",
    "code",
    *DICTIONARY_FIELDS,
    "owner",
    "project_lead",
    "start_date",
    "model_number",
    "external_model",
    "o_phase_close_date",
    "v_phase_close_date",
    "description_html",
)
FK_FIELDS = {*DICTIONARY_FIELDS, "owner", "project_lead"}


def normalize_rows(rows):
    """远端行 → 记录。缺名称 / 开发编号、开发编号不合本地格式、超长、远端内部重名 / 重号的跳过（后出现的那条）。"""
    records, skipped = [], []
    seen_names, seen_identifiers = set(), set()
    for row in rows:
        external_id = _text(row.get("_id"))
        name = _text(row.get(FIELD_NAME))
        identifier = _text(row.get(FIELD_IDENTIFIER)).upper()
        if not external_id or not name or not identifier:
            reason = "missing_key"
        elif not IDENTIFIER_PATTERN.match(identifier):
            reason = "invalid_identifier"
        elif len(name) > NAME_MAX_LENGTH:
            reason = "too_long"
        elif name in seen_names:
            reason = "duplicate_name"
        elif identifier in seen_identifiers:
            reason = "duplicate_identifier"
        else:
            reason = None
        if reason:
            skipped.append({"name": name, "identifier": identifier, "reason": reason})
            continue
        seen_names.add(name)
        seen_identifiers.add(identifier)
        records.append(
            {
                "external_id": external_id,
                "name": name,
                "short_name": _text(row.get(FIELD_SHORT_NAME)) or None,
                "identifier": identifier,
                # 与 Product.save() 同口径：代号空时回落名称
                "code": _text(row.get(FIELD_CODE)) or name,
                "category": _text(row.get(FIELD_CATEGORY)),
                "status": _text(row.get(FIELD_STATUS)),
                "hardware_level": _text(row.get(FIELD_HARDWARE_LEVEL)),
                "structure_level": _text(row.get(FIELD_STRUCTURE_LEVEL)),
                "software_level": _text(row.get(FIELD_SOFTWARE_LEVEL)),
                "owner": _person(row.get(FIELD_OWNER)),
                "project_lead": _person(row.get(FIELD_LEAD)),
                "start_date": _date(row.get(FIELD_START)),
                "model_number": _text(row.get(FIELD_MODEL)) or None,
                "external_model": _text(row.get(FIELD_EXTERNAL_MODEL)) or None,
                "o_phase_close_date": _date(row.get(FIELD_O_CLOSE)),
                "v_phase_close_date": _date(row.get(FIELD_V_CLOSE)),
                "description_html": _description_html(_text(row.get(FIELD_DESCRIPTION))),
                "product_template": _text(row.get(FIELD_TEMPLATE)),
            }
        )
    return records, skipped


def _ensure_product_templates(workspace, names, actor):
    """把本地没有的产品模板按名称建出来，返回新建的名称。建的是空模板，一级模块仍在模板中心维护
    （之后加的模块会实时跟随到已关联的产品）。"""
    existing = set(ProductCategory.objects.filter(workspace=workspace).values_list("name", flat=True))
    missing = [name for name in dict.fromkeys(names) if name and name not in existing]
    with impersonate(actor or workspace.owner):
        for name in missing:
            ProductCategory.objects.create(workspace=workspace, name=name)
    return missing


class _ProductSync:
    def __init__(self, workspace, actor, remote_identifiers, *, only_for_record=None):
        self.workspace = workspace
        # 更新 / 改名记在触发人名下；定时任务没有触发人，记在工作区所有者名下
        self.editor = actor or workspace.owner
        if only_for_record is not None:
            products = list(
                Product.objects.filter(workspace=workspace).filter(
                    Q(external_source=EXTERNAL_SOURCE, external_id=only_for_record["external_id"])
                    | Q(name=only_for_record["name"])
                    | Q(identifier=only_for_record["identifier"])
                )
            )
            # 若命中了未绑定的本地同名 / 同开发编号产品，需要让位改名，回退加载全表以避开所有已占用的名称和编号
            if any(
                p.external_source != EXTERNAL_SOURCE
                and (p.name == only_for_record["name"] or p.identifier == only_for_record["identifier"])
                for p in products
            ):
                products = list(Product.objects.filter(workspace=workspace))
        else:
            products = list(Product.objects.filter(workspace=workspace))
        self.bound = {p.external_id: p for p in products if p.external_source == EXTERNAL_SOURCE and p.external_id}
        self.by_name = {p.name: p for p in products}
        self.by_identifier = {p.identifier: p for p in products}
        # 本地让位时避开远端这一轮要用的开发编号
        self.remote_identifiers = remote_identifiers
        self.users = _members_by_employee_id(workspace)
        self.items = {
            field: _dictionary_items(workspace, PRODUCT_DICTIONARY_FIELD_KEYS[field]) for field in DICTIONARY_FIELDS
        }
        self.templates = {template.name: template for template in ProductCategory.objects.filter(workspace=workspace)}
        self.template_names = {template.id: name for name, template in self.templates.items()}
        self.template_bound, self.template_conflicts = 0, []
        self.counts = {"created": 0, "updated": 0, "unchanged": 0}
        self.local_renamed, self.skipped = [], []
        self.unmatched_people = {}  # (工号, 姓名) -> {"owner": n, "project_lead": n}
        self.unmatched_values = {field: set() for field in DICTIONARY_FIELDS}

    # ---- 字段解析 ----

    def _user(self, person, role):
        employee_id, name = person
        if not employee_id:
            return None
        user = self.users.get(employee_id)
        if user is None:
            entry = self.unmatched_people.setdefault((employee_id, name), {"owner": 0, "project_lead": 0})
            entry[role] += 1
        return user

    def _item(self, field, label):
        if not label:
            return None
        item = self.items[field].get(label)
        if item is None:
            self.unmatched_values[field].add(label)
        return item

    def _desired(self, record):
        desired = {field: record[field] for field in SYNCED_FIELDS if field not in FK_FIELDS}
        for field in DICTIONARY_FIELDS:
            desired[field] = self._item(field, record[field])
        desired["owner"] = self._user(record["owner"], "owner")
        desired["project_lead"] = self._user(record["project_lead"], "project_lead")
        return desired

    # ---- 单条处理 ----

    def _skip(self, record, reason):
        self.skipped.append({"name": record["name"], "identifier": record["identifier"], "reason": reason})

    def _free_identifier(self, identifier):
        """本地产品让出开发编号后用的新编号：末尾加 L，还撞就 L2、L3…（超长时截掉原编号的尾巴）。"""
        index = 1
        while True:
            suffix = LOCAL_IDENTIFIER_SUFFIX if index == 1 else f"{LOCAL_IDENTIFIER_SUFFIX}{index}"
            candidate = identifier[: IDENTIFIER_MAX_LENGTH - len(suffix)] + suffix
            if candidate not in self.by_identifier and candidate not in self.remote_identifiers:
                return candidate
            index += 1

    def _free_name(self, name):
        """本地产品让出名称后用的新名称：加「（本地）」，还撞就再加序号。"""
        base = name[: NAME_MAX_LENGTH - len(LOCAL_RENAME_SUFFIX) - 3] + LOCAL_RENAME_SUFFIX
        candidate, index = base, 2
        while candidate in self.by_name:
            candidate = f"{base}{index}"
            index += 1
        return candidate

    def _make_way(self, record, product):
        """远端要用的开发编号 / 名称被别的本地产品占着时，算出它们各自要改成什么。

        返回 ({产品: {字段: 新值}}, 跳过原因)。占着的是另一条远端记录同步来的产品就跳过：
        它这轮也让出的话下次同步能过；两条互换则每轮都跳过，靠跳过明细人工处理。
        """
        changes = {}
        for field, index, free in (
            ("identifier", self.by_identifier, self._free_identifier),
            ("name", self.by_name, self._free_name),
        ):
            holder = index.get(record[field])
            if holder is None or holder is product:
                continue
            if holder.external_source == EXTERNAL_SOURCE:
                return {}, f"{field}_taken_by_synced"
            changes.setdefault(holder, {})[field] = free(record[field])
        return changes, None

    def _rename_local(self, holder, fields):
        # 用 update 不动内存里的对象：同一事务里后面的新建 / 更新失败回滚时，索引和对象仍与库一致
        Product.objects.filter(pk=holder.pk).update(**fields, updated_at=timezone.now(), updated_by=self.editor)

    def _create(self, record, desired, template):
        owner = desired["owner"] or self.workspace.owner
        # 创建人 = 产品负责人
        with impersonate(owner):
            product = Product(
                workspace=self.workspace,
                external_source=EXTERNAL_SOURCE,
                external_id=record["external_id"],
                product_template=template,
                **{**desired, "owner": owner},
            )
            product.save()
            seed_product_root_modules(product, actor=owner)
        return product

    def _update(self, product, desired):
        changed = []
        for field in SYNCED_FIELDS:
            value = desired[field]
            if field == "owner" and value is None:
                # owner 必填：远端为空 / 找不到人时保持本地原值
                continue
            if field in FK_FIELDS:
                if getattr(product, f"{field}_id") != (value.id if value is not None else None):
                    changed.append(field)
            elif getattr(product, field) != value:
                changed.append(field)
        if not changed:
            return False
        for field in changed:
            setattr(product, field, desired[field])
        with impersonate(self.editor):
            product.save(update_fields=[*changed, "updated_at", "updated_by"])
        return True

    def _bind_template(self, product, template):
        """给还没有产品模板的本地产品关联模板，并按模板建受控的一级模块。须在事务里调用，返回是否关联了。

        模板设置后不可更改，本地已有的不动（不一致的由 apply 记进明细）。
        """
        if template is None or product.product_template_id:
            return False
        # 先锁产品行再判断是不是首次设置：与界面上的补选（_ProductTemplateSaveMixin.update）排队
        current_id = (
            Product.objects.select_for_update()
            .filter(pk=product.pk)
            .values_list("product_template_id", flat=True)
            .first()
        )
        if current_id:
            product.product_template_id = current_id
            return False
        product.product_template = template
        with impersonate(self.editor):
            product.save(update_fields=["product_template", "updated_at", "updated_by"])
            seed_product_root_modules(product, actor=self.editor)
        return True

    def apply(self, record):
        product = self.bound.get(record["external_id"])
        old_name = product.name if product is not None else None
        old_identifier = product.identifier if product is not None else None

        local_changes, skip_reason = self._make_way(record, product)
        if skip_reason:
            self._skip(record, skip_reason)
            return

        desired = self._desired(record)
        template = self.templates.get(record["product_template"])
        with transaction.atomic():
            for holder, fields in local_changes.items():
                self._rename_local(holder, fields)
            if product is None:
                product = self._create(record, desired, template)
                outcome, bound = "created", template is not None
            else:
                changed = self._update(product, desired)
                bound = self._bind_template(product, template)
                outcome = "updated" if changed or bound else "unchanged"

        # 事务提交后再改内存对象与索引，失败时不会和库对不上
        for holder, fields in local_changes.items():
            for field, value in fields.items():
                index = self.by_identifier if field == "identifier" else self.by_name
                old_value = getattr(holder, field)
                del index[old_value]
                setattr(holder, field, value)
                index[value] = holder
                self.local_renamed.append({"field": field, "from": old_value, "to": value})
        if old_name is not None and old_name != product.name:
            self.by_name.pop(old_name, None)
        if old_identifier is not None and old_identifier != product.identifier:
            self.by_identifier.pop(old_identifier, None)
        self.by_name[product.name] = product
        self.by_identifier[product.identifier] = product
        self.bound[record["external_id"]] = product
        self.counts[outcome] += 1
        if bound:
            self.template_bound += 1
        elif template is not None and product.product_template_id != template.id:
            self.template_conflicts.append(
                {
                    "name": product.name,
                    "identifier": product.identifier,
                    "local": self.template_names.get(product.product_template_id, ""),
                    "remote": template.name,
                }
            )


def sync_products(workspace, actor=None):
    # HTTP 全部在事务之外
    rows, pages = fetch_entry_rows(
        settings.JIANDAOYUN_PRODUCT_APP_ID,
        settings.JIANDAOYUN_PRODUCT_ENTRY_ID,
        REMOTE_FIELDS,
    )
    records, skipped = normalize_rows(rows)

    ensure_system_dictionaries(workspace)
    dictionary_added = {
        field: _ensure_dictionary_labels(
            workspace, PRODUCT_DICTIONARY_FIELD_KEYS[field], [record[field] for record in records], actor
        )
        for field in DICTIONARY_ADD_FIELDS
    }
    dictionary_added["project_code"] = _ensure_dictionary_labels(
        workspace, PROJECT_CODE_DICTIONARY_KEY, [record["code"] for record in records], actor
    )

    product_template_added = _ensure_product_templates(
        workspace, [record["product_template"] for record in records], actor
    )

    sync = _ProductSync(workspace, actor, {record["identifier"] for record in records})
    sync.skipped.extend(skipped)
    for record in records:
        try:
            sync.apply(record)
        except Exception as exc:  # noqa: BLE001
            # 单条失败不挡其它条：事务已回滚，记下来接着跑
            log_exception(exc)
            sync._skip(record, "error")

    remote_ids = {_text(row.get("_id")) for row in rows}
    remote_missing = sorted(p.name for external_id, p in sync.bound.items() if external_id not in remote_ids)
    unmatched_people = sorted(
        (
            {"employee_id": employee_id, "name": name, **roles}
            for (employee_id, name), roles in sync.unmatched_people.items()
        ),
        key=lambda entry: -(entry["owner"] + entry["project_lead"]),
    )
    return {
        "remote_total": len(rows),
        **sync.counts,
        "local_renamed": len(sync.local_renamed),
        "skipped": len(sync.skipped),
        "remote_missing": len(remote_missing),
        "product_owner_unmatched": sum(entry["owner"] for entry in unmatched_people),
        "project_lead_unmatched": sum(entry["project_lead"] for entry in unmatched_people),
        "product_template_added": len(product_template_added),
        "product_template_bound": sync.template_bound,
        "product_template_conflict": len(sync.template_conflicts),
        "dictionary_added": dictionary_added,
        "details": {
            "local_renamed": sync.local_renamed[:DETAIL_LIMIT],
            "skipped": sync.skipped[:DETAIL_LIMIT],
            "remote_missing": remote_missing[:DETAIL_LIMIT],
            "unmatched_people": unmatched_people[:DETAIL_LIMIT],
            "unmatched_values": {field: sorted(values) for field, values in sync.unmatched_values.items()},
            "product_template_added": product_template_added,
            "product_template_conflict": sync.template_conflicts[:DETAIL_LIMIT],
        },
        "pages": pages,
    }


def _synced_products(workspace):
    return Product.objects.filter(workspace=workspace, external_source=EXTERNAL_SOURCE)


def is_push_enabled():
    return all(getattr(settings, name, "") for name in OUTBOUND_REQUIRED_SETTINGS)


def is_bound(product):
    return (
        product is not None
        and not product.is_set
        and product.external_source == EXTERNAL_SOURCE
        and bool(product.external_id)
        and product.deleted_at is None
    )


def to_remote_values(product, fields=None):
    """本地产品 → 简道云 update 的 data（{widget: {"value": ...}}）。

    排除开发编号、项目代号、产品简称、产品大类；人员按工号发，本地用户无工号则跳过该项保留远端原值。
    """
    wanted = set(fields) if fields is not None else set(OUTBOUND_FIELDS)

    def want(name):
        return name in wanted

    values = {}
    if want("name"):
        values[FIELD_NAME] = product.name or ""
    for field, widget in (
        ("category", FIELD_CATEGORY),
        ("status", FIELD_STATUS),
        ("hardware_level", FIELD_HARDWARE_LEVEL),
        ("structure_level", FIELD_STRUCTURE_LEVEL),
        ("software_level", FIELD_SOFTWARE_LEVEL),
    ):
        if want(field):
            item = getattr(product, field) if getattr(product, f"{field}_id") else None
            values[widget] = item.label if item is not None else ""
    if want("start_date"):
        values[FIELD_START] = _remote_date(product.start_date)
    if want("o_phase_close_date"):
        values[FIELD_O_CLOSE] = _remote_date(product.o_phase_close_date)
    if want("v_phase_close_date"):
        values[FIELD_V_CLOSE] = _remote_date(product.v_phase_close_date)
    if want("model_number"):
        values[FIELD_MODEL] = product.model_number or ""
    if want("external_model"):
        values[FIELD_EXTERNAL_MODEL] = product.external_model or ""
    if want("description_html"):
        values[FIELD_DESCRIPTION] = _html_to_plain_text(product.description_html)
    for field, widget in (("owner", FIELD_OWNER), ("project_lead", FIELD_LEAD)):
        if not want(field):
            continue
        user_id = getattr(product, f"{field}_id")
        if user_id is None:
            values[widget] = ""
            continue
        employee_id = _user_employee_id(user_id)
        if employee_id:
            values[widget] = employee_id
        else:
            logger.warning(
                "product push: %s of product %s has no employee_id; remote value kept",
                field,
                product.pk,
            )
    return {widget: {"value": value} for widget, value in values.items()}


def snapshot_outbound(product):
    """拍下允许反向回写简道云的产品字段快照，供保存后比对实际变更项。"""
    snap = {}
    for field in OUTBOUND_FIELDS:
        snap[field] = getattr(product, f"{field}_id") if field in FK_FIELDS else getattr(product, field)
    return snap


def changed_outbound_fields(before, product):
    changed = []
    for field in OUTBOUND_FIELDS:
        if field == "description_html":
            if _html_to_plain_text(before.get("description_html")) != _html_to_plain_text(product.description_html):
                changed.append("description_html")
            continue
        after_val = getattr(product, f"{field}_id") if field in FK_FIELDS else getattr(product, field)
        if before.get(field) != after_val:
            changed.append(field)
    return changed


def enqueue_outbound_update(before, product):
    """仅对已绑定简道云的产品，在允许回写的字段发生变更时，于事务提交后投递回写任务。"""
    if not is_bound(product):
        return []
    changed = changed_outbound_fields(before, product)
    if not changed or not is_push_enabled():
        return []
    from plane.bgtasks.product_sync_task import push_product_update

    product_id = str(product.pk)
    transaction.on_commit(lambda: push_product_update.delay(product_id, list(changed)))
    return changed


def _push_target_workspaces(external_id):
    bound_ws_ids = set(
        Product.objects.filter(external_source=EXTERNAL_SOURCE, external_id=external_id).values_list(
            "workspace_id", flat=True
        )
    )
    synced_ws_ids = set(
        Product.objects.filter(external_source=EXTERNAL_SOURCE).values_list("workspace_id", flat=True).distinct()
    )
    target_ids = bound_ws_ids | synced_ws_ids
    if not target_ids:
        return []
    return list(Workspace.objects.filter(id__in=target_ids, deleted_at__isnull=True).select_related("owner"))


def apply_push(op, data):
    """简道云「产品」数据推送的一条事件。返回短结果串（日志 / 响应用）；不认识的事件忽略、不报错。"""
    if not isinstance(data, dict):
        return "ignored:no_data"
    entry_id = _text(data.get("entryId"))
    if entry_id and entry_id != settings.JIANDAOYUN_PRODUCT_ENTRY_ID:
        return "ignored:other_entry"
    external_id = _text(data.get("_id"))
    if not external_id:
        return "ignored:no_id"

    if op == "data_remove":
        # 既有规则：简道云删除的产品本地保留不删除
        return "ignored:remove_kept_locally"
    if op not in ("data_create", "data_update", "data_recover"):
        return "ignored:unknown_op"

    records, skipped = normalize_rows([data])
    if not records:
        reason = skipped[0]["reason"] if skipped else "invalid"
        logger.warning("product push skipped: external_id=%s reason=%s", external_id, reason)
        return f"skipped:{reason}"
    record = records[0]

    workspaces = _push_target_workspaces(external_id)
    if not workspaces:
        return "ignored:no_synced_workspace"

    outcomes = []
    for workspace in workspaces:
        for field in DICTIONARY_ADD_FIELDS:
            if (
                record[field]
                and not DataDictionaryItem.objects.filter(
                    dictionary__workspace=workspace,
                    dictionary__key=PRODUCT_DICTIONARY_FIELD_KEYS[field],
                    label=record[field],
                ).exists()
            ):
                ensure_system_dictionaries(workspace)
                _ensure_dictionary_labels(workspace, PRODUCT_DICTIONARY_FIELD_KEYS[field], [record[field]], None)
        if (
            record["code"]
            and not DataDictionaryItem.objects.filter(
                dictionary__workspace=workspace,
                dictionary__key=PROJECT_CODE_DICTIONARY_KEY,
                label=record["code"],
            ).exists()
        ):
            ensure_system_dictionaries(workspace)
            _ensure_dictionary_labels(workspace, PROJECT_CODE_DICTIONARY_KEY, [record["code"]], None)
        if (
            record["product_template"]
            and not ProductCategory.objects.filter(workspace=workspace, name=record["product_template"]).exists()
        ):
            _ensure_product_templates(workspace, [record["product_template"]], None)

        with transaction.atomic():
            if connection.vendor == "postgresql":
                with connection.cursor() as cursor:
                    cursor.execute(
                        "SELECT pg_advisory_xact_lock(hashtext(%s))",
                        [f"jdy_product:{workspace.id}:{external_id}"],
                    )
            sync = _ProductSync(workspace, actor=None, remote_identifiers={record["identifier"]}, only_for_record=record)
            sync.apply(record)

        if sync.skipped:
            outcomes.append(f"skipped:{sync.skipped[0]['reason']}")
        elif sync.counts["created"]:
            outcomes.append("created")
        elif sync.counts["updated"]:
            outcomes.append("updated")
        else:
            outcomes.append("unchanged")

    return outcomes[0] if len(outcomes) == 1 else ",".join(outcomes)


def _describe_target(workspace):
    return {"kind": "products", "synced_count": _synced_products(workspace).count()}


def _remote_info():
    return {
        "app_id": settings.JIANDAOYUN_PRODUCT_APP_ID,
        "entry_id": settings.JIANDAOYUN_PRODUCT_ENTRY_ID,
    }


SPEC = IntegrationSpec(
    key="jiandaoyun_product",
    name="产品",
    provider="jiandaoyun",
    direction=DIRECTION_PULL,
    description=(
        "从简道云「产品」表单同步产品：名称取产品名称、简称取产品简称，开发编号、项目代号等以简道云为准；"
        "产品大类对应产品模板（按名称，缺的模板自动新建），首次关联时按模板建一级模块，已有模板的产品不改；"
        "每次以简道云为准覆盖，简道云删除的产品本地保留；不同步产品与项目的关联。"
        "每天定时同步一次（仅限已同步过的工作区），也可手动触发。"
    ),
    required_settings=REQUIRED_SETTINGS,
    run=sync_products,
    describe_target=_describe_target,
    remote_info=_remote_info,
    # 只在手动同步过的工作区每日跟进，别给每个工作区都建一遍
    schedule_filter=lambda workspace: _synced_products(workspace).exists(),
    run_async=True,
)
