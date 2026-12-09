#!/usr/bin/env python
"""模板中心「标准需求库」「测试用例库」跨环境搬运（独立脚本，单文件拷到哪跑到哪）。

在 apps/api 目录（容器里是 /code）下执行，数据库与对象存储的连接沿用所在环境的配置：

    # 源环境：导出成一个 zip（只读，不改源环境任何数据）
    python template_library_transfer.py export --workspace <工作区slug> --output /tmp/libs.zip

    # 目标环境：先预检（默认，事务整体回滚、不上传文件），确认报告后加 --commit 落库
    python template_library_transfer.py import --input libs.zip --workspace <工作区slug> \
        --operator-email <导入操作人邮箱> [--email-domain 源域名=本环境域名] [--commit]

搬什么：
    标准需求库 = 库 + 模块树 + 条目（含自定义字段值、附件、富文本图片）
    模板用例库 = 库（is_template）+ 模块树 + 标签 + 用例 + 用例版本 + 附件 + 富文本图片
    顺带带上它们依赖的需求类型（含字段）与产品模板（含一级模块）。
不搬：用例评论、活动日志、用例与工作项的关联、通用字段库的绑定关系。

导入规则：
    - 本环境已有同名（或同一 id）的库：整库跳过，不动现有数据。
    - 需求类型 / 产品模板：本环境有同名的就复用。类型按「字段名 + 字段类型」对齐，
      本环境缺的字段、选项会补上，已有的定义不改；产品模板缺的一级模块会补上。
    - 人员按邮箱对应；对不上的：创建人 / 更新人 / 类型负责人记为操作人，
      负责人、维护人、成员字段的值置空。
      两边邮箱只是域名不同时加 --email-domain security.kaifa.cn=kaifa.cn（可写多次）：
      原邮箱对不上的，换成本环境域名再对一次，对上的人会在报告里逐个列出。
    - 行 id 尽量沿用源环境的；本环境已被占用时换新 id，引用处一并改写。

导出走原生 SQL（只认表名），不依赖源环境代码里有没有某个模型，
所以源环境版本比本脚本所在的仓库旧也能用。
"""

import argparse
import contextlib
import datetime
import json
import os
import re
import shutil
import sys
import uuid
import zipfile

FORMAT_VERSION = 1
BATCH_SIZE = 500
UUID_RE = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
)


def bootstrap():
    here = os.path.dirname(os.path.abspath(__file__))
    for base in (os.getcwd(), here, os.path.dirname(here)):
        if os.path.isfile(os.path.join(base, "manage.py")) and os.path.isdir(
            os.path.join(base, "plane")
        ):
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
    """把 value（行、JSON、HTML）里出现过的 UUID 都收进 found。"""
    if isinstance(value, str):
        found.update(match.lower() for match in UUID_RE.findall(value))
    elif isinstance(value, dict):
        for key, item in value.items():
            find_uuids(key, found)
            find_uuids(item, found)
    elif isinstance(value, list):
        for item in value:
            find_uuids(item, found)


def by_sort_order(row):
    return (row.get("sort_order") or 0, row.get("created_at") or "")


# ---------------------------------------------------------------------------
# 导出
# ---------------------------------------------------------------------------


class Reader:
    def __init__(self, cursor, tables):
        self.cursor = cursor
        self.tables = tables
        self.missing_tables = []

    def rows(self, table, where, params=(), columns="*"):
        if table not in self.tables:
            self.missing_tables.append(table)
            return []
        # row_to_json 让数据库自己把 uuid / 时间 / jsonb 序列化好，不依赖驱动版本
        self.cursor.execute(
            f"SELECT row_to_json(t)::text FROM (SELECT {columns} FROM {table} WHERE {where}) t",
            params,
        )
        return [json.loads(row[0]) for row in self.cursor.fetchall()]


def pick_workspace(reader, slug):
    workspaces = reader.rows(
        "workspaces", "deleted_at IS NULL", columns="id, slug, name"
    )
    if slug:
        matched = [ws for ws in workspaces if ws["slug"] == slug]
    else:
        matched = workspaces if len(workspaces) == 1 else []
    if len(matched) != 1:
        slugs = "、".join(ws["slug"] for ws in workspaces)
        sys.exit(f"请用 --workspace 指定工作区，可选：{slugs}")
    return matched[0]


def collect_export_data(reader, workspace):
    ws_id = workspace["id"]
    live = "deleted_at IS NULL"
    data = {}

    libraries = data["requirement_libraries"] = reader.rows(
        "requirement_libraries", f"workspace_id = %s::uuid AND {live}", [ws_id]
    )
    library_ids = [row["id"] for row in libraries]
    in_libraries = f"library_id = ANY(%s::uuid[]) AND {live}"
    data["requirement_modules"] = reader.rows(
        "requirement_modules", in_libraries, [library_ids]
    )
    requirements = data["requirements"] = reader.rows(
        "requirements", in_libraries, [library_ids]
    )
    type_ids = sorted({row["requirement_type_id"] for row in libraries + requirements})
    data["requirement_types"] = reader.rows(
        "requirement_types", "id = ANY(%s::uuid[])", [type_ids]
    )
    data["requirement_fields"] = reader.rows(
        "requirement_fields",
        f"requirement_type_id = ANY(%s::uuid[]) AND {live}",
        [type_ids],
    )
    data["product_categories"] = reader.rows(
        "product_categories", f"workspace_id = %s::uuid AND {live}", [ws_id]
    )
    data["product_category_modules"] = reader.rows(
        "product_category_modules", f"workspace_id = %s::uuid AND {live}", [ws_id]
    )
    # 标准库的分组模块（模板中心左栏那棵树）；源环境没有这张表时 rows() 返回空、库都落「未归类」
    data["requirement_library_modules"] = reader.rows(
        "requirement_library_modules", f"workspace_id = %s::uuid AND {live}", [ws_id]
    )

    repositories = data["test_repository"] = reader.rows(
        "test_repository",
        f"workspace_id = %s::uuid AND is_template AND {live}",
        [ws_id],
    )
    repository_ids = [row["id"] for row in repositories]
    in_repositories = f"repository_id = ANY(%s::uuid[]) AND {live}"
    data["test_modules"] = reader.rows("test_modules", in_repositories, [repository_ids])
    data["test_labels"] = reader.rows("test_labels", in_repositories, [repository_ids])
    cases = data["test_case"] = reader.rows(
        "test_case", in_repositories, [repository_ids]
    )
    case_ids = [row["id"] for row in cases]
    data["test_case_labels"] = reader.rows(
        "test_case_labels", "testcase_id = ANY(%s::uuid[])", [case_ids]
    )
    data["test_case_versions"] = reader.rows(
        "test_case_versions", f"case_id = ANY(%s::uuid[]) AND {live}", [case_ids]
    )

    # 附件按 case_id 找；富文本图片、需求附件只在内容里留了资产 id，
    # 所以把内容里出现过的 UUID 全拿去和 file_assets 对一遍
    referenced = set()
    find_uuids(
        [requirements, cases, data["test_case_versions"]], referenced
    )
    data["file_assets"] = reader.rows(
        "file_assets",
        f"workspace_id = %s::uuid AND {live} AND is_deleted = false"
        " AND (id = ANY(%s::uuid[]) OR case_id = ANY(%s::uuid[]))",
        [ws_id, sorted(referenced), case_ids],
    )

    # 人员同理；只取对应关系要用的几列，不带密码等敏感列
    referenced = set()
    find_uuids(data, referenced)
    data["users"] = reader.rows(
        "users",
        "id = ANY(%s::uuid[])",
        [sorted(referenced)],
        columns="id, email, display_name, first_name, last_name",
    )
    return data


def storage_keys(asset_ids):
    """资产 id -> 对象存储 key。key 由源环境自己的代码算，路径规则以它为准。"""
    from plane.db.models import FileAsset

    keys = {}
    for start in range(0, len(asset_ids), BATCH_SIZE):
        chunk = asset_ids[start : start + BATCH_SIZE]
        for asset in FileAsset.all_objects.filter(id__in=chunk):
            keys[str(asset.id)] = asset.storage_key or ""
    return keys


def cmd_export(args):
    from django.db import connection, transaction

    from plane.settings.storage import S3Storage

    print(f"源数据库：{describe_database()}")
    connection.ensure_connection()
    tables = set(connection.introspection.table_names())

    with transaction.atomic():
        cursor = connection.cursor()
        # 一致性快照 + 只读：导出过程不可能写到源环境
        cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        reader = Reader(cursor, tables)
        workspace = pick_workspace(reader, args.workspace)
        data = collect_export_data(reader, workspace)
        keys = storage_keys([row["id"] for row in data["file_assets"]])
        cursor.execute(
            "SELECT name FROM django_migrations WHERE app = 'db' ORDER BY id DESC LIMIT 1"
        )
        latest_migration = (cursor.fetchone() or [""])[0]

    storage = S3Storage()
    bucket = storage.aws_storage_bucket_name
    stored, missing, total_bytes = [], {}, 0
    partial = args.output + ".part"
    with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as bundle:
        for asset in data["file_assets"]:
            key = keys.get(asset["id"])
            try:
                if not key:
                    raise LookupError("没有存储路径")
                body = storage.s3_client.get_object(Bucket=bucket, Key=key)["Body"]
                entry = zipfile.ZipInfo(f"files/{asset['id']}")
                with bundle.open(entry, "w", force_zip64=True) as target:
                    shutil.copyfileobj(body, target, 1024 * 1024)
                stored.append(asset["id"])
                total_bytes += entry.file_size
            except Exception as exc:  # 单个文件取不到不该让整次导出白跑
                name = (asset.get("attributes") or {}).get("name") or ""
                missing[asset["id"]] = f"{name} [{key}] {exc}"
        for name, rows in data.items():
            bundle.writestr(f"data/{name}.json", json.dumps(rows, ensure_ascii=False))
        manifest = {
            "format": FORMAT_VERSION,
            "exported_at": datetime.datetime.now().astimezone().isoformat(),
            "workspace": workspace,
            "latest_migration": latest_migration,
            "counts": {name: len(rows) for name, rows in data.items()},
            "files": stored,
            "missing_files": missing,
        }
        bundle.writestr(
            "manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2)
        )
    os.replace(partial, args.output)

    print(f"工作区：{workspace['name']}（{workspace['slug']}），迁移版本：{latest_migration}")
    for table in reader.missing_tables:
        print(f"  ! 源环境没有表 {table}，已跳过")
    requirement_counts = count_by(data["requirements"], "library_id")
    print(f"标准需求库 {len(data['requirement_libraries'])} 个：")
    for row in sorted(data["requirement_libraries"], key=by_sort_order):
        print(f"  - {row['name']}（{row['identifier']}）：{requirement_counts.get(row['id'], 0)} 条")
    case_counts = count_by(data["test_case"], "repository_id")
    print(f"模板用例库 {len(data['test_repository'])} 个：")
    for row in data["test_repository"]:
        print(f"  - {row['name']}：{case_counts.get(row['id'], 0)} 条")
    print(
        f"需求类型 {len(data['requirement_types'])} 个，产品模板 {len(data['product_categories'])} 个，"
        f"涉及人员 {len(data['users'])} 个"
    )
    print(f"附件 / 图片 {len(stored)} 个，共 {total_bytes / 1024 / 1024:.1f} MB")
    if missing:
        print(f"  ! {len(missing)} 个文件没取到（导入时这些附件 / 图片会缺失）：")
        for detail in list(missing.values())[:20]:
            print(f"    - {detail}")
    print(f"已导出：{args.output}")


def count_by(rows, key):
    counts = {}
    for row in rows:
        counts[row[key]] = counts.get(row[key], 0) + 1
    return counts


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


def keep_reachable(rows, parent_key="parent_id"):
    """去掉父节点不在本批里的行（源环境里父模块已删、子模块还留着的脏数据）。"""
    by_id = {row["id"]: row for row in rows}

    def reachable(row, seen=()):
        parent_id = row.get(parent_key)
        if not parent_id:
            return True
        parent = by_id.get(parent_id)
        if parent is None or parent_id in seen:
            return False
        return reachable(parent, seen + (row["id"],))

    return [row for row in rows if reachable(row)]


def field_signature(field_type, config):
    """两个字段能不能互相对上：类型相同，选择字段还要单选 / 多选一致（值的形状不同）。"""
    if field_type != "select":
        return (field_type, None)
    return (field_type, (config or {}).get("selection_mode") == "multiple")


class Importer:
    def __init__(self, bundle, manifest, data, workspace, operator, commit, email_domains=None):
        self.bundle = bundle
        self.manifest = manifest
        self.data = data
        self.workspace = workspace
        self.workspace_id = str(workspace.id)
        self.operator = operator
        self.operator_id = str(operator.id)
        self.commit = commit
        # 源 id -> 本环境 id：换了 id 的行、对上号的人员 / 类型 / 字段 / 选项 / 产品模板
        self.idmap = {}
        self.user_map = {}
        self.unmatched_users = []
        # 源环境邮箱域名 -> 本环境邮箱域名（同一个人两边邮箱只差域名）
        self.email_domains = email_domains or {}
        self.users_by_domain = []
        self.dropped_columns = {}
        self.lines = []
        self.cleared_member_values = 0
        self.reassigned_ids = 0
        self.pending_uploads = []
        self.uploaded_files = 0

    def say(self, text=""):
        self.lines.append(text)

    # ---- 通用 ----

    def remap(self, value):
        """把 value 里所有出现的源 id 换成本环境 id（UUID 全局唯一，按字面替换是安全的）。"""
        if isinstance(value, str):
            return UUID_RE.sub(
                lambda match: self.idmap.get(match.group(0).lower(), match.group(0)),
                value,
            )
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

    def fresh_id(self, model, source_id):
        if model.all_objects.filter(id=source_id).exists():
            return str(uuid.uuid4())
        return source_id

    def allocate(self, model, rows):
        taken = set()
        ids = [row["id"] for row in rows]
        for start in range(0, len(ids), BATCH_SIZE):
            chunk = ids[start : start + BATCH_SIZE]
            taken.update(
                str(pk)
                for pk in model.all_objects.filter(id__in=chunk).values_list(
                    "id", flat=True
                )
            )
        for row in rows:
            self.idmap[row["id"]] = (
                str(uuid.uuid4()) if row["id"] in taken else row["id"]
            )
        self.reassigned_ids += len(taken)

    def build(self, model, row, **overrides):
        """源环境的一行 -> 本环境的模型实例。只取两边都有的列，本环境多出的列用模型默认值。"""
        values = self.remap(row)
        values.update(overrides)
        kwargs = {}
        attnames = set()
        for field in model._meta.concrete_fields:
            attnames.add(field.attname)
            if field.attname in values:
                value = values[field.attname]
                kwargs[field.attname] = None if value is None else field.to_python(value)
        unknown = set(row) - attnames
        if unknown:
            self.dropped_columns.setdefault(model._meta.db_table, set()).update(unknown)
        return model(**kwargs)

    def insert(self, model, objects):
        with keep_timestamps(model):
            model.all_objects.bulk_create(objects, batch_size=BATCH_SIZE)

    # ---- 步骤 ----

    def run(self):
        self.map_users()
        self.select_scope()
        if not self.libraries and not self.repositories:
            self.say()
            self.say("没有需要导入的库。")
            return False
        self.allocate_ids()
        self.sync_categories()
        self.sync_types()
        self.sync_library_modules()
        self.insert_requirement_libraries()
        self.insert_case_repositories()
        self.insert_assets()
        return True

    def map_users(self):
        from django.db.models.functions import Lower

        from plane.db.models import User

        users = self.data.get("users", [])
        # 每个人按顺序试：原邮箱 → 换成本环境域名后的邮箱
        candidates = {}
        for row in users:
            email = (row.get("email") or "").strip().lower()
            local, _, domain = email.rpartition("@")
            alias = self.email_domains.get(domain)
            candidates[row["id"]] = [
                item for item in (email, f"{local}@{alias}" if local and alias else "") if item
            ]
        wanted = {email for emails in candidates.values() for email in emails}
        targets = {
            email: (str(pk), display_name)
            for email, pk, display_name in User.objects.annotate(email_lower=Lower("email"))
            .filter(email_lower__in=wanted)
            .values_list("email_lower", "id", "display_name")
        }
        for row in users:
            emails = candidates[row["id"]]
            hit = next((email for email in emails if email in targets), None)
            if hit is None:
                self.unmatched_users.append(row)
                continue
            target_id, target_name = targets[hit]
            self.user_map[row["id"]] = self.idmap[row["id"]] = target_id
            if hit != emails[0]:
                self.users_by_domain.append((row, hit, target_name))

    def select_scope(self):
        from plane.db.models import RequirementLibrary, TestCaseRepository

        data = self.data
        existing = list(
            RequirementLibrary.objects.filter(workspace=self.workspace).values_list(
                "id", "name", "identifier"
            )
        )
        ids = {str(pk) for pk, _, _ in existing}
        names = {name for _, name, _ in existing}
        identifiers = {identifier: name for _, name, identifier in existing}
        requirement_counts = count_by(data["requirements"], "library_id")
        self.libraries = []
        self.say("标准需求库：")
        for row in sorted(data["requirement_libraries"], key=by_sort_order):
            label = f"{row['name']}（{row['identifier']}，{requirement_counts.get(row['id'], 0)} 条）"
            if row["id"] in ids or row["name"] in names:
                self.say(f"  跳过  {label}：本环境已有同名库")
            elif row["identifier"] in identifiers:
                self.say(
                    f"  跳过  {label}：库标识已被本环境的「{identifiers[row['identifier']]}」占用"
                )
            else:
                self.libraries.append(row)
                self.say(f"  导入  {label}")
        if not data["requirement_libraries"]:
            self.say("  （导出包里没有）")

        existing = list(
            TestCaseRepository.objects.filter(
                workspace=self.workspace, is_template=True
            ).values_list("id", "name")
        )
        ids = {str(pk) for pk, _ in existing}
        names = {name for _, name in existing}
        case_counts = count_by(data["test_case"], "repository_id")
        self.repositories = []
        self.say("模板用例库：")
        for row in data["test_repository"]:
            label = f"{row['name']}（{case_counts.get(row['id'], 0)} 条）"
            if row["id"] in ids or row["name"] in names:
                self.say(f"  跳过  {label}：本环境已有同名库")
            else:
                self.repositories.append(row)
                self.say(f"  导入  {label}")
        if not data["test_repository"]:
            self.say("  （导出包里没有）")

        library_ids = {row["id"] for row in self.libraries}
        self.requirement_modules = keep_reachable(
            [row for row in data["requirement_modules"] if row["library_id"] in library_ids]
        )
        self.requirements = [
            row for row in data["requirements"] if row["library_id"] in library_ids
        ]
        repository_ids = {row["id"] for row in self.repositories}
        self.case_modules = keep_reachable(
            [row for row in data["test_modules"] if row["repository_id"] in repository_ids]
        )
        self.labels = [
            row for row in data["test_labels"] if row["repository_id"] in repository_ids
        ]
        self.cases = [
            row for row in data["test_case"] if row["repository_id"] in repository_ids
        ]
        case_ids = {row["id"] for row in self.cases}
        self.versions = [
            row for row in data["test_case_versions"] if row["case_id"] in case_ids
        ]

        referenced = set()
        find_uuids([self.requirements, self.cases, self.versions], referenced)
        stored = set(self.manifest.get("files", []))
        self.assets, self.assets_without_file = [], []
        for row in data["file_assets"]:
            if row["id"] in referenced or row.get("case_id") in case_ids:
                target = self.assets if row["id"] in stored else self.assets_without_file
                target.append(row)

    def allocate_ids(self):
        from plane.db.models import (
            CaseLabel,
            CaseModule,
            FileAsset,
            Requirement,
            RequirementLibrary,
            RequirementModule,
            TestCase,
            TestCaseRepository,
            TestCaseVersion,
        )

        for model, rows in (
            (RequirementLibrary, self.libraries),
            (RequirementModule, self.requirement_modules),
            (Requirement, self.requirements),
            (TestCaseRepository, self.repositories),
            (CaseModule, self.case_modules),
            (CaseLabel, self.labels),
            (TestCase, self.cases),
            (TestCaseVersion, self.versions),
            (FileAsset, self.assets),
        ):
            self.allocate(model, rows)

    def sync_categories(self):
        from plane.db.models import ProductCategory, ProductCategoryModule
        from plane.utils.product_category import add_category_module

        needed = {
            row.get("product_category_id") for row in self.libraries + self.repositories
        } - {None}
        if not needed:
            return
        self.say("产品模板：")
        source_modules = self.data.get("product_category_modules", [])
        categories = [
            row for row in self.data.get("product_categories", []) if row["id"] in needed
        ]
        for row in sorted(categories, key=by_sort_order):
            scoped = ProductCategory.objects.filter(workspace=self.workspace)
            category = (
                scoped.filter(id=row["id"]).first()
                or scoped.filter(name=row["name"]).first()
            )
            created = category is None
            if created:
                category = ProductCategory(
                    id=self.fresh_id(ProductCategory, row["id"]),
                    workspace=self.workspace,
                    name=row["name"],
                )
                category.save(
                    created_by_id=self.user(row.get("created_by_id"), self.operator_id)
                )
            self.idmap[row["id"]] = str(category.id)

            added = []
            modules = [m for m in source_modules if m["category_id"] == row["id"]]
            for module_row in sorted(modules, key=by_sort_order):
                # 源环境还没拆「需求 / 用例」两份清单时，全部算需求一级模块
                kind = module_row.get("kind") or "requirement"
                scoped = ProductCategoryModule.objects.filter(category=category, kind=kind)
                module = (
                    scoped.filter(id=module_row["id"]).first()
                    or scoped.filter(name=module_row["name"]).first()
                )
                if module is None:
                    # 走系统自己的入口：本环境在用这个模板的产品会同步多出这个一级模块
                    module = add_category_module(
                        category, module_row["name"], actor=self.operator, kind=kind
                    )
                    added.append(module_row["name"])
                self.idmap[module_row["id"]] = str(module.id)

            if created:
                self.say(f"  新建  {row['name']}（一级模块 {len(added)} 个）")
            elif added:
                self.say(
                    f"  复用  {row['name']}，补一级模块：{'、'.join(added)}"
                    "（本环境在用该模板的库会同步多出这些一级模块）"
                )
            else:
                self.say(f"  复用  {row['name']}")

    def sync_types(self):
        from plane.db.models import RequirementType

        needed = {
            row["requirement_type_id"] for row in self.libraries + self.requirements
        }
        if not needed:
            return
        self.say("需求类型：")
        types = {row["id"]: row for row in self.data["requirement_types"]}
        absent = needed - set(types)
        if absent:
            raise ImportAbort(f"导出包里缺少库引用的需求类型：{sorted(absent)}")
        for type_id in sorted(needed, key=lambda pk: by_sort_order(types[pk])):
            row = types[type_id]
            fields = [
                field
                for field in self.data["requirement_fields"]
                if field["requirement_type_id"] == type_id
            ]
            # 先根字段后子字段：子字段的父 id 要先定下来
            fields.sort(key=lambda field: (bool(field.get("parent_field_id")),) + by_sort_order(field))
            scoped = RequirementType.objects.filter(workspace=self.workspace)
            target = (
                scoped.filter(id=type_id).first()
                or scoped.filter(name=row["name"]).first()
            )
            if target is None:
                self.create_type(row, fields)
            else:
                self.align_type(row, target, fields)

    def create_type(self, row, fields):
        from plane.db.models import RequirementField, RequirementType

        self.idmap[row["id"]] = self.fresh_id(RequirementType, row["id"])
        self.allocate(RequirementField, fields)
        self.insert(
            RequirementType,
            [
                self.build(
                    RequirementType,
                    row,
                    workspace_id=self.workspace_id,
                    owner_id=self.user(row.get("owner_id"), self.operator_id)
                    or self.operator_id,
                    # 修订从头记：首次提交评审时系统会按当时的字段树补第一个修订
                    current_schema_revision=0,
                    deleted_at=None,
                    **self.audit(row),
                )
            ],
        )
        self.insert(
            RequirementField,
            [
                self.build(RequirementField, field, library_field_id=None, **self.audit(field))
                for field in fields
            ],
        )
        self.say(f"  新建  {row['name']}（字段 {len(fields)} 个）")

    def align_type(self, row, target, fields):
        from plane.db.models import RequirementField
        from plane.utils.requirement_schema import write_schema_revision

        self.idmap[row["id"]] = str(target.id)
        existing = list(RequirementField.objects.filter(requirement_type=target))
        by_id = {str(field.id): field for field in existing}
        by_name = {
            (str(field.parent_field_id) if field.parent_field_id else None, field.name): field
            for field in existing
        }
        next_sort_order = max([field.sort_order for field in existing] or [0])
        to_create, added_fields, added_options = [], [], []

        for field in fields:
            parent_id = None
            if field.get("parent_field_id"):
                parent_id = self.idmap.get(field["parent_field_id"])
                if parent_id is None:
                    continue  # 父字段没带过来（已停用且本环境没有），子字段跟着不要
            match = by_id.get(field["id"])
            if match is None:
                candidate = by_name.get((parent_id, field["name"]))
                if candidate is not None and field_signature(
                    candidate.field_type, candidate.config
                ) == field_signature(field["field_type"], field.get("config")):
                    match = candidate
            if match is not None:
                self.idmap[field["id"]] = str(match.id)
                if field["field_type"] == "select":
                    added_options += self.align_options(field, match)
                continue
            if not field.get("is_active", True):
                continue  # 源环境回收站里的字段，本环境没有就不建

            name = field["name"]
            while (parent_id, name) in by_name:
                name += "（导入）"
            next_sort_order += 1000
            self.idmap[field["id"]] = self.fresh_id(RequirementField, field["id"])
            created = self.build(
                RequirementField,
                field,
                name=name,
                sort_order=next_sort_order,
                library_field_id=None,
                **self.audit(field),
            )
            by_name[(parent_id, name)] = created
            to_create.append(created)
            added_fields.append(name)

        self.insert(RequirementField, to_create)
        if to_create or added_options:
            write_schema_revision(target, actor=self.operator)
        note = f"  复用  {target.name}"
        if added_fields:
            note += f"，补字段：{'、'.join(added_fields)}"
        if added_options:
            note += f"，补选项：{'、'.join(added_options)}"
        self.say(note)

    def align_options(self, field, match):
        """选择字段的值存的是选项 id：同名选项对到本环境的 id，本环境没有的选项补上。"""
        config = dict(match.config or {})
        options = list(config.get("options") or [])
        ids = {str(option.get("id")) for option in options}
        by_label = {option.get("label"): str(option.get("id")) for option in options}
        added = []
        for option in (field.get("config") or {}).get("options") or []:
            option_id = str(option.get("id"))
            if option_id in ids:
                continue
            if option.get("label") in by_label:
                self.idmap[option_id.lower()] = by_label[option.get("label")]
                continue
            options.append(option)
            ids.add(option_id)
            by_label[option.get("label")] = option_id
            added.append(f"{match.name}/{option.get('label')}")
        if added:
            config["options"] = options
            match.config = config
            match.save(update_fields=["config", "updated_at"])
        return added

    def clear_unmatched_members(self, data, member_field_ids):
        """成员字段存的是用户 id：本环境对不上的人置空，免得留一个谁也不是的 id。"""
        if not isinstance(data, dict) or not member_field_ids:
            return data

        def clean(values):
            cleaned = {}
            for key, value in values.items():
                if key in member_field_ids and isinstance(value, str) and value:
                    if value not in self.user_map:
                        self.cleared_member_values += 1
                        value = None
                cleaned[key] = value
            return cleaned

        cleaned = clean(data)
        for key, value in cleaned.items():
            if isinstance(value, list):  # 表单字段：[{id, values: {子字段 id: 值}}]
                cleaned[key] = [
                    dict(item, values=clean(item["values"]))
                    if isinstance(item, dict) and isinstance(item.get("values"), dict)
                    else item
                    for item in value
                ]
        return cleaned

    def sync_library_modules(self):
        """标准库的分组模块：只带要导入的库用到的模块及其上级，同级同名的沿用本环境已有的，其余新建。

        映射写进 idmap，insert_requirement_libraries 据此把库的 module_id 换成本环境的模块；
        对不上（源环境上级已删等）的库落「未归类」。
        """
        from plane.db.models import RequirementLibraryModule

        source = {row["id"]: row for row in self.data.get("requirement_library_modules", [])}
        needed = set()
        for row in self.libraries:
            module_id = row.get("module_id")
            while module_id and module_id in source and module_id not in needed:
                needed.add(module_id)
                module_id = source[module_id].get("parent_id")
        if not needed:
            return

        def chain(module_id):
            """从根到自己的源模块 id 列表；上级不在导出里时截断。"""
            ids = []
            while module_id and module_id in source:
                ids.insert(0, module_id)
                module_id = source[module_id].get("parent_id")
            return ids

        self.say("标准库模块：")
        for module_id in sorted(needed, key=lambda mid: (len(chain(mid)), by_sort_order(source[mid]))):
            row = source[module_id]
            parent_source = row.get("parent_id")
            path = " / ".join(source[mid]["name"] for mid in chain(module_id))
            if parent_source and parent_source not in self.idmap:
                self.say(f"  跳过  {path}：上级模块在源环境已删除，库落「未归类」")
                continue
            parent_id = self.idmap.get(parent_source) if parent_source else None
            module = RequirementLibraryModule.objects.filter(
                workspace=self.workspace, parent_id=parent_id, name=row["name"]
            ).first()
            if module is None:
                module = RequirementLibraryModule(
                    id=self.fresh_id(RequirementLibraryModule, row["id"]),
                    workspace=self.workspace,
                    parent_id=parent_id,
                    name=row["name"],
                    sort_order=row.get("sort_order") or 65535,
                )
                module.save(created_by_id=self.user(row.get("created_by_id"), self.operator_id))
                self.say(f"  新建  {path}")
            else:
                self.say(f"  沿用  {path}")
            self.idmap[module_id] = str(module.id)

    def insert_requirement_libraries(self):
        if not self.libraries:
            return
        from plane.db.models import Requirement, RequirementLibrary, RequirementModule

        categories = {
            row["id"]: self.idmap.get(row.get("product_category_id") or "")
            for row in self.libraries
        }
        self.insert(
            RequirementLibrary,
            [
                self.build(
                    RequirementLibrary,
                    row,
                    workspace_id=self.workspace_id,
                    product_category_id=categories[row["id"]],
                    # 分组模块换成本环境的（sync_library_modules 建好的）；对不上的落「未归类」
                    module_id=self.idmap.get(row.get("module_id") or ""),
                    **self.audit(row),
                )
                for row in self.libraries
            ],
        )

        self.insert(
            RequirementModule,
            [
                self.build(
                    RequirementModule,
                    row,
                    workspace_id=self.workspace_id,
                    product_id=None,
                    # 库的第一层不再受产品模板控制（2026-12-03 起受控的是产品），不带受控标记
                    category_module_id=None,
                    **self.audit(row),
                )
                for row in self.requirement_modules
            ],
        )

        module_ids = {row["id"] for row in self.requirement_modules}
        requirement_ids = {row["id"] for row in self.requirements}
        member_field_ids = {
            row["id"]
            for row in self.data["requirement_fields"]
            if row["field_type"] == "member"
        }
        objects = []
        for row in self.requirements:
            source = dict(row)
            source["data"] = self.clear_unmatched_members(row.get("data"), member_field_ids)
            if row.get("module_id") not in module_ids:
                source["module_id"] = None
            if row.get("parent_id") not in requirement_ids:
                source["parent_id"] = None
            objects.append(
                self.build(
                    Requirement,
                    source,
                    workspace_id=self.workspace_id,
                    product_id=None,
                    project_id=None,
                    assignee_id=self.user(row.get("assignee_id")),
                    # 标准库条目不走评审、也没有来源
                    approved_version=None,
                    approved_row_version=None,
                    pending_change_item_id=None,
                    source_library_id=None,
                    source_sequence_id=None,
                    **self.audit(row),
                )
            )
        self.insert(Requirement, objects)

    def insert_case_repositories(self):
        if not self.repositories:
            return
        from plane.db.models import (
            CaseLabel,
            CaseModule,
            TestCase,
            TestCaseRepository,
            TestCaseVersion,
        )

        categories = {
            row["id"]: self.idmap.get(row.get("product_category_id") or "")
            for row in self.repositories
        }
        self.insert(
            TestCaseRepository,
            [
                self.build(
                    TestCaseRepository,
                    row,
                    workspace_id=self.workspace_id,
                    project_id=None,
                    product_id=None,
                    module_id=None,
                    product_category_id=categories[row["id"]],
                    **self.audit(row),
                )
                for row in self.repositories
            ],
        )
        self.insert(
            CaseModule,
            [
                self.build(
                    CaseModule,
                    row,
                    # 模板用例库的第一层同样不再受控
                    category_module_id=None,
                    **self.audit(row),
                )
                for row in self.case_modules
            ],
        )
        self.insert(
            CaseLabel,
            [self.build(CaseLabel, row, **self.audit(row)) for row in self.labels],
        )

        module_ids = {row["id"] for row in self.case_modules}
        objects = []
        for row in self.cases:
            source = dict(row)
            if row.get("module_id") not in module_ids:
                source["module_id"] = None
            objects.append(
                self.build(
                    TestCase,
                    source,
                    assignee_id=self.user(row.get("assignee_id")),
                    **self.audit(row),
                )
            )
        self.insert(TestCase, objects)

        case_ids = {row["id"] for row in self.cases}
        label_ids = {row["id"] for row in self.labels}
        through = TestCase.labels.through
        through.objects.bulk_create(
            [
                through(
                    testcase_id=self.idmap[row["testcase_id"]],
                    caselabel_id=self.idmap[row["caselabel_id"]],
                )
                for row in self.data["test_case_labels"]
                if row["testcase_id"] in case_ids and row["caselabel_id"] in label_ids
            ],
            batch_size=BATCH_SIZE,
        )

        self.insert(
            TestCaseVersion,
            [
                self.build(
                    TestCaseVersion,
                    row,
                    assignee_id=self.user(row.get("assignee_id")),
                    issue_ids=[],  # 关联的工作项是源环境的，本环境没有
                    **self.audit(row),
                )
                for row in self.versions
            ],
        )

    def insert_assets(self):
        if not self.assets:
            return
        from plane.db.models import FileAsset

        to_datetime = FileAsset._meta.get_field("created_at").to_python
        case_ids = {row["id"] for row in self.cases}
        for row in self.assets:
            attributes = row.get("attributes") or {}
            asset = FileAsset(
                id=self.idmap[row["id"]],
                workspace_id=self.workspace_id,
                entity_type=row.get("entity_type"),
                # 需求附件挂在库上（entity_identifier = 库 id），路径由它决定
                entity_identifier=self.remap(row.get("entity_identifier")),
                case_id=self.idmap[row["case_id"]] if row.get("case_id") in case_ids else None,
                attributes=attributes,
                size=row.get("size") or 0,
                is_uploaded=True,
                storage_metadata=row.get("storage_metadata") or {},
                network_zone=row.get("network_zone") or "",
                updated_by_id=self.user(row.get("updated_by_id"), self.operator_id),
                created_at=to_datetime(row["created_at"]),
                updated_at=to_datetime(row["updated_at"]),
            )
            # 走模型自己的 save()：存储路径、文件名去重按本环境的规则生成
            with keep_timestamps(FileAsset):
                asset.save(
                    created_by_id=self.user(row.get("created_by_id"), self.operator_id)
                    or self.operator_id
                )
            key = asset.storage_key
            if not key:
                raise ImportAbort(f"附件 {attributes.get('name')} 没能生成存储路径")
            self.pending_uploads.append(
                (row["id"], key, attributes.get("type") or "application/octet-stream")
            )

    def upload_files(self):
        if not self.pending_uploads:
            return
        from plane.settings.storage import S3Storage

        storage = S3Storage()
        for source_id, key, content_type in self.pending_uploads:
            with self.bundle.open(f"files/{source_id}") as source:
                storage.s3_client.upload_fileobj(
                    source,
                    storage.aws_storage_bucket_name,
                    key,
                    ExtraArgs={"ContentType": content_type},
                )
            self.uploaded_files += 1

    def summarize(self):
        self.say()
        self.say(
            f"需求库 {len(self.libraries)} 个：模块 {len(self.requirement_modules)}，"
            f"条目 {len(self.requirements)}"
        )
        self.say(
            f"用例库 {len(self.repositories)} 个：模块 {len(self.case_modules)}，"
            f"标签 {len(self.labels)}，用例 {len(self.cases)}，用例版本 {len(self.versions)}"
        )
        self.say(
            f"附件 / 图片 {len(self.assets)} 个"
            + (f"，已上传 {self.uploaded_files} 个" if self.commit else "（预检不上传）")
        )
        if self.assets_without_file:
            self.say(
                f"  ! {len(self.assets_without_file)} 个附件 / 图片在导出包里没有文件，未导入："
            )
            for row in self.assets_without_file[:20]:
                self.say(f"    - {(row.get('attributes') or {}).get('name') or row['id']}")
        if self.reassigned_ids:
            self.say(f"id 在本环境已被占用、换了新 id 的行：{self.reassigned_ids}（引用处已一并改写）")
        users = self.data.get("users", [])
        if users:
            self.say(f"人员 {len(users)} 个：对上 {len(self.user_map)} 个")
        if self.users_by_domain:
            self.say(f"其中换邮箱域名后对上的 {len(self.users_by_domain)} 个（请核对是不是同一个人）：")
            for row, email, target_name in self.users_by_domain:
                source_name = row.get("display_name") or ""
                note = "" if (target_name or "") == source_name else f"  ← 本环境姓名：{target_name or '（空）'}"
                self.say(f"  - {source_name} {row.get('email')} → {email}{note}")
        if self.unmatched_users:
            self.say(
                f"按邮箱对不上的人员 {len(self.unmatched_users)} 个"
                f"（创建人等记为 {self.operator.email}，负责人 / 维护人置空）："
            )
            for row in self.unmatched_users[:30]:
                self.say(f"  - {row.get('display_name') or ''} {row.get('email') or row['id']}")
        if self.cleared_member_values:
            self.say(f"成员字段里对不上人、已置空的值：{self.cleared_member_values} 处")
        for table, columns in sorted(self.dropped_columns.items()):
            self.say(f"  ! {table} 这些列本环境没有，已忽略：{'、'.join(sorted(columns))}")


def cmd_import(args):
    from crum import impersonate
    from django.db import connection, transaction

    from plane.db.models import User, Workspace

    workspace = Workspace.objects.filter(slug=args.workspace).first()
    if workspace is None:
        slugs = "、".join(Workspace.objects.values_list("slug", flat=True))
        sys.exit(f"本环境没有工作区 {args.workspace}，可选：{slugs}")
    operator = User.objects.filter(email__iexact=args.operator_email).first()
    if operator is None:
        sys.exit(f"本环境没有邮箱为 {args.operator_email} 的用户")

    with zipfile.ZipFile(args.input) as bundle:
        manifest = json.loads(bundle.read("manifest.json"))
        if manifest.get("format") != FORMAT_VERSION:
            sys.exit(f"导出包格式版本 {manifest.get('format')} 与本脚本（{FORMAT_VERSION}）不一致")
        data = {
            name: json.loads(bundle.read(f"data/{name}.json"))
            for name in manifest["counts"]
        }
        source = manifest["workspace"]
        print(
            f"导出包：{source['name']}（{source['slug']}），导出于 {manifest['exported_at']}，"
            f"源迁移版本 {manifest.get('latest_migration')}"
        )
        print(f"目标数据库：{describe_database()}")
        print(f"目标工作区：{workspace.name}（{workspace.slug}），操作人：{operator.email}")
        print("模式：" + ("落库" if args.commit else "预检（不写入，加 --commit 才落库）"))
        print()

        importer = Importer(
            bundle, manifest, data, workspace, operator, args.commit, args.email_domain
        )
        try:
            with impersonate(operator), transaction.atomic():
                has_work = importer.run()
                # 外键是延迟到提交才查的；这里先查一遍，预检也能发现悬空引用
                connection.cursor().execute("SET CONSTRAINTS ALL IMMEDIATE")
                if has_work and args.commit:
                    # 放在事务里最后做：文件传不上去，数据库这边整体回滚
                    importer.upload_files()
                if has_work:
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
    print()
    if not has_work:
        return
    print("已导入。" if args.commit else "预检通过，未写入任何数据。确认无误后加 --commit 重新执行。")


def main():
    parser = argparse.ArgumentParser(
        description="模板中心「标准需求库」「测试用例库」跨环境导出 / 导入"
    )
    commands = parser.add_subparsers(dest="command", required=True)

    export = commands.add_parser("export", help="在源环境导出成一个 zip")
    export.add_argument("--workspace", help="工作区 slug（只有一个工作区时可省略）")
    export.add_argument("--output", required=True, help="导出文件路径，如 /tmp/libs.zip")

    load = commands.add_parser("import", help="在目标环境导入（默认只预检）")
    load.add_argument("--input", required=True, help="export 生成的 zip")
    load.add_argument("--workspace", required=True, help="导入到哪个工作区（slug）")
    load.add_argument(
        "--operator-email",
        required=True,
        help="操作人邮箱：按邮箱对不上的创建人等记为此人",
    )
    load.add_argument(
        "--email-domain",
        action="append",
        default=[],
        metavar="源域名=本环境域名",
        help="两边邮箱只差域名时用，如 security.kaifa.cn=kaifa.cn；可写多次",
    )
    load.add_argument("--commit", action="store_true", help="真正写入；不加只预检")

    args = parser.parse_args()
    # bootstrap 会切到 apps/api 目录，相对路径先按当前目录定下来
    if args.command == "export":
        args.output = os.path.abspath(args.output)
    else:
        args.input = os.path.abspath(args.input)
        domains = {}
        for item in args.email_domain:
            source, _, target = (part.strip().lstrip("@").lower() for part in item.partition("="))
            if not source or not target:
                parser.error(f"--email-domain 要写成 源域名=本环境域名，收到的是：{item}")
            domains[source] = target
        args.email_domain = domains
    bootstrap()
    {"export": cmd_export, "import": cmd_import}[args.command](args)


if __name__ == "__main__":
    main()
