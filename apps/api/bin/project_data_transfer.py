#!/usr/bin/env python
"""项目数据跨环境搬运：工作项、迭代、发布、测试用例、测试计划、用例评审、测试报告（独立脚本，单文件拷到哪跑到哪）。

完整操作步骤（含 docker 部署下的拷贝命令、迁移清单写法、报告怎么看）见 docs/project-data-transfer.md。

在 apps/api 目录（容器里是 /code）下执行，数据库连接沿用所在环境的配置：

    # 1. 源环境：导出成一个 zip（只读，不改源环境任何数据）
    python project_data_transfer.py export --workspace <工作区slug> --output /tmp/projects.zip \
        [--project 源项目ID ...] [--with-files]

    # 2. 自己写迁移清单（xlsx 或 csv），一行一个要迁的项目，三列：
    #    小网项目（ID 或名称） | 新环境项目（ID 或名称） | 用例产品开发编号（可空）
    #    第一行可以是表头；清单里没写的项目不导

    # 3. 目标环境：按清单预检（默认，事务整体回滚），确认报告后加 --commit 落库
    python project_data_transfer.py import --input projects.zip --list 清单.xlsx --workspace <工作区slug> \
        --operator-email <导入操作人邮箱> [--email-domain 源域名=本环境域名] \
        [--number-map numbers.csv] [--commit]

搬什么（每个源项目分这几部分，导过没有按更细的类别判断，见下文「行 id 沿用」）：
    工作项部分：工作项（负责人、标签、链接、关联关系、订阅人、自定义字段值）、
              迭代（含迭代里的工作项）、发布（含成员、链接、发布里的工作项）
    测试部分：  用例库（模块、标签、用例、用例版本）、测试计划（目录、复核人、计划用例、
              执行记录、复核记录、关联的缺陷）、用例评审（目录、评审人、评审用例、评审记录）、
              测试报告（目录、报告包含的计划）
    附件部分（导出时加 --with-files 才有）：工作项附件、工作项描述里贴的图片、评论图片、用例附件、
              用例（含历史版本）富文本和步骤里贴的图片、迭代文件、发布文件、项目「文件」模块（目录树、文件与当前版本记录），连文件一起。
              挂到本环境里已有的对应工作项 / 迭代 / 发布上（本次新导的或之前导过的都行），资产 id 沿用，
              所以描述里的图片引用不用改写；之前导工作项 / 迭代 / 发布时没带附件，补导一次即可。
不搬：执行记录附件、活动日志、工时、
     工作项历史版本、个人视图偏好、逾期记录。

导入规则：
    - 项目：只导迁移清单里写了的项目，导到清单第二列的项目。
    - 测试部分归产品：清单第三列「用例产品开发编号」；空着的项目只导工作项部分。
      用例库、用例评审挂到该产品下，测试计划的被测产品也是它；该产品没关联目标项目时顺带关联。
    - 工作项编号：全部接在目标项目已有编号之后、按原编号顺序重新编号（--number-map 输出新旧对照）。
      用例编号不变。
    - 类型按名称对应目标项目可用的类型（对不上依次按系统类型标识、类型分类、项目默认类型）；
      状态按名称对应该类型的状态（对不上按状态组）；自定义字段按「名称 + 字段类型」对应，
      对不上的值不导（字段在本环境改了名用 --field-map 指定，选项改了写法用 --value-map）；
      标签按名称对应，目标项目没有就新建；阶段按名称对应，对不上置空；
      产品按开发编号 → 名称对应、产品模块按模块路径对应，对不上置空。
      缺陷、迭代、发布没有产品时补成清单第三列的产品（第三列空着就留空）。
    - 某些类型的工作项不要：--skip-type 史诗（小网的类型名，可写多次），迭代成员、用例关联里引用它们的一并去掉；
      反过来只要某些类型：--only-type 缺陷（其余类型都不导，同样去掉引用）。
    - 某些部分整体不要：--skip-part 迭代 / 发布 / 测试计划 / 用例评审 / 测试报告 / 项目文件（可写多次），
      本次导入的工作项、用例因此丢掉的迭代 / 发布归属、执行情况、评审记录在报告里列出条数。
    - 用例库目录挂到指定受控一级模块下：--case-root-module 软件（导入时先建产品大类的一级模块，
      再把源用例库原有一级目录全部放到该一级模块下面，不做顶级目录）。
    - 人员按邮箱对应；对不上的：创建人记为操作人，迭代负责人记为操作人，
      其余负责人 / 成员 / 执行人 / 评审人置空。
      两边邮箱只是域名不同时加 --email-domain security.kaifa.cn=kaifa.cn（可写多次）。
    - 同名发布加「（导入）」后缀；同产品同目录下同名用例评审加「（源项目名）」后缀。
    - 行 id 沿用源环境的。某个项目的工作项、迭代、发布、用例库（含用例）、测试计划、用例评审、
      测试报告各自判断：其中一类只要有一行 id 在本环境已存在，就认为这类导入过，这一类整体跳过
      （重复执行不会导出两份；之前用 --skip-part 没导的部分，去掉 --skip-part 重跑即可补上）。

导出走原生 SQL（只认表名），不依赖源环境代码里有没有某个模型，
所以源环境版本比本脚本所在的仓库旧也能用。
"""

import argparse
import base64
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
from collections import Counter, defaultdict

FORMAT_VERSION = 1
BUNDLE_KIND = "project_data"
BATCH_SIZE = 500
LIVE = "deleted_at IS NULL"
# 用例里会贴图的列（steps 是 [{description, result, ...}] 列表）
CASE_RICH_TEXT_FIELDS = ("precondition", "text_description", "text_result", "remark", "steps")
# 富文本里按资产 id 引用的图片：<image-component src="资产id" ...>
IMAGE_SRC_RE = re.compile(r'<image-component\b[^>]*?\ssrc="([0-9a-fA-F-]{36})"', re.IGNORECASE)
UUID_RE = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
)
# --skip-part：整体不导的部分 -> 它们在导出包里的表
SKIPPABLE_PARTS = ("迭代", "发布", "测试计划", "用例评审", "测试报告", "项目文件", "页面")
PART_TABLES = {
    "迭代": ("cycles", "cycle_issues", "cycle_products"),
    "发布": ("releases", "release_issues", "release_members", "release_links", "plan_releases_relations"),
    "测试计划": (
        "test_plan_modules",
        "test_plan",
        "test_plan_reviewers",
        "plan_releases_relations",
        "test_plan_cases",
        "test_plan_cases_issue",
        "test_plan_case_records",
        "test_plan_case_review_records",
        "test_report_plans",
    ),
    "用例评审": (
        "test_review_module",
        "test_case_review",
        "test_case_review_assignees",
        "test_review_through",
        "test_review_through_assignees",
        "db_casereviewrecord",
    ),
    "测试报告": ("test_report_modules", "test_report", "test_report_plans"),
    "项目文件": ("filestore_folders",),
    "页面": ("project_pages", "pages", "page_versions", "page_labels"),
}
COUNT_KEYS = (
    ("issues", "工作项"),
    ("cycles", "迭代"),
    ("releases", "发布"),
    ("repositories", "用例库"),
    ("cases", "用例"),
    ("plans", "测试计划"),
    ("reviews", "用例评审"),
    ("reports", "测试报告"),
    ("pages", "页面"),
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


def ids_of(rows, key="id"):
    return sorted({row[key] for row in rows if row.get(key)})


def group_by(rows, key):
    groups = defaultdict(list)
    for row in rows:
        groups[row.get(key)].append(row)
    return groups


def project_counts(data):
    """每个源项目各类数据的条数（导出时算好放进 manifest，map 只读 manifest）。"""
    counts = defaultdict(Counter)
    for key, table in (
        ("issues", "issues"),
        ("cycles", "cycles"),
        ("releases", "releases"),
        ("repositories", "test_repository"),
        ("plans", "test_plan"),
        ("reviews", "test_case_review"),
        ("reports", "test_report"),
        ("pages", "project_pages"),
    ):
        for row in data.get(table, []):
            counts[row["project_id"]][key] += 1
    repository_project = {row["id"]: row["project_id"] for row in data["test_repository"]}
    for row in data["test_case"]:
        counts[repository_project.get(row["repository_id"])]["cases"] += 1
    return counts


# ---------------------------------------------------------------------------
# 导出
# ---------------------------------------------------------------------------


class Reader:
    def __init__(self, cursor, tables):
        self.cursor = cursor
        self.tables = tables
        self.missing_tables = []
        self._columns = {}

    def columns(self, table):
        if table not in self._columns:
            self.cursor.execute(
                "SELECT column_name FROM information_schema.columns"
                " WHERE table_schema = current_schema() AND table_name = %s",
                [table],
            )
            self._columns[table] = {row[0] for row in self.cursor.fetchall()}
        return self._columns[table]

    def rows(self, table, where, params=(), columns="*"):
        if table not in self.tables:
            if table not in self.missing_tables:
                self.missing_tables.append(table)
            return []
        # row_to_json 让数据库自己把 uuid / 时间 / jsonb 序列化好，不依赖驱动版本
        self.cursor.execute(
            f"SELECT row_to_json(t)::text FROM (SELECT {columns} FROM {table} WHERE {where}) t",
            params,
        )
        return [json.loads(row[0]) for row in self.cursor.fetchall()]

    def with_ancestors(self, table, ids, columns="*"):
        """按 id 取行，并顺着 parent_id 把祖先一起取上（标签分组、产品模块路径要用）。"""
        found, pending = {}, set(ids)
        while pending:
            batch = self.rows(table, "id = ANY(%s::uuid[])", [sorted(pending)], columns)
            for row in batch:
                found[row["id"]] = row
            pending = {row.get("parent_id") for row in batch if row.get("parent_id")} - set(found)
        return list(found.values())


def pick_workspace(reader, slug):
    workspaces = reader.rows("workspaces", LIVE, columns="id, slug, name")
    if slug:
        matched = [ws for ws in workspaces if ws["slug"] == slug]
    else:
        matched = workspaces if len(workspaces) == 1 else []
    if len(matched) != 1:
        slugs = "、".join(ws["slug"] for ws in workspaces)
        sys.exit(f"请用 --workspace 指定工作区，可选：{slugs}")
    return matched[0]


def collect_export_data(reader, workspace, identifiers, with_files=False):
    ws_id = workspace["id"]
    data = {}

    project_columns = ["id", "identifier", "name"] + [
        column
        for column in ("external_source", "external_id", "archived_at")
        if column in reader.columns("projects")
    ]
    where, params = f"workspace_id = %s::uuid AND {LIVE}", [ws_id]
    if "is_template" in reader.columns("projects"):
        where += " AND is_template = false"
    if identifiers:
        where += " AND identifier = ANY(%s)"
        params.append(sorted(identifiers))
    projects = data["projects"] = reader.rows(
        "projects", where, params, columns=", ".join(project_columns)
    )
    if identifiers:
        absent = set(identifiers) - {row["identifier"] for row in projects}
        if absent:
            sys.exit(f"源环境没有这些项目ID：{'、'.join(sorted(absent))}")
    project_ids = ids_of(projects)
    in_projects = f"project_id = ANY(%s::uuid[]) AND {LIVE}"

    # ---- 工作项部分 ----
    issues = data["issues"] = reader.rows("issues", in_projects, [project_ids])
    for row in issues:
        # 协同编辑的二进制文档：工作项描述不用它，且导入时资产 id 可能要改写，直接不带
        row.pop("description_binary", None)
    issue_ids = ids_of(issues)
    in_issues = f"issue_id = ANY(%s::uuid[]) AND {LIVE}"
    for table in (
        "issue_assignees",
        "issue_labels",
        "issue_links",
        "issue_subscribers",
        "type_extra_field_values",
    ):
        data[table] = reader.rows(table, in_issues, [issue_ids])
    # 评论（导入时加 --with-comments 才导）
    comments = data["issue_comments"] = reader.rows("issue_comments", in_issues, [issue_ids])
    data["issue_relations"] = reader.rows(
        "issue_relations",
        f"issue_id = ANY(%s::uuid[]) AND related_issue_id = ANY(%s::uuid[]) AND {LIVE}",
        [issue_ids, issue_ids],
    )
    data["labels"] = reader.with_ancestors(
        "labels",
        ids_of(data["issue_labels"], "label_id"),
        columns="id, parent_id, project_id, name, description, color, sort_order, deleted_at",
    )
    data["states"] = reader.rows(
        "states",
        "id = ANY(%s::uuid[])",
        [ids_of(issues, "state_id")],
        columns="id, name, \"group\"",
    )
    issue_types = data["issue_types"] = reader.rows(
        "issue_types", "id = ANY(%s::uuid[])", [ids_of(issues, "type_id")]
    )
    data["issue_type_category"] = reader.rows(
        "issue_type_category",
        "id = ANY(%s)",  # 这张表是整数主键
        [ids_of(issue_types, "category_id")],
        columns="id, name",
    )
    data["type_extra_fields"] = reader.rows(
        "type_extra_fields",
        "id = ANY(%s::uuid[])",
        [ids_of(data["type_extra_field_values"], "extra_field_id")],
        columns="id, issue_type_id, name, field_type, options",
    )
    data["project_stages"] = reader.rows(
        "project_stages", in_projects, [project_ids], columns="id, project_id, parent_id, name"
    )
    data["products"] = reader.rows(
        "products",
        "id = ANY(%s::uuid[])",
        [ids_of(issues, "product_id")],
        columns="id, identifier, name",
    )
    data["requirement_modules"] = reader.with_ancestors(
        "requirement_modules",
        ids_of(issues, "product_module_id"),
        columns="id, parent_id, product_id, name",
    )

    cycles = data["cycles"] = reader.rows("cycles", in_projects, [project_ids])
    cycle_ids = ids_of(cycles)
    data["cycle_issues"] = reader.rows(
        "cycle_issues", f"cycle_id = ANY(%s::uuid[]) AND {LIVE}", [cycle_ids]
    )
    data["cycle_products"] = reader.rows(
        "cycle_products", f"cycle_id = ANY(%s::uuid[]) AND {LIVE}", [cycle_ids]
    )
    releases = data["releases"] = reader.rows("releases", in_projects, [project_ids])
    # 迭代 / 发布关联的产品也带上，导入时按开发编号 / 名称对到目标环境
    container_product_ids = set(ids_of(releases, "product_id")) | set(ids_of(data["cycle_products"], "product_id"))
    data["products"] += reader.rows(
        "products",
        "id = ANY(%s::uuid[])",
        [sorted(container_product_ids - set(ids_of(data["products"])))],
        columns="id, identifier, name",
    )
    release_ids = ids_of(releases)
    in_releases = f"release_id = ANY(%s::uuid[]) AND {LIVE}"
    for table in ("release_issues", "release_members", "release_links"):
        data[table] = reader.rows(table, in_releases, [release_ids])

    # ---- 测试部分 ----
    repositories = data["test_repository"] = reader.rows(
        "test_repository", f"{in_projects} AND is_template = false", [project_ids]
    )
    in_repositories = f"repository_id = ANY(%s::uuid[]) AND {LIVE}"
    repository_ids = ids_of(repositories)
    data["test_modules"] = reader.rows("test_modules", in_repositories, [repository_ids])
    data["test_labels"] = reader.rows("test_labels", in_repositories, [repository_ids])
    cases = data["test_case"] = reader.rows("test_case", in_repositories, [repository_ids])
    case_ids = ids_of(cases)
    data["test_case_labels"] = reader.rows(
        "test_case_labels", "testcase_id = ANY(%s::uuid[])", [case_ids]
    )
    data["test_case_issues"] = reader.rows(
        "test_case_issues", "testcase_id = ANY(%s::uuid[])", [case_ids]
    )
    data["test_case_versions"] = reader.rows(
        "test_case_versions", f"case_id = ANY(%s::uuid[]) AND {LIVE}", [case_ids]
    )

    data["test_plan_modules"] = reader.rows("test_plan_modules", in_projects, [project_ids])
    plans = data["test_plan"] = reader.rows("test_plan", in_projects, [project_ids])
    plan_ids = ids_of(plans)
    for table in ("test_plan_reviewers", "plan_releases_relations"):
        data[table] = reader.rows(table, "testplan_id = ANY(%s::uuid[])", [plan_ids])
    plan_cases = data["test_plan_cases"] = reader.rows(
        "test_plan_cases", f"plan_id = ANY(%s::uuid[]) AND {LIVE}", [plan_ids]
    )
    plan_case_ids = ids_of(plan_cases)
    data["test_plan_cases_issue"] = reader.rows(
        "test_plan_cases_issue", "plancase_id = ANY(%s::uuid[])", [plan_case_ids]
    )
    data["test_plan_case_records"] = reader.rows(
        "test_plan_case_records", f"plan_case_id = ANY(%s::uuid[]) AND {LIVE}", [plan_case_ids]
    )
    data["test_plan_case_review_records"] = reader.rows(
        "test_plan_case_review_records",
        f"plan_case_id = ANY(%s::uuid[]) AND {LIVE}",
        [plan_case_ids],
    )

    data["test_review_module"] = reader.rows("test_review_module", in_projects, [project_ids])
    reviews = data["test_case_review"] = reader.rows(
        "test_case_review", in_projects, [project_ids]
    )
    review_ids = ids_of(reviews)
    data["test_case_review_assignees"] = reader.rows(
        "test_case_review_assignees", "casereview_id = ANY(%s::uuid[])", [review_ids]
    )
    throughs = data["test_review_through"] = reader.rows(
        "test_review_through", f"review_id = ANY(%s::uuid[]) AND {LIVE}", [review_ids]
    )
    through_ids = ids_of(throughs)
    data["test_review_through_assignees"] = reader.rows(
        "test_review_through_assignees", "casereviewthrough_id = ANY(%s::uuid[])", [through_ids]
    )
    data["db_casereviewrecord"] = reader.rows(
        "db_casereviewrecord", f"crt_id = ANY(%s::uuid[]) AND {LIVE}", [through_ids]
    )

    data["test_report_modules"] = reader.rows("test_report_modules", in_projects, [project_ids])
    reports = data["test_report"] = reader.rows("test_report", in_projects, [project_ids])
    data["test_report_plans"] = reader.rows(
        "test_report_plans", "testreport_id = ANY(%s::uuid[])", [ids_of(reports)]
    )

    # ---- 项目成员（活跃成员） ----
    pm_cols = reader.columns("project_members") if "project_members" in reader.tables else set()
    pm_where = f"{in_projects} AND is_active = true" if "is_active" in pm_cols else in_projects
    data["project_members"] = reader.rows(
        "project_members", pm_where, [project_ids], columns="id, project_id, member_id"
    )

    # ---- 项目页面部分 ----
    raw_project_pages = reader.rows("project_pages", in_projects, [project_ids])
    page_cols = reader.columns("pages") if "pages" in reader.tables else set()
    page_select = ", ".join(
        "encode(description_binary, 'base64') AS description_binary_b64"
        if col == "description_binary"
        else f'"{col}"'
        for col in sorted(page_cols)
    ) or "*"
    pages = data["pages"] = reader.rows(
        "pages",
        f"id = ANY(%s::uuid[]) AND {LIVE}",
        [ids_of(raw_project_pages, "page_id")],
        columns=page_select,
    )
    live_page_ids = set(ids_of(pages))
    data["project_pages"] = [row for row in raw_project_pages if row.get("page_id") in live_page_ids]
    page_ids = sorted(live_page_ids)
    pv_cols = reader.columns("page_versions") if "page_versions" in reader.tables else set()
    pv_select = ", ".join(
        "encode(description_binary, 'base64') AS description_binary_b64"
        if col == "description_binary"
        else f'"{col}"'
        for col in sorted(pv_cols)
    ) or "*"
    data["page_versions"] = reader.rows(
        "page_versions",
        f"page_id = ANY(%s::uuid[]) AND {LIVE}",
        [page_ids],
        columns=pv_select,
    )
    data["page_labels"] = reader.rows(
        "page_labels",
        f"page_id = ANY(%s::uuid[]) AND {LIVE}",
        [page_ids],
    )
    extra_label_ids = set(ids_of(data["page_labels"], "label_id")) - set(ids_of(data["labels"]))
    if extra_label_ids:
        existing_label_ids = set(ids_of(data["labels"]))
        for row in reader.with_ancestors(
            "labels",
            sorted(extra_label_ids),
            columns="id, parent_id, project_id, name, description, color, sort_order, deleted_at",
        ):
            if row["id"] not in existing_label_ids:
                data["labels"].append(row)
                existing_label_ids.add(row["id"])

    # ---- 附件部分（--with-files）：工作项附件 + 描述图片 + 评论图片 + 用例附件/图片 + 执行记录附件 + 页面图片 + 迭代/发布/项目文件 ----
    if with_files:
        # 项目「文件」模块的目录树（FILESTORE_ROOT -> USER_FOLDER...）
        filestore_folders = []
        if "filepath" in reader.tables:
            roots = reader.rows(
                "filepath",
                "entity_type = 'FILESTORE_ROOT' AND entity_id = ANY(%s)",
                [project_ids],
                columns="id, name, entity_type, entity_id, parent_id",
            )
            folder_project = {}
            for row in roots:
                row["project_id"] = row["entity_id"]
                folder_project[row["id"]] = row["entity_id"]
                filestore_folders.append(row)
            frontier = [row["id"] for row in roots]
            seen_folders = set(frontier)
            while frontier:
                children = reader.rows(
                    "filepath",
                    "entity_type = 'USER_FOLDER' AND parent_id = ANY(%s)",
                    [frontier],
                    columns="id, name, entity_type, entity_id, parent_id",
                )
                next_frontier = []
                for row in children:
                    if row["id"] in seen_folders:
                        continue
                    seen_folders.add(row["id"])
                    row["project_id"] = folder_project.get(row["parent_id"])
                    folder_project[row["id"]] = row["project_id"]
                    filestore_folders.append(row)
                    next_frontier.append(row["id"])
                frontier = next_frontier
        data["filestore_folders"] = filestore_folders

        in_descriptions = set()
        for row in issues:
            find_uuids(row.get("description_html"), in_descriptions)
        # 评论里按 id 引用的图片
        for row in comments:
            find_uuids(row.get("comment_html"), in_descriptions)
        # 页面（含历史版本）里按 id 引用的图片
        for row in pages + data["page_versions"]:
            find_uuids(row.get("description_html"), in_descriptions)
        # 用例（含历史版本）富文本、步骤里按 id 引用的图片；源环境里多半是 PROJECT_DESCRIPTION
        for row in cases + data["test_case_versions"]:
            for field in CASE_RICH_TEXT_FIELDS:
                find_uuids(row.get(field), in_descriptions)
        asset_columns = reader.columns("file_assets")
        live_asset = " AND is_deleted = false" if "is_deleted" in asset_columns else ""
        asset_clauses = [
            "(issue_id = ANY(%s::uuid[]) AND entity_type IN ('ISSUE_ATTACHMENT', 'ISSUE_DESCRIPTION'))",
            "(case_id = ANY(%s::uuid[]) AND entity_type = 'CASE_ATTACHMENT')",
            "(comment_id = ANY(%s::uuid[]) AND entity_type = 'COMMENT_DESCRIPTION')",
            f"(project_id = ANY(%s::uuid[]) AND entity_type = 'PROJECT_FILESTORE'{live_asset})",
            "id = ANY(%s::uuid[])",
        ]
        asset_params = [ids_of(issues), case_ids, ids_of(comments), project_ids, sorted(in_descriptions)]
        if "cycle_id" in asset_columns:
            asset_clauses.append(
                f"(cycle_id = ANY(%s::uuid[]) AND entity_type = 'CYCLE_FILE'{live_asset})"
            )
            asset_params.append(cycle_ids)
        if "release_id" in asset_columns:
            asset_clauses.append(
                f"(release_id = ANY(%s::uuid[]) AND entity_type = 'RELEASE_FILE'{live_asset})"
            )
            asset_params.append(release_ids)
        if "page_id" in asset_columns:
            asset_clauses.append(
                f"(page_id = ANY(%s::uuid[]) AND entity_type IN ('PAGE_DESCRIPTION', 'PAGE_ATTACHMENT'){live_asset})"
            )
            asset_params.append(page_ids)
        if "plan_case_record_id" in asset_columns:
            asset_clauses.append(
                f"(plan_case_record_id = ANY(%s::uuid[]) AND entity_type = 'PLAN_CASE_RECORD_FILE'{live_asset})"
            )
            asset_params.append(ids_of(data["test_plan_case_records"]))
        data["file_assets"] = reader.rows(
            "file_assets",
            f"{LIVE} AND is_uploaded AND (" + " OR ".join(asset_clauses) + ")",
            asset_params,
        )

    # 人员：数据里出现过的 UUID 全拿去和 users 对一遍；只取对应关系要用的几列，不带密码等敏感列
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
        for asset in FileAsset.all_objects.filter(id__in=asset_ids[start : start + BATCH_SIZE]):
            keys[str(asset.id)] = asset.storage_key or ""
    return keys


def cmd_export(args):
    from django.db import connection, transaction

    print(f"源数据库：{describe_database()}")
    connection.ensure_connection()
    tables = set(connection.introspection.table_names())

    with transaction.atomic():
        cursor = connection.cursor()
        # 一致性快照 + 只读：导出过程不可能写到源环境
        cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        reader = Reader(cursor, tables)
        workspace = pick_workspace(reader, args.workspace)
        data = collect_export_data(reader, workspace, args.project, args.with_files)
        keys = storage_keys([row["id"] for row in data.get("file_assets", [])])
        cursor.execute(
            "SELECT name FROM django_migrations WHERE app = 'db' ORDER BY id DESC LIMIT 1"
        )
        latest_migration = (cursor.fetchone() or [""])[0]

    counts = project_counts(data)
    projects = []
    for row in sorted(data["projects"], key=lambda item: item["name"]):
        project_count = {key: counts[row["id"]][key] for key, _ in COUNT_KEYS}
        if any(project_count.values()):
            projects.append(dict(row, counts=project_count))

    partial = args.output + ".part"
    stored, missing, total_bytes = [], {}, 0
    with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as bundle:
        if data.get("file_assets"):
            from plane.settings.storage import S3Storage

            storage = S3Storage()
            bucket = storage.aws_storage_bucket_name
            for asset in data["file_assets"]:
                key = keys.get(asset["id"])
                try:
                    if not key:
                        raise LookupError("没有存储路径")
                    body = storage.s3_client.get_object(Bucket=bucket, Key=key)["Body"]
                    entry = zipfile.ZipInfo(f"files/{asset['id']}")
                    entry.compress_type = zipfile.ZIP_DEFLATED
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
            "kind": BUNDLE_KIND,
            "exported_at": datetime.datetime.now().astimezone().isoformat(),
            "workspace": workspace,
            "latest_migration": latest_migration,
            "projects": projects,
            "counts": {name: len(rows) for name, rows in data.items()},
            # 导出包里有文件的资产 id；取不到文件的另记原因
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
    print(f"有数据的项目 {len(projects)} 个（共 {len(data['projects'])} 个）：")
    for key, label in COUNT_KEYS:
        print(f"  {label}：{sum(row['counts'][key] for row in projects)}")
    print(f"涉及人员 {len(data['users'])} 个")
    if args.with_files:
        kinds = Counter(row.get("entity_type") for row in data["file_assets"])
        filestore_count = kinds.get("PROJECT_FILESTORE", 0)
        cycle_file_count = kinds.get("CYCLE_FILE", 0)
        release_file_count = kinds.get("RELEASE_FILE", 0)
        page_asset_count = kinds.get("PAGE_DESCRIPTION", 0) + kinds.get("PAGE_ATTACHMENT", 0)
        record_file_count = kinds.get("PLAN_CASE_RECORD_FILE", 0)
        filestore_dirs = sum(
            1 for row in data.get("filestore_folders", []) if row.get("entity_type") == "USER_FOLDER"
        )
        other_count = (
            len(data["file_assets"])
            - kinds.get("ISSUE_ATTACHMENT", 0)
            - kinds.get("ISSUE_DESCRIPTION", 0)
            - kinds.get("COMMENT_DESCRIPTION", 0)
            - kinds.get("CASE_ATTACHMENT", 0)
            - cycle_file_count
            - release_file_count
            - filestore_count
            - page_asset_count
            - record_file_count
        )
        print(
            f"附件 / 图片 / 文件 {len(data['file_assets'])} 个（工作项附件 {kinds.get('ISSUE_ATTACHMENT', 0)}，"
            f"描述图片 {kinds.get('ISSUE_DESCRIPTION', 0)}，评论图片 {kinds.get('COMMENT_DESCRIPTION', 0)}，"
            f"用例附件 {kinds.get('CASE_ATTACHMENT', 0)}，执行记录附件 {record_file_count}，"
            f"页面图片 {page_asset_count}，迭代文件 {cycle_file_count}，发布文件 {release_file_count}，"
            f"项目文件 {filestore_count}（目录 {filestore_dirs}），"
            f"其他 {other_count}），文件 {len(stored)} 个共 {total_bytes / 1024 / 1024:.1f} MB"
        )
        if missing:
            print(f"  ! {len(missing)} 个取不到文件（导入时这些附件 / 图片会跳过并报告），前 10 个：")
            for asset_id, reason in list(missing.items())[:10]:
                print(f"    {asset_id} {reason}")
    else:
        print("附件与文件没导出（要的话加 --with-files）")
    print(f"已导出：{args.output}（{os.path.getsize(args.output) / 1024 / 1024:.1f} MB）")


# ---------------------------------------------------------------------------
# 迁移清单
# ---------------------------------------------------------------------------


def read_manifest(bundle):
    manifest = json.loads(bundle.read("manifest.json"))
    if manifest.get("kind") != BUNDLE_KIND:
        sys.exit("这个 zip 不是 project_data_transfer.py export 导出的项目数据包")
    if manifest.get("format") != FORMAT_VERSION:
        sys.exit(f"导出包格式版本 {manifest.get('format')} 与本脚本（{FORMAT_VERSION}）不一致")
    return manifest


def find_workspace(slug):
    from plane.db.models import Workspace

    workspace = Workspace.objects.filter(slug=slug).first()
    if workspace is None:
        slugs = "、".join(Workspace.objects.values_list("slug", flat=True))
        sys.exit(f"本环境没有工作区 {slug}，可选：{slugs}")
    return workspace


def cell_text(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def read_list(path):
    """迁移清单 -> [(行号, 小网项目, 新环境项目, 用例产品开发编号)]。xlsx 读第一个工作表；csv 认 UTF-8 和 GBK。"""
    if path.lower().endswith(".csv"):
        with open(path, "rb") as handle:
            raw = handle.read()
        for encoding in ("utf-8-sig", "gb18030"):
            try:
                text = raw.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        lines = list(csv.reader(text.splitlines()))
    else:
        from openpyxl import load_workbook

        book = load_workbook(path, read_only=True, data_only=True)
        lines = [list(values) for values in book.worksheets[0].iter_rows(values_only=True)]
        book.close()
    rows = []
    for number, values in enumerate(lines, start=1):
        cells = [cell_text(value) for value in list(values)[:3]]
        cells += [""] * (3 - len(cells))
        if any(cells):
            rows.append((number, *cells))
    return rows


def resolve_list(rows, projects, workspace):
    """清单 -> {源项目 id: (本环境项目, 产品 | None)}。项目填 ID 或名称都行（新环境项目还可填研发项目编号）；有错直接退出，免得落库后才发现。"""
    from django.db.models import Q

    from plane.db.models import Product, Project

    by_identifier = {row["identifier"].lower(): row for row in projects}
    by_name = {row["name"].strip().lower(): row for row in projects}
    errors, plan, seen = [], {}, {}
    for number, source_text, target_text, product_text in rows:
        key = source_text.lower()
        source = by_identifier.get(key) or by_name.get(key)
        if source is None:
            # 第一行对不上导出包里的项目，当作表头
            if number != 1:
                errors.append(f"第 {number} 行：小网项目「{source_text}」在导出包里找不到")
            continue
        label = f"第 {number} 行（{source['identifier']} {source['name']}）"
        if source["id"] in seen:
            errors.append(f"{label}：和第 {seen[source['id']]} 行是同一个小网项目")
            continue
        seen[source["id"]] = number
        if not target_text:
            errors.append(f"{label}：没填新环境项目")
            continue
        targets = list(
            Project.objects.filter(workspace=workspace)
            .filter(Q(identifier__iexact=target_text) | Q(name=target_text) | Q(rd_project_no=target_text))
            .order_by("identifier")
        )
        exact = [row for row in targets if row.identifier.lower() == target_text.lower()]
        targets = exact or targets
        if len(targets) != 1:
            errors.append(
                f"{label}：新环境项目「{target_text}」"
                + ("找不到" if not targets else "对应多个项目，请填项目ID")
            )
            continue
        product = None
        if product_text:
            products = list(Product.objects.filter(workspace=workspace, identifier=product_text))
            if len(products) != 1:
                errors.append(
                    f"{label}：产品开发编号「{product_text}」"
                    + ("找不到" if not products else "对应多个产品")
                )
                continue
            product = products[0]
        plan[source["id"]] = (targets[0], product)
    if errors:
        print("迁移清单有误，请改正后重新执行（未写入任何数据）：", file=sys.stderr)
        for line in errors:
            print(f"  - {line}", file=sys.stderr)
        sys.exit(1)
    if not plan:
        sys.exit("迁移清单是空的")
    return plan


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
    """去掉父节点不在本批里的行（源环境里父节点已删、子节点还留着的脏数据）。"""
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


def is_multi(options):
    """与 utils/extra_field_value._is_multi_selection 同一口径。"""
    if not isinstance(options, dict):
        return False
    mode = options.get("selection_mode") or options.get("selectionMode")
    return mode in {"multiple", "multi"} or options.get("multiple") is True


def field_signature(field_type, options):
    """两个字段能不能互相对上：类型相同；选择 / 人员字段还要单选多选一致（值的形状不同）。"""
    if field_type in ("select", "user"):
        return (field_type, is_multi(options))
    return (field_type, None)


def unique_name(name, taken, suffix, max_length=255):
    """name 撞了 taken 就加后缀（再撞加序号），返回的名字同时记进 taken。"""
    candidate, index = name, 1
    while candidate in taken:
        tail = suffix if index == 1 else f"{suffix}{index}"
        candidate = f"{name[: max_length - len(tail)]}{tail}"
        index += 1
    taken.add(candidate)
    return candidate


class Importer:
    def __init__(
        self,
        manifest,
        data,
        workspace,
        operator,
        plan,
        email_domains,
        field_names=None,
        value_map=None,
        skip_types=(),
        bundle_path=None,
        only_types=(),
        skip_parts=(),
        with_comments=False,
        add_members=False,
        case_root_module=None,
        email_map=None,
        filestore_subdirs=None,
        case_repo_module=None,
    ):
        self.manifest = manifest
        self.data = data
        self.workspace = workspace
        self.workspace_id = str(workspace.id)
        self.operator = operator
        self.operator_id = str(operator.id)
        # 源项目 id -> (本环境项目, 产品 | None)
        self.plan = plan
        self.target_of = {source_id: str(project.id) for source_id, (project, _) in plan.items()}
        self.projects = {row["id"]: row for row in data["projects"]}
        # 源项目 id -> 项目文件子目录名（--filestore-subdir）
        self.filestore_subdirs = {}
        for source_key, subdir in (filestore_subdirs or {}).items():
            matched = [
                pid
                for pid, row in self.projects.items()
                if (row.get("identifier") or "").strip().lower() == source_key.lower()
                or (row.get("name") or "").strip() == source_key
            ]
            for pid in matched:
                self.filestore_subdirs[pid] = subdir
        # 源 id -> 本环境 id：本次新建的行、对上号的人员 / 项目 / 产品
        self.idmap = {}
        self.user_map = {}
        self.unmatched_users = []
        self.email_domains = email_domains or {}
        self.email_map = email_map or {}
        # 源字段名 -> 本环境字段名（--field-map）；(源字段名, 源选项) -> 本环境选项（--value-map）
        self.field_names = field_names or {}
        self.value_map = value_map or {}
        # 这些类型（源环境类型名，--skip-type）的工作项不导
        self.skip_types = set(skip_types or ())
        # 只导这些类型（源环境类型名，--only-type）；空 = 不限
        self.only_types = set(only_types or ())
        # 整体不导的部分（--skip-part）
        self.skip_parts = list(dict.fromkeys(skip_parts or ()))
        self.with_comments = with_comments
        self.add_members_wanted = add_members
        self.case_root_module = (case_root_module or "").strip() or None
        self.case_repo_module = (case_repo_module or "").strip() or None
        self.comments = []
        self.added_members = []
        self.skipped_issue_ids = set()
        # 附件部分：导出包路径（上传时按需读文件）、要导的资产、待上传的文件
        self.bundle_path = bundle_path
        self.assets = []
        self.asset_projects = {}
        self.asset_cases = set()
        self.asset_cycles = {}
        self.asset_releases = {}
        self.asset_pages = {}
        self.asset_records = {}
        self.comment_project = {}
        self.relinked_plan_cycles = 0
        self.relinked_plan_releases = 0
        self.filestore_folders = []
        self.filestore_folder_map = {}
        self.filestore_project_root = {}
        self.created_filestore_folders = 0
        self.filestore_uploaded = []
        self.pages = []
        self.project_pages = []
        self.page_versions = []
        self.page_labels = []
        self.new_page_ids = set()
        self.page_pool = set()
        self.part_pages = set()
        self.assets_done_before = 0
        self.pending_uploads = []
        self.uploaded_files = 0
        self.users_by_domain = []
        self.dropped_columns = {}
        self.lines = []
        self.notes = Counter()
        self.reassigned_ids = 0
        self.number_rows = []
        self.new_project_links = []
        self.issue_type = {}
        self.with_product = []
        self._cache = {}

    def say(self, text=""):
        self.lines.append(text)

    def note(self, text, count=1):
        self.notes[text] += count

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

    def new_id(self, source_id, pool):
        """source_id 在 pool（本次可用的行）里就返回它在本环境的 id，否则 None。"""
        if source_id and source_id in pool:
            return self.idmap.get(source_id, source_id)
        return None

    def existing(self, model, ids):
        ids = list(ids)
        found = set()
        for start in range(0, len(ids), BATCH_SIZE):
            found.update(
                str(pk)
                for pk in model._base_manager.filter(id__in=ids[start : start + BATCH_SIZE])
                .values_list("id", flat=True)
            )
        return found

    def allocate(self, model, rows):
        taken = self.existing(model, (row["id"] for row in rows))
        for row in rows:
            self.idmap[row["id"]] = str(uuid.uuid4()) if row["id"] in taken else row["id"]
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
        if not objects:
            return
        from django.utils import timezone

        now = timezone.now()
        for obj in objects:
            # 脚本自己新建的行（编号、标签）没有源时间，按导入时刻记
            for name in ("created_at", "updated_at"):
                if hasattr(obj, name) and getattr(obj, name) is None:
                    setattr(obj, name, now)
        with keep_timestamps(model):
            model._base_manager.bulk_create(objects, batch_size=BATCH_SIZE)

    def link_rows(self, through, rows, columns, pools):
        """自动生成的多对多表：rows 里两端都在 pools 里的才建，按两端去重。"""
        left, right = columns
        seen, objects = set(), []
        for row in rows:
            a = self.new_id(row[left], pools[0])
            b = self.new_id(row[right], pools[1])
            if a and b and (a, b) not in seen:
                seen.add((a, b))
                objects.append(through(**{left: a, right: b}))
        through.objects.bulk_create(objects, batch_size=BATCH_SIZE)
        return len(objects)

    def user_links(self, through, rows, owner_column, user_column, owners):
        """「某行 - 人员」多对多：人员按邮箱对不上的不建。"""
        seen, objects = set(), []
        for row in rows:
            owner = self.new_id(row[owner_column], owners)
            member = self.user(row[user_column])
            if owner and not member:
                self.note("评审人 / 复核人按邮箱对不上，未导入")
            if owner and member and (owner, member) not in seen:
                seen.add((owner, member))
                objects.append(through(**{owner_column: owner, user_column: member}))
        through.objects.bulk_create(objects, batch_size=BATCH_SIZE)

    def target(self, source_project_id):
        return self.target_of.get(source_project_id)

    def project_label(self, source_project_id):
        row = self.projects.get(source_project_id) or {}
        return f"{row.get('identifier', '?')}（{row.get('name', '')}）"

    # ---- 步骤 ----

    def run(self):
        self.map_users()
        self.drop_skipped_types()
        self.drop_skipped_parts()
        self.select_scope()
        self.select_assets()
        if not (self.part_issue or self.part_test or self.part_pages or self.assets or self.filestore_folders):
            self.say()
            self.say("没有需要导入的数据。")
            return False
        self.allocate_ids()
        self.insert_issues()
        self.insert_comments()
        self.insert_releases()
        self.insert_cycles()
        self.insert_cases()
        self.insert_plans()
        self.relink_existing_plans()
        self.insert_reviews()
        self.insert_reports()
        self.insert_pages()
        self.insert_assets()
        self.link_products()
        self.add_members()
        self.finish()
        return True

    def map_users(self):
        from django.db.models.functions import Lower

        from plane.db.models import User

        users = self.data.get("users", [])
        # 每个人按顺序试：显式映射邮箱（--email-map） → 原邮箱 → 换成本环境域名后的邮箱
        candidates = {}
        for row in users:
            email = (row.get("email") or "").strip().lower()
            mapped = self.email_map.get(email)
            local, _, domain = email.rpartition("@")
            alias = self.email_domains.get(domain)
            candidates[row["id"]] = [
                item for item in (mapped, email, f"{local}@{alias}" if local and alias else "") if item
            ]
        wanted = {email for emails in candidates.values() for email in emails}
        targets = {
            email: (str(pk), display_name)
            for email, pk, display_name in User.objects.annotate(email_lower=Lower("email"))
            .filter(email_lower__in=wanted)
            .values_list("email_lower", "id", "display_name")
        }
        for row in users:
            email = (row.get("email") or "").strip().lower()
            emails = candidates[row["id"]]
            hit = next((item for item in emails if item in targets), None)
            if hit is None:
                self.unmatched_users.append(row)
                continue
            target_id, target_name = targets[hit]
            self.user_map[row["id"]] = self.idmap[row["id"]] = target_id
            if hit != email:
                self.users_by_domain.append((row, hit, target_name))

        # 项目、工作区 id 也会出现在内容里（如描述里的链接），一并改写
        self.idmap[self.manifest["workspace"]["id"]] = self.workspace_id
        self.idmap.update(self.target_of)

    def drop_skipped_types(self):
        """--skip-type / --only-type：迁移清单里的项目中这些类型的工作项整条不导；迭代成员、用例关联等引用到它们的地方随之去掉。"""
        if not (self.skip_types or self.only_types):
            return
        types = self.source_rows("issue_types")
        kept, skipped, skipped_ids = [], Counter(), set()
        for row in self.data["issues"]:
            name = (types.get(row.get("type_id")) or {}).get("name")
            dropped = name in self.skip_types or (self.only_types and name not in self.only_types)
            if dropped and row["project_id"] in self.plan:
                skipped[name or "（无类型）"] += 1
                skipped_ids.add(row["id"])
                continue
            kept.append(row)
        self.data = dict(self.data, issues=kept)
        self.skipped_issue_ids = skipped_ids
        for name, count in skipped.items():
            self.note(f"类型「{name}」的工作项按要求不导", count)
        relations = sum(
            1
            for row in self.data["issue_relations"]
            if (row["issue_id"] in skipped_ids) != (row["related_issue_id"] in skipped_ids)
        )
        if relations:
            self.note("与按类型不导的工作项之间的关联关系随之不导", relations)
        for table, label in (
            ("cycle_issues", "迭代里的这些工作项"),
            ("release_issues", "发布里的这些工作项"),
            ("test_case_issues", "用例与这些工作项的关联"),
        ):
            count = sum(1 for row in self.data[table] if row["issue_id"] in skipped_ids)
            if count:
                self.note(f"{label}随之不导（类型 {'、'.join(sorted(skipped))}）", count)

    def drop_skipped_parts(self):
        """--skip-part：迁移清单里的项目中这些部分整体不导；本次要导的工作项 / 用例因此丢掉的归属记进报告。"""
        if not self.skip_parts:
            return
        planned = {pid for pid in self.plan}
        kept_issues = {row["id"] for row in self.data["issues"] if row["project_id"] in planned}
        repositories = {row["id"] for row in self.data["test_repository"] if row["project_id"] in planned}
        kept_cases = {row["id"] for row in self.data["test_case"] if row["repository_id"] in repositories}
        lost = (
            ("迭代", "cycle_issues", "issue_id", kept_issues, "工作项的迭代归属随之丢失（个工作项）"),
            ("发布", "release_issues", "issue_id", kept_issues, "工作项的发布归属随之丢失（个工作项）"),
            ("测试计划", "test_plan_cases", "case_id", kept_cases, "用例在测试计划里的执行情况随之丢失（个用例）"),
            ("用例评审", "test_review_through", "case_id", kept_cases, "用例的评审记录随之丢失（个用例）"),
        )
        for part, table, column, pool, text in lost:
            if part in self.skip_parts:
                count = len({row[column] for row in self.data.get(table, []) if row.get(column) in pool})
                if count:
                    self.note(f"{part}按要求不导：{text}", count)
        for part, table in (("迭代", "cycles"), ("发布", "releases"), ("测试计划", "test_plan"), ("用例评审", "test_case_review"), ("测试报告", "test_report"), ("页面", "project_pages")):
            if part in self.skip_parts:
                count = sum(1 for row in self.data.get(table, []) if row.get("project_id") in planned)
                if count:
                    self.note(f"{part}按要求不导", count)
        for part, entity_type, label in (
            ("迭代", "CYCLE_FILE", "迭代文件按要求不导"),
            ("发布", "RELEASE_FILE", "发布文件按要求不导"),
            ("项目文件", "PROJECT_FILESTORE", "项目文件按要求不导"),
            ("测试计划", "PLAN_CASE_RECORD_FILE", "执行记录附件按要求不导"),
            ("页面", "PAGE_DESCRIPTION", "页面图片按要求不导"),
            ("页面", "PAGE_ATTACHMENT", "页面附件按要求不导"),
        ):
            if part in self.skip_parts:
                count = sum(
                    1
                    for row in self.data.get("file_assets") or []
                    if row.get("entity_type") == entity_type and row.get("project_id") in planned
                )
                if count:
                    self.note(label, count)
        emptied = {table for part in self.skip_parts for table in PART_TABLES[part]}
        self.data = dict(self.data, **{table: [] for table in emptied if table in self.data})

    def select_scope(self):
        from plane.db.models import (
            CaseReview,
            Cycle,
            Issue,
            Page,
            Release,
            TestCase,
            TestCaseRepository,
            TestPlan,
            TestReport,
        )

        data = self.data
        issues_of = group_by(data["issues"], "project_id")
        cycles_of = group_by(data["cycles"], "project_id")
        releases_of = group_by(data["releases"], "project_id")
        repositories_of = group_by(data["test_repository"], "project_id")
        plans_of = group_by(data["test_plan"], "project_id")
        reviews_of = group_by(data["test_case_review"], "project_id")
        reports_of = group_by(data["test_report"], "project_id")
        cases_of = group_by(data["test_case"], "repository_id")
        pages_by_id = {row["id"]: row for row in data.get("pages", [])}
        pages_of = defaultdict(list)
        for row in data.get("project_pages", []):
            page_row = pages_by_id.get(row.get("page_id"))
            if page_row is not None:
                pages_of[row["project_id"]].append(page_row)

        # 已经在本环境的行（之前导过）：整部分跳过，但它们仍可被本次新导的行引用
        present = {
            "issues": self.existing(Issue, ids_of(data["issues"])),
            "cycles": self.existing(Cycle, ids_of(data["cycles"])),
            "releases": self.existing(Release, ids_of(data["releases"])),
            "repositories": self.existing(TestCaseRepository, ids_of(data["test_repository"])),
            "cases": self.existing(TestCase, ids_of(data["test_case"])),
            "plans": self.existing(TestPlan, ids_of(data["test_plan"])),
            "reviews": self.existing(CaseReview, ids_of(data["test_case_review"])),
            "reports": self.existing(TestReport, ids_of(data["test_report"])),
            "pages": self.existing(Page, ids_of(data.get("pages", []))),
        }

        groups = {
            "issues": issues_of,
            "cycles": cycles_of,
            "releases": releases_of,
            "repositories": repositories_of,
            "plans": plans_of,
            "reviews": reviews_of,
            "reports": reports_of,
            "pages": pages_of,
        }
        names = {
            "issues": "工作项",
            "cycles": "迭代",
            "releases": "发布",
            "repositories": "用例库",
            "plans": "测试计划",
            "reviews": "用例评审",
            "reports": "测试报告",
            "pages": "页面",
        }
        test_keys = ("repositories", "plans", "reviews", "reports")
        # 每个项目的每一部分各自判断导不导：key -> 这部分本次要导的源项目 id
        self.parts = {key: set() for key in groups}
        self.say("项目：")
        for row in sorted(data["projects"], key=lambda item: item["name"]):
            pid = row["id"]
            # 不在迁移清单里的项目不导
            target, product = self.plan.get(pid, (None, None))
            if target is None:
                continue
            label = f"  {self.project_label(pid)} → {target.identifier}（{target.name}）"
            counts = Counter({key: len(rows.get(pid, [])) for key, rows in groups.items()})
            counts["cases"] = sum(
                len(cases_of.get(repo["id"], [])) for repo in repositories_of.get(pid, [])
            )
            if not any(counts.values()):
                self.say(f"{label}：没有可导的数据")
                continue
            parts, test_new = [], False
            for key, by_project in groups.items():
                rows = by_project.get(pid, [])
                if not rows:
                    continue
                summary = f"{names[key]} {counts[key]}" + (f"（用例 {counts['cases']}）" if key == "repositories" else "")
                if key in test_keys and product is None:
                    parts.append(f"{summary} 不导：没填用例目标产品")
                elif any(r["id"] in present[key] for r in rows):
                    parts.append(f"{summary} 本环境已有（之前导过），跳过")
                else:
                    self.parts[key].add(pid)
                    test_new = test_new or key in test_keys
                    parts.append(summary)
            if test_new:
                parts.append(f"测试数据 → 产品 {product.identifier}（{product.name}）")
            self.say(f"{label}：{'；'.join(parts)}")
        self.part_issue = self.parts["issues"] | self.parts["cycles"] | self.parts["releases"]
        self.part_test = set().union(*(self.parts[key] for key in test_keys))
        self.part_pages = self.parts["pages"]

        def pick(table, pool, key="project_id"):
            return [row for row in data[table] if row.get(key) in pool]

        # ---- 工作项部分 ----
        self.issues = pick("issues", self.parts["issues"])
        self.cycles = pick("cycles", self.parts["cycles"])
        self.releases = pick("releases", self.parts["releases"])
        self.new_issue_ids = set(ids_of(self.issues))
        self.new_cycle_ids = set(ids_of(self.cycles))
        self.new_release_ids = set(ids_of(self.releases))
        # 本次新导的 + 之前已导入的，都可以被引用（之前导入时 id 沿用了源环境的）
        self.issue_pool = self.new_issue_ids | present["issues"]
        self.cycle_pool = self.new_cycle_ids | present["cycles"]
        self.release_pool = self.new_release_ids | present["releases"]
        self.issue_project = {row["id"]: row["project_id"] for row in data["issues"]}
        if self.with_comments:
            self.comments = [row for row in data.get("issue_comments", []) if row["issue_id"] in self.new_issue_ids]
        self.new_comment_ids = set(ids_of(self.comments))

        # ---- 测试部分 ----
        self.repositories = pick("test_repository", self.parts["repositories"])
        self.new_repository_ids = set(ids_of(self.repositories))
        self.repository_project = {row["id"]: row["project_id"] for row in self.repositories}
        self.case_modules = keep_reachable(
            pick("test_modules", self.new_repository_ids, "repository_id")
        )
        self.case_labels = pick("test_labels", self.new_repository_ids, "repository_id")
        self.cases = pick("test_case", self.new_repository_ids, "repository_id")
        self.new_case_ids = set(ids_of(self.cases))
        self.case_pool = self.new_case_ids | present["cases"]
        self.versions = pick("test_case_versions", self.new_case_ids, "case_id")

        self.plan_modules = keep_reachable(pick("test_plan_modules", self.parts["plans"]))
        self.plans = pick("test_plan", self.parts["plans"])
        self.new_plan_ids = set(ids_of(self.plans))
        self.plan_pool = self.new_plan_ids | present["plans"]
        self.plan_cases = []
        for row in pick("test_plan_cases", self.new_plan_ids, "plan_id"):
            if row["case_id"] in self.case_pool:
                self.plan_cases.append(row)
            else:
                self.note("计划用例引用的用例没有导入（用例已删除，或所属项目没导测试数据），未导入")
        self.new_plan_case_ids = set(ids_of(self.plan_cases))
        self.records = pick("test_plan_case_records", self.new_plan_case_ids, "plan_case_id")
        self.new_record_ids = set(ids_of(self.records))
        self.plan_review_records = pick(
            "test_plan_case_review_records", self.new_plan_case_ids, "plan_case_id"
        )

        self.review_modules = keep_reachable(pick("test_review_module", self.parts["reviews"]))
        self.reviews = pick("test_case_review", self.parts["reviews"])
        self.new_review_ids = set(ids_of(self.reviews))
        self.throughs = []
        for row in pick("test_review_through", self.new_review_ids, "review_id"):
            if row["case_id"] in self.case_pool:
                self.throughs.append(row)
            else:
                self.note("评审用例引用的用例没有导入（用例已删除，或所属项目没导测试数据），未导入")
        self.new_through_ids = set(ids_of(self.throughs))
        self.review_records = pick("db_casereviewrecord", self.new_through_ids, "crt_id")

        self.report_modules = keep_reachable(pick("test_report_modules", self.parts["reports"]))
        self.reports = pick("test_report", self.parts["reports"])
        self.new_report_ids = set(ids_of(self.reports))

        # ---- 页面部分 ----
        self.project_pages = [
            row for row in data.get("project_pages", []) if row.get("project_id") in self.parts["pages"]
        ]
        wanted_page_ids = set(ids_of(self.project_pages, "page_id"))
        self.pages = [row for row in data.get("pages", []) if row["id"] in wanted_page_ids]
        self.new_page_ids = set(ids_of(self.pages))
        self.page_pool = self.new_page_ids | present["pages"]
        self.page_versions = [
            row for row in data.get("page_versions", []) if row.get("page_id") in self.new_page_ids
        ]
        self.page_labels = [
            row for row in data.get("page_labels", []) if row.get("page_id") in self.new_page_ids
        ]

    def select_assets(self):
        """附件部分（导出包带了 file_assets 才有）：工作项附件、工作项描述里的图片、用例附件、用例里的图片。

        工作项的挂到本环境里已有的对应工作项上：本次新导的，或之前导过、就在清单写的目标项目里的
        （之前导入时工作项 id 沿用了源环境的）。用例附件同理挂到对应用例上（之前导过的要在清单写的产品下）。
        用例富文本里的图片按本环境产品用例编辑器贴图的口径：CASE_ATTACHMENT、不绑用例、不挂项目
        （绑了用例会混进用例的附件列表）。资产 id 都沿用，富文本里按 id 引用的图片不用改写；
        资产 id 在本环境已存在的算导过，跳过。
        """
        from plane.db.models import Cycle, FileAsset, Issue, PlanCaseRecord, ProjectPage, Release, TestCase

        # 项目文件目录树（即使目录下暂无文件也保留空目录）
        if "项目文件" not in self.skip_parts:
            self.filestore_folders = [
                row for row in (self.data.get("filestore_folders") or []) if row.get("project_id") in self.plan
            ]

        rows = self.data.get("file_assets") or []
        if not rows:
            return
        planned = [row for row in self.data["issues"] if row["project_id"] in self.plan]
        planned_ids = {row["id"] for row in planned}
        referencing = {}
        for row in planned:
            found = set()
            find_uuids(row.get("description_html"), found)
            for asset_id in found:
                referencing.setdefault(asset_id, row["id"])

        # 源工作项 -> 本环境项目
        owners = {row["id"]: self.target(row["project_id"]) for row in planned if row["id"] in self.new_issue_ids}
        earlier = [row for row in planned if row["id"] not in owners]
        in_target = {}
        ids = [row["id"] for row in earlier]
        for start in range(0, len(ids), BATCH_SIZE):
            for pk, project_id in Issue.objects.filter(id__in=ids[start : start + BATCH_SIZE]).values_list(
                "id", "project_id"
            ):
                in_target[str(pk)] = str(project_id)
        for row in earlier:
            if in_target.get(row["id"]) == self.target(row["project_id"]):
                owners[row["id"]] = self.target(row["project_id"])
        self.asset_projects = owners

        # 用例：本次新导的，或之前导过、就在清单写的产品下的（id 沿用）
        repository_project = {
            row["id"]: row["project_id"]
            for row in self.data["test_repository"]
            if row["project_id"] in self.plan and self.plan[row["project_id"]][1] is not None
        }
        planned_cases = [row for row in self.data["test_case"] if row["repository_id"] in repository_project]
        case_ok = {row["id"] for row in planned_cases if row["id"] in self.new_case_ids}
        earlier_cases = {
            row["id"]: str(self.plan[repository_project[row["repository_id"]]][1].id)
            for row in planned_cases
            if row["id"] not in case_ok
        }
        ids = sorted(earlier_cases)
        for start in range(0, len(ids), BATCH_SIZE):
            for pk, product_id in TestCase.objects.filter(id__in=ids[start : start + BATCH_SIZE]).values_list(
                "id", "repository__product_id"
            ):
                if earlier_cases.get(str(pk)) == str(product_id):
                    case_ok.add(str(pk))
        self.asset_cases = case_ok
        planned_case_ids = {row["id"] for row in planned_cases}
        case_referencing = {}
        for row in planned_cases + [
            version for version in self.data["test_case_versions"] if version.get("case_id") in planned_case_ids
        ]:
            found = set()
            for field in CASE_RICH_TEXT_FIELDS:
                find_uuids(row.get(field), found)
            owner = row.get("case_id") or row["id"]
            for asset_id in found:
                case_referencing.setdefault(asset_id, owner)

        # 评论里的图片：只跟本次新导的评论走
        comment_referencing = {}
        for row in self.comments:
            found = set()
            find_uuids(row.get("comment_html"), found)
            for asset_id in found:
                comment_referencing.setdefault(asset_id, row["id"])
        self.comment_project = {
            row["id"]: self.target(self.issue_project[row["issue_id"]]) for row in self.comments
        }

        # 迭代 / 发布：本次新导的，或之前导过、就在清单目标项目里的（id 沿用）
        planned_cycles = [row for row in self.data["cycles"] if row["project_id"] in self.plan]
        planned_cycle_ids = {row["id"] for row in planned_cycles}
        cycle_owners = {
            row["id"]: self.target(row["project_id"])
            for row in planned_cycles
            if row["id"] in self.new_cycle_ids
        }
        earlier_cycles = [row for row in planned_cycles if row["id"] not in cycle_owners]
        if earlier_cycles:
            in_target_cycles = {}
            ids = [row["id"] for row in earlier_cycles]
            for start in range(0, len(ids), BATCH_SIZE):
                for pk, project_id in Cycle.objects.filter(
                    id__in=ids[start : start + BATCH_SIZE]
                ).values_list("id", "project_id"):
                    in_target_cycles[str(pk)] = str(project_id)
            for row in earlier_cycles:
                if in_target_cycles.get(row["id"]) == self.target(row["project_id"]):
                    cycle_owners[row["id"]] = self.target(row["project_id"])
        self.asset_cycles = cycle_owners

        planned_releases = [row for row in self.data["releases"] if row["project_id"] in self.plan]
        planned_release_ids = {row["id"] for row in planned_releases}
        release_owners = {
            row["id"]: self.target(row["project_id"])
            for row in planned_releases
            if row["id"] in self.new_release_ids
        }
        earlier_releases = [row for row in planned_releases if row["id"] not in release_owners]
        if earlier_releases:
            in_target_releases = {}
            ids = [row["id"] for row in earlier_releases]
            for start in range(0, len(ids), BATCH_SIZE):
                for pk, project_id in Release.objects.filter(
                    id__in=ids[start : start + BATCH_SIZE]
                ).values_list("id", "project_id"):
                    in_target_releases[str(pk)] = str(project_id)
            for row in earlier_releases:
                if in_target_releases.get(row["id"]) == self.target(row["project_id"]):
                    release_owners[row["id"]] = self.target(row["project_id"])
        self.asset_releases = release_owners

        # 页面：本次新导的，或之前导过、就在清单目标项目里的（id 沿用）
        planned_pp = [row for row in self.data.get("project_pages", []) if row.get("project_id") in self.plan]
        page_project_src = {row["page_id"]: row["project_id"] for row in planned_pp}
        planned_page_ids = set(page_project_src)
        page_owners = {
            pid: self.target(src_proj)
            for pid, src_proj in page_project_src.items()
            if pid in self.new_page_ids
        }
        earlier_pages = [pid for pid in planned_page_ids if pid not in page_owners]
        if earlier_pages:
            in_target_pages = {}
            for start in range(0, len(earlier_pages), BATCH_SIZE):
                for pid, project_id in ProjectPage.objects.filter(
                    page_id__in=earlier_pages[start : start + BATCH_SIZE]
                ).values_list("page_id", "project_id"):
                    in_target_pages[str(pid)] = str(project_id)
            for pid in earlier_pages:
                if in_target_pages.get(pid) == self.target(page_project_src[pid]):
                    page_owners[pid] = self.target(page_project_src[pid])
        self.asset_pages = page_owners
        page_referencing = {}
        for row in [r for r in self.data.get("pages", []) if r["id"] in planned_page_ids] + [
            r for r in self.data.get("page_versions", []) if r.get("page_id") in planned_page_ids
        ]:
            found = set()
            find_uuids(row.get("description_html"), found)
            owner = row.get("page_id") or row["id"]
            for asset_id in found:
                page_referencing.setdefault(asset_id, owner)

        # 测试计划执行记录：本次新导的，或之前导过、就在清单目标项目里的（id 沿用）
        plan_project_map = {
            row["id"]: row["project_id"]
            for row in self.data["test_plan"]
            if row["project_id"] in self.plan
        }
        pc_project_map = {
            row["id"]: plan_project_map[row["plan_id"]]
            for row in self.data["test_plan_cases"]
            if row["plan_id"] in plan_project_map
        }
        planned_records = [
            row for row in self.data["test_plan_case_records"] if row.get("plan_case_id") in pc_project_map
        ]
        planned_record_ids = {row["id"] for row in planned_records}
        record_owners = {
            row["id"]: self.target(pc_project_map[row["plan_case_id"]])
            for row in planned_records
            if row["id"] in self.new_record_ids
        }
        earlier_records = [row for row in planned_records if row["id"] not in record_owners]
        if earlier_records:
            in_target_records = {}
            ids = [row["id"] for row in earlier_records]
            for start in range(0, len(ids), BATCH_SIZE):
                for pk, project_id in PlanCaseRecord.objects.filter(
                    id__in=ids[start : start + BATCH_SIZE]
                ).values_list("id", "plan_case__plan__project_id"):
                    in_target_records[str(pk)] = str(project_id)
            for row in earlier_records:
                expected_proj = self.target(pc_project_map[row["plan_case_id"]])
                if in_target_records.get(row["id"]) == expected_proj:
                    record_owners[row["id"]] = expected_proj
        self.asset_records = record_owners

        done = self.existing(FileAsset, ids_of(rows))
        files = set(self.manifest.get("files") or [])
        for row in rows:
            issue_id = row.get("issue_id")
            case_id = row.get("case_id")
            cycle_id = row.get("cycle_id")
            release_id = row.get("release_id")
            page_id = row.get("page_id")
            record_id = row.get("plan_case_record_id")
            if row.get("entity_type") == "PROJECT_FILESTORE":
                if "项目文件" in self.skip_parts or row.get("project_id") not in self.plan:
                    continue
                kind, owner = "filestore", row["project_id"]
            elif row.get("entity_type") == "CYCLE_FILE" and cycle_id:
                if "迭代" in self.skip_parts or cycle_id not in planned_cycle_ids:
                    continue
                if cycle_id not in cycle_owners:
                    self.note("迭代文件所属的迭代在本环境找不到（没导入，或之前导入时换过 id），未导入")
                    continue
                kind, owner = "cycle_file", cycle_id
            elif row.get("entity_type") == "RELEASE_FILE" and release_id:
                if "发布" in self.skip_parts or release_id not in planned_release_ids:
                    continue
                if release_id not in release_owners:
                    self.note("发布文件所属的发布在本环境找不到（没导入，或之前导入时换过 id），未导入")
                    continue
                kind, owner = "release_file", release_id
            elif row.get("entity_type") == "PLAN_CASE_RECORD_FILE" and record_id:
                if "测试计划" in self.skip_parts or record_id not in planned_record_ids:
                    continue
                if record_id not in record_owners:
                    self.note("执行记录附件所属的执行记录在本环境找不到（没导入，或之前导入时换过 id），未导入")
                    continue
                kind, owner = "plan_case_record_file", record_id
            elif row.get("entity_type") in ("PAGE_DESCRIPTION", "PAGE_ATTACHMENT") and (
                page_id in planned_page_ids or row["id"] in page_referencing
            ):
                if "页面" in self.skip_parts:
                    continue
                kind = "page_asset"
                owner = page_id if page_id in planned_page_ids else page_referencing[row["id"]]
                if owner not in page_owners:
                    self.note("页面图片 / 附件所属的页面在本环境找不到（没导入，或之前导入时换过 id），未导入")
                    continue
            elif row.get("entity_type") == "COMMENT_DESCRIPTION" and (
                row.get("comment_id") in self.new_comment_ids or row["id"] in comment_referencing
            ):
                kind = "comment_image"
                owner = row.get("comment_id") if row.get("comment_id") in self.new_comment_ids else comment_referencing[row["id"]]
            elif row.get("entity_type") == "CASE_ATTACHMENT" and case_id:
                kind, owner = "case_attachment", case_id
                if owner not in planned_case_ids:
                    continue
                if owner not in case_ok:
                    self.note("用例附件所属的用例在本环境找不到（没导入，或之前导入时换过 id），未导入")
                    continue
            elif issue_id in planned_ids or row["id"] in referencing:
                kind = "issue"
                owner = issue_id if issue_id in planned_ids else referencing[row["id"]]
                if owner not in owners:
                    self.note("附件 / 图片所属的工作项在本环境找不到（没导入，或之前导入时换过 id），未导入")
                    continue
            elif row["id"] in case_referencing:
                kind, owner = "case_image", case_referencing[row["id"]]
                if owner not in case_ok:
                    self.note("用例里的图片所属的用例在本环境找不到（没导入，或之前导入时换过 id），未导入")
                    continue
            elif row["id"] in page_referencing:
                if "页面" in self.skip_parts:
                    continue
                kind, owner = "page_asset", page_referencing[row["id"]]
                if owner not in page_owners:
                    self.note("页面里的图片所属的页面在本环境找不到（没导入，或之前导入时换过 id），未导入")
                    continue
            else:
                if issue_id in self.skipped_issue_ids:
                    self.note("附件 / 图片所属的工作项按类型不导，附件也不导")
                continue
            if row["id"] in done:
                self.assets_done_before += 1
                continue
            if row["id"] not in files:
                self.note("附件 / 图片在导出包里没有文件（源环境取不到），未导入")
                continue
            self.assets.append((row, kind, owner))

    def allocate_ids(self):
        from plane.db.models import (
            CaseLabel,
            CaseModule,
            CaseReview,
            CaseReviewModule,
            CaseReviewRecord,
            CaseReviewThrough,
            Cycle,
            Issue,
            IssueComment,
            Page,
            PageLabel,
            PageVersion,
            PlanCase,
            PlanCaseRecord,
            PlanCaseReviewRecord,
            PlanModule,
            ProjectPage,
            Release,
            ReportModule,
            TestCase,
            TestCaseRepository,
            TestCaseVersion,
            TestPlan,
            TestReport,
        )

        for model, rows in (
            (Issue, self.issues),
            (IssueComment, self.comments),
            (Cycle, self.cycles),
            (Release, self.releases),
            (TestCaseRepository, self.repositories),
            (CaseModule, self.case_modules),
            (CaseLabel, self.case_labels),
            (TestCase, self.cases),
            (TestCaseVersion, self.versions),
            (PlanModule, self.plan_modules),
            (TestPlan, self.plans),
            (PlanCase, self.plan_cases),
            (PlanCaseRecord, self.records),
            (PlanCaseReviewRecord, self.plan_review_records),
            (CaseReviewModule, self.review_modules),
            (CaseReview, self.reviews),
            (CaseReviewThrough, self.throughs),
            (CaseReviewRecord, self.review_records),
            (ReportModule, self.report_modules),
            (TestReport, self.reports),
            (Page, self.pages),
            (ProjectPage, self.project_pages),
            (PageVersion, self.page_versions),
            (PageLabel, self.page_labels),
        ):
            self.allocate(model, rows)

    # ---- 工作项的参照数据：类型 / 状态 / 字段 / 标签 / 阶段 / 产品 ----

    def cached(self, key, compute):
        if key not in self._cache:
            self._cache[key] = compute()
        return self._cache[key]

    def source_rows(self, table):
        return self.cached(("source", table), lambda: {row["id"]: row for row in self.data[table]})

    def visible_types(self, project_id):
        from plane.db.models import IssueType
        from plane.utils.issue_scheme import project_visible_type_q

        def compute():
            return list(
                IssueType.objects.filter(scheme__projects=project_id)
                .filter(project_visible_type_q(project_id))
                .order_by("level", "created_at")
                .values("id", "name", "system_key", "is_active", "is_default", "category__name")
            )

        return self.cached(("types", project_id), compute)

    def target_type(self, project_id, source_type_id):
        """源类型 -> 目标项目可用的类型：同名 → 同系统标识 → 同分类 → 项目默认类型。"""
        key = ("type", project_id, source_type_id)
        if key in self._cache:
            return self._cache[key]
        from plane.utils.issue_scheme import project_default_issue_type

        visible = self.visible_types(project_id)
        source = self.source_rows("issue_types").get(source_type_id)
        chosen, how = None, ""
        if source:
            active = [row for row in visible if row["is_active"]]
            category = (
                self.source_rows("issue_type_category").get(source.get("category_id")) or {}
            ).get("name")
            for rule, test in (
                ("同名", lambda row: row["name"] == source["name"]),
                ("系统类型", lambda row: source.get("system_key") and row["system_key"] == source.get("system_key")),
                ("同分类", lambda row: category and row["category__name"] == category),
            ):
                chosen = next((row for row in active if test(row)), None) or (
                    next((row for row in visible if test(row)), None) if rule == "同名" else None
                )
                if chosen:
                    how = rule
                    break
        if chosen is None:
            default = project_default_issue_type(project_id)
            if default is None:
                raise ImportAbort(f"目标项目（id {project_id}）没有可用的工作项类型")
            chosen = next((row for row in visible if row["id"] == default.id), None) or {
                "id": default.id,
                "name": default.name,
                "category__name": None,
            }
            how = "项目默认类型"
        result = (str(chosen["id"]), chosen["name"], chosen.get("category__name"), how)
        self._cache[key] = result
        return result

    def target_state(self, project_id, type_id, type_name, source_state_id):
        """源状态 -> 目标类型的状态：同名 → 同状态组（组内默认优先）→ 类型默认状态。"""
        key = ("state", type_id, source_state_id)
        if key in self._cache:
            return self._cache[key]
        from plane.db.models import State

        def load():
            rows = list(
                State.objects.filter(issue_type_id=type_id, is_triage=False)
                .order_by("sequence")
                .values("id", "name", "group", "default")
            )
            return rows or list(
                State.objects.filter(
                    scheme__projects=project_id, issue_type__isnull=True, is_triage=False
                )
                .order_by("sequence")
                .values("id", "name", "group", "default")
            )

        states = self.cached(("states", type_id), load)
        if not states:
            raise ImportAbort(f"工作项类型「{type_name}」没有状态")
        source = self.source_rows("states").get(source_state_id) or {}
        chosen = next((row for row in states if row["name"] == source.get("name")), None)
        if chosen is None:
            in_group = [row for row in states if row["group"] == source.get("group")]
            chosen = next((row for row in in_group if row["default"]), None) or (
                in_group[0] if in_group else None
            )
        if chosen is None:
            chosen = next((row for row in states if row["default"]), states[0])
        if chosen["name"] != source.get("name"):
            self._cache[("state_note", type_id, source_state_id)] = (
                f"状态「{source.get('name') or '（无）'}」→「{type_name} / {chosen['name']}」"
            )
        self._cache[key] = str(chosen["id"])
        return self._cache[key]

    def target_field(self, type_id, source_field_id):
        key = ("field", type_id, source_field_id)
        if key in self._cache:
            return self._cache[key]
        from plane.db.models import TypeExtraField

        fields = self.cached(
            ("fields", type_id),
            lambda: list(TypeExtraField.objects.filter(issue_type_id=type_id)),
        )
        source = self.source_rows("type_extra_fields").get(source_field_id)
        match = None
        if source:
            signature = field_signature(source["field_type"], source.get("options"))
            wanted = self.field_names.get(source["name"], source["name"])
            candidates = [
                field
                for field in fields
                if field.name == wanted
                and field_signature(field.field_type, field.options) == signature
            ]
            match = next((f for f in candidates if f.is_active), None) or next(iter(candidates), None)
        self._cache[key] = match
        return match

    def target_label(self, project_id, source_label_id):
        """源标签 -> 目标项目同名标签（项目里没有再找工作区级的），都没有就在目标项目新建。"""
        key = ("label", project_id, source_label_id)
        if key in self._cache:
            return self._cache[key]
        from plane.db.models import Label

        source = self.source_rows("labels").get(source_label_id)
        if not source or source.get("deleted_at"):
            self._cache[key] = None
            return None
        names = self.cached(
            ("labels", project_id),
            lambda: {
                name: str(pk)
                for name, pk in Label.objects.filter(project_id=project_id).values_list("name", "id")
            },
        )
        shared = self.cached(
            ("labels", None),
            lambda: {
                name: str(pk)
                for name, pk in Label.objects.filter(
                    workspace_id=self.workspace_id, project__isnull=True
                ).values_list("name", "id")
            },
        )
        label_id = names.get(source["name"]) or shared.get(source["name"])
        if label_id is None:
            parent_id = (
                self.target_label(project_id, source["parent_id"]) if source.get("parent_id") else None
            )
            label_id = str(uuid.uuid4())
            self.cached(("new_labels",), list).append(
                Label(
                    id=label_id,
                    workspace_id=self.workspace_id,
                    project_id=project_id,
                    parent_id=parent_id,
                    name=source["name"],
                    description=source.get("description") or "",
                    color=source.get("color") or "",
                    sort_order=source.get("sort_order") or 65535,
                    created_by_id=self.operator_id,
                    updated_by_id=self.operator_id,
                )
            )
            names[source["name"]] = label_id
        self._cache[key] = label_id
        return label_id

    def target_stage(self, source_project_id, source_stage_id):
        """源阶段 -> 目标项目的阶段：父阶段名 + 阶段名对上 → 阶段名唯一对上 → 置空。"""
        if not source_stage_id:
            return None
        project_id = self.target(source_project_id)
        key = ("stage", project_id, source_stage_id)
        if key in self._cache:
            return self._cache[key]
        from plane.db.models import ProjectStage

        def load():
            rows = list(ProjectStage.objects.filter(project_id=project_id).values("id", "name", "parent_id"))
            names = {row["id"]: row["name"] for row in rows}
            return [(str(row["id"]), row["name"], names.get(row["parent_id"])) for row in rows]

        stages = self.cached(("stages", project_id), load)
        source_stages = self.source_rows("project_stages")
        source = source_stages.get(source_stage_id) or {}
        parent_name = (source_stages.get(source.get("parent_id")) or {}).get("name")
        exact = [pk for pk, name, parent in stages if name == source.get("name") and parent == parent_name]
        by_name = [pk for pk, name, _ in stages if name == source.get("name")]
        result = exact[0] if len(exact) == 1 else (by_name[0] if len(by_name) == 1 else None)
        if result is None:
            self.note(
                f"阶段「{source.get('name') or source_stage_id}」在目标项目 "
                f"{self.plan[source_project_id][0].identifier} 对不上，已置空"
            )
        self._cache[key] = result
        return result

    def target_product(self, source_product_id):
        """源产品 -> 本环境产品：开发编号 → 名称。"""
        if not source_product_id:
            return None
        key = ("product", source_product_id)
        if key in self._cache:
            return self._cache[key]
        from plane.db.models import Product

        source = self.source_rows("products").get(source_product_id) or {}
        scoped = Product.objects.filter(workspace_id=self.workspace_id)
        product = None
        if source.get("identifier"):
            product = scoped.filter(identifier=source["identifier"]).first()
        if product is None and source.get("name"):
            product = scoped.filter(name=source["name"]).first()
        result = str(product.id) if product else None
        if result:
            self.idmap.setdefault(source_product_id, result)
        self._cache[key] = result
        return result

    def target_bindable_product(self, source_product_id):
        """迭代 / 发布只能挂产品、不能挂产品集：对到的是产品集就当作对不上。"""
        product_id = self.target_product(source_product_id)
        if not product_id:
            return None
        from plane.db.models import Product

        is_set = self.cached(
            ("product_is_set", product_id),
            lambda: Product.objects.filter(id=product_id, is_set=True).exists(),
        )
        return None if is_set else product_id

    def listed_bindable_product(self, source_project_id):
        """清单里给这个项目填的产品，迭代 / 发布没有产品时补成它；没填或填的是产品集返回 None。"""
        product = self.plan[source_project_id][1]
        return None if product is None or product.is_set else product

    def target_product_module(self, product_id, source_module_id):
        """源产品模块 -> 本环境同一产品下同一路径的模块。"""
        if not (product_id and source_module_id):
            return None
        key = ("product_module", product_id, source_module_id)
        if key in self._cache:
            return self._cache[key]
        from plane.db.models import RequirementModule

        def path_of(rows, module_id):
            path, seen = [], set()
            while module_id and module_id in rows and module_id not in seen:
                seen.add(module_id)
                path.append(rows[module_id]["name"])
                module_id = rows[module_id]["parent_id"]
            return tuple(reversed(path))

        def load():
            rows = {
                str(row["id"]): dict(row, parent_id=str(row["parent_id"]) if row["parent_id"] else None)
                for row in RequirementModule.objects.filter(product_id=product_id).values(
                    "id", "name", "parent_id"
                )
            }
            return {path_of(rows, pk): pk for pk in rows}

        paths = self.cached(("product_modules", product_id), load)
        result = paths.get(path_of(self.source_rows("requirement_modules"), source_module_id))
        self._cache[key] = result
        return result

    # ---- 工作项 ----

    def next_sequence(self, project_id):
        from django.db.models import Max

        from plane.db.models import Issue, IssueSequence

        largest = max(
            IssueSequence.all_objects.filter(project_id=project_id).aggregate(v=Max("sequence"))["v"] or 0,
            Issue.all_objects.filter(project_id=project_id).aggregate(v=Max("sequence_id"))["v"] or 0,
        )
        return largest + 1

    def insert_issues(self):
        from plane.db.models import (
            Issue,
            IssueAssignee,
            IssueLabel,
            IssueLink,
            IssueRelation,
            IssueSequence,
            IssueSubscriber,
            Label,
        )

        if not self.issues:
            return
        project_order = {pid: index for index, pid in enumerate(sorted(self.projects, key=lambda p: self.projects[p]["name"]))}
        ordered = sorted(
            self.issues,
            key=lambda row: (project_order.get(row["project_id"], 0), row.get("sequence_id") or 0, row["created_at"]),
        )
        next_numbers = {}
        issues, sequences = [], []
        type_counts = Counter()
        state_counts = Counter()
        defects_without_product = 0
        filled_defects = Counter()
        for row in ordered:
            source_project = row["project_id"]
            project_id = self.target(source_project)
            if project_id not in next_numbers:
                next_numbers[project_id] = self.next_sequence(project_id)
            number = next_numbers[project_id]
            next_numbers[project_id] += 1

            type_id, type_name, category, how = self.target_type(project_id, row.get("type_id"))
            self.issue_type[row["id"]] = type_id
            if how != "同名":
                source_type = self.source_rows("issue_types").get(row.get("type_id")) or {}
                type_counts[f"类型「{source_type.get('name') or '（无类型）'}」→「{type_name}」（{how}）"] += 1
            state_id = self.target_state(project_id, type_id, type_name, row.get("state_id"))
            state_note = self._cache.get(("state_note", type_id, row.get("state_id")))
            if state_note:
                state_counts[state_note] += 1

            product_id = self.target_product(row.get("product_id"))
            if row.get("product_id") and not product_id:
                product = self.source_rows("products").get(row["product_id"]) or {}
                self.note(f"产品「{product.get('identifier') or ''} {product.get('name') or ''}」在本环境找不到，工作项的产品已置空")
            module_id = self.target_product_module(product_id, row.get("product_module_id"))
            if row.get("product_module_id") and product_id and not module_id:
                self.note("产品模块在本环境对应产品下找不到同一路径，已置空")
            listed_product = self.plan[source_project][1]
            if not product_id and category == "缺陷" and listed_product is not None:
                # 新环境的缺陷要关联产品：没有产品的补成清单里给这个项目填的产品
                product_id = str(listed_product.id)
                filled_defects[listed_product.identifier] += 1
            if product_id:
                self.with_product.append(self.idmap[row["id"]])
                self.cached(("project_products", project_id), set).add(product_id)
            elif category == "缺陷":
                defects_without_product += 1
            if row.get("estimate_point_id"):
                self.note("工作项的估算点数不导（两边估算体系不同），已置空")
            if row.get("parent_id") and row["parent_id"] not in self.issue_pool:
                self.note("父工作项没有导入（已删除，或在没导入的项目里），父子关系已解除")

            issues.append(
                self.build(
                    Issue,
                    row,
                    project_id=project_id,
                    workspace_id=self.workspace_id,
                    parent_id=self.new_id(row.get("parent_id"), self.issue_pool),
                    state_id=state_id,
                    type_id=type_id,
                    estimate_point_id=None,
                    template_id=None,
                    product_id=product_id,
                    product_module_id=module_id,
                    stage_id=self.target_stage(source_project, row.get("stage_id")),
                    test_plan_id=None,
                    description_binary=None,
                    sequence_id=number,
                    **self.audit(row),
                )
            )
            sequences.append(
                IssueSequence(
                    id=uuid.uuid4(),
                    issue_id=self.idmap[row["id"]],
                    project_id=project_id,
                    workspace_id=self.workspace_id,
                    sequence=number,
                    deleted=False,
                    created_by_id=self.operator_id,
                    updated_by_id=self.operator_id,
                )
            )
            target = self.plan[source_project][0]
            source = self.projects[source_project]
            self.number_rows.append(
                (source["identifier"], row.get("sequence_id"), target.identifier, number, row.get("name") or "")
            )
        for text, count in type_counts.items():
            self.note(text, count)
        for text, count in state_counts.items():
            self.note(text, count)
        for identifier, count in filled_defects.items():
            self.note(f"缺陷没有产品，已补成清单里填的产品 {identifier}", count)
        if defects_without_product:
            self.note("缺陷没有产品、清单里也没填产品，产品留空（之后改产品栏时要求至少选一个）", defects_without_product)

        self.insert(Issue, issues)
        self.insert(IssueSequence, sequences)

        def issue_scope(issue_id):
            return {
                "project_id": self.target(self.issue_project[issue_id]),
                "workspace_id": self.workspace_id,
            }

        def children(table):
            return [row for row in self.data[table] if row["issue_id"] in self.new_issue_ids]

        # 负责人 / 订阅人：按邮箱对不上的不导
        for model, table, column, label in (
            (IssueAssignee, "issue_assignees", "assignee_id", "负责人"),
            (IssueSubscriber, "issue_subscribers", "subscriber_id", "订阅人"),
        ):
            seen, objects = set(), []
            for row in children(table):
                member = self.user(row.get(column))
                if not member:
                    self.note(f"工作项{label}按邮箱对不上，未导入")
                    continue
                if (row["issue_id"], member) in seen:
                    continue
                seen.add((row["issue_id"], member))
                objects.append(
                    self.build(
                        model,
                        row,
                        id=uuid.uuid4(),
                        issue_id=self.idmap[row["issue_id"]],
                        **{column: member},
                        **issue_scope(row["issue_id"]),
                        **self.audit(row),
                    )
                )
            self.insert(model, objects)

        seen, objects = set(), []
        for row in children("issue_labels"):
            scope = issue_scope(row["issue_id"])
            label_id = self.target_label(scope["project_id"], row["label_id"])
            if label_id and (row["issue_id"], label_id) not in seen:
                seen.add((row["issue_id"], label_id))
                objects.append(
                    self.build(
                        IssueLabel,
                        row,
                        id=uuid.uuid4(),
                        issue_id=self.idmap[row["issue_id"]],
                        label_id=label_id,
                        **scope,
                        **self.audit(row),
                    )
                )
        new_labels = self.cached(("new_labels",), list)
        self.insert(Label, new_labels)
        self.insert(IssueLabel, objects)
        if new_labels:
            self.note("目标项目没有的标签已新建", len(new_labels))

        self.insert(
            IssueLink,
            [
                self.build(IssueLink, row, id=uuid.uuid4(), **issue_scope(row["issue_id"]), **self.audit(row))
                for row in children("issue_links")
            ],
        )
        relations = []
        for row in self.data["issue_relations"]:
            if row["issue_id"] not in self.new_issue_ids and row["related_issue_id"] not in self.new_issue_ids:
                continue
            if row["related_issue_id"] in self.issue_pool and row["issue_id"] in self.issue_pool:
                # 项目取本次新导的那一端（另一端可能是之前导入的）
                owner = row["issue_id"] if row["issue_id"] in self.new_issue_ids else row["related_issue_id"]
                relations.append(
                    self.build(IssueRelation, row, id=uuid.uuid4(), **issue_scope(owner), **self.audit(row))
                )
        self.insert(IssueRelation, relations)

        self.insert_field_values(children("type_extra_field_values"), issue_scope)

    def insert_field_values(self, rows, issue_scope):
        from plane.db.models import TypeExtraFieldValue

        seen, objects = set(), []
        for row in rows:
            type_id = self.issue_type[row["issue_id"]]
            field = self.target_field(type_id, row["extra_field_id"])
            if field is None:
                source = self.source_rows("type_extra_fields").get(row["extra_field_id"]) or {}
                self.note(f"自定义字段「{source.get('name') or row['extra_field_id']}」在目标类型里对不上，值未导入")
                continue
            if (row["issue_id"], field.id) in seen:
                continue
            source = self.source_rows("type_extra_fields").get(row["extra_field_id"]) or {}
            if field.name != source.get("name"):
                self.note(f"自定义字段「{source.get('name')}」的值导到本环境的「{field.name}」")
            value = row.get("value")
            if field.field_type == "select":
                value = self.select_value(source.get("name"), field, value)
            if field.field_type == "user":
                # 人员字段存的是用户 id：本环境对不上的人去掉，免得留一个谁也不是的 id
                users = value if isinstance(value, list) else ([value] if value else [])
                mapped = [self.user_map[item] for item in users if item in self.user_map]
                if len(mapped) != len(users):
                    self.note("人员字段里按邮箱对不上的人，已去掉", len(users) - len(mapped))
                value = mapped if isinstance(value, list) else (mapped[0] if mapped else None)
                if not value:
                    continue
            seen.add((row["issue_id"], field.id))
            objects.append(
                self.build(
                    TypeExtraFieldValue,
                    row,
                    id=uuid.uuid4(),
                    issue_id=self.idmap[row["issue_id"]],
                    extra_field_id=field.id,
                    value=self.remap(value),
                    **issue_scope(row["issue_id"]),
                    **self.audit(row),
                )
            )
        self.insert(TypeExtraFieldValue, objects)

    def select_value(self, source_name, field, value):
        """选择字段的值：按 --value-map 换成本环境的写法；仍不在本环境选项里的记进报告（原样导入）。"""
        items = value if isinstance(value, list) else ([] if value in (None, "") else [value])
        mapped = []
        for item in items:
            new = self.value_map.get((source_name, item), item)
            if new != item:
                self.note(f"自定义字段「{source_name}」的值「{item}」→「{new}」")
            mapped.append(new)
        options = field.options if isinstance(field.options, dict) else {}
        choices = options.get("choices")
        if isinstance(choices, list):
            allowed = {
                (choice.get("key") if "key" in choice else choice.get("value")) if isinstance(choice, dict) else choice
                for choice in choices
            }
            for item in mapped:
                if item not in allowed:
                    self.note(f"自定义字段「{field.name}」的值「{item}」不在本环境的选项里（原样导入）")
        if isinstance(value, list):
            return mapped
        return mapped[0] if mapped else value

    # ---- 评论（--with-comments）----

    def insert_comments(self):
        """工作项评论：评论人按邮箱对上，对不上的记为操作人；同模型 save() 一样配一行 Description。"""
        from plane.db.models import Description, IssueComment

        if not self.comments:
            return
        to_datetime = Description._meta.get_field("created_at").to_python
        descriptions, comments = [], []
        unmatched = Counter()
        for row in self.comments:
            issue_id = self.idmap[row["issue_id"]]
            project_id = self.target(self.issue_project[row["issue_id"]])
            actor = self.user(row.get("actor_id"))
            if row.get("actor_id") and not actor:
                source = next((u for u in self.data.get("users", []) if u["id"] == row["actor_id"]), {})
                unmatched[source.get("display_name") or source.get("email") or row["actor_id"]] += 1
            audit = self.audit(row)
            html = self.remap(row.get("comment_html") or "<p></p>")
            description = Description(
                id=uuid.uuid4(),
                workspace_id=self.workspace_id,
                project_id=project_id,
                description_html=html,
                description_stripped=row.get("comment_stripped") or "",
                description_json=self.remap(row.get("comment_json") or {}),
                created_at=to_datetime(row["created_at"]),
                updated_at=to_datetime(row["updated_at"]),
                **audit,
            )
            descriptions.append(description)
            comments.append(
                self.build(
                    IssueComment,
                    row,
                    issue_id=issue_id,
                    project_id=project_id,
                    workspace_id=self.workspace_id,
                    actor_id=actor or self.operator_id,
                    parent_id=self.new_id(row.get("parent_id"), self.new_comment_ids),
                    description_id=description.id,
                    **audit,
                )
            )
        with keep_timestamps(Description):
            Description.objects.bulk_create(descriptions, batch_size=BATCH_SIZE)
        self.insert(IssueComment, comments)
        for name, count in unmatched.items():
            self.note(f"评论人「{name}」按邮箱对不上，评论记在操作人名下", count)

    # ---- 发布 / 迭代 ----

    def insert_releases(self):
        from plane.db.models import Release, ReleaseIssue, ReleaseLink, ReleaseMember

        if not self.releases:
            return
        taken = {}
        objects = []
        for row in sorted(self.releases, key=lambda item: item["created_at"]):
            project_id = self.target(row["project_id"])
            if project_id not in taken:
                taken[project_id] = set(
                    Release.objects.filter(project_id=project_id).values_list("name", flat=True)
                )
            name = unique_name(row["name"], taken[project_id], "（导入）")
            if name != row["name"]:
                self.note(f"发布「{row['name']}」与目标项目已有发布重名，改名为「{name}」")
            # 两边环境的产品 id 不同：按开发编号 / 名称对到本环境，对不上就置空（存量发布允许没有产品）
            product_id = self.target_bindable_product(row.get("product_id"))
            listed = self.listed_bindable_product(row["project_id"])
            if not product_id and listed:
                # 新环境的发布要关联产品：没有产品的补成清单里给这个项目填的产品
                product_id = str(listed.id)
                self.note(f"发布没有产品（或在本环境对不上），已补成清单里填的产品 {listed.identifier}")
            elif row.get("product_id") and not product_id:
                self.note("发布的产品在本环境找不到（或对到的是产品集），发布的产品已置空")
            if product_id:
                self.cached(("project_products", project_id), set).add(product_id)
            objects.append(
                self.build(
                    Release,
                    row,
                    project_id=project_id,
                    workspace_id=self.workspace_id,
                    name=name,
                    product_id=product_id,
                    lead_id=self.user(row.get("lead_id")),
                    **self.audit(row),
                )
            )
        self.insert(Release, objects)
        release_project = {row["id"]: self.target(row["project_id"]) for row in self.releases}

        def scope(row):
            return {"project_id": release_project[row["release_id"]], "workspace_id": self.workspace_id}

        def children(table):
            return [row for row in self.data[table] if row["release_id"] in self.new_release_ids]

        seen, members = set(), []
        for row in children("release_members"):
            member = self.user(row.get("member_id"))
            if not member:
                self.note("发布成员按邮箱对不上，未导入")
            elif (row["release_id"], member) not in seen:
                seen.add((row["release_id"], member))
                members.append(
                    self.build(ReleaseMember, row, id=uuid.uuid4(), member_id=member, **scope(row), **self.audit(row))
                )
        self.insert(ReleaseMember, members)
        self.insert(
            ReleaseLink,
            [self.build(ReleaseLink, row, id=uuid.uuid4(), **scope(row), **self.audit(row)) for row in children("release_links")],
        )
        seen, links = set(), []
        for row in children("release_issues"):
            if row["issue_id"] in self.issue_pool and (row["release_id"], row["issue_id"]) not in seen:
                seen.add((row["release_id"], row["issue_id"]))
                links.append(self.build(ReleaseIssue, row, id=uuid.uuid4(), **scope(row), **self.audit(row)))
        self.insert(ReleaseIssue, links)

    def insert_cycles(self):
        from plane.db.models import Cycle, CycleIssue, CycleProduct

        if not self.cycles:
            return
        objects = []
        for row in self.cycles:
            if row.get("owned_by_id") and not self.user(row["owned_by_id"]):
                self.note("迭代负责人按邮箱对不上，记为操作人")
            objects.append(
                self.build(
                    Cycle,
                    row,
                    project_id=self.target(row["project_id"]),
                    workspace_id=self.workspace_id,
                    owned_by_id=self.user(row.get("owned_by_id"), self.operator_id) or self.operator_id,
                    module_id=None,
                    release_id=self.new_id(row.get("release_id"), self.release_pool),
                    stage_id=self.target_stage(row["project_id"], row.get("stage_id")),
                    **self.audit(row),
                )
            )
        self.insert(Cycle, objects)
        cycle_project = {row["id"]: self.target(row["project_id"]) for row in self.cycles}
        seen, links = set(), []
        for row in self.data["cycle_issues"]:
            if row["cycle_id"] not in self.new_cycle_ids or row["issue_id"] not in self.issue_pool:
                continue
            if (row["cycle_id"], row["issue_id"]) in seen:
                continue
            seen.add((row["cycle_id"], row["issue_id"]))
            links.append(
                self.build(
                    CycleIssue,
                    row,
                    id=uuid.uuid4(),
                    project_id=cycle_project[row["cycle_id"]],
                    workspace_id=self.workspace_id,
                    **self.audit(row),
                )
            )
        self.insert(CycleIssue, links)
        # 迭代关联的产品：产品对到本环境，对不上的那条不导（旧导出文件没有这张表）
        seen, products = set(), []
        for row in self.data.get("cycle_products", []):
            if row["cycle_id"] not in self.new_cycle_ids:
                continue
            product_id = self.target_bindable_product(row.get("product_id"))
            if not product_id:
                self.note("迭代关联的产品在本环境找不到（或对到的是产品集），这条关联未导入")
                continue
            if (row["cycle_id"], product_id) in seen:
                continue
            seen.add((row["cycle_id"], product_id))
            project_id = cycle_project[row["cycle_id"]]
            self.cached(("project_products", project_id), set).add(product_id)
            products.append(
                self.build(
                    CycleProduct,
                    row,
                    id=uuid.uuid4(),
                    product_id=product_id,
                    project_id=project_id,
                    workspace_id=self.workspace_id,
                    **self.audit(row),
                )
            )
        # 新环境的迭代要关联产品：一个产品都没有的补成清单里给这个项目填的产品
        linked = {cycle_id for cycle_id, _ in seen}
        for row in self.cycles:
            listed = self.listed_bindable_product(row["project_id"])
            if row["id"] in linked or listed is None:
                continue
            project_id = cycle_project[row["id"]]
            self.cached(("project_products", project_id), set).add(str(listed.id))
            products.append(
                CycleProduct(
                    id=uuid.uuid4(),
                    cycle_id=self.idmap[row["id"]],
                    product_id=listed.id,
                    project_id=project_id,
                    workspace_id=self.workspace_id,
                    created_by_id=self.operator_id,
                    updated_by_id=self.operator_id,
                )
            )
            self.note(f"迭代没有关联产品，已补成清单里填的产品 {listed.identifier}")
        self.insert(CycleProduct, products)

    # ---- 测试 ----

    def product_of(self, source_project_id):
        return str(self.plan[source_project_id][1].id)

    def insert_cases(self):
        from plane.db.models import CaseLabel, CaseModule, TestCase, TestCaseRepository, TestCaseVersion

        if not self.repositories:
            return
        repo_module_by_product = {}
        if self.case_repo_module:
            from plane.db.models.qa import CaseRepositoryModule

            for source_project_id in sorted({row["project_id"] for row in self.repositories}):
                product = self.plan[source_project_id][1]
                anchor = CaseRepositoryModule.objects.filter(
                    product_id=product.id,
                    parent__isnull=True,
                    name=self.case_repo_module,
                ).first()
                if anchor is None:
                    raise ImportAbort(
                        f"产品 {product.identifier}（{product.name}）没有名为「{self.case_repo_module}」的用例库一级模块"
                        "（请检查目标产品的产品模板配置）"
                    )
                repo_module_by_product[str(product.id)] = str(anchor.id)
        self.insert(
            TestCaseRepository,
            [
                self.build(
                    TestCaseRepository,
                    row,
                    workspace_id=self.workspace_id,
                    # 用例归产品：project 列只为存量迁移保留，写产品时清空（同 move_cases_to_product）
                    project_id=None,
                    product_id=self.product_of(row["project_id"]),
                    is_template=False,
                    module_id=repo_module_by_product.get(self.product_of(row["project_id"])),
                    product_category_id=None,
                    **self.audit(row),
                )
                for row in self.repositories
            ],
        )
        if self.case_repo_module:
            self.note(f"用例库已归入产品分组「{self.case_repo_module}」", len(self.repositories))
        module_ids = set(ids_of(self.case_modules))
        root_anchors = {}
        if self.case_root_module:
            for repository in TestCaseRepository.objects.filter(
                id__in=[self.idmap[pk] for pk in self.new_repository_ids]
            ):
                anchor, _ = CaseModule.objects.get_or_create(
                    repository_id=repository.id,
                    parent=None,
                    name=self.case_root_module,
                    defaults={"created_by": self.operator},
                )
                root_anchors[str(repository.id)] = str(anchor.id)
            # 若源一级目录本身与目标一级模块同名，直接合入该一级模块，其余一级目录挂到它下面
            for row in self.case_modules:
                if row.get("parent_id") is None and row.get("name") == self.case_root_module:
                    repo_id = self.idmap[row["repository_id"]]
                    self.idmap[row["id"]] = root_anchors[repo_id]
                    self.note(f"用例库原有一级目录「{self.case_root_module}」已并入一级模块「{self.case_root_module}」")

        module_objects = []
        moved_roots = 0
        for row in self.case_modules:
            if self.case_root_module and row.get("parent_id") is None:
                repo_id = self.idmap[row["repository_id"]]
                if row.get("name") == self.case_root_module:
                    continue
                moved_roots += 1
                module_objects.append(
                    self.build(
                        CaseModule,
                        row,
                        parent_id=root_anchors[repo_id],
                        **self.audit(row),
                    )
                )
            else:
                module_objects.append(
                    self.build(CaseModule, row, **self.audit(row))
                )
        if moved_roots:
            self.note(f"用例库原有一级目录已放到「{self.case_root_module}」下面", moved_roots)
        self.insert(CaseModule, module_objects)
        label_ids = set(ids_of(self.case_labels))
        self.insert(CaseLabel, [self.build(CaseLabel, row, **self.audit(row)) for row in self.case_labels])

        objects = []
        for row in self.cases:
            if row.get("assignee_id") and not self.user(row["assignee_id"]):
                self.note("用例维护人按邮箱对不上，已置空")
            objects.append(
                self.build(
                    TestCase,
                    row,
                    module_id=self.new_id(row.get("module_id"), module_ids),
                    assignee_id=self.user(row.get("assignee_id")),
                    origin_case_id=None,
                    sub_sequence_id=None,
                    **self.audit(row),
                )
            )
        self.insert(TestCase, objects)
        self.link_rows(
            TestCase.labels.through,
            self.data["test_case_labels"],
            ("testcase_id", "caselabel_id"),
            (self.new_case_ids, label_ids),
        )
        self.link_rows(
            TestCase.issues.through,
            self.data["test_case_issues"],
            ("testcase_id", "issue_id"),
            (self.new_case_ids, self.issue_pool),
        )

        versions = []
        for row in self.versions:
            versions.append(
                self.build(
                    TestCaseVersion,
                    row,
                    assignee_id=self.user(row.get("assignee_id")),
                    module_id=self.new_id(row.get("module_id"), module_ids),
                    label_ids=[self.idmap[item] for item in row.get("label_ids") or [] if item in label_ids],
                    issue_ids=[
                        self.new_id(item, self.issue_pool)
                        for item in row.get("issue_ids") or []
                        if item in self.issue_pool
                    ],
                    **self.audit(row),
                )
            )
        self.insert(TestCaseVersion, versions)

    def insert_plans(self):
        from plane.db.models import PlanCase, PlanCaseRecord, PlanCaseReviewRecord, PlanModule, TestPlan

        if not self.plans:
            return
        module_ids = set(ids_of(self.plan_modules))
        self.insert(
            PlanModule,
            [
                self.build(PlanModule, row, project_id=self.target(row["project_id"]), **self.audit(row))
                for row in self.plan_modules
            ],
        )
        objects = []
        for row in self.plans:
            if row.get("cycle_id") and row["cycle_id"] not in self.cycle_pool:
                self.note("测试计划关联的迭代没导入，已置空")
            objects.append(
                self.build(
                    TestPlan,
                    row,
                    project_id=self.target(row["project_id"]),
                    product_id=self.product_of(row["project_id"]),
                    module_id=self.new_id(row.get("module_id"), module_ids),
                    cycle_id=self.new_id(row.get("cycle_id"), self.cycle_pool),
                    **self.audit(row),
                )
            )
        self.insert(TestPlan, objects)
        self.user_links(TestPlan.reviewers.through, self.data["test_plan_reviewers"], "testplan_id", "user_id", self.new_plan_ids)
        self.link_rows(
            TestPlan.releases.through,
            self.data["plan_releases_relations"],
            ("testplan_id", "release_id"),
            (self.new_plan_ids, self.release_pool),
        )

        self.insert(
            PlanCase,
            [
                self.build(PlanCase, row, assignee_id=self.user(row.get("assignee_id")), **self.audit(row))
                for row in self.plan_cases
            ],
        )
        self.link_rows(
            PlanCase.issue.through,
            self.data["test_plan_cases_issue"],
            ("plancase_id", "issue_id"),
            (self.new_plan_case_ids, self.issue_pool),
        )
        self.insert(
            PlanCaseRecord,
            [
                self.build(PlanCaseRecord, row, assignee_id=self.user(row.get("assignee_id")), **self.audit(row))
                for row in self.records
            ],
        )
        self.insert(
            PlanCaseReviewRecord,
            [
                self.build(
                    PlanCaseReviewRecord,
                    row,
                    reviewer_id=self.user(row.get("reviewer_id")),
                    plan_case_record_id=self.new_id(row.get("plan_case_record_id"), self.new_record_ids),
                    **self.audit(row),
                )
                for row in self.plan_review_records
            ],
        )

    def relink_existing_plans(self):
        """之前导过测试计划、当时没导迭代 / 发布，本次补导迭代 / 发布时把已存在测试计划的关联挂回去。"""
        from plane.db.models import TestPlan

        if not (self.new_cycle_ids or self.new_release_ids):
            return
        existing_plans = [
            row
            for row in self.data["test_plan"]
            if row["project_id"] in self.plan
            and row["id"] in self.plan_pool
            and row["id"] not in self.new_plan_ids
        ]
        if not existing_plans:
            return
        expected_project = {row["id"]: self.target(row["project_id"]) for row in existing_plans}
        in_target = {}
        ids = list(expected_project)
        for start in range(0, len(ids), BATCH_SIZE):
            for pk, project_id, cycle_id in TestPlan.objects.filter(
                id__in=ids[start : start + BATCH_SIZE]
            ).values_list("id", "project_id", "cycle_id"):
                if str(project_id) == expected_project.get(str(pk)):
                    in_target[str(pk)] = str(cycle_id) if cycle_id else None
        if not in_target:
            return

        if self.new_cycle_ids:
            for row in existing_plans:
                plan_id = row["id"]
                src_cycle = row.get("cycle_id")
                if plan_id in in_target and in_target[plan_id] is None and src_cycle in self.new_cycle_ids:
                    target_cycle = self.new_id(src_cycle, self.cycle_pool)
                    if target_cycle:
                        updated = TestPlan.objects.filter(id=plan_id, cycle_id__isnull=True).update(
                            cycle_id=target_cycle
                        )
                        self.relinked_plan_cycles += updated

        if self.new_release_ids:
            through = TestPlan.releases.through
            valid_plans = set(in_target)
            existing_pairs = {
                (str(p), str(r))
                for p, r in through.objects.filter(testplan_id__in=list(valid_plans)).values_list(
                    "testplan_id", "release_id"
                )
            }
            seen, objects = set(), []
            for row in self.data.get("plan_releases_relations", []):
                plan_id = row.get("testplan_id")
                src_rel = row.get("release_id")
                if plan_id not in valid_plans or src_rel not in self.new_release_ids:
                    continue
                target_rel = self.new_id(src_rel, self.release_pool)
                if (
                    target_rel
                    and (plan_id, target_rel) not in existing_pairs
                    and (plan_id, target_rel) not in seen
                ):
                    seen.add((plan_id, target_rel))
                    objects.append(through(testplan_id=plan_id, release_id=target_rel))
            if objects:
                through.objects.bulk_create(objects, batch_size=BATCH_SIZE)
                self.relinked_plan_releases += len(objects)

    def insert_reviews(self):
        from plane.db.models import CaseReview, CaseReviewModule, CaseReviewRecord, CaseReviewThrough

        if not self.reviews:
            return
        module_ids = set(ids_of(self.review_modules))
        self.insert(
            CaseReviewModule,
            [
                self.build(
                    CaseReviewModule,
                    row,
                    project_id=None,
                    product_id=self.product_of(row["project_id"]),
                    **self.audit(row),
                )
                for row in self.review_modules
            ],
        )
        products = {self.product_of(row["project_id"]) for row in self.reviews}
        taken = defaultdict(set)
        for product_id, module_id, name in CaseReview.objects.filter(product_id__in=products).values_list(
            "product_id", "module_id", "name"
        ):
            taken[(str(product_id), str(module_id) if module_id else None)].add(name)
        max_length = CaseReview._meta.get_field("name").max_length
        objects = []
        for row in sorted(self.reviews, key=lambda item: item["created_at"]):
            product_id = self.product_of(row["project_id"])
            module_id = self.new_id(row.get("module_id"), module_ids)
            suffix = f"（{self.projects[row['project_id']]['name']}）"
            name = unique_name(row["name"], taken[(product_id, module_id)], suffix, max_length)
            if name != row["name"]:
                self.note(f"用例评审「{row['name']}」在产品同目录下重名，改名为「{name}」")
            objects.append(
                self.build(
                    CaseReview,
                    row,
                    project_id=None,
                    product_id=product_id,
                    module_id=module_id,
                    name=name,
                    **self.audit(row),
                )
            )
        self.insert(CaseReview, objects)
        self.user_links(
            CaseReview.assignees.through, self.data["test_case_review_assignees"], "casereview_id", "user_id", self.new_review_ids
        )
        self.insert(CaseReviewThrough, [self.build(CaseReviewThrough, row, **self.audit(row)) for row in self.throughs])
        self.user_links(
            CaseReviewThrough.assignees.through,
            self.data["test_review_through_assignees"],
            "casereviewthrough_id",
            "user_id",
            self.new_through_ids,
        )
        self.insert(
            CaseReviewRecord,
            [
                self.build(CaseReviewRecord, row, assignee_id=self.user(row.get("assignee_id")), **self.audit(row))
                for row in self.review_records
            ],
        )

    def insert_reports(self):
        from plane.db.models import ReportModule, TestReport

        if not self.reports:
            return
        module_ids = set(ids_of(self.report_modules))
        self.insert(
            ReportModule,
            [
                self.build(ReportModule, row, project_id=self.target(row["project_id"]), **self.audit(row))
                for row in self.report_modules
            ],
        )
        self.insert(
            TestReport,
            [
                self.build(
                    TestReport,
                    row,
                    project_id=self.target(row["project_id"]),
                    module_id=self.new_id(row.get("module_id"), module_ids),
                    **self.audit(row),
                )
                for row in self.reports
            ],
        )
        self.link_rows(
            TestReport.plans.through,
            self.data["test_report_plans"],
            ("testreport_id", "testplan_id"),
            (self.new_report_ids, self.plan_pool),
        )

    def insert_pages(self):
        from plane.db.models import Page, PageLabel, PageVersion, ProjectPage

        if not self.pages:
            return

        def decode_binary(row):
            if "description_binary_b64" in row:
                b64 = row["description_binary_b64"]
                return base64.b64decode(b64) if b64 else None
            val = row.get("description_binary")
            if isinstance(val, str):
                return bytes.fromhex(val[2:]) if val.startswith("\\x") else base64.b64decode(val)
            return val

        # 父页面先于子页面插入
        by_id = {row["id"]: row for row in self.pages}
        ordered, placed = [], set()
        remaining = list(self.pages)
        while remaining:
            progressed = []
            for row in remaining:
                parent_id = row.get("parent_id")
                if not parent_id or parent_id not in by_id or parent_id in placed:
                    ordered.append(row)
                    placed.add(row["id"])
                    progressed.append(row["id"])
            if not progressed:
                ordered.extend(remaining)
                break
            remaining = [row for row in remaining if row["id"] not in placed]

        page_objs = []
        for row in ordered:
            clean = {k: v for k, v in row.items() if k not in ("description_binary_b64", "description_binary")}
            page_objs.append(
                self.build(
                    Page,
                    clean,
                    workspace_id=self.workspace_id,
                    owned_by_id=self.user(row.get("owned_by_id"), self.operator_id),
                    parent_id=self.new_id(row.get("parent_id"), self.page_pool),
                    description_binary=decode_binary(row),
                    moved_to_page=None,
                    moved_to_project=None,
                    **self.audit(row),
                )
            )
        self.insert(Page, page_objs)

        pp_objs = []
        seen_pp = set()
        page_project_target = {}
        for row in self.project_pages:
            target_proj = self.target(row["project_id"])
            target_page = self.idmap[row["page_id"]]
            if (target_proj, target_page) in seen_pp:
                continue
            seen_pp.add((target_proj, target_page))
            page_project_target[row["page_id"]] = target_proj
            pp_objs.append(
                self.build(
                    ProjectPage,
                    row,
                    workspace_id=self.workspace_id,
                    project_id=target_proj,
                    page_id=target_page,
                    **self.audit(row),
                )
            )
        self.insert(ProjectPage, pp_objs)

        if self.page_versions:
            pv_objs = []
            for row in self.page_versions:
                clean = {k: v for k, v in row.items() if k not in ("description_binary_b64", "description_binary")}
                pv_objs.append(
                    self.build(
                        PageVersion,
                        clean,
                        workspace_id=self.workspace_id,
                        page_id=self.idmap[row["page_id"]],
                        owned_by_id=self.user(row.get("owned_by_id"), self.operator_id),
                        description_binary=decode_binary(row),
                        **self.audit(row),
                    )
                )
            self.insert(PageVersion, pv_objs)

        if self.page_labels:
            pl_objs = []
            for row in self.page_labels:
                target_proj = page_project_target.get(row["page_id"])
                if not target_proj:
                    continue
                label_id = self.target_label(target_proj, row["label_id"])
                if not label_id:
                    continue
                pl_objs.append(
                    self.build(
                        PageLabel,
                        row,
                        workspace_id=self.workspace_id,
                        page_id=self.idmap[row["page_id"]],
                        label_id=label_id,
                        **self.audit(row),
                    )
                )
            self.insert(PageLabel, pl_objs)

    # ---- 收尾 ----

    def insert_filestore_folders(self):
        """重建项目「文件」模块的目录树（FILESTORE_ROOT -> USER_FOLDER...），同名目录已存在则复用。"""
        from plane.db.models.asset import FilePath
        from plane.utils.folder_ops import (
            USER_FOLDER_ENTITY_TYPE,
            _sanitize_folder_name,
            create_user_folder,
            ensure_filestore_root,
        )

        filestore_projects = {row["project_id"] for row in self.filestore_folders} | {
            owner for _, kind, owner in self.assets if kind == "filestore"
        }
        if not filestore_projects:
            return

        by_project = group_by(self.filestore_folders, "project_id")
        for source_project_id in sorted(filestore_projects):
            target_project_id = self.target(source_project_id)
            root = ensure_filestore_root(
                workspace_id=self.workspace_id, project_id=target_project_id
            )
            subdir_name = self.filestore_subdirs.get(source_project_id)
            if subdir_name:
                cleaned_sub = _sanitize_folder_name(subdir_name)
                existing_sub = FilePath.objects.filter(
                    parent=root,
                    entity_type=USER_FOLDER_ENTITY_TYPE,
                    name=cleaned_sub,
                ).first()
                if existing_sub is None:
                    project_root = create_user_folder(
                        parent=root,
                        name=cleaned_sub,
                        workspace_id=self.workspace_id,
                        project_id=target_project_id,
                    )
                    self.created_filestore_folders += 1
                else:
                    project_root = existing_sub
            else:
                project_root = root
            self.filestore_project_root[source_project_id] = project_root
            rows = by_project.get(source_project_id, [])
            root_ids = []
            children_of = defaultdict(list)
            for row in rows:
                if row.get("entity_type") == "FILESTORE_ROOT":
                    self.filestore_folder_map[row["id"]] = project_root
                    root_ids.append(row["id"])
                elif row.get("entity_type") == "USER_FOLDER":
                    children_of[row.get("parent_id")].append(row)

            frontier = list(root_ids)
            while frontier:
                next_frontier = []
                for parent_src_id in frontier:
                    parent_fp = self.filestore_folder_map[parent_src_id]
                    for row in sorted(children_of.get(parent_src_id, []), key=lambda item: item.get("name") or ""):
                        cleaned = _sanitize_folder_name(row["name"])
                        existing = FilePath.objects.filter(
                            parent=parent_fp,
                            entity_type=USER_FOLDER_ENTITY_TYPE,
                            name=cleaned,
                        ).first()
                        if existing is None:
                            target_fp = create_user_folder(
                                parent=parent_fp,
                                name=cleaned,
                                workspace_id=self.workspace_id,
                                project_id=target_project_id,
                            )
                            self.created_filestore_folders += 1
                        else:
                            target_fp = existing
                        self.filestore_folder_map[row["id"]] = target_fp
                        next_frontier.append(row["id"])
                frontier = next_frontier

    def insert_assets(self):
        from plane.db.models import FileAsset
        from plane.utils.asset_upload import build_asset_metadata
        from plane.utils.folder_ops import ensure_filestore_root

        self.insert_filestore_folders()

        to_datetime = FileAsset._meta.get_field("created_at").to_python
        issue_types = {"ISSUE_ATTACHMENT", "ISSUE_DESCRIPTION"}
        for row, kind, owner in self.assets:
            attributes = dict(row.get("attributes") or {})
            if not attributes.get("name") and row.get("filename"):
                attributes["name"] = row["filename"]
            if "size" not in attributes and row.get("size") is not None:
                attributes["size"] = int(row["size"])
            common = dict(
                # 沿用源 id：富文本里的图片按资产 id 引用
                id=row["id"],
                workspace_id=self.workspace_id,
                attributes=attributes,
                size=row.get("size") or 0,
                is_uploaded=True,
                storage_metadata={} if kind == "filestore" else (row.get("storage_metadata") or {}),
                # 小网过来的文件按小网算（与存量文件同一口径）
                network_zone="lan",
                updated_by_id=self.user(row.get("updated_by_id"), self.operator_id),
                created_at=to_datetime(row["created_at"]),
                updated_at=to_datetime(row["updated_at"]),
            )
            if kind == "filestore":
                target_project_id = self.target(owner)
                target_folder = self.filestore_folder_map.get(row.get("path_id"))
                if target_folder is None:
                    target_folder = self.filestore_project_root.get(owner) or ensure_filestore_root(
                        workspace_id=self.workspace_id, project_id=target_project_id
                    )
                asset = FileAsset(
                    **common,
                    project_id=target_project_id,
                    path=target_folder,
                    entity_type="PROJECT_FILESTORE",
                    is_deleted=False,
                    is_archived=False,
                )
            elif kind == "cycle_file":
                cycle_id = self.idmap.get(owner, owner)
                asset = FileAsset(
                    **common,
                    project_id=self.asset_cycles[owner],
                    cycle_id=cycle_id,
                    entity_type="CYCLE_FILE",
                    is_deleted=False,
                    is_archived=False,
                )
            elif kind == "release_file":
                release_id = self.idmap.get(owner, owner)
                asset = FileAsset(
                    **common,
                    project_id=self.asset_releases[owner],
                    release_id=release_id,
                    entity_type="RELEASE_FILE",
                    is_deleted=False,
                    is_archived=False,
                )
            elif kind == "plan_case_record_file":
                record_id = self.idmap.get(owner, owner)
                asset = FileAsset(
                    **common,
                    project_id=self.asset_records[owner],
                    plan_case_record_id=record_id,
                    entity_type="PLAN_CASE_RECORD_FILE",
                    is_deleted=False,
                    is_archived=False,
                )
            elif kind == "page_asset":
                page_id = self.idmap.get(owner, owner)
                page_types = {"PAGE_DESCRIPTION", "PAGE_ATTACHMENT"}
                asset = FileAsset(
                    **common,
                    project_id=self.asset_pages[owner],
                    page_id=page_id,
                    entity_type=row.get("entity_type") if row.get("entity_type") in page_types else "PAGE_DESCRIPTION",
                    is_deleted=False,
                    is_archived=False,
                )
            elif kind == "issue":
                issue_id = self.idmap.get(owner, owner)
                asset = FileAsset(
                    **common,
                    project_id=self.asset_projects[owner],
                    issue_id=issue_id,
                    # 别处复制过来的图片（如评论里的）也按工作项描述图片挂
                    entity_type=row.get("entity_type") if row.get("entity_type") in issue_types else "ISSUE_DESCRIPTION",
                    entity_identifier=issue_id,
                )
            elif kind == "comment_image":
                # 同本环境工作项评论贴图：COMMENT_DESCRIPTION、挂评论和项目（图片按项目级地址取）
                asset = FileAsset(
                    **common,
                    project_id=self.comment_project[owner],
                    comment_id=self.idmap[owner],
                    entity_type="COMMENT_DESCRIPTION",
                )
            elif kind == "case_attachment":
                # 同本环境产品用例上传附件：绑用例、不挂项目
                asset = FileAsset(**common, case_id=self.idmap.get(owner, owner), entity_type="CASE_ATTACHMENT")
            else:
                # 用例富文本里的图片：同本环境产品用例编辑器贴图，不绑用例（免得混进附件列表）、不挂项目
                asset = FileAsset(**common, entity_type="CASE_ATTACHMENT")
            # 走模型自己的 save()：存储路径、文件名去重按本环境的规则生成
            with keep_timestamps(FileAsset):
                asset.save(created_by_id=self.user(row.get("created_by_id"), self.operator_id))
            key = asset.storage_key
            if not key:
                raise ImportAbort(f"附件 {attributes.get('name')}（{row['id']}）没能生成存储路径")
            metadata = build_asset_metadata(asset)
            self.pending_uploads.append(
                (row["id"], key, attributes.get("type") or "application/octet-stream", metadata)
            )
            if kind == "filestore":
                self.filestore_uploaded.append((asset, row))

        if self.data.get("file_assets") is not None:
            self.check_description_images()

    def check_description_images(self):
        """核对：清单里这些工作项 / 用例（本环境已有的）富文本里按 id 引用的图片，本环境是不是都有文件了。"""
        from plane.db.models import FileAsset

        wanted = {}
        for row in self.data["issues"]:
            project_id = self.asset_projects.get(row["id"])
            if project_id:
                for asset_id in IMAGE_SRC_RE.findall(row.get("description_html") or ""):
                    wanted[asset_id.lower()] = project_id
        case_wanted = set()
        for row in self.data["test_case"]:
            if row["id"] in self.asset_cases:
                for field in CASE_RICH_TEXT_FIELDS:
                    value = row.get(field)
                    text = value if isinstance(value, str) else json.dumps(value or "", ensure_ascii=False)
                    case_wanted.update(asset_id.lower() for asset_id in IMAGE_SRC_RE.findall(text.replace('\\"', '"')))
        found = {}
        ids = sorted(set(wanted) | case_wanted)
        for start in range(0, len(ids), BATCH_SIZE):
            for pk, project_id in FileAsset.objects.filter(id__in=ids[start : start + BATCH_SIZE]).values_list(
                "id", "project_id"
            ):
                found[str(pk)] = str(project_id) if project_id else None
        missing = sum(1 for asset_id, project_id in wanted.items() if found.get(asset_id) != project_id)
        self.description_images = (len(wanted), missing)
        if missing:
            self.note("工作项描述里的图片在本环境没有文件（源环境就缺，或导出时没取到）", missing)
        comment_wanted = {}
        for row in self.comments:
            for asset_id in IMAGE_SRC_RE.findall(row.get("comment_html") or ""):
                comment_wanted[asset_id.lower()] = self.comment_project[row["id"]]
        ids = sorted(set(comment_wanted) - set(found))
        for start in range(0, len(ids), BATCH_SIZE):
            for pk, project_id in FileAsset.objects.filter(id__in=ids[start : start + BATCH_SIZE]).values_list(
                "id", "project_id"
            ):
                found[str(pk)] = str(project_id) if project_id else None
        comment_missing = sum(1 for asset_id, project_id in comment_wanted.items() if found.get(asset_id) != project_id)
        self.comment_images = (len(comment_wanted), comment_missing)
        if comment_missing:
            self.note("评论里的图片在本环境没有文件（源环境就缺，或导出时没取到）", comment_missing)
        case_missing = sum(1 for asset_id in case_wanted if asset_id not in found)
        self.case_images = (len(case_wanted), case_missing)
        if case_missing:
            self.note("用例里的图片在本环境没有文件（源环境就缺，或导出时没取到）", case_missing)
        page_wanted = {}
        for row in self.data.get("pages", []):
            project_id = self.asset_pages.get(row["id"])
            if project_id:
                for asset_id in IMAGE_SRC_RE.findall(row.get("description_html") or ""):
                    page_wanted[asset_id.lower()] = project_id
        ids = sorted(set(page_wanted) - set(found))
        for start in range(0, len(ids), BATCH_SIZE):
            for pk, project_id in FileAsset.objects.filter(id__in=ids[start : start + BATCH_SIZE]).values_list(
                "id", "project_id"
            ):
                found[str(pk)] = str(project_id) if project_id else None
        page_missing = sum(1 for asset_id, project_id in page_wanted.items() if found.get(asset_id) != project_id)
        self.page_images = (len(page_wanted), page_missing)
        if page_missing:
            self.note("页面里的图片在本环境没有文件（源环境就缺，或导出时没取到）", page_missing)

    def check_files(self):
        """预检：要上传的文件都在导出包里、对象存储连得上。"""
        if not self.pending_uploads:
            return
        from plane.settings.storage import S3Storage

        with zipfile.ZipFile(self.bundle_path) as bundle:
            names = set(bundle.namelist())
        absent = [source_id for source_id, _, _, _ in self.pending_uploads if f"files/{source_id}" not in names]
        if absent:
            raise ImportAbort(f"导出包里缺 {len(absent)} 个文件，例如 {absent[0]}")
        storage = S3Storage()
        storage.s3_client.head_bucket(Bucket=storage.aws_storage_bucket_name)
        if self.filestore_uploaded:
            storage.get_bucket_versioning()

    def upload_files(self):
        if not self.pending_uploads:
            return
        from plane.db.models import FileAsset, FileAssetVersion
        from plane.settings.storage import S3Storage
        from plane.utils.asset_versions import (
            ensure_uploads_bucket_versioning,
            record_latest_object_version,
        )

        storage = S3Storage()
        if self.filestore_uploaded and not ensure_uploads_bucket_versioning(storage):
            raise ImportAbort("对象存储开启桶版本控制失败，无法记录项目文件版本")
        with zipfile.ZipFile(self.bundle_path) as bundle:
            for source_id, key, content_type, metadata in self.pending_uploads:
                extra = {"ContentType": content_type}
                if metadata:
                    extra["Metadata"] = metadata
                with bundle.open(f"files/{source_id}") as source:
                    storage.s3_client.upload_fileobj(
                        source,
                        storage.aws_storage_bucket_name,
                        key,
                        ExtraArgs=extra,
                    )
                self.uploaded_files += 1
        # 项目文件库：按本环境对象存储真实上传结果补齐当前版本记录，同时保留源时间
        if self.filestore_uploaded:
            to_datetime = FileAsset._meta.get_field("created_at").to_python
            for asset, row in self.filestore_uploaded:
                version = record_latest_object_version(
                    asset=asset,
                    storage=storage,
                    created_by_id=asset.created_by_id,
                )
                created_at = to_datetime(row["created_at"])
                updated_at = to_datetime(row["updated_at"])
                FileAsset.all_objects.filter(pk=asset.pk).update(
                    created_at=created_at, updated_at=updated_at
                )
                FileAssetVersion.all_objects.filter(pk=version.pk).update(
                    created_at=created_at, updated_at=updated_at
                )

    def add_members(self):
        """--add-members：本次导入的数据里出现的人不是目标项目成员的，加为项目成员（同项目成员页「添加成员」：
        成员行 + 项目个人设置 + 带上工作区角色，权限组只有人人都有的「项目成员」；停用的成员重新启用；不发邮件）。"""
        if not self.add_members_wanted:
            return
        from plane.db.models import Project, ProjectMember, User, WorkspaceMember
        from plane.utils.project.member import add_user_to_project

        wanted = defaultdict(set)

        def take(project_id, source_user_id):
            user_id = self.user(source_user_id)
            if project_id and user_id and user_id != self.operator_id:
                wanted[project_id].add(user_id)

        new_issues = self.new_issue_ids
        for row in self.issues:
            take(self.target(row["project_id"]), row.get("created_by_id"))
        for table, column in (("issue_assignees", "assignee_id"), ("issue_subscribers", "subscriber_id")):
            for row in self.data[table]:
                if row["issue_id"] in new_issues:
                    take(self.target(self.issue_project[row["issue_id"]]), row.get(column))
        for row in self.comments:
            take(self.target(self.issue_project[row["issue_id"]]), row.get("actor_id"))
        case_project = {row["id"]: self.repository_project[row["repository_id"]] for row in self.cases}
        for row in self.cases:
            project_id = self.target(case_project[row["id"]])
            take(project_id, row.get("created_by_id"))
            take(project_id, row.get("assignee_id"))
        review_project = {row["id"]: row["project_id"] for row in self.reviews}
        for row in self.reviews:
            take(self.target(row["project_id"]), row.get("created_by_id"))
        for row in self.data["test_case_review_assignees"]:
            if row["casereview_id"] in review_project:
                take(self.target(review_project[row["casereview_id"]]), row.get("user_id"))
        through_project = {row["id"]: review_project[row["review_id"]] for row in self.throughs}
        for row in self.data["test_review_through_assignees"]:
            if row["casereviewthrough_id"] in through_project:
                take(self.target(through_project[row["casereviewthrough_id"]]), row.get("user_id"))
        for row in self.review_records:
            project_id = self.target(through_project.get(row.get("crt_id")))
            take(project_id, row.get("assignee_id"))
            take(project_id, row.get("created_by_id"))
        plan_project = {row["id"]: row["project_id"] for row in self.plans}
        for row in self.plans:
            take(self.target(row["project_id"]), row.get("created_by_id"))
        for row in self.data["test_plan_reviewers"]:
            if row["testplan_id"] in plan_project:
                take(self.target(plan_project[row["testplan_id"]]), row.get("user_id"))
        plan_case_project = {row["id"]: plan_project.get(row["plan_id"]) for row in self.plan_cases}
        for row in self.plan_cases:
            take(self.target(plan_case_project.get(row["id"])), row.get("assignee_id"))
        for row in self.records:
            project_id = self.target(plan_case_project.get(row.get("plan_case_id")))
            take(project_id, row.get("assignee_id"))
            take(project_id, row.get("created_by_id"))
        for row in self.plan_review_records:
            project_id = self.target(plan_case_project.get(row.get("plan_case_id")))
            take(project_id, row.get("reviewer_id"))
        for row in self.cycles:
            project_id = self.target(row["project_id"])
            take(project_id, row.get("created_by_id"))
            take(project_id, row.get("owned_by_id"))
        release_project = {row["id"]: row["project_id"] for row in self.releases}
        for row in self.releases:
            project_id = self.target(row["project_id"])
            take(project_id, row.get("created_by_id"))
            take(project_id, row.get("lead_id"))
        for row in self.data.get("release_members", []):
            if row.get("release_id") in release_project:
                take(self.target(release_project[row["release_id"]]), row.get("member_id"))
        for row, kind, owner in self.assets:
            if kind == "filestore":
                take(self.target(owner), row.get("created_by_id"))
            elif kind == "cycle_file":
                take(self.asset_cycles.get(owner), row.get("created_by_id"))
            elif kind == "release_file":
                take(self.asset_releases.get(owner), row.get("created_by_id"))
            elif kind == "plan_case_record_file":
                take(self.asset_records.get(owner), row.get("created_by_id"))
            elif kind == "page_asset":
                take(self.asset_pages.get(owner), row.get("created_by_id"))
        page_proj = {row["page_id"]: self.target(row["project_id"]) for row in self.project_pages}
        for row in self.pages:
            pid = page_proj.get(row["id"])
            take(pid, row.get("owned_by_id"))
            take(pid, row.get("created_by_id"))
        for row in self.data.get("project_members", []):
            if row.get("project_id") in self.plan:
                take(self.target(row["project_id"]), row.get("member_id"))

        for project_id, user_ids in wanted.items():
            project = Project.objects.select_related("workspace").get(id=project_id)
            members = {
                str(pm.member_id): pm for pm in ProjectMember.objects.filter(project_id=project_id, member_id__in=user_ids)
            }
            in_workspace = {
                str(pk)
                for pk in WorkspaceMember.objects.filter(
                    workspace_id=project.workspace_id, member_id__in=user_ids, is_active=True
                ).values_list("member_id", flat=True)
            }
            added = []
            for user_id, member in members.items():
                if not member.is_active and user_id in in_workspace:
                    member.is_active = True
                    member.save(update_fields=["is_active"])
                    added.append(user_id)
            fresh = [user_id for user_id in user_ids if user_id not in members and user_id in in_workspace]
            outside = [user_id for user_id in user_ids if user_id not in members and user_id not in in_workspace]
            if fresh:
                add_user_to_project(list(User.objects.filter(id__in=fresh)), project)
                added += fresh
            if outside:
                self.note("数据里出现的人不是工作区成员，没加进项目", len(outside))
            if added:
                names = sorted(User.objects.filter(id__in=added).values_list("display_name", flat=True))
                self.added_members.append((project, names))

    def link_products(self):
        """测试数据的产品、工作项的产品要在目标项目的关联产品池里，没关联的顺带关联。"""
        from plane.db.models import Project
        from plane.utils.requirement_project import link_products_to_project

        wanted = defaultdict(set)
        for source_id in self.part_test:
            wanted[self.target(source_id)].add(self.product_of(source_id))
        for project_id in {self.target(source_id) for source_id in self.part_issue}:
            wanted[project_id] |= self.cached(("project_products", project_id), set)
        for project_id, product_ids in wanted.items():
            project = Project.objects.get(id=project_id)
            linked = link_products_to_project(project=project, product_ids=sorted(product_ids), actor=self.operator)
            if linked:
                self.new_project_links.append((project, len(linked)))

    def finish(self):
        from plane.db.models import Issue
        from plane.utils.issue_product import sync_links_from_primary
        from plane.utils.qa import sync_plan_states

        # 工作项的产品：关联行与 Issue.product 镜像对齐（同单值写入路径，不写活动）
        sync_links_from_primary(self.with_product)
        # 对齐时会把工作项的 updated_at 刷成当前时间，改回源环境的值
        updated_at = {self.idmap[row["id"]]: row["updated_at"] for row in self.issues}
        field = Issue._meta.get_field("updated_at")
        with keep_timestamps(Issue):
            Issue.all_objects.bulk_update(
                [Issue(id=pk, updated_at=field.to_python(updated_at[pk])) for pk in self.with_product],
                ["updated_at"],
                batch_size=BATCH_SIZE,
            )
        # 计划状态是派生值，按导入后的计划用例重算一遍
        sync_plan_states([self.idmap[pk] for pk in self.new_plan_ids])

    def write_number_map(self, path):
        with open(path, "w", newline="", encoding="utf-8-sig") as handle:
            writer = csv.writer(handle)
            writer.writerow(["源项目ID", "源编号", "目标项目ID", "新编号", "标题"])
            for source_project, source_number, target_project, number, name in self.number_rows:
                writer.writerow(
                    [source_project, f"{source_project}-{source_number}", target_project, f"{target_project}-{number}", name]
                )

    def summarize(self):
        say = self.say
        say()
        if self.issues:
            say("工作项编号（接在目标项目已有编号之后）：")
            ranges = defaultdict(list)
            for _, _, target_project, number, _ in self.number_rows:
                ranges[target_project].append(number)
            for target_project, numbers in sorted(ranges.items()):
                say(f"  {target_project}：{len(numbers)} 个，{target_project}-{min(numbers)} ~ {target_project}-{max(numbers)}")
        say(
            f"工作项 {len(self.issues)}（评论 {len(self.comments)}），迭代 {len(self.cycles)}，发布 {len(self.releases)}，"
            f"页面 {len(self.pages)}（版本 {len(self.page_versions)}）；"
            f"用例库 {len(self.repositories)}，用例 {len(self.cases)}（版本 {len(self.versions)}），"
            f"测试计划 {len(self.plans)}（计划用例 {len(self.plan_cases)}，执行记录 {len(self.records)}），"
            f"用例评审 {len(self.reviews)}（评审用例 {len(self.throughs)}），测试报告 {len(self.reports)}"
        )
        if self.relinked_plan_cycles or self.relinked_plan_releases:
            say(
                f"已存在测试计划补挂关联：关联迭代 {self.relinked_plan_cycles} 个，"
                f"关联发布 {self.relinked_plan_releases} 条"
            )
        if self.data.get("file_assets") is None:
            say("附件与图片不在导出包里（导出时没加 --with-files），不导入；描述里原来贴的图片显示不出来")
        else:
            kinds = Counter(
                "工作项附件" if kind == "issue" and row.get("entity_type") == "ISSUE_ATTACHMENT"
                else "工作项描述图片" if kind == "issue"
                else "用例附件" if kind == "case_attachment"
                else "评论图片" if kind == "comment_image"
                else "执行记录附件" if kind == "plan_case_record_file"
                else "页面图片" if kind == "page_asset"
                else "迭代文件" if kind == "cycle_file"
                else "发布文件" if kind == "release_file"
                else "项目文件" if kind == "filestore"
                else "用例图片"
                for row, kind, _ in self.assets
            )
            say(
                f"附件 / 图片 / 文件 {len(self.assets)} 个（"
                + "，".join(
                    f"{name} {kinds.get(name, 0)}"
                    for name in (
                        "工作项附件",
                        "工作项描述图片",
                        "评论图片",
                        "用例附件",
                        "用例图片",
                        "执行记录附件",
                        "页面图片",
                        "迭代文件",
                        "发布文件",
                        "项目文件",
                    )
                )
                + (f"，新建项目文件目录 {self.created_filestore_folders} 个" if self.created_filestore_folders else "")
                + "）"
                + (f"，文件已上传 {self.uploaded_files} 个" if self.uploaded_files else "（预检不上传，文件都在导出包里）")
                + (f"；之前导过、跳过 {self.assets_done_before} 个" if self.assets_done_before else "")
            )
            total, missing = getattr(self, "description_images", (0, 0))
            say(f"工作项描述里按 id 引用的图片 {total} 张，本环境有文件的 {total - missing} 张")
            total, missing = getattr(self, "case_images", (0, 0))
            say(f"用例富文本里按 id 引用的图片 {total} 张，本环境有文件的 {total - missing} 张")
            if self.comments:
                total, missing = getattr(self, "comment_images", (0, 0))
                say(f"评论里按 id 引用的图片 {total} 张，本环境有文件的 {total - missing} 张")
            if self.pages or getattr(self, "page_images", (0, 0))[0]:
                total, missing = getattr(self, "page_images", (0, 0))
                say(f"页面里按 id 引用的图片 {total} 张，本环境有文件的 {total - missing} 张")
        for project, count in self.new_project_links:
            say(f"项目 {project.identifier}（{project.name}）新关联产品 {count} 个")
        for project, names in self.added_members:
            say(f"项目 {project.identifier}（{project.name}）新加项目成员 {len(names)} 个：{'、'.join(names)}")
        if self.reassigned_ids:
            say(f"id 在本环境已被占用、换了新 id 的行：{self.reassigned_ids}（引用处已一并改写）")
        if self.notes:
            say("对应与取舍：")
            for text, count in sorted(self.notes.items(), key=lambda item: (-item[1], item[0])):
                say(f"  - {text}：{count} 处")
        users = self.data.get("users", [])
        if users:
            say(f"人员 {len(users)} 个：对上 {len(self.user_map)} 个")
        if self.users_by_domain:
            say(f"其中换邮箱域名后对上的 {len(self.users_by_domain)} 个（请核对是不是同一个人）：")
            for row, email, target_name in self.users_by_domain:
                source_name = row.get("display_name") or ""
                note = "" if (target_name or "") == source_name else f"  ← 本环境姓名：{target_name or '（空）'}"
                say(f"  - {source_name} {row.get('email')} → {email}{note}")
        if self.unmatched_users:
            say(
                f"按邮箱对不上的人员 {len(self.unmatched_users)} 个"
                f"（创建人等记为 {self.operator.email}，负责人 / 执行人 / 评审人置空）："
            )
            for row in self.unmatched_users[:30]:
                say(f"  - {row.get('display_name') or ''} {row.get('email') or row['id']}")
            if len(self.unmatched_users) > 30:
                say(f"  … 另有 {len(self.unmatched_users) - 30} 个")
        for table, columns in sorted(self.dropped_columns.items()):
            say(f"  ! {table} 这些列本环境没有，已忽略：{'、'.join(sorted(columns))}")


def cmd_import(args):
    from crum import impersonate
    from django.db import connection, transaction

    from plane.db.models import User

    workspace = find_workspace(args.workspace)
    operator = User.objects.filter(email__iexact=args.operator_email).first()
    if operator is None:
        sys.exit(f"本环境没有邮箱为 {args.operator_email} 的用户")

    with zipfile.ZipFile(args.input) as bundle:
        manifest = read_manifest(bundle)
        data = {
            name: json.loads(bundle.read(f"data/{name}.json"))
            for name in manifest["counts"]
        }
    plan = resolve_list(read_list(args.list), data["projects"], workspace)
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
        manifest,
        data,
        workspace,
        operator,
        plan,
        args.email_domain,
        args.field_map,
        args.value_map,
        args.skip_type,
        args.input,
        args.only_type,
        args.skip_part,
        args.with_comments,
        args.add_members,
        args.case_root_module,
        args.email_map,
        args.filestore_subdir,
        args.case_repo_module,
    )
    has_work = False
    try:
        with impersonate(operator), transaction.atomic():
            has_work = importer.run()
            # 外键是延迟到提交才查的；这里先查一遍，预检也能发现悬空引用
            connection.cursor().execute("SET CONSTRAINTS ALL IMMEDIATE")
            # 文件放在事务里最后传：传不上去，数据库这边整体回滚
            if has_work and args.commit:
                importer.upload_files()
            elif has_work:
                importer.check_files()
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
    if args.number_map and importer.number_rows:
        importer.write_number_map(args.number_map)
        print(f"工作项新旧编号对照：{args.number_map}")
    print("已导入。" if args.commit else "预检通过，未写入任何数据。确认无误后加 --commit 重新执行。")


def main():
    parser = argparse.ArgumentParser(
        description="项目的工作项 / 迭代 / 发布 / 测试用例 / 测试计划 / 用例评审 / 测试报告跨环境导出导入"
    )
    commands = parser.add_subparsers(dest="command", required=True)

    export = commands.add_parser("export", help="在源环境导出成一个 zip")
    export.add_argument("--workspace", help="工作区 slug（只有一个工作区时可省略）")
    export.add_argument("--output", required=True, help="导出文件路径，如 /tmp/projects.zip")
    export.add_argument(
        "--project", action="append", default=[], metavar="源项目ID", help="只导这些项目（可写多次）；不写导全部"
    )
    export.add_argument(
        "--with-files",
        action="store_true",
        help="连同工作项附件、工作项描述里的图片、用例附件、用例里的图片（含文件）一起导出；文件多时包会很大，建议配合 --project",
    )

    load = commands.add_parser("import", help="在目标环境按迁移清单导入（默认只预检）")
    load.add_argument("--input", required=True, help="export 生成的 zip")
    load.add_argument(
        "--list",
        required=True,
        help="迁移清单（xlsx 或 csv），三列：小网项目、新环境项目（都可填 ID 或名称）、用例产品开发编号（可空）",
    )
    load.add_argument("--workspace", required=True, help="导入到哪个工作区（slug）")
    load.add_argument("--operator-email", required=True, help="操作人邮箱：按邮箱对不上的创建人等记为此人")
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
        help="个别人员的邮箱在两边不同时显式对应，如 a@security.kaifa.cn=a1@kaifa.cn；可写多次",
    )
    load.add_argument(
        "--field-map",
        action="append",
        default=[],
        metavar="源字段名=本环境字段名",
        help="自定义字段在本环境换了名字时用，如 缺陷原因=缺陷来源（字段类型仍要一致）；可写多次",
    )
    load.add_argument(
        "--value-map",
        action="append",
        default=[],
        metavar="源字段名:源选项=本环境选项",
        help="选择字段的选项在本环境换了写法时用，如 功能模块:其它=其他；可写多次",
    )
    load.add_argument(
        "--skip-type",
        action="append",
        default=[],
        metavar="源类型名",
        help="这些类型（小网的类型名，如 史诗）的工作项不导；可写多次",
    )
    load.add_argument(
        "--only-type",
        action="append",
        default=[],
        metavar="源类型名",
        help="只导这些类型（小网的类型名，如 缺陷）的工作项，其余类型都不导；可写多次",
    )
    load.add_argument(
        "--skip-part",
        action="append",
        default=[],
        choices=SKIPPABLE_PARTS,
        help="这些部分整体不导：" + " / ".join(SKIPPABLE_PARTS) + "；可写多次",
    )
    load.add_argument(
        "--with-comments",
        action="store_true",
        help="连同工作项评论一起导（评论里的图片要导出时加了 --with-files 才有）；默认不导评论",
    )
    load.add_argument(
        "--add-members",
        action="store_true",
        help="本次导入的数据里出现的人（创建人、负责人、订阅人、评论人、用例维护人、测试计划/执行/评审相关人、项目文件上传人）不是目标项目成员的，加为项目成员",
    )
    load.add_argument(
        "--case-root-module",
        metavar="一级模块名",
        help="把导入的用例库原有一级目录全部挂到库内的该一级模块下（如 软件），不做顶级目录",
    )
    load.add_argument(
        "--case-repo-module",
        metavar="分组模块名",
        help="把导入的用例库整体归入目标产品下的该受控一级用例库分组模块（如 软件），库内保留原目录结构",
    )
    load.add_argument(
        "--filestore-subdir",
        action="append",
        default=[],
        metavar="源项目ID=子目录名",
        help="把该源项目的项目文件目录树整体放入目标项目文件根目录下的指定子目录（多项目合并防混杂），如 CORAL08NB=NB（KF16A106）；可写多次",
    )
    load.add_argument("--number-map", help="输出工作项新旧编号对照（csv）")
    load.add_argument("--commit", action="store_true", help="真正写入；不加只预检")

    args = parser.parse_args()
    # bootstrap 会切到 apps/api 目录，相对路径先按当前目录定下来
    for name in ("output", "input", "list", "number_map"):
        if getattr(args, name, None):
            setattr(args, name, os.path.abspath(getattr(args, name)))
    if args.command == "import":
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
        fields = {}
        for item in args.field_map:
            source, _, target = (part.strip() for part in item.partition("="))
            if not source or not target:
                parser.error(f"--field-map 要写成 源字段名=本环境字段名，收到的是：{item}")
            fields[source] = target
        args.field_map = fields
        values = {}
        for item in args.value_map:
            name, _, rest = item.replace("：", ":", 1).partition(":")
            source, _, target = rest.partition("=")
            name, source, target = name.strip(), source.strip(), target.strip()
            if not name or not source or not target:
                parser.error(f"--value-map 要写成 源字段名:源选项=本环境选项，收到的是：{item}")
            values[(name, source)] = target
        args.value_map = values
        subdirs = {}
        for item in args.filestore_subdir:
            source, _, subdir = (part.strip() for part in item.partition("="))
            if not source or not subdir:
                parser.error(f"--filestore-subdir 要写成 源项目ID=子目录名，收到的是：{item}")
            subdirs[source] = subdir
        args.filestore_subdir = subdirs
    bootstrap()
    {"export": cmd_export, "import": cmd_import}[args.command](args)


if __name__ == "__main__":
    main()
