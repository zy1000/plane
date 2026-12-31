#!/usr/bin/env python
"""产品需求跨环境搬运：源环境一个产品的需求 → 本环境的一个产品集（或产品）。

在 apps/api 目录（容器里是 /code）下执行。

    # 1) 导出：读源环境数据库（只读事务）+ 对象存储，打成一个 zip
    python bin/requirement_transfer.py export --workspace kfcd --product KF13AD01 \
        --source-dsn postgresql://user:pwd@host:5432/plane \
        [--s3-endpoint http://host:9000 --s3-access-key .. --s3-secret-key .. --s3-bucket uploads] \
        --output /tmp/KF13AD01.zip
    #    不给 --source-dsn / --s3-* 时用所在环境自己的数据库 / 对象存储配置。
    #    导出用 psycopg2 连源库（本机 venv 有；部署容器里只有 psycopg 3，所以在本机导出）。

    # 2) 导入：默认预检（事务整体回滚、不上传文件），确认报告后加 --commit 落库
    python bin/requirement_transfer.py import --input /tmp/KF13AD01.zip --workspace kfcd \
        --target <产品集编号或名称> --operator-email <操作人邮箱> \
        [--email-domain security.kaifa.cn=kaifa.cn] [--number-map 编号对照.csv] [--commit]

搬什么（2026-12-08 用户拍板）：
    - 需求本体：有效需求全部；已删除的需求只带被历史引用到的那些（仍是已删除，占住编号）
    - 模块树、自定义字段值、需求附件（连文件）
    - 历史：版本记录、变更单（含变更项、审批记录）。待审批的变更单过去仍是待审批
    - 使用范围：目标是产品集时，有效需求的使用范围 = 产品集里当前全部产品
不搬：与项目 / 迭代 / 发布 / 工作项 / 用例的关联，评审基线。

对应规则：
    - 编号：按源编号顺序接在目标现有最大编号之后重新编号（含已删除行，编号永不复用）；
      变更单号同样接着排。--number-map 输出新旧编号对照。
    - 需求类型：同 id → 同名；对不上就中止。字段：同 id → 同父字段下「同名 + 同类型」；
      对不上的字段值丢弃并在报告里列出。选择项：同 id → 同名。
    - 模块：同一父模块下同名的直接并入目标已有模块，没有就新建。
    - 标准库来源：库同 id（未删除）→ 同名；对不上就去掉来源（以后再导会重复）。
    - 人员按邮箱对应（可 --email-domain 换域名再对）；对不上的：创建人 / 更新人记为操作人，
      负责人、成员字段置空，审批记录跳过（报告里列出）。
    - 附件：目标环境已有同一个资产（同 id、同大小、文件在、挂在未删除的产品 / 标准库上）就直接引用；
      否则在产品集上新建附件并上传文件（大小网归属记小网 lan，与之前迁来的文件同一口径）。
    - 行 id 尽量沿用源环境的；被占用时换新 id，引用处一并改写。
    - 同一个产品已导进目标过（目标里有同 id 的需求）就中止，防重复导入。
"""

import argparse
import contextlib
import csv
import datetime
import json
import os
import re
import shutil
import sys
import uuid
import zipfile
from types import SimpleNamespace

FORMAT_VERSION = 1
BATCH_SIZE = 500
UUID_RE = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
ATTACHMENT_ENTITY = "REQUIREMENT_ATTACHMENT"


def bootstrap():
    here = os.path.dirname(os.path.abspath(__file__))
    for base in (os.getcwd(), here, os.path.dirname(here)):
        if os.path.isfile(os.path.join(base, "manage.py")) and os.path.isdir(os.path.join(base, "plane")):
            break
    else:
        sys.exit("找不到 manage.py：请在 apps/api 目录（容器里是 /code）下执行本脚本。")
    os.chdir(base)
    sys.path.insert(0, base)
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "plane.settings.production")

    import django

    django.setup()


def describe_database():
    from django.db import connection

    conf = connection.settings_dict
    return f"{conf.get('HOST') or 'localhost'}:{conf.get('PORT') or 5432}/{conf.get('NAME')}"


def find_uuids(value, found):
    if isinstance(value, str):
        found.update(match.lower() for match in UUID_RE.findall(value))
    elif isinstance(value, dict):
        for key, item in value.items():
            find_uuids(key, found)
            find_uuids(item, found)
    elif isinstance(value, list):
        for item in value:
            find_uuids(item, found)


def is_empty(value):
    return value is None or value == "" or value == [] or value == {}


# ---------------------------------------------------------------------------
# 导出
# ---------------------------------------------------------------------------


class Reader:
    def __init__(self, cursor):
        self.cursor = cursor
        cursor.execute("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
        self.tables = {row[0] for row in cursor.fetchall()}

    def rows(self, table, where, params=(), columns="*"):
        if table not in self.tables:
            sys.exit(f"源数据库没有表 {table}，版本对不上，停止导出。")
        self.cursor.execute(
            f"SELECT row_to_json(t)::text FROM (SELECT {columns} FROM {table} WHERE {where}) t", params
        )
        return [json.loads(row[0]) for row in self.cursor.fetchall()]


def source_connection(dsn):
    try:
        import psycopg2 as driver
    except ImportError:
        import psycopg as driver

    if not dsn:
        from django.db import connection

        conf = connection.settings_dict
        return driver.connect(
            host=conf.get("HOST") or "localhost",
            port=conf.get("PORT") or 5432,
            dbname=conf.get("NAME"),
            user=conf.get("USER"),
            password=conf.get("PASSWORD"),
        )
    return driver.connect(dsn)


def source_storage(args):
    """(s3 client, bucket)。给了 --s3-endpoint 就连它，否则用所在环境的对象存储配置。"""
    if args.s3_endpoint:
        import boto3

        client = boto3.client(
            "s3",
            endpoint_url=args.s3_endpoint,
            aws_access_key_id=args.s3_access_key,
            aws_secret_access_key=args.s3_secret_key,
            region_name="us-east-1",
        )
        return client, args.s3_bucket
    from plane.settings.storage import S3Storage

    storage = S3Storage()
    return storage.s3_client, storage.aws_storage_bucket_name


def collect_export_data(reader, workspace, product):
    live = "deleted_at IS NULL"
    pid = product["id"]
    data = {"products": [product]}

    requests = data["requirement_change_requests"] = reader.rows(
        "requirement_change_requests", f"product_id = %s::uuid AND {live}", [pid]
    )
    request_ids = [row["id"] for row in requests]
    in_requests = f"change_request_id = ANY(%s::uuid[]) AND {live}"
    items = data["requirement_change_items"] = reader.rows("requirement_change_items", in_requests, [request_ids])
    data["requirement_change_approvals"] = reader.rows("requirement_change_approvals", in_requests, [request_ids])
    versions = data["requirement_versions"] = reader.rows(
        "requirement_versions", f"product_id = %s::uuid AND {live}", [pid]
    )

    # 有效需求全部 + 历史里引用到的已删除需求（变更单里建了又删的那些）
    history_targets = sorted({row["target_id"] for row in items + versions})
    requirements = data["requirements"] = reader.rows(
        "requirements", "product_id = %s::uuid AND (deleted_at IS NULL OR id = ANY(%s::uuid[]))", [pid, history_targets]
    )
    data["requirement_modules"] = reader.rows("requirement_modules", f"product_id = %s::uuid AND {live}", [pid])

    type_ids = sorted(
        {row["requirement_type_id"] for row in requirements + items + versions if row.get("requirement_type_id")}
    )
    data["requirement_types"] = reader.rows("requirement_types", "id = ANY(%s::uuid[])", [type_ids])
    # 含已删除字段：历史快照里可能还有它们的值，导入时按名称再对一次
    data["requirement_fields"] = reader.rows("requirement_fields", "requirement_type_id = ANY(%s::uuid[])", [type_ids])

    library_ids = set()
    library_sequences = set()
    for row in requirements:
        if row.get("source_library_id"):
            library_ids.add(row["source_library_id"])
            library_sequences.add(row["source_sequence_id"])
    for row in items + versions:
        for snapshot in (row.get("snapshot"), row.get("before_snapshot"), row.get("proposed_snapshot")):
            if isinstance(snapshot, dict) and snapshot.get("source_library_id"):
                library_ids.add(snapshot["source_library_id"])
                library_sequences.add(snapshot.get("source_sequence_id"))
    data["requirement_libraries"] = reader.rows(
        "requirement_libraries",
        "id = ANY(%s::uuid[])",
        [sorted(library_ids)],
        columns="id, name, identifier, requirement_type_id, deleted_at",
    )
    # 源库里这些序号对应的条目标题：导入时拿来核对目标库同序号是不是同一条
    data["library_items"] = reader.rows(
        "requirements",
        "library_id = ANY(%s::uuid[]) AND sequence_id = ANY(%s::int[])",
        [sorted(library_ids), sorted(seq for seq in library_sequences if seq is not None)],
        columns="library_id, sequence_id, title",
    )

    referenced = set()
    find_uuids([requirements, items, versions], referenced)
    data["file_assets"] = reader.rows(
        "file_assets",
        "workspace_id = %s::uuid AND id = ANY(%s::uuid[]) AND deleted_at IS NULL AND is_deleted = false",
        [workspace["id"], sorted(referenced)],
    )

    referenced = set()
    find_uuids(data, referenced)
    data["users"] = reader.rows(
        "users",
        "id = ANY(%s::uuid[])",
        [sorted(referenced)],
        columns="id, email, display_name, first_name, last_name",
    )
    return data


def storage_keys(reader, assets):
    """资产 -> 源对象 key：沿 filepath 链上溯，段规则用本仓库的 _key_segment_for（与源环境一致）。"""
    from plane.utils.file_path import _key_segment_for

    nodes = {}
    pending = {row["path_id"] for row in assets if row.get("path_id")}
    while pending:
        rows = reader.rows(
            "filepath", "id = ANY(%s::bigint[])", [sorted(pending)], columns="id, name, entity_type, entity_id, parent_id"
        )
        for row in rows:
            nodes[row["id"]] = row
        pending = {row["parent_id"] for row in rows if row.get("parent_id") and row["parent_id"] not in nodes}

    keys = {}
    for asset in assets:
        chain, node_id = [], asset.get("path_id")
        while node_id and node_id in nodes:
            chain.append(nodes[node_id])
            node_id = nodes[node_id].get("parent_id")
        if not chain or not asset.get("filename"):
            keys[asset["id"]] = ""
            continue
        segments = [_key_segment_for(SimpleNamespace(**node)) for node in reversed(chain)]
        keys[asset["id"]] = "/".join([segment for segment in segments if segment] + [asset["filename"]])
    return keys


def cmd_export(args):
    connection = source_connection(args.source_dsn)
    if hasattr(connection, "set_session"):
        connection.set_session(isolation_level="REPEATABLE READ", readonly=True)
    else:
        import psycopg

        connection.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        connection.read_only = True
    try:
        cursor = connection.cursor()
        cursor.execute("SELECT current_setting('server_version'), inet_server_addr(), current_database()")
        version, host, database = cursor.fetchone()
        print(f"源数据库：{host or 'localhost'}/{database}（PostgreSQL {version}，只读事务）")
        reader = Reader(cursor)
        workspaces = reader.rows("workspaces", "deleted_at IS NULL", columns="id, slug, name")
        workspace = next((row for row in workspaces if row["slug"] == args.workspace), None)
        if workspace is None:
            sys.exit(f"源环境没有工作区 {args.workspace}，可选：{'、'.join(row['slug'] for row in workspaces)}")
        products = reader.rows(
            "products",
            "workspace_id = %s::uuid AND deleted_at IS NULL AND (upper(identifier) = upper(%s) OR name = %s)",
            [workspace["id"], args.product, args.product],
            columns="id, name, identifier, code",
        )
        if len(products) != 1:
            sys.exit(f"源环境按编号 / 名称找到 {len(products)} 个产品「{args.product}」，需要正好 1 个。")
        product = products[0]
        data = collect_export_data(reader, workspace, product)
        keys = storage_keys(reader, data["file_assets"])
        cursor.execute("SELECT name FROM django_migrations WHERE app = 'db' ORDER BY id DESC LIMIT 1")
        latest_migration = (cursor.fetchone() or [""])[0]
    finally:
        connection.rollback()
        connection.close()

    client, bucket = source_storage(args)
    stored, missing, total_bytes = [], {}, 0
    partial = args.output + ".part"
    with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as bundle:
        for asset in data["file_assets"]:
            key = keys.get(asset["id"])
            name = (asset.get("attributes") or {}).get("name") or asset.get("filename") or ""
            try:
                if not key:
                    raise LookupError("没有存储路径")
                body = client.get_object(Bucket=bucket, Key=key)["Body"]
                entry = zipfile.ZipInfo(f"files/{asset['id']}")
                with bundle.open(entry, "w", force_zip64=True) as target:
                    shutil.copyfileobj(body, target, 1024 * 1024)
                if int(asset.get("size") or 0) and entry.file_size != int(asset["size"]):
                    raise ValueError(f"大小不符：记录 {asset['size']}，实际 {entry.file_size}")
                stored.append(asset["id"])
                total_bytes += entry.file_size
            except Exception as exc:  # 单个文件取不到不该让整次导出白跑
                missing[asset["id"]] = f"{name} [{key}] {exc}"
        for name, rows in data.items():
            bundle.writestr(f"data/{name}.json", json.dumps(rows, ensure_ascii=False))
        manifest = {
            "format": FORMAT_VERSION,
            "exported_at": datetime.datetime.now().astimezone().isoformat(),
            "workspace": workspace,
            "product": product,
            "latest_migration": latest_migration,
            "counts": {name: len(rows) for name, rows in data.items()},
            "files": stored,
            "missing_files": missing,
        }
        bundle.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    os.replace(partial, args.output)

    live = [row for row in data["requirements"] if not row.get("deleted_at")]
    print(f"工作区：{workspace['name']}（{workspace['slug']}），迁移版本：{latest_migration}")
    print(f"产品：{product['name']}（{product['identifier']}）")
    print(
        f"需求 {len(live)} 条（另带历史引用到的已删除需求 {len(data['requirements']) - len(live)} 条），"
        f"模块 {len(data['requirement_modules'])} 个"
    )
    print(
        f"版本 {len(data['requirement_versions'])} 条，变更单 {len(data['requirement_change_requests'])} 张"
        f"（变更项 {len(data['requirement_change_items'])}，审批记录 {len(data['requirement_change_approvals'])}）"
    )
    print(f"涉及人员 {len(data['users'])} 个，附件 {len(stored)} 个，共 {total_bytes / 1024 / 1024:.1f} MB")
    if missing:
        print(f"  ! {len(missing)} 个文件没取到（导入时这些附件会缺失）：")
        for detail in list(missing.values())[:20]:
            print(f"    - {detail}")
    print(f"已导出：{args.output}")


# ---------------------------------------------------------------------------
# 导入
# ---------------------------------------------------------------------------


class ImportAbort(Exception):
    pass


class DryRunRollback(Exception):
    pass


@contextlib.contextmanager
def keep_timestamps(model):
    """让 created_at / updated_at 按给定值落库（否则 auto_now 会改成导入时刻）。"""
    saved = []
    for field in model._meta.concrete_fields:
        if getattr(field, "auto_now", False) or getattr(field, "auto_now_add", False):
            saved.append((field, field.auto_now, field.auto_now_add))
            field.auto_now = field.auto_now_add = False
    try:
        yield
    finally:
        for field, auto_now, auto_now_add in saved:
            field.auto_now, field.auto_now_add = auto_now, auto_now_add


def field_signature(field_type, config):
    if field_type != "select":
        return (field_type, None)
    return (field_type, (config or {}).get("selection_mode") == "multiple")


def depth_order(rows, parent_key):
    by_id = {row["id"]: row for row in rows}

    def depth(row, seen=()):
        parent = by_id.get(row.get(parent_key))
        if parent is None or parent["id"] in seen:
            return 0
        return depth(parent, seen + (row["id"],)) + 1

    return sorted(rows, key=lambda row: (depth(row), row.get("sort_order") or 0, row.get("created_at") or ""))


class Importer:
    def __init__(
        self,
        bundle_path,
        manifest,
        data,
        workspace,
        target,
        operator,
        commit,
        email_domains,
        email_map=None,
        root_module=None,
    ):
        self.bundle_path = bundle_path
        self.manifest = manifest
        self.data = data
        self.workspace = workspace
        self.workspace_id = str(workspace.id)
        self.target = target
        self.target_id = str(target.id)
        self.operator = operator
        self.operator_id = str(operator.id)
        self.commit = commit
        self.email_domains = email_domains or {}
        self.email_map = email_map or {}
        self.root_module = (root_module or "").strip() or None
        self.source_product = manifest["product"]

        self.idmap = {}
        self.user_map = {}
        self.unmatched_users = []
        self.users_by_domain = []
        self.field_map = {}
        self.field_types = {row["id"]: row["field_type"] for row in data["requirement_fields"]}
        self.option_map = {}
        self.unmatched_fields = []
        self.lost_values = {}
        self.lost_options = {}
        self.cleared_members = 0
        self.revision_for = {}
        self.library_map = {}
        self.library_notes = []
        self.module_map = {}
        self.merged_modules = []
        self.created_modules = []
        self.seq_map = {}
        self.request_seq_map = {}
        self.asset_plan = {}
        self.reused_assets = []
        self.pending_uploads = []
        self.uploaded_files = 0
        self.dropped_attachments = 0
        self.skipped_approvals = []
        self.scope_rows = 0
        self.member_products = []
        self.lines = []

    def say(self, text=""):
        self.lines.append(text)

    # ---- 通用 ----

    def remap(self, value):
        if isinstance(value, str):
            return UUID_RE.sub(lambda match: self.idmap.get(match.group(0).lower(), match.group(0)), value)
        if isinstance(value, dict):
            return {self.remap(key): self.remap(item) for key, item in value.items()}
        if isinstance(value, list):
            return [self.remap(item) for item in value]
        return value

    def user(self, source_id, fallback=None):
        if not source_id:
            return None
        return self.user_map.get(source_id, fallback)

    def audit(self, row):
        return {
            "created_by_id": self.user(row.get("created_by_id"), self.operator_id),
            "updated_by_id": self.user(row.get("updated_by_id"), self.operator_id),
        }

    def allocate(self, model, rows):
        ids = [row["id"] for row in rows]
        taken = set()
        for start in range(0, len(ids), BATCH_SIZE):
            taken.update(
                str(pk) for pk in model.all_objects.filter(id__in=ids[start : start + BATCH_SIZE]).values_list("id", flat=True)
            )
        for row in rows:
            self.idmap[row["id"]] = str(uuid.uuid4()) if row["id"] in taken else row["id"]

    def build(self, model, row, **overrides):
        values = self.remap(row)
        values.update(overrides)
        kwargs = {}
        for field in model._meta.concrete_fields:
            if field.attname in values:
                value = values[field.attname]
                kwargs[field.attname] = None if value is None else field.to_python(value)
        return model(**kwargs)

    def insert(self, model, objects):
        with keep_timestamps(model):
            model.all_objects.bulk_create(objects, batch_size=BATCH_SIZE)

    # ---- 步骤 ----

    def run(self):
        self.guard_reimport()
        self.map_users()
        self.map_types()
        self.map_libraries()
        self.allocate_ids()
        self.plan_assets()
        self.insert_modules()
        self.insert_change_requests()
        self.insert_change_items()
        self.insert_requirements()
        self.insert_versions()
        self.insert_approvals()
        self.insert_assets()
        self.insert_scopes()
        self.check_people()
        self.check_files()

    def guard_reimport(self):
        from plane.db.models import Product, Requirement

        # 锁住目标产品行：导入期间别人新建需求会和这里分配的编号撞
        list(Product.objects.filter(id=self.target_id).select_for_update().values_list("id", flat=True))
        ids = [row["id"] for row in self.data["requirements"]]
        already = Requirement.all_objects.filter(id__in=ids, product_id=self.target_id).count()
        if already:
            raise ImportAbort(f"目标「{self.target.name}」里已有 {already} 条同 id 的需求，看起来之前导过，停止以免重复。")

    def map_users(self):
        from django.db.models.functions import Lower

        from plane.db.models import User

        candidates = {}
        for row in self.data["users"]:
            email = (row.get("email") or "").strip().lower()
            mapped = self.email_map.get(email)
            local, _, domain = email.rpartition("@")
            alias = self.email_domains.get(domain)
            candidates[row["id"]] = [
                item for item in (mapped, email, f"{local}@{alias}" if local and alias else "") if item
            ]
        wanted = {email for emails in candidates.values() for email in emails}
        targets = {
            email: (str(pk), name)
            for email, pk, name in User.objects.annotate(email_lower=Lower("email"))
            .filter(email_lower__in=wanted)
            .values_list("email_lower", "id", "display_name")
        }
        for row in self.data["users"]:
            emails = candidates[row["id"]]
            hit = next((email for email in emails if email in targets), None)
            if hit is None:
                self.unmatched_users.append(row)
                continue
            target_id, target_name = targets[hit]
            self.user_map[row["id"]] = self.idmap[row["id"]] = target_id
            if hit != (row.get("email") or "").strip().lower():
                self.users_by_domain.append((row, hit, target_name))

    def map_types(self):
        from plane.db.models import RequirementField, RequirementType
        from plane.utils.requirement_schema import ensure_schema_revision

        types = {row["id"]: row for row in self.data["requirement_types"]}
        self.say("需求类型：")
        for type_id, row in types.items():
            scoped = RequirementType.objects.filter(workspace=self.workspace)
            target = scoped.filter(id=type_id).first() or scoped.filter(name=row["name"]).first()
            if target is None:
                raise ImportAbort(f"本环境没有需求类型「{row['name']}」（{type_id}），请先在模板中心建好或导入。")
            self.idmap[type_id] = str(target.id)
            # 历史版本 / 变更项都指向目标类型的当前修订：字段 id 已换成目标的，按目标字段树渲染
            self.revision_for[type_id] = str(ensure_schema_revision(target, actor=self.operator).id)

            existing = list(RequirementField.objects.filter(requirement_type=target))
            by_id = {str(field.id): field for field in existing}
            by_name = {(str(field.parent_field_id) if field.parent_field_id else None, field.name): field for field in existing}
            fields = depth_order(
                [field for field in self.data["requirement_fields"] if field["requirement_type_id"] == type_id],
                "parent_field_id",
            )
            matched = 0
            for field in fields:
                parent_id = None
                if field.get("parent_field_id"):
                    parent_id = self.field_map.get(field["parent_field_id"])
                    if parent_id is None:
                        self.unmatched_fields.append(field)
                        continue
                match = by_id.get(field["id"])
                if match is not None and (str(match.parent_field_id) if match.parent_field_id else None) != parent_id:
                    match = None
                if match is None:
                    candidate = by_name.get((parent_id, field["name"]))
                    if candidate is not None and field_signature(candidate.field_type, candidate.config) == field_signature(
                        field["field_type"], field.get("config")
                    ):
                        match = candidate
                if match is None:
                    self.unmatched_fields.append(field)
                    continue
                matched += 1
                self.field_map[field["id"]] = self.idmap[field["id"]] = str(match.id)
                if field["field_type"] == "select":
                    self.map_options(field, match)
            note = f"  {row['name']} → {target.name}，字段对上 {matched} 个"
            if target.name != row["name"]:
                note += "（目标类型名称不同，按 id 对上）"
            self.say(note)

    def map_options(self, field, match):
        options = (match.config or {}).get("options") or []
        ids = {str(option.get("id")) for option in options}
        by_label = {option.get("label"): str(option.get("id")) for option in options}
        for option in (field.get("config") or {}).get("options") or []:
            option_id = str(option.get("id"))
            if option_id in ids:
                self.option_map[option_id] = option_id
            elif option.get("label") in by_label:
                self.option_map[option_id] = by_label[option["label"]]

    def map_libraries(self):
        from plane.db.models import Requirement, RequirementLibrary

        titles = {}
        for row in self.data["library_items"]:
            titles[(row["library_id"], row["sequence_id"])] = row["title"]
        for row in self.data["requirement_libraries"]:
            scoped = RequirementLibrary.objects.filter(workspace=self.workspace)
            target = scoped.filter(id=row["id"]).first() or scoped.filter(name=row["name"]).first()
            if target is None:
                self.library_notes.append(f"  ! 本环境没有标准库「{row['name']}」，这些需求去掉来源（再从库导入会重复）")
                continue
            self.library_map[row["id"]] = self.idmap[row["id"]] = str(target.id)
            used = sorted(
                {req["source_sequence_id"] for req in self.data["requirements"] if req.get("source_library_id") == row["id"]}
            )
            target_titles = dict(
                Requirement.objects.filter(library=target, sequence_id__in=used).values_list("sequence_id", "title")
            )
            absent = [seq for seq in used if seq not in target_titles]
            differ = [
                seq for seq in used if seq in target_titles and titles.get((row["id"], seq)) not in (None, target_titles[seq])
            ]
            note = f"  标准库「{row['name']}」→ 本环境「{target.name}」，引用序号 {len(used)} 个"
            if absent:
                note += f"，本环境库里没有的 {len(absent)} 个"
            if differ:
                note += f"，标题与源库不一致的 {len(differ)} 个（{'、'.join(map(str, differ[:10]))}）"
            self.library_notes.append(note)

    def allocate_ids(self):
        from django.db.models import Max

        from plane.db.models import (
            Requirement,
            RequirementChangeApproval,
            RequirementChangeItem,
            RequirementChangeRequest,
            RequirementVersion,
        )

        # 模块不在这里分配：insert_modules 里按「并入已有 / 新建」定 id
        data = self.data
        self.allocate(Requirement, data["requirements"])
        self.allocate(RequirementChangeRequest, data["requirement_change_requests"])
        self.allocate(RequirementChangeItem, data["requirement_change_items"])
        self.allocate(RequirementChangeApproval, data["requirement_change_approvals"])
        self.allocate(RequirementVersion, data["requirement_versions"])

        # 编号永不复用：基数取含已删除行的最大值
        base = Requirement.all_objects.filter(product_id=self.target_id).aggregate(value=Max("sequence_id"))["value"] or 0
        for offset, row in enumerate(sorted(data["requirements"], key=lambda row: row["sequence_id"]), start=1):
            self.seq_map[row["id"]] = base + offset
        self.sequence_base = base
        requests = RequirementChangeRequest.all_objects.filter(product_id=self.target_id)
        base = requests.aggregate(value=Max("sequence_id"))["value"] or 0
        requests = sorted(data["requirement_change_requests"], key=lambda row: row.get("sequence_id") or 0)
        for offset, row in enumerate(requests, start=1):
            self.request_seq_map[row["id"]] = base + offset
        self.request_base = base

    def plan_assets(self):
        """每个资产：目标已有同一个文件就直接引用，否则新建（id 能沿用就沿用）。"""
        from plane.db.models import FileAsset, Product, RequirementLibrary
        from plane.settings.storage import S3Storage

        files = set(self.manifest.get("files") or [])
        storage = None
        self.assets_to_create = []
        self.assets_without_file = []
        for row in self.data["file_assets"]:
            if row.get("entity_type") != ATTACHMENT_ENTITY:
                self.assets_without_file.append((row, f"类型 {row.get('entity_type')} 不是需求附件，未处理"))
                continue
            existing = FileAsset.all_objects.filter(id=row["id"]).first()
            if existing is not None and self.reusable(existing, row, Product, RequirementLibrary):
                storage = storage or S3Storage()
                if self.object_exists(storage, existing.storage_key):
                    self.asset_plan[row["id"]] = row["id"]
                    self.reused_assets.append(row)
                    continue
            if row["id"] not in files:
                self.assets_without_file.append((row, "导出包里没有文件"))
                continue
            new_id = str(uuid.uuid4()) if existing is not None else row["id"]
            self.asset_plan[row["id"]] = self.idmap[row["id"]] = new_id
            self.assets_to_create.append(row)

    @staticmethod
    def object_exists(storage, key):
        try:
            storage.s3_client.head_object(Bucket=storage.aws_storage_bucket_name, Key=key)
        except Exception:
            return False
        return True

    def reusable(self, existing, row, Product, RequirementLibrary):
        if existing.deleted_at or existing.is_deleted or not existing.is_uploaded:
            return False
        if existing.entity_type != ATTACHMENT_ENTITY or str(existing.workspace_id) != self.workspace_id:
            return False
        if int(existing.size or 0) != int(row.get("size") or 0) or not existing.storage_key:
            return False
        owner = existing.entity_identifier
        return bool(owner) and (
            Product.objects.filter(id=owner, workspace_id=self.workspace_id).exists()
            or RequirementLibrary.objects.filter(id=owner, workspace_id=self.workspace_id).exists()
        )

    # ---- 内容转换 ----

    def convert_value(self, field_id, value):
        field_type = self.field_types.get(field_id)
        if field_type == "select":
            def option(item):
                mapped = self.option_map.get(str(item))
                if mapped is None and not is_empty(item):
                    self.lost_options[field_id] = self.lost_options.get(field_id, 0) + 1
                return mapped

            if isinstance(value, list):
                return [mapped for mapped in (option(item) for item in value) if mapped]
            return option(value) if not is_empty(value) else value
        if field_type == "member":
            def member(item):
                mapped = self.user(item)
                if mapped is None and item:
                    self.cleared_members += 1
                return mapped

            if isinstance(value, list):
                return [mapped for mapped in (member(item) for item in value) if mapped]
            return member(value) if isinstance(value, str) else value
        return self.remap(value)

    def convert_data(self, data):
        if not isinstance(data, dict):
            return data
        result = {}
        for key, value in data.items():
            target = self.field_map.get(key)
            if target is None:
                if not is_empty(value):
                    self.lost_values[key] = self.lost_values.get(key, 0) + 1
                continue
            if self.field_types.get(key) == "form" and isinstance(value, list):
                rows = []
                for item in value:
                    if not isinstance(item, dict):
                        continue
                    values = {}
                    for sub_key, sub_value in (item.get("values") or {}).items():
                        sub_target = self.field_map.get(sub_key)
                        if sub_target is None:
                            if not is_empty(sub_value):
                                self.lost_values[sub_key] = self.lost_values.get(sub_key, 0) + 1
                            continue
                        values[sub_target] = self.convert_value(sub_key, sub_value)
                    rows.append(dict(item, values=values))
                result[target] = rows
            else:
                result[target] = self.convert_value(key, value)
        return result

    def convert_attachments(self, attachments):
        if not isinstance(attachments, list):
            return attachments
        result = []
        for item in attachments:
            if not isinstance(item, dict):
                continue
            asset_id = self.asset_plan.get(str(item.get("asset_id")))
            if asset_id is None:
                self.dropped_attachments += 1
                continue
            result.append(dict(item, asset_id=asset_id, created_by=self.user(item.get("created_by"), self.operator_id)))
        return result

    def library_pair(self, library_id, sequence_id):
        mapped = self.library_map.get(library_id) if library_id else None
        return (mapped, sequence_id) if mapped else (None, None)

    def convert_snapshot(self, snapshot):
        if not isinstance(snapshot, dict):
            return snapshot
        rest = {key: value for key, value in snapshot.items() if key not in ("data", "attachments")}
        result = self.remap(rest)
        if "data" in snapshot:
            result["data"] = self.convert_data(snapshot["data"])
        if "attachments" in snapshot:
            result["attachments"] = self.convert_attachments(snapshot["attachments"])
        if "assignee_id" in snapshot:
            result["assignee_id"] = self.user(snapshot.get("assignee_id"))
        if "sequence_id" in snapshot and snapshot.get("id") in self.seq_map:
            result["sequence_id"] = self.seq_map[snapshot["id"]]
        if "source_library_id" in snapshot:
            result["source_library_id"], result["source_sequence_id"] = self.library_pair(
                snapshot.get("source_library_id"), snapshot.get("source_sequence_id")
            )
        if "parent_id" in snapshot and snapshot.get("parent_id") and snapshot["parent_id"] not in self.seq_map:
            result["parent_id"] = None
        return result

    # ---- 写入 ----

    def insert_modules(self):
        from plane.db.models import RequirementModule

        existing = list(RequirementModule.objects.filter(product_id=self.target_id))
        by_key = {(str(module.parent_id) if module.parent_id else None, module.name): module for module in existing}
        root_anchor = None
        if self.root_module:
            root_anchor = by_key.get((None, self.root_module))
            if root_anchor is None:
                raise ImportAbort(
                    f"目标「{self.target.name}」（{self.target.identifier}）没有名为「{self.root_module}」的需求一级模块"
                    "（请检查目标产品的产品模板配置）"
                )
        taken = set(
            str(pk)
            for pk in RequirementModule.all_objects.filter(id__in=[row["id"] for row in self.data["requirement_modules"]]).values_list(
                "id", flat=True
            )
        )
        to_create = []
        for row in depth_order(self.data["requirement_modules"], "parent_id"):
            parent_id = None
            if row.get("parent_id"):
                parent_id = self.module_map.get(row["parent_id"])
                if parent_id is None:
                    continue  # 父模块已删的残留
            elif root_anchor is not None:
                if row["name"] == self.root_module:
                    self.module_map[row["id"]] = self.idmap[row["id"]] = str(root_anchor.id)
                    self.merged_modules.append(row)
                    continue
                parent_id = str(root_anchor.id)
            hit = by_key.get((parent_id, row["name"]))
            if hit is not None:
                self.module_map[row["id"]] = self.idmap[row["id"]] = str(hit.id)
                self.merged_modules.append(row)
                continue
            new_id = str(uuid.uuid4()) if row["id"] in taken else row["id"]
            self.module_map[row["id"]] = self.idmap[row["id"]] = new_id
            module = self.build(
                RequirementModule,
                row,
                id=new_id,
                workspace_id=self.workspace_id,
                product_id=self.target_id,
                library_id=None,
                parent_id=parent_id,
                category_module_id=None,
                **self.audit(row),
            )
            by_key[(parent_id, row["name"])] = module
            to_create.append(module)
            self.created_modules.append(row)
        self.insert(RequirementModule, to_create)

    def insert_change_requests(self):
        from plane.db.models import RequirementChangeRequest

        objects = []
        for row in self.data["requirement_change_requests"]:
            # 里面既有自定义字段 id，也有内置列名（description_html / attachments / assignee_id …）：
            # 字段 id 换成目标的、对不上的去掉，内置列名原样保留
            changed = sorted(
                {
                    self.field_map[item] if item in self.field_map else item
                    for item in row.get("changed_field_ids") or []
                    if item in self.field_map or item not in self.field_types
                }
            )
            objects.append(
                self.build(
                    RequirementChangeRequest,
                    row,
                    workspace_id=self.workspace_id,
                    product_id=self.target_id,
                    project_id=None,
                    sequence_id=self.request_seq_map[row["id"]],
                    changed_field_ids=changed,
                    **self.audit(row),
                )
            )
        self.insert(RequirementChangeRequest, objects)

    def insert_change_items(self):
        from plane.db.models import RequirementChangeItem

        objects = []
        for row in self.data["requirement_change_items"]:
            objects.append(
                self.build(
                    RequirementChangeItem,
                    {key: value for key, value in row.items() if key not in ("before_snapshot", "proposed_snapshot")},
                    target_id=self.idmap.get(row["target_id"], row["target_id"]),
                    requirement_type_id=self.idmap[row["requirement_type_id"]],
                    schema_revision_id=self.revision_for[row["requirement_type_id"]],
                    before_snapshot=self.convert_snapshot(row.get("before_snapshot")),
                    proposed_snapshot=self.convert_snapshot(row.get("proposed_snapshot")),
                    **self.audit(row),
                )
            )
        self.insert(RequirementChangeItem, objects)

    def insert_requirements(self):
        from plane.db.models import Requirement

        item_ids = {row["id"] for row in self.data["requirement_change_items"]}
        requirement_ids = {row["id"] for row in self.data["requirements"]}
        self.unassigned = 0
        objects = []
        for row in self.data["requirements"]:
            library_id, library_sequence = self.library_pair(row.get("source_library_id"), row.get("source_sequence_id"))
            assignee = self.user(row.get("assignee_id"))
            if row.get("assignee_id") and assignee is None:
                self.unassigned += 1
            pending = row.get("pending_change_item_id")
            source = {key: value for key, value in row.items() if key not in ("data", "attachments")}
            objects.append(
                self.build(
                    Requirement,
                    source,
                    workspace_id=self.workspace_id,
                    product_id=self.target_id,
                    project_id=None,
                    library_id=None,
                    requirement_type_id=self.idmap[row["requirement_type_id"]],
                    sequence_id=self.seq_map[row["id"]],
                    module_id=self.module_map.get(row.get("module_id")) if row.get("module_id") else None,
                    parent_id=self.idmap[row["parent_id"]] if row.get("parent_id") in requirement_ids else None,
                    assignee_id=assignee,
                    data=self.convert_data(row.get("data") or {}),
                    attachments=self.convert_attachments(row.get("attachments") or []),
                    pending_change_item_id=self.idmap[pending] if pending in item_ids else None,
                    source_library_id=library_id,
                    source_sequence_id=library_sequence,
                    origin_requirement_id=None,
                    origin_product_id=None,
                    origin_sequence_id=None,
                    sub_sequence_id=None,
                    code=None,
                    **self.audit(row),
                )
            )
        self.insert(Requirement, objects)

    def insert_versions(self):
        from plane.db.models import RequirementVersion

        objects = []
        for row in self.data["requirement_versions"]:
            approvers = [self.user_map[item] for item in row.get("approved_by") or [] if item in self.user_map]
            objects.append(
                self.build(
                    RequirementVersion,
                    {key: value for key, value in row.items() if key != "snapshot"},
                    workspace_id=self.workspace_id,
                    product_id=self.target_id,
                    project_id=None,
                    target_id=self.idmap.get(row["target_id"], row["target_id"]),
                    requirement_type_id=self.idmap[row["requirement_type_id"]],
                    schema_revision_id=self.revision_for[row["requirement_type_id"]],
                    snapshot=self.convert_snapshot(row["snapshot"]),
                    approved_by=approvers,
                    **self.audit(row),
                )
            )
        self.insert(RequirementVersion, objects)

    def insert_approvals(self):
        from plane.db.models import RequirementChangeApproval

        objects = []
        for row in self.data["requirement_change_approvals"]:
            approver = self.user(row.get("approver_id"))
            if approver is None:
                self.skipped_approvals.append(row)
                continue
            objects.append(self.build(RequirementChangeApproval, row, approver_id=approver, **self.audit(row)))
        self.insert(RequirementChangeApproval, objects)

    def check_people(self):
        """待审批单的审批人对不上 → 单子没人能审，落库时拦下；
        负责人 / 待审批人看不到目标产品集 → 只报告（导入后把人加进关联项目即可，不用重导）。"""
        from plane.app.views.requirement.mixins import can_view_requirements
        from plane.db.models import User
        from plane.utils.product import can_view_product

        users = {row["id"]: row for row in self.data["users"]}
        pending_requests = {
            row["id"] for row in self.data["requirement_change_requests"] if row["status"] == "pending"
        }
        pending_approvals = [
            row
            for row in self.data["requirement_change_approvals"]
            if row["change_request_id"] in pending_requests and not row.get("action")
        ]
        self.blocking_approvers = sorted(
            {
                users.get(row["approver_id"], {}).get("display_name") or row["approver_id"]
                for row in pending_approvals
                if self.user(row["approver_id"]) is None
            }
        )

        roles = {}
        for row in pending_approvals:
            roles.setdefault(row["approver_id"], set()).add("待审批人")
        for row in self.data["requirements"]:
            if row.get("assignee_id") and not row.get("deleted_at"):
                roles.setdefault(row["assignee_id"], set()).add("负责人")
        self.people_without_access = []
        for source_id, labels in roles.items():
            target_id = self.user(source_id)
            if target_id is None:
                continue
            # 可见性按 user 对象缓存，每次取新对象
            if not can_view_product(User.objects.get(id=target_id), self.target):
                problem = "看不到产品集（审批、打开需求都会 404）"
            elif not can_view_requirements(User.objects.get(id=target_id), self.target):
                problem = "能看到产品集，但没有「需求 · 查看」权限（能打开、审批自己的变更单，看不了需求列表）"
            else:
                continue
            name = users.get(source_id, {}).get("display_name") or source_id
            self.people_without_access.append((name, "、".join(sorted(labels)), problem))

    def insert_assets(self):
        from plane.db.models import FileAsset

        to_datetime = FileAsset._meta.get_field("created_at").to_python
        for row in self.assets_to_create:
            attributes = row.get("attributes") or {}
            asset = FileAsset(
                id=self.asset_plan[row["id"]],
                workspace_id=self.workspace_id,
                entity_type=ATTACHMENT_ENTITY,
                # 需求附件挂在归属方（产品 / 产品集）上，路径由它决定
                entity_identifier=self.target_id,
                attributes=attributes,
                size=row.get("size") or 0,
                is_uploaded=True,
                storage_metadata=row.get("storage_metadata") or {},
                # 小网过来的文件按小网算（与之前迁来的文件同一口径）
                network_zone="lan",
                updated_by_id=self.user(row.get("updated_by_id"), self.operator_id),
                created_at=to_datetime(row["created_at"]),
                updated_at=to_datetime(row["updated_at"]),
            )
            with keep_timestamps(FileAsset):
                asset.save(created_by_id=self.user(row.get("created_by_id"), self.operator_id))
            key = asset.storage_key
            if not key:
                raise ImportAbort(f"附件 {attributes.get('name')}（{row['id']}）没能生成存储路径")
            self.pending_uploads.append((row["id"], key, attributes.get("type") or "application/octet-stream"))

    def insert_scopes(self):
        from plane.db.models import Product, RequirementProductScope

        if not self.target.is_set:
            return
        self.member_products = list(
            Product.objects.filter(product_set_id=self.target_id, is_set=False).order_by("product_set_joined_at", "created_at")
        )
        objects = [
            RequirementProductScope(
                workspace_id=self.workspace_id,
                requirement_id=self.idmap[row["id"]],
                product_id=product.id,
                created_by_id=self.operator_id,
                updated_by_id=self.operator_id,
            )
            for row in self.data["requirements"]
            if not row.get("deleted_at")
            for product in self.member_products
        ]
        RequirementProductScope.objects.bulk_create(objects, batch_size=BATCH_SIZE)
        self.scope_rows = len(objects)

    def check_files(self):
        if not self.pending_uploads:
            return
        from plane.settings.storage import S3Storage

        with zipfile.ZipFile(self.bundle_path) as bundle:
            names = set(bundle.namelist())
        absent = [source_id for source_id, _, _ in self.pending_uploads if f"files/{source_id}" not in names]
        if absent:
            raise ImportAbort(f"导出包里缺 {len(absent)} 个文件，例如 {absent[0]}")
        storage = S3Storage()
        storage.s3_client.head_bucket(Bucket=storage.aws_storage_bucket_name)
        clashes = [key for _, key, _ in self.pending_uploads if self.object_exists(storage, key)]
        if clashes:
            raise ImportAbort(f"对象存储里已有 {len(clashes)} 个同路径文件（会被覆盖），例如 {clashes[0]}")

    def upload_files(self):
        from plane.settings.storage import S3Storage

        storage = S3Storage()
        with zipfile.ZipFile(self.bundle_path) as bundle:
            for source_id, key, content_type in self.pending_uploads:
                with bundle.open(f"files/{source_id}") as source:
                    storage.s3_client.upload_fileobj(
                        source, storage.aws_storage_bucket_name, key, ExtraArgs={"ContentType": content_type}
                    )
                self.uploaded_files += 1

    # ---- 报告 ----

    def display(self, identifier, sequence):
        return f"{identifier}-{sequence}"

    def write_number_map(self, path):
        source_identifier = self.source_product.get("identifier") or self.source_product["name"]
        with open(path, "w", newline="", encoding="utf-8-sig") as handle:
            writer = csv.writer(handle)
            writer.writerow(["类别", "原编号", "新编号", "标题 / 原因", "备注"])
            for row in sorted(self.data["requirements"], key=lambda row: row["sequence_id"]):
                writer.writerow(
                    [
                        "需求",
                        self.display(source_identifier, row["sequence_id"]),
                        self.display(self.target.identifier, self.seq_map[row["id"]]),
                        row.get("title") or "",
                        "已删除（历史引用）" if row.get("deleted_at") else "",
                    ]
                )
            for row in sorted(self.data["requirement_change_requests"], key=lambda row: row.get("sequence_id") or 0):
                writer.writerow(
                    [
                        "变更单",
                        f"CR-{row.get('sequence_id')}",
                        f"CR-{self.request_seq_map[row['id']]}",
                        (row.get("reason") or "")[:80],
                        row.get("status") or "",
                    ]
                )

    def summarize(self):
        data = self.data
        live = [row for row in data["requirements"] if not row.get("deleted_at")]
        deleted = len(data["requirements"]) - len(live)
        source_identifier = self.source_product.get("identifier") or self.source_product["name"]
        first, last = self.sequence_base + 1, self.sequence_base + len(data["requirements"])

        self.say()
        for note in self.library_notes:
            self.say(note)
        self.say()
        self.say(
            f"需求 {len(live)} 条 + 历史引用的已删除需求 {deleted} 条："
            f"编号 {source_identifier}-* → {self.target.identifier}-{first} ~ {self.target.identifier}-{last}"
            f"（目标原最大编号 {self.sequence_base}）"
        )
        states = {}
        for row in live:
            if row.get("pending_change_item_id"):
                state = "评审中"
            elif row.get("approved_version") is None:
                state = "草稿"
            elif row.get("version") != row.get("approved_row_version"):
                state = "通过后又改过"
            else:
                state = "已通过"
            states[state] = states.get(state, 0) + 1
        self.say("  评审状态：" + "，".join(f"{name} {count}" for name, count in states.items()))
        self.say(
            f"模块 {len(data['requirement_modules'])} 个：并入已有 {len(self.merged_modules)}，新建 {len(self.created_modules)}"
        )
        if self.root_module:
            self.say(f"  原一级模块已统一挂入受控一级模块「{self.root_module}」下")
        elif self.target.product_template_id:
            roots = [row["name"] for row in self.created_modules if not row.get("parent_id")]
            if roots:
                self.say(f"  ! 目标有产品大类，新建了大类之外的一级模块：{'、'.join(roots)}")
        self.say(
            f"变更单 {len(data['requirement_change_requests'])} 张（CR 号接在 {self.request_base} 之后），"
            f"变更项 {len(data['requirement_change_items'])}，版本 {len(data['requirement_versions'])}，"
            f"审批记录 {len(data['requirement_change_approvals']) - len(self.skipped_approvals)}"
        )
        statuses = {}
        for row in data["requirement_change_requests"]:
            statuses[row["status"]] = statuses.get(row["status"], 0) + 1
        self.say("  变更单状态：" + "，".join(f"{name} {count}" for name, count in sorted(statuses.items())))
        if self.target.is_set:
            names = "、".join(product.identifier or product.name for product in self.member_products) or "（产品集里还没有产品）"
            self.say(f"使用范围：{len(live)} 条 × 集内产品 {len(self.member_products)} 个（{names}）= {self.scope_rows} 行")
        else:
            self.say("目标是普通产品，不设使用范围")
        self.say(
            f"附件 {len(data['file_assets'])} 个：复用本环境已有 {len(self.reused_assets)}，"
            f"新建 {len(self.assets_to_create)}"
            + (f"，已上传 {self.uploaded_files}" if self.commit else "（预检不上传）")
        )
        for row, reason in self.assets_without_file:
            self.say(f"  ! {(row.get('attributes') or {}).get('name') or row['id']}：{reason}")
        if self.dropped_attachments:
            self.say(f"  ! 需求 / 历史里引用了但没导入的附件：{self.dropped_attachments} 处（已从附件列表去掉）")

        if self.unmatched_fields:
            self.say("对不上的字段（值已丢弃，括号里是有值的条数）：")
            for field in self.unmatched_fields:
                note = "源环境已删除" if field.get("deleted_at") else "本环境没有同名同类型字段"
                self.say(f"  - {field['name']}（{field['field_type']}，{note}）：{self.lost_values.get(field['id'], 0)}")
        if self.lost_options:
            self.say("选择项对不上、已丢弃的值：" + "，".join(f"{key} {count}" for key, count in self.lost_options.items()))

        users = data["users"]
        self.say(f"人员 {len(users)} 个：对上 {len(self.user_map)} 个")
        if self.users_by_domain:
            self.say(f"  其中换邮箱域名后对上的 {len(self.users_by_domain)} 个（请核对是不是同一个人）：")
            for row, email, target_name in self.users_by_domain:
                source_name = row.get("display_name") or ""
                note = "" if (target_name or "") == source_name else f"  ← 本环境姓名：{target_name or '（空）'}"
                self.say(f"    - {source_name} {row.get('email')} → {email}{note}")
        if self.unmatched_users:
            self.say(f"  ! 对不上的 {len(self.unmatched_users)} 个（创建人等记为 {self.operator.email}，负责人置空）：")
            for row in self.unmatched_users[:30]:
                self.say(f"    - {row.get('display_name') or ''} {row.get('email') or row['id']}")
        if self.unassigned:
            self.say(f"  ! 负责人对不上、已置空：{self.unassigned} 条需求")
        if self.cleared_members:
            self.say(f"  ! 成员字段里对不上的人、已置空：{self.cleared_members} 处")
        if self.skipped_approvals:
            pending = sum(1 for row in self.skipped_approvals if not row.get("action"))
            self.say(f"  ! 审批人对不上、跳过的审批记录 {len(self.skipped_approvals)} 条（其中未审批 {pending} 条）")
        if self.blocking_approvers:
            self.say(
                f"  ! 待审批变更单的审批人对不上：{'、'.join(self.blocking_approvers)}"
                "（这些单子导过去没人能审，--commit 会被拦下）"
            )
        if self.people_without_access:
            self.say(f"  ! 在本环境看不全这些需求的人 {len(self.people_without_access)} 个（把他们加进关联到「{self.target.name}」的项目即可，不用重导）：")
            for name, labels, problem in self.people_without_access:
                self.say(f"    - {name}（{labels}）：{problem}")
        else:
            self.say("  负责人、待审批人在本环境都能看到这些需求")


def cmd_import(args):
    from crum import impersonate
    from django.db import connection, transaction
    from django.db.models import Q

    from plane.db.models import Product, User, Workspace

    workspace = Workspace.objects.filter(slug=args.workspace).first()
    if workspace is None:
        sys.exit(f"本环境没有工作区 {args.workspace}，可选：{'、'.join(Workspace.objects.values_list('slug', flat=True))}")
    operator = User.objects.filter(email__iexact=args.operator_email).first()
    if operator is None:
        sys.exit(f"本环境没有邮箱为 {args.operator_email} 的用户")
    targets = list(
        Product.objects.filter(workspace=workspace).filter(Q(identifier__iexact=args.target) | Q(name=args.target))
    )
    if len(targets) != 1:
        sys.exit(f"本环境按编号 / 名称找到 {len(targets)} 个产品 / 产品集「{args.target}」，需要正好 1 个。")
    target = targets[0]

    with zipfile.ZipFile(args.input) as bundle:
        manifest = json.loads(bundle.read("manifest.json"))
        if manifest.get("format") != FORMAT_VERSION:
            sys.exit(f"导出包格式版本 {manifest.get('format')} 与本脚本（{FORMAT_VERSION}）不一致")
        data = {name: json.loads(bundle.read(f"data/{name}.json")) for name in manifest["counts"]}

    source = manifest["product"]
    print(
        f"导出包：{source['name']}（{source['identifier']}），导出于 {manifest['exported_at']}，"
        f"源迁移版本 {manifest.get('latest_migration')}"
    )
    print(f"目标数据库：{describe_database()}")
    print(
        f"目标：{'产品集' if target.is_set else '产品'}「{target.name}」（{target.identifier}），"
        f"工作区 {workspace.slug}，操作人 {operator.email}"
    )
    print("模式：" + ("落库" if args.commit else "预检（不写入，加 --commit 才落库）"))

    importer = Importer(
        args.input,
        manifest,
        data,
        workspace,
        target,
        operator,
        args.commit,
        args.email_domain,
        email_map=args.email_map,
        root_module=args.root_module,
    )
    try:
        with impersonate(operator), transaction.atomic():
            importer.run()
            if args.commit and importer.blocking_approvers:
                raise ImportAbort(
                    f"待审批变更单的审批人在本环境对不上：{'、'.join(importer.blocking_approvers)}。"
                    "先让他们在本环境有账号（或用 --email-domain 对上）再导。"
                )
            # 外键延迟到提交才查；这里先查一遍，预检也能发现悬空引用
            connection.cursor().execute("SET CONSTRAINTS ALL IMMEDIATE")
            if args.commit:
                # 放在事务里最后做：文件传不上去，数据库这边整体回滚
                importer.upload_files()
            importer.summarize()
            if not args.commit:
                raise DryRunRollback
    except DryRunRollback:
        pass
    except Exception as exc:
        print("\n".join(importer.lines))
        if isinstance(exc, ImportAbort):
            sys.exit(f"导入中止，数据库未写入任何数据：{exc}")
        print("导入出错，数据库已整体回滚：", file=sys.stderr)
        raise

    print("\n".join(importer.lines))
    if args.number_map:
        importer.write_number_map(args.number_map)
        print(f"新旧编号对照：{args.number_map}")
    print()
    print("已导入。" if args.commit else "预检通过，未写入任何数据。确认无误后加 --commit 重新执行。")


def main():
    parser = argparse.ArgumentParser(description="产品需求跨环境搬运（源产品 → 本环境产品集 / 产品）")
    commands = parser.add_subparsers(dest="command", required=True)

    export = commands.add_parser("export", help="导出源环境一个产品的需求")
    export.add_argument("--workspace", required=True, help="源工作区 slug")
    export.add_argument("--product", required=True, help="源产品编号或名称，如 KF13AD01")
    export.add_argument("--source-dsn", help="源数据库连接串；不给就用所在环境的数据库配置")
    export.add_argument("--s3-endpoint", help="源对象存储地址；不给就用所在环境的配置")
    export.add_argument("--s3-access-key")
    export.add_argument("--s3-secret-key")
    export.add_argument("--s3-bucket", default="uploads")
    export.add_argument("--output", required=True, help="导出文件路径，如 /tmp/KF13AD01.zip")

    load = commands.add_parser("import", help="导入到本环境（默认只预检）")
    load.add_argument("--input", required=True, help="export 生成的 zip")
    load.add_argument("--workspace", required=True, help="导入到哪个工作区（slug）")
    load.add_argument("--target", required=True, help="目标产品集 / 产品的编号或名称")
    load.add_argument("--operator-email", required=True, help="操作人邮箱：对不上的创建人等记为此人")
    load.add_argument(
        "--email-domain",
        action="append",
        default=[],
        metavar="源域名=本环境域名",
        help="两边邮箱只差域名时用，如 security.kaifa.cn=kaifa.cn；可写多次",
    )
    load.add_argument(
        "--email-map",
        action="append",
        default=[],
        metavar="源邮箱=本环境邮箱",
        help="个别人员邮箱在两边不同时显式对应，如 a@security.kaifa.cn=a1@kaifa.cn；可写多次",
    )
    load.add_argument(
        "--root-module",
        metavar="一级模块名",
        help="把源产品原有一级需求模块全部挂到目标产品已有的该受控一级模块下（如 软件）",
    )
    load.add_argument("--number-map", help="输出新旧编号对照 csv")
    load.add_argument("--commit", action="store_true", help="真正写入；不加只预检")

    args = parser.parse_args()
    if args.command == "export":
        args.output = os.path.abspath(args.output)
    else:
        args.input = os.path.abspath(args.input)
        if args.number_map:
            args.number_map = os.path.abspath(args.number_map)
        domains = {}
        for item in args.email_domain:
            source, _, target = (part.strip().lstrip("@").lower() for part in item.partition("="))
            if not source or not target:
                parser.error(f"--email-domain 要写成 源域名=本环境域名，收到的是：{item}")
            domains[source] = target
        args.email_domain = domains
        email_map = {}
        for item in args.email_map:
            source, _, target = (part.strip().lower() for part in item.partition("="))
            if not source or not target:
                parser.error(f"--email-map 要写成 源邮箱=本环境邮箱，收到的是：{item}")
            email_map[source] = target
        args.email_map = email_map
    bootstrap()
    {"export": cmd_export, "import": cmd_import}[args.command](args)


if __name__ == "__main__":
    main()
