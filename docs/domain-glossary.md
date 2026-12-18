# 领域词汇表（自研模块）

> **给 AI 的前置说明**：本仓库是 Plane 的 fork。下面这些模块**上游 Plane 完全不存在**，对 "Plane" 的通用认知在这里一律不适用，不要拿上游的 Issue/Cycle/Module 心智去套。动这些模块前先读本文对应小节。
>
> 原生概念（workspace / project / issue(work item) / cycle / module / view / page / state）见 `AGENTS.md` 的 Common Terms。

## 模块总览

| 模块 | 一句话 | 作用域 | 后端 views | 前端 |
|---|---|---|---|---|
| requirement 需求 | 类型化字段 + 版本 + 变更单 + 审批 + 基线 | product / project / library | `requirement/` | `components/requirements/` |
| product 产品 | 需求的顶层容器，**与 project 无外键关系** | workspace | `product/` | `components/products/` |
| data_dictionary 数据字典 | 工作区级枚举值维护：10 个系统字典（6 产品 + 4 项目）由代码预置，可自建；产品的阶段/类别/状态/研发等级、项目的所属BU/状态/类型引用其值，项目代号按 label 取自 `project_code` | workspace | `data_dictionary.py`（单文件） | `components/workspace/settings/data-dictionaries/` |
| release 发布 | 发布单，Cycle 的克隆放大版 | project | `release/` | `components/releases/` |
| qa 测试 | TestHub：用例/计划/执行/评审/报表（体量最大） | 混合，见下 | `qa/` | `components/qa/` |
| timesheet 工时 | 工时填报与报表 | project + workspace | `timesheet/` | `components/timesheets/` |
| milestone 里程碑 | 最轻量，1 个 model | project | `milestone/` | **无组件目录**，内联在路由页 |
| stage_review 阶段评审 | 模板（工作区，挂在阶段类型上）→ 裁剪（项目）→ 评审实例；裁剪表是「产品 × 模式阶段 × 评审」的勾选矩阵 | 混合，见下 | `stage_review/` | `components/template-management/reviews/` + `components/review-tailorings/` + `components/stage-reviews/` |
| dev_mode 研发模式 | 阶段类型（工作区词表）→ 研发模式（组件开关 + 阶段列表 + 每阶段勾选的评审节点）→ 项目必选一个模式；模式是组件上限、裁剪表纵轴与评审实例的阶段来源 | workspace（项目引用） | `stage_type.py` + `dev_mode/` | `components/workspace/settings/stage-types/` + `components/template-management/dev-modes/` |
| workflow 工作流审批 | 状态流转审批，**与 requirement 审批完全是两套机制** | project | `workflow/` | `components/project-workflows/` |
| changelog 更新公告 | 后端叫 changelog，**前端叫 releasenote** | instance 全局 | `changelog.py`（单文件） | `core/modules/releasenote/` |
| custom | 不是业务模块，是四个定制端点的杂物抽屉 | — | `custom/` | — |
| integrations 第三方集成 | 与外部系统的拉取 / 推送同步（目前 1 个：简道云项目代号 → 数据字典 `project_code`），设置页「开发者 → 第三方集成」 | workspace | `external_integration.py`（业务在 `plane/integrations/`） | `components/workspace/settings/integrations/` |

**三条一眼易错的命名/位置陷阱：**
- changelog（后端）= releasenote（前端），且前端在 `core/modules/` 而不是 `core/components/`。
- timesheet 的 service 在 `core/services/issue/timesheet.service.ts`，**不在 services 根目录**。
- QA 的 URL 里 `plan` 全部拼成了 `plane`（`test/plane/`、`test/plane-assignee/`），已是既成 API 契约，别"顺手修好"。

---

## requirement（需求）

后端全部集中在单文件 `apps/api/plane/db/models/requirement.py`（11 个 model + 10 个 TextChoices）。该文件顶部 118-153 行有一段权威设计注释，**改动前必读**。

### 六个核心概念

- **Requirement** — 需求条目本身，**就是唯一的可变副本**。没有影子表 / 工作副本表，人直接改它。三种归属共用一张表：`product` / `project` / `library` 三选一（CheckConstraint 强制）。
- **RequirementType** — 字段定义源，**工作区级**。条目通过外键实时引用字段定义；字段结构变更**立即生效、不走审批**。
  - **字段回收站（2026-08-28）= `RequirementField.is_active=false`**，没有独立的表或标记。编辑器里「移入回收站」只翻标志位（值原样留在 `Requirement.data`，所有录入/网格/详情面本来就过滤 `is_active`），「永久删除」才是从配置 PUT 里省略该字段 → 后端 `sync_requirement_type_fields` 清值 + 409 `REQUIREMENT_SCHEMA_DATA_LOSS` 确认。前端顺序不变量：停用根字段恒在 items 尾部、停用子字段恒在 children 尾部（`components/requirements/requirement-builder-items.ts`）。配置 GET/PUT 响应多带只读 `field_value_counts`（字段 id → 有非空值的需求数，`utils/requirement.py::count_requirement_field_values`）。后端字段同名校验把停用字段也算在内，前端保存前先查。
  - **需求通用字段库（2026-11-17，迁移 `0006`）= `RequirementFieldDefinition`**（工作区级，表单的子字段是 `parent` 指向它的行）。类型通过 `RequirementField.library_field`（SET_NULL）绑定，绑定行**冗余存一份定义**（名称 / 类型 / 必填 / 配置 / 默认值 + 整组子字段），读侧照旧只读 `RequirementField`，不用知道库的存在；排序、纳入标准库、启停留在绑定行上。唯一同步点 `utils/requirement_field_library.py::expand_library_bound_payloads`：类型配置 PUT 时绑定节点的定义以库为准；库字段保存时对每个绑定类型重放 `sync_requirement_type_fields(keep_root_order=True)`，清值、写修订、重裁待审变更项都复用那条路径，会清值时汇总各类型条数 409 `REQUIREMENT_FIELD_LIBRARY_DATA_LOSS`。`library_field_id` **只在类型配置接口里带出**（`annotate_library_bindings`），不进 `RequirementFieldSpec` / 修订 / 版本快照。与工作项的 `IssueFieldDefinition` 是两套独立的库（字段类型、选项存法、生效方式都不同）。接口 `workspaces/<slug>/requirement-field-definitions/`、`requirement-types/<id>/fields/<field_id>/promote/`（私有字段原地转通用字段，字段 id 不变）。前端：需求类型与字段库都在**模板中心**（`/templates/requirement-types`、`/templates/requirement-fields`，旧的 `/settings/requirement-types` 跳转过来），组件在 `components/template-management/requirement-types|requirement-fields`。2026-11-18 起模板中心左栏把它和工作项字段库并成一项「通用字段库」（`navigation.ts` 的 `alternates`），页头分段开关「工作项 | 需求」切换（`field-library-header.tsx`）；只合并了入口和页头，两个库的数据、地址（`/templates/issue-fields`、`/templates/requirement-fields`）和读权限都没变。
  - **取值规则 + 动态取值（2026-11-26，迁移 `0020`）= 成对使用的两种需求字段类型 `rule` / `rule_value`**，根字段和可重复表单的子字段都能用。**取值规则**是每条需求各填各的一段表达式（`{西欧,中东欧,其他}` 选项、`[1,30]` / `(0,15]` 区间、`{[1,28],月末}` 区间或选项、`[0.1%,2%]` 带单位、`[0,100]/5` 步长、`[2026-01-01,2026-12-31]` 日期、`富文本`、`图片`；留空 = 取值按普通文本填），值存 `{expr, multiple, allow_custom}`（后两个是「多选」「允许填写选项以外的值」，只在规则有选项时有意义；界面输入框与 Excel 里统一写成右花括号后面的 `+` / `*`，如 `{A,B}+*`，由 `split_rule_flags` / `format_rule_text` 拆合，`expr` 里不带符号）；**动态取值**在 `config.rule_field_id` 里指向**同级**的一个取值规则字段（一个规则可带多个取值，如「默认值」「客户值」），控件形态和合法性都跟那条规则走，值存字符串（数值不带单位、日期 `YYYY-MM-DD`、富文本存 HTML）或多选时的字符串数组，规则是 `图片` 时存资产引用数组（与图片字段同形，可多张），取值里的网址在界面上可点，`config.on_violation` = `block`（默认，不合规拒绝保存）/ `warn`（放行，前端标红）。语法解析与取值校验是纯函数 `utils/requirement_rule.py`（`parse_rule` / `check_rule_value`），前端 `components/requirements/rule/` 有一份逐例对齐的实现，改语法两边一起改。三条容易踩的规则：① 动态取值**只在值相对已存的变了时才校验**（`serializers/requirement.py::_canonical_rule_value`）——规则后来改了，旧值不拦，否则逐格保存会死锁；② 类型配置 PUT 里 `rule_field_id` 可以是同一次载荷里新字段的 `client_id`，落库后由 `utils/requirement.py::resolve_rule_value_sources` 换成真实 id 并校验「同级、启用中的取值规则」，取值纳入标准库时规则来源也必须纳入；③ 分环节填写靠现成的「纳入标准库」开关（规则纳入、在标准需求里填；取值不纳入、导入成产品需求后才填），没有另造权限。通用字段库不支持这两种类型（写入与「转为通用字段」都拒绝），也不可筛选；Excel 里规则导出成 `{A,B}+*`（表头带写法批注），取值多选用「、」连接，图片取值导出留空、导入时原样保留。
- **RequirementVersion** — 每条需求各自的版本链（v1, v2…），**只在审批通过时写入**。
- **approval** — **没有产品级的审批配置**（2026-08-25 改造，迁移 `0345` 删掉了 `RequirementApprovalPolicy` / `RequirementApprover`）。评审人名单与通过规则（`none` 无需评审 / `any` / `all` / `n_of_m`）由提交人在**每次提交评审时**给定，只对那一张变更单有效，直接落在 `RequirementChangeRequest.approval_type/required_count` 与 `RequirementChangeApproval` 行上。`none` 提交即通过（不建审批行、不锁行、不发通知，直接走 `_apply_approved_items`）。
- **change**（`RequirementChangeRequest` + `RequirementChangeItem`）— **唯一的审批载体**。一张单覆盖 1..N 条需求，同批通过 / 同批驳回。审批单位是**变更单**，不是条目。
- **baseline**（`RequirementBaseline` + `Entry`）— 一组 (需求, 版本) 的不可变命名快照，**语义等同 git tag**。没有状态、不参与审批、创建后内容不可改（只有 name/description 能改）。

### 两根正交的状态轴 —— 最容易搞混的地方

> 2026-08-17 改造：原先的三根轴（系统写的 `Requirement.status` + 每 (需求,项目) 一份的派生阶段 `RequirementProject.stage` + 审批态）合并成两根。派生引擎（`recalculate_stage` / 地板规则 / 降档锁 / 双轨制）、`RequirementProject.stage`、`RequirementProjectActivity` 全部删除（迁移 `0334`）。`docs/project-requirement-link-requirements.md` §决策 2 / §4.4 与 `docs/requirement-issue-requirements.md` 描述的是改造**之前**的模型，以本节为准。

**轴 A：`Requirement.status`（落库，需求级交付状态，跨项目共享一份，人工维护）**
五值：`not_started`(未开始) → `projected`(已立项) → `in_progress`(进行中) → `released`(已发布)；`closed`(已关闭) 在阶梯之外。

- **人工写**，任意方向可改。写入口两个，共用 `utils/requirement_project.py::set_requirement_status`（条件化 `.update()`，不 bump `version`、不碰 `approved_row_version`）：产品侧 `PATCH .../products/{pid}/requirements/{rid}/status/`（权限 `can_edit_product_requirements`）、项目侧 `PATCH .../projects/{pid}/requirements/{rid}/` 带 `{status}`（权限 `PROJECT_REQUIREMENT_LINK_MANAGE`）。同一条需求两侧权限不同：项目成员改了状态产品侧立刻可见（含置 closed 冻结产品成员的内容编辑，产品成员可重开）。
- **只有两条只升不降的自动推进**（`promote_on_project_link` / `promote_to_released` / `promote_on_release_completed`）：
  1. 需求被关联进项目 → `not_started → projected`（重复关联同一项目也算事件，曾人工降回 not_started 的会再升）；
  2. 发布单变为 `completed` → 该单关联需求 `not_started/projected/in_progress → released`；把需求补挂进一张已 completed 的发布单只推**本批**。
  发布单驳回/取消/删除/改回测试中、解除关联、删除项目、迭代任何变化、工作项任何变化——**一律不改状态**。重开后的需求也不会被补推（只在事件发生的那一刻推进一次）。
- **不算内容**（`NON_CONTENT_BUILTIN_COLUMNS`）：内容 PATCH / bulk-save 的写集合是 `CONTENT_BUILTIN_COLUMNS`，根本不写这一列；不进变更单 diff、不被回滚倒推；审批中的行也能改状态（两根轴正交）。
- **`closed`**：内容只读（后端 409 `REQUIREMENT_CLOSED`：内容 PATCH / bulk-save updates / 用户发起的回滚 / 提交**内容类**变更单 / 新指派为父项 / 新增迭代-发布-工作项关联），从迭代/发布/工作项关联选择器过滤（列表 `?exclude_closed=true`）。**项目关联是例外**：候选池 `linkable_requirements_queryset` 不设评审门槛也不排 closed，唯一排除条件是「已关联进本项目」（2026-08-24 放开，两个方向的写入口同步放开）。已有关联保留、解除关联仍允许。**closed 保护内容不保护删除**：草稿直删；已通过的走删除评审，delete 类型变更单不拦（含父项删除时展开出的 closed 后代）。in_review 行的内容写入命中 `REQUIREMENT_IN_REVIEW`（锁优先于 closed）。行上唯一可写的是 `status`：改成任意非 closed 值即重开，不存「关闭前状态」。组合矩阵：`draft+closed` 可直删、可重开；`in_review+closed` 审批通过后仍 closed、驳回还原内容 closed 保留；`modified+closed` 提不了评审也回滚不了，只能重开；`approved+closed` 直接申请删除，删除评审被驳回则行留在原状态。
- 标准库条目恒 `not_started`（`LIBRARY_HIDDEN_BUILTIN_COLUMNS`，不开状态写入口）；新建 / 导入恒 `not_started`。
- 统计口径：项目需求页分面 `facets.by_status`、产品「关联项目」`status_counts`（同一条需求进了几个项目就在几个 bucket 各计一次——需求级状态在"某个项目下"不再有独立含义）。需求 ↔ 工作项是**多对多**（`RequirementIssue` (requirement, issue) 复合唯一）：一条工作项分别计入它所挂每条需求的完成率（`issue_count / completed_issue_count / cancelled_issue_count` 按单条需求算，不重复）；产品「关联项目」的 `issue_total / issue_completed / issue_cancelled` 按 `issue_id` 去重，一条工作项挂同产品多条需求只算一个。

**轴 B：`Requirement.approval_state`（不落库，派生 property）**
由 `approved_version` / `approved_row_version` / `pending_change_item` 三列派生，判定按序：

1. `pending_change_item` 非空且 change_type=delete → `pending_deletion`
2. `pending_change_item` 非空 → `in_review`
3. `approved_version IS NULL` → `draft`
4. `version != approved_row_version` → `modified`（已通过后又改）
5. else → `approved`

> 设计动机（原注释）：「存成字符串就会多出第四个可以和这三列对不上的事实来源；派生则不可能不一致。」
> **不要试图把 approval_state 落库或缓存。**

关联表 `RequirementProject`（引用 + 项目内排序）/ `RequirementCycle` / `RequirementRelease` / `RequirementIssue` 只圈定范围、供工作项数与完成率统计，**不再是任何状态的事实来源**。

### 生命周期

```
新建 draft ──编辑自由──▶ 提交变更单 ──▶ pending_change_item 置位，行只读
                                          │
              ┌───────────────────────────┼──────────────────────┐
           reject                       cancel                通过规则
      清指针，内容原样                清指针，内容原样        _apply_approved_items:
   (revert=True 才退回上一版)                                 写 RequirementVersion
                                                             回填 approved_version
                                                             + approved_row_version
                                                             清 pending_change_item
                                                                  │
                                                      approved ──编辑──▶ modified ──▶ 再提交
                                                                  │
                                                              打基线 ──▶ BaselineEntry 引用该 Version
```

一句话概括审批的实现：**不是把工作副本物化回正式表，而是写一条版本行、改两个整数、清一个指针。**

### 必须记住的不变量与陷阱

- **「一条需求同时最多在一张待审单里」** 由 `Requirement.pending_change_item` 这个**单值外键**保证。不需要额外唯一索引，也不要在提交路径上加 EXISTS 查询。
- **不追随删除的表一律用裸 `UUIDField` 而非外键**（`requirement.py:150-153`）：`ChangeItem.target_id`、`Version.target_id`、`BaselineEntry.requirement_id`。原因是仓库的 `soft_delete_related_objects` 会把 PROTECT 当 CASCADE 处理。**新增需要活过需求删除的表时照此办理。**
- **提交时客户端只发指针不发快照**，服务端自己读当前行内容 —— 否则一个陈旧的网格可以用旧内容开出一张新单。
- **`change_type` 由服务端定**，客户端只能表达「我要删」的意图。
- 提交时写进单里的：`schema_revision`（字段结构快照）、`approval_type`/`required_count` 与 `RequirementChangeApproval` 行（**本次提交给定的**规则与名单，不是任何配置的快照）。评审人资格（产品成员 / 工作区管理员）在 `submit_change_request` 里查，产品侧与项目侧两个提单入口共用（409 `REQUIREMENT_APPROVER_INVALID`）；形状校验（none 不带名单、n_of_m 人数区间）在 `RequirementChangeApprovalSpecSerializer`。
- update 类型做字段级 diff，无实质变化的行直接跳过；全部无变化则删掉空单并抛 `REQUIREMENT_NO_CHANGES`。
- **「内容」只有标题 / 描述 / 父项 / 自定义字段 / 附件**（2026-10-20）：`NON_CONTENT_BUILTIN_COLUMNS` = 状态 + 排期属性（优先级 / 负责人 / 开始 / 结束日期），模块也不是内容（独立旁路）。排期属性仍走内容写路径编辑（写集合是 `ROW_WRITABLE_BUILTIN_COLUMNS`，只去掉 status），但改它不让已通过的行变「已改动」、不进变更单 diff、回滚 / 驳回撤销不倒推；评审中 / 已关闭照旧不能改。前端对应 `requirement-builtin-fields.tsx` 的 `isContent`。
- **回滚 `rollback_requirement_to_version()` 不是撤销审批**：版本链一条不动，`approved_version` 也不变，它只是一次写在活行上的**普通编辑**（`version += 1`）。只恢复内容列（`parent_id` 不回滚，避免 FK 悬挂）。恢复的 `data` 必须按**当前**字段结构裁剪（`prune_requirement_data_to_fields`）。
- **标准库条目是旁路**：`RequirementLibrary` 内的条目永不走审批（approval_state 永远 `draft`，status 恒 `not_started`），由 CheckConstraint `req_library_item_never_approved` 硬保证。
- **产品分类管住标准库第一层（2026-10-28，迁移 `0428`）**：`ProductCategory`（工作区级，电表 / 水表…，与数据字典「产品类别」无关）下维护一级模块 `ProductCategoryModule`。`RequirementLibrary.product_category` 可空、创建后不可改；选了分类的库，根模块带 `category_module` 且**实时跟随**分类（增 / 改名 / 排序同步，删分类模块时任一库该模块下有子模块或条目则 409 `PRODUCT_CATEGORY_MODULE_IN_USE`）。库里对受控第一层的新增 / 改名 / 移动 / 删除、把子模块提成第一层一律 400 `REQUIREMENT_MODULE_ROOT_LOCKED`；Excel 导入路径第一段不在分类里的行报错。规则全在 `utils/product_category.py`；分类为空的库（含全部存量库）行为不变。权限沿用 `workspace.requirement_library.*`。**2026-11-20 起一级模块分两份清单**（`ProductCategoryModule.kind`，迁移 `0010` / `0011`）：`requirement` 只同步到标准库，`case` 只同步到模板用例库，两份各自维护、各自排序、可以重名；分类载荷里分别是 `modules` 与 `case_modules`，新增 / 批量添加 / 排序接口用请求体的 `kind` 指明哪一份（缺省 `requirement`）。
- **产品模板改为管住产品的第一层（2026-12-03，迁移 `0026` / `0027`，取代上一条的「库受控」；2026-12-17 迁移 `0044` / `0045` 用例一级模块改为管住产品的用例库分组模块树）**：界面叫「产品模板」，模型仍是 `ProductCategory`。`Product.product_template`（与字典字段 `category`「产品类别」无关；产品集同产品）新建必填、存量可空、编辑时补选、设置后不可更改（`PRODUCT_TEMPLATE_REQUIRED / LOCKED / INVALID`）。设置后产品需求模块树（`RequirementModule`）的第一层 = 需求一级模块、产品用例库模块树（`CaseRepositoryModule`）的第一层 = 用例一级模块，`category_module` 指回模板模块并**实时跟随**（用例库内部的用例模块 `CaseModule` 不受控）；补选时同名第一层收编为受控、缺的新建、其余原有第一层保持可编辑（只是不能再新建第一层），影响预览走 `GET products/<id>/product-template-preview/`（`requirement` 与 `case` 同构返回 `create / adopt / keep`）。删模板模块时任一产品该模块下有内容（子模块或需求 / 用例库）则 409（载荷 `products`）。标准库 / 模板用例库的 `product_category` 改为**可改的标签，只用于导入配对**：产品只能导入同模板的库（`PRODUCT_TEMPLATE_MISMATCH`），导入的需求 / 用例平铺落到产品页当前选中的模块（请求体 `module_id`），不再照搬库的模块结构；库的第一层不再受控（`0027` 清掉了库根上的 `category_module`）。规则全在 `utils/product_category.py`。 接口分两个：模板中心的完整列表 `product-categories/` 要模板库权限，在用产品只列当前用户看得到的（`product_total` 是全部个数，删除被拦的 409 同理，看不到的只报 `hidden_product_count`）；选模板 / 产品页读本产品模板用 `product-categories/options/`（工作区成员可读，只有名称和两份一级模块）。产品集引用需求「转为自有」时，目标产品受控且来源路径第一层对不上就不挂模块。
- 基线只收录 `approved_version` 非空的需求；评审中/已改动的按**上一个已通过版本**收录并标 `stale`；从未通过的 `skipped`。`collect_baseline_entries()` 不写库，**创建与 dry-run 预览共用同一份判定**。
- `compare_baselines()` 产出的 diff item 形状**与 RequirementChangeItem 一致**，前端 diff 组件可直接复用。
- **模型层 product / project 双作用域都建了约束，但 URL 层目前只暴露 product 作用域**的变更单 / 基线 / 配置入口。project 是模型预留，不要以为有对应 API。
- **作用域句柄是 `RequirementScopeHandle`**（`utils/requirement.py`，product / project 二选一），产品级的取号写锁就是 `Product` 行（`get_requirement_scope(for_update=True)` → `select_for_update`）。以前这两个角色由 policy 行兼任，别再找 `get_scoped_policy` / `can_manage_policy`。提交人可以把自己列为评审人（产品决策：既然有 `none`，限制自审没有实际防护意义）。

### 文件落点

| 层 | 路径 |
|---|---|
| Model | `apps/api/plane/db/models/requirement.py`（单文件集中，含关联表 `RequirementProject` / `RequirementCycle` / `RequirementRelease` / `RequirementIssue`），导出在 `__init__.py` |
| Views | `apps/api/plane/app/views/requirement/`：`base.py` / `row_base.py`（产品与库共享行读写基类） / `change.py`（变更单+版本+轨迹+基线+收件箱） / `type.py` / `library.py` / `library_item.py` / `mixins.py` / `project.py`（项目侧关联/排序） / `container.py`（迭代/发布关联需求） |
| Serializers | `serializers/requirement.py`(1222行) / `requirement_change.py` / `requirement_type.py` / `requirement_library.py` / `requirement_project.py` |
| Utils | `utils/requirement.py`(领域核心) / `requirement_change.py`(提交审批驳回撤回回滚) / `requirement_project.py`(项目侧关联 + 需求状态写入口与自动推进) / `requirement_baseline.py` / `requirement_schema.py` / `requirement_notification.py` |
| URLs | `apps/api/plane/app/urls/requirement.py` |
| 迁移 | `0302`–`0323`（`0319` drop baseline approval、`0320` 审批下沉到条目 是两次关键转向）、`0345`（删产品级审批配置，规则加 `none`） |
| 前端类型 | `packages/types/src/requirement.ts`、`requirement-type.ts` |
| 前端 service | `apps/web/core/services/requirement.service.ts`、`requirement-type.service.ts` |
| 前端 hook | `core/hooks/store/use-requirement-*.ts`、`use-product-requirements.ts`（**走局部 state，不进 MobX root store**） |
| 前端组件 | `core/components/requirements/`、`core/components/products/requirements/` |

---

## product（产品）

`db/models/product.py`。`Product` / `ProductMember` / `ProductRole` / `ProductMemberRole` / `ProductProject`。

- **workspace 级**，路由 `workspaces/<slug>/products/...`，**完全不经过 Project**。
- **字段（2026-08-26 扩展，迁移 `0347`）**：
  - `identifier`：需求编号前缀（`KF01A008-1`），后端语义不变；**前端 label 叫「开发编号」**（`workspace_products.fields.identifier`）。
  - `code` 产品代号：工作区内条件唯一 + 非空 CheckConstraint；迁移回填自 `name`；`Product.save()` 在 code 为空时回落 name（只为 ORM 直建/测试兜底，API 层必填）。
  - 6 个字典 FK `stage / category / status / hardware_level / structure_level / software_level` → `DataDictionaryItem`，`on_delete=RESTRICT`，**DB 可空 / API 必填**：存量产品迁移后为空，前端在编辑时强制补齐。`ProductSerializer.validate` 校验值属于本工作区且 `dictionary.key` 与字段对应（`PRODUCT_DICTIONARY_FIELD_KEYS`，错误码 `PRODUCT_DICTIONARY_ITEM_INVALID`）。
  - `start_date`（回填 `created_at` 日期）；`project_lead` / `test_lead`（`SET_NULL`，回填 owner，**只要求工作区活跃成员、不要求产品成员** —— 与 owner 不同）；可选 `model_number / external_model / o_phase_close_date / v_phase_close_date`；`reviewers` 沿用（私有产品可见性判定仍看它）。
  - 陷阱：必填字段在 serializer 里显式声明 `required=True`（模型列 `null=True`，不声明会被自动生成成可空）。**PATCH 可省略必填字段，但显式 `null` 会 400；PUT 现在必须带全。**
- 自带**一套平行于 Project 的成员与角色体系**（`ProductMember` + `ProductRole.permissions` JSON），**不复用** Plane 的 ProjectMember / WorkspaceMember 权限。改产品权限时不要去动原生权限体系。
- `ProductMember` 主键是 AutoField，不是 UUID。
- **product 和 project 之间没有直接外键**，但已有 `ProductProject` 关联表（`db/models/product.py`）表达「项目引用了哪些产品」——它是项目侧关联需求的候选池前提。两侧各有一个管理页：产品侧「关联项目」tab（`components/products/projects/`，`GET/POST .../products/{pid}/projects/`）、项目侧「产品」子菜单页（`/projects/{pid}/products`，`components/projects/products/`，`GET/POST .../projects/{pid}/products/`）；两个 list 都由 `utils/requirement_project.py` 的 `status_counts_by_project / status_counts_by_product` 喂需求数与状态分布，序列化器 `ProductProjectSerializer` 按 `context["status_counts_by"]` 取桶。项目需求页左栏只做产品筛选，不再有关联入口。
- **Project 在 2026-08-26 加了与 Product 同构的扩展字段**（迁移 `0348` 字段 + 回填、`0349` 约束）：`code` 项目代号（工作区内条件唯一 + 非空 check，回填自 `name`，`save()` 空时回落 name → identifier）；3 个字典 FK `business_unit / status / project_type` → `DataDictionaryItem`（`RESTRICT`，DB 可空 / API 上 status、project_type 必填、business_unit 选填；存量项目为空，前端编辑时强制补齐）；`product_manager` 研发产品经理（`SET_NULL`，回填自 `project_lead`，**只要求工作区活跃成员、不进 ProjectMember** —— 与会被加成管理员的 `project_lead` 不同）；`start_date / end_date`（回填为迁移当天）。`ProjectSerializer.validate` 校验字典值属于本工作区且 `dictionary.key` 对应（`PROJECT_DICTIONARY_FIELD_KEYS`）；错误码 `PROJECT_CODE_ALREADY_EXIST / PROJECT_DICTIONARY_ITEM_INVALID / PROJECT_PRODUCT_MANAGER_NOT_WORKSPACE_MEMBER / PROJECT_END_DATE_BEFORE_START_DATE`（完成日期不早于开始日期在 `validate()` 里查，PATCH 只带一个时与实例上的另一个比）。`product_manager` 值未变时不再查成员资格（PM 事后被移出工作区的项目仍可改其它字段）；迁移回填也只抄仍是活跃成员的 `project_lead`。只读 `*_detail` 由 `ProjectExtendedDetailMixin` 提供，挂在 `ProjectSerializer` 与 `ProjectListSerializer` 上；`ProjectViewSet.list()` 的 `.values()` 白名单只出裸 id。**2026-10-21：`Project.product_type`（产品类型，CharField choices）已删除（迁移 `0417`），换成第 4 个字典 FK `business_category` 业务分类 → 系统字典 `project_business_category`（预置 9 个值，与简道云「研发项目」的 `busi_type` 一致，同步按 label 匹配、不补字典）；API 选填，前端创建 / 设置页必填。** **2026-09-03：项目等级 `grade` 已彻底删除（迁移 `0354`）；项目封面前端不再展示（创建弹窗、设置页、卡片都无封面），后端 `cover_image` / `cover_image_asset` 字段保留。创建弹窗与设置页「通用」表单都是无分区的两列平铺，中段字段由 `components/project/form-fields/shared-fields.tsx` 的 `ProjectSharedFields` 共用。** **2026-09-03：项目代号 `code` 改为从系统字典 `project_code` 里选（迁移 `0355` 只建字典头、无预置值、不回填存量代号）。列仍是字符串，存的是字典值的 label 而非 id，所以不进 `PROJECT_DICTIONARY_FIELD_KEYS`、删字典值也不做引用检查；`validate_code` 在查重之后按 label 精确匹配（`is_project_code_in_dictionary`），值未变时不查，存量代号照旧可保存；错误码 `PROJECT_CODE_NOT_IN_DICTIONARY`。前端 `ProjectCodeField` 复用 `DictionaryItemSelect`（id ↔ label 换算，存量代号用 fallbackItem 原样显示），字典 key 走 `PROJECT_FORM_DICTIONARY_KEYS`（FK 三个 + code），测试用 `factories.project_code_label` 先把代号写进字典。**
- 产品导航有 5 个 tab（dashboard / requirements / plans / projects / releases，见 `components/products/navigation.ts`），**只有 requirements 是实装的**，其余渲染 `ProductFeaturePage` 空态占位。后端无对应模型。

### 产品集（2026-11-23，迁移 `0014_product_set`）

**产品集就是一行 `is_set=True` 的产品**，不是独立模型，也不是需求的第四种归属。产品集里的需求 / 评审 / 基线 / 用例库 / 工作项 / 关联项目全部沿用产品的模型、接口与页面（`products/<产品集 id>/…`），所以别去给 `Requirement`、`ChangeRequest`、`Baseline` 加 `product_set` 外键。

- `Product.product_set`（自关联，`SET_NULL`）+ `product_set_joined_at`：一个产品最多属于一个产品集；约束 `product_set_not_nested` 不让产品集再挂到别的产品集下。加入 / 移出规则在 `utils/product_set.py`（已属于其他集 → 409 `PRODUCT_ALREADY_IN_SET`，整批拒绝）。
- 接口 `workspaces/<slug>/product-sets/[<pk>/]`（`ProductSetViewSet` 继承 `ProductViewSet`，只换序列化器与列表汇总）与 `product-sets/<product_id>/products/[<member_id>/]`。**产品列表接口 `products/` 不含产品集**（`list` 里按 `is_set=False` 过滤），详情 / 更新 / 删除不过滤 —— 产品集详情页走的就是产品路由。产品集里还有产品时删除返回 409 `PRODUCT_SET_HAS_PRODUCTS`。
- 名称、编号与产品共用命名空间（同一组唯一约束）；产品集只维护名称 / 编号 / 负责人，六个字典字段和两位负责人为空（那些只在 `ProductSerializer` 里必填，`ProductSetSerializer` 不带）。
- 权限沿用产品：本体用 `workspace.product.*`，内容用关联项目的 key；可见范围在 `visible_product_scope` 里补了一条「能看到集内任一产品就能看到产品集」。
- 前端：产品管理页 `?tab=sets` 是产品集列表（`components/products/sets/`）；详情外壳按 `product.is_set` 换页签（概览 / 需求 / 工作项 / 测试 / 产品 / 项目，`navigation.ts::PRODUCT_SET_NAVIGATION_ITEMS`），「产品」页签路由 `products/:productId/set-products`。**context 里的 `products` 可能混有产品集**（详情页 `fetchProduct` 取回的那一条），列产品的地方要按 `is_set` 过滤。

**使用范围 / 引用 / 转为自有（2026-11-23，迁移 `0015_requirement_product_scope`，规则集中在 `utils/requirement_scope.py`）**

- **使用范围** `RequirementProductScope`（表 `requirement_product_scopes`）：产品集里一条需求给集内哪个产品用，一个产品一行，**只表达「给它用」，没有任何每产品的值**。引用的需求整条（内容、状态、优先级、负责人、起止日期）只有产品集那一份，产品里实时跟随、只读；产品要改就先转为自有（2026-11-23 用户两次修正，迁移 `0016` / `0017` 先后删掉了这张表上的排期四列和状态列）。取消勾选、产品移出产品集、转为自有、需求删除都**硬删**这一行。接口 `GET|PUT products/<产品集>/requirements/<id>/scope/`。
- **引用只进读路径**：产品需求列表 = 自有 ∪ 使用范围含本产品的产品集需求（`product_rows_queryset`，`?source=own|referenced` 分段），行带 `is_reference: true`（`mark_references`），编号前缀是产品集的。**写路径一律不认引用行**：`partial_update / bulk_save / destroy / set_status / 提审` 仍只查 `product_id=本产品`，引用行在那里是 404 —— 要改回产品集改，或者转为自有（产品侧没有任何改引用行的接口）。模块树接口对属于产品集的产品多给一段 `referenced`（产品集模块 + 引用计数），`total / unassigned` 也把引用行算进去。
- **转为自有** `POST products/<id>/referenced-requirements/<需求 id>/convert/`（GET 预览编号）：复制成本产品自己的需求（产品集当前的内容、状态、优先级、负责人、排期、附件引用、类型；模块按名称路径在本产品取或建；父项不带），并删掉引用行。`Requirement.origin_requirement / origin_product / origin_sequence_id / sub_sequence_id` 记来源；**展示编号 = `{来源产品集编号}-{来源序号}-{副编号}`（MP01-3-1）**，副编号在来源需求下流水、永不复用（`req_unique_origin_sub_sequence` 不带软删条件），本产品里的 `sequence_id` 照常分配但不用来展示。自有那条没删之前不能把该产品重新勾回使用范围（409 `SCOPE_PRODUCT_CONVERTED`）。编号拼接在 `RequirementSerializer.get_display_id` 与 `MultiProductRequirementSerializer`；`utils.requirement.requirement_display_id`、Excel 导出仍是本产品自己的 `{开发编号}-{序号}`。

**项目侧与缺陷（2026-11-23）**：项目关联产品集走的就是 `ProductProject`（产品集也是产品），关联行多给 `product_is_set / product_set_name`，项目「产品」页据此分两组；研发矩阵（`utils/product_team.linked_products`）与评审裁剪的可选产品（`utils/review_tailoring._linked_product_ids`）排除产品集。关联需求的候选池本来就按可见产品取，产品集的需求自然在里面（看的是产品集自己那份状态）。**缺陷共用**：工作项的 `product` 指向产品集即可 —— 产品「工作项」页签的取数（`utils/product_work_items.py`）把所属产品集的工作项一并列出，行带 `from_product_set`；产品集工作项页的「提缺陷」用标准的工作项创建弹窗，预置产品 = 本产品集、项目限定在已关联本产品集的项目里。**尚未做**：项目从某个产品关联它引用的产品集需求时按该产品那一份状态显示（`RequirementProject` 需要记「经由哪个产品」）。

**测试用例的使用范围 / 引用 / 转为自有（2026-12-02，迁移 `0025_case_product_scope`，规则集中在 `utils/case_product_scope.py`）**：与需求同一套，差别如下。

- **使用范围按用例勾选** `TestCaseProductScope`（表 `test_case_product_scopes`），只表达「给它用」，用例没有每产品一份的状态（执行结果在测试计划里）。接口 `GET|PUT products/<产品集>/test/case/<id>/scope/`、`POST products/<产品集>/test/case/bulk-scope/`（add / remove / replace，已转为自有的对跳过）；产品集的用例列表行带 `scope_product_ids`。产品移出产品集时它的用例范围行一并硬删（`remove_product_from_set`）。
- **引用只进读路径，而且要显式带上下文**：用例库列表 `GET test/repository/?reference_product_id=<集内产品>`（不要同时带 `product_id`，会被 filterset 收窄成只剩自有）= 自有 ∪ 引用了用例的产品集库，行带 `is_reference`，`case_count` 只数引用的用例，另给 `source_counts` / `reference_totals`，支持 `source=own|referenced`；带 `module_id` 时只剩自有库。用例列表 `products/<集内产品>/test/case/?repository_id=<产品集的库>` 自动只列引用的用例（行带 `is_reference`），**不带 repository_id 的产品级列表不并入引用**。模块树 / 模块计数 `test/module[/count]/?repository_id=…&reference_product_id=…`，计数只算引用的用例。写接口一律不认引用。
- **权限回退**（`case_scope.py::_reference_readable_repository_ids`，只放行查看 key）：只有显式传 `allow_reference_repository=True` 的接口（模块树、模块计数、库记录这类**不返回用例内容**的）才会凭 `reference_product_id` 整库放行；只指向用例的请求（详情、评论、附件、版本）一律按单条判断 —— 每条用例都在某个「用户能看用例的集内产品」的使用范围里才放行，带不带参数都一样。脑图等返回整库用例的接口不放行。
- 「是不是引用库」只看库是否属于本产品当前所属的产品集（`reference_repository`），不要求库里还剩引用：最后一条转走后列表 / 计数按引用口径得 0，不会退回整库；用例库列表里是否列出它另看 `referenced_repository_ids`。用例详情组件在「用例所属产品 ≠ 路由上的产品」时只读（抽屉和全屏页一致）。
- **转为自有** `GET|POST products/<集内产品>/test/referenced-cases/convert/`（`{case_ids, repository_id}`，一次 ≤200 条，逐条成败分别带回）：复制进本产品**自己选的用例库**（内容、标签按名同步、关联工作项、维护人；模块按名称路径取或建；不带评审 / 执行 / 版本 / 活动流；附件事务提交后异步复制），`TestCase.origin_case / sub_sequence_id` 记来源，**编号直接存成 `{来源编号}-{副编号}`（MP01-TC-4-1）**。用例是硬删的，删掉的转换行不再占号，副编号可能被复用（与需求不同）。
- 项目侧没动：项目只关联了集内产品时，计划选不到它引用的产品集用例（要选就关联产品集本身）。

## data_dictionary（数据字典）

`db/models/data_dictionary.py`：`DataDictionary`（字典头）+ `DataDictionaryItem`（字典值），都是 `BaseModel`、workspace 级。item 上冗余 `workspace` 由 `save()` 从 dictionary 传播；`sort_order` 追加式 `max+10000`（同 Label），拖拽排序前端算邻居中点后 PATCH。

- **10 个系统字典**（`is_system=True`，key 不可改、不可删，可改 name/description）：产品 6 个 `product_stage / product_category / product_status / product_hardware_level / product_structure_level / product_software_level`，项目 4 个 `project_business_unit / project_status / project_type / project_code`（`project_code` 无预置值，`Project.code` 是字符串列、按 label 引用它；值由第三方集成从简道云同步，只增不删，见 `## integrations`）。用户也可自建字典（key 规则 `^[a-z][a-z0-9_]{0,63}$`，创建后不可改）。
- **预置策略三段**：规格与幂等 `ensure_system_dictionaries(workspace)` 在 `utils/data_dictionary.py`（列表 / 创建接口每次先跑，只补缺失字典、不补值、不覆盖用户改动；用户已自建**同名**字典时系统字典的 name 加 `（key）` 后缀照建，见 `system_dictionary_name`）；迁移 `0346`（产品 6 个）/ `0348`（项目 3 个，seed 放在该迁移**最前**，反向时最后跑）/ `0355`（`project_code`）的 RunPython 给存量工作区 seed（**迁移内有规格副本，改规格要两处同步**）；没有 signal。测试跑 `--nomigrations`，所以 `tests/factories.py::product_required_payload / project_required_payload` 自己调 ensure。
- **删除语义（最容易踩）**：`soft_delete_related_objects` 把 RESTRICT/PROTECT 当 CASCADE 软删引用方，所以字典与字典值**只硬删**（模型 `delete()` 强制 `soft=False`）。删除前用 `Product.all_objects`（6 个 FK）与 `Project.all_objects`（3 个 FK，含模板项目与软删行）查引用（`is_item_in_use / is_dictionary_in_use`），被引用 409 `DATA_DICTIONARY_ITEM_IN_USE`；系统字典 409 `DATA_DICTIONARY_SYSTEM_PROTECTED`；DB 的 RESTRICT 兜并发。**2026-09-03 起 `_is_referenced` 也查 `project_code` 的 label 引用**（`Project.objects` 按工作区过滤，只算活跃非模板项目），被项目使用的代号同样 409。
- 权限：读写都是「活跃工作区成员」（复用 `views/requirement/type.py::is_workspace_member`）。
- 路由 `workspaces/<slug>/data-dictionaries/[<pk>/[items/[<pk>/]]]`；字段级错误码 `DATA_DICTIONARY_KEY_INVALID / _KEY_ALREADY_EXISTS / _NAME_ALREADY_EXISTS / _ITEM_ALREADY_EXISTS`。另有两个设置页专用端点（2026-09-03）：`<pk>/usage/`（GET，`{entity: product|project|null, items[{item_id, count, blocking}]}`，`count` 只算活跃对象、`blocking` 与 `is_item_in_use` 同口径，逻辑在 `utils/data_dictionary.py::dictionary_item_usage`）与 `<dictionary_id>/items/bulk/`（POST `{labels: []}`，上限 1000，`classify_labels` 归一化后 `select_for_update` + `bulk_create_items` 只写不存在的，重名走 `skipped[{label, reason: existing|blank|too_long}]` 不报错，201 `{created, skipped, summary}`）。`normalize_labels / classify_labels / bulk_create_items / LABEL_MAX_LENGTH` 都在 `utils/data_dictionary.py`，简道云同步（`plane/integrations/project_code.py`）复用它们。2026-11-30 又加两个：`<pk>/export/`（GET，工作区成员可用，逐格走 `requirement_excel._put` 防公式注入 / 剥控制字符，导出 xlsx：序号 / 字典值 / 引用数（仅有引用方的字典）/ 添加时间，按手动顺序）与 `<dictionary_id>/items/bulk-delete/`（POST `{item_ids: []}`，不设上限；按 `dictionary_item_usage` 的 `blocking` 跳过仍被引用的值、其余一条语句批量硬删 `delete(soft=False)`，`sync_dictionary_fields` 只跑一次，200 `{deleted: [id], skipped: [{id, label, reason: in_use}]}`）。前端值表格可编辑时多一列勾选（`use-dictionary-item-selection.ts`，被引用的值不给勾），有勾选时工具栏右侧换成「已选择 N 个值 / 取消选择 / 删除」。
- **工作项选择字段的选项来源（2026-11-13，迁移 `0004`）**：`IssueFieldDefinition.dictionary` / `TypeExtraField.dictionary`（RESTRICT，可空；空 = 手动维护）。引用字典的字段，`options.choices` 冗余存一份字典值（顺序同字典），读侧照旧读 options；保存字段时以字典值为准（`apply_dictionary`，模型 `clean()` 与序列化器都走），接口字段名 `dictionary_id`。**工作项上存的是值的文字，不是字典值 id**。字典值增 / 删 / 改名 / 排序后必须调 `utils/dictionary_field.py::sync_dictionary_fields`（单条增删改在 view 里调，`bulk_create_items` 内部自带）：写回全部引用字段的选项，清掉默认值和联动规则里已不存在的值（条件取值清空的规则整条去掉），改名时连同 `TypeExtraFieldValue` 里已填的值一起改；删值不拦、不动工作项上的原值。被字段引用的字典不能删（409 `DATA_DICTIONARY_FIELD_BOUND`）；`job_role` 不能当选项来源。`<pk>/usage/` 多返回 `fields[{id, name, source: library|type, binding_count, issue_type_name, project_name}]`。
- **工作项富文本字段 + 类型描述模板（2026-11-30，迁移 `0022`）**：`IssueFieldDefinition` / `TypeExtraField` 的 `field_type` 多一种 `rich_text`，值和 `default_value` 都是 HTML。入库统一走 `utils/rich_text_field.py`：`clean_rich_text` 消毒 + 判空（编辑器的空壳 `<p></p>` 存 `None`，必填校验按它判空），`TypeExtraFieldValue.value` 存 HTML、`value_text` 存 `rich_text_to_plain` 抽出的纯文本（导出、活动日志用）；活动日志的 `extra_field` 记录里新旧值是纯文本，比较前两头都先消毒，免得没改过也记一次修改。富文本字段不支持筛选、不能当联动条件来源。`IssueType.description_template`（HTML，空串 = 未设）是类型的描述模板：**只在新建弹窗里**选中类型时填进描述，快速新建 / 导入 / 接口 / 复制都不套；复制类型和项目脱离方案都会带上它。字段默认值和描述模板的编辑框共用前端 `components/editor/rich-text/template-editor.tsx`（系统编辑器、禁用图片：模板内容会被原样抄进新对象，图片资源不跟着走）。需求那边 `rich_text` 字段类型和默认值链路早已存在，这次只补了配置入口。
- **颜色（2026-09-02）**：`DataDictionaryItem.color` 存预设色 key（`gray/red/orange/amber/green/teal/blue/indigo/purple/pink`，与 `packages/constants` 的 `DATA_DICTIONARY_COLOR_KEYS`、serializer 的同名常量一致）或 `#rrggbb` 小写，空串 = 未指定；非法值 400 `DATA_DICTIONARY_ITEM_COLOR_INVALID`。`DataDictionary.is_colored` 是字典级开关：关着时前端一律纯文本，开着时值渲染成「浅底 + 同色系深字」标签（未指定 = 灰）。`DataDictionaryItemLiteSerializer` 把 `color` 和 `dictionary.is_colored` 一起出给产品 / 项目的 `*_detail`，所以产品 / 项目 queryset 必须 `select_related("xxx__dictionary")`。前端统一走 `components/data-dictionaries/`（`resolveDictionaryItemColor` / `DictionaryValueTag` / `DictionaryColorDot`）；预设色的亮 / 暗值在 `apps/web/styles/globals.css` 的 `--dict-color-*`，自定义 hex 由 `.dict-color-custom` 按内联 h / s 派生；管理页色板在 `settings/data-dictionaries/dictionary-color-picker.tsx`（预设 + react-color `CustomPicker` 自定义取色）。
- 前端：`packages/types/src/data-dictionary.ts`（`EProductDictionaryKey`、usage / bulk 响应类型）、`core/services/data-dictionary.service.ts`（含 `getUsage / bulkCreateItems`）、`core/hooks/store/use-data-dictionaries.ts`（局部 state，含乐观排序与 `bulkCreateItems`；外部消费方 `project/form-fields/use-project-dictionaries.ts` 与 `products/extended-fields/` 只用 `isLoading + getDictionaryByKey`，签名只增不改）、`core/hooks/store/use-dictionary-usage.ts`。**管理页 2026-09-03 按效果图重写，2026-11-19 从工作区设置挪进模板中心**（路由页 `(projects)/templates/data-dictionaries/page.tsx`，旧 `/settings/data-dictionaries` 重定向过去；页头用 `TemplatePageHeader`，搜索字典 / 新建字典在页头）：`components/workspace/settings/data-dictionaries/` = `data-dictionaries-root`（两栏布局 + toast + 删除确认）、`dictionary-sidebar`（贴边目录栏，系统 / 自定义分组）、`dictionary-header`（名称 + 徽标 + 彩色开关 + 铅笔编辑弹窗 + 更多菜单删除；**不展示 key / 描述**）、`dictionary-items-toolbar`（搜索值 / 排序「手动顺序·名称·最近添加」/ 批量添加 / 添加值）、`dictionary-items-table`（div + CSS grid，`Sortable` 放不进 tbody；固定高内滚动 + sticky 表头；列：拖柄 · # · 值 · 引用 · 添加时间 · 悬停操作）、`dictionary-items-pagination`（手写，每页 50/100/200、跳页；antd 分页无暗色适配所以不用）、`dictionary-item-form`（编辑态 / 新增行共用，Enter 保存 Esc 取消，**blur 不提交**：色板是 Portal）、`dictionary-bulk-add-modal`、`use-dictionary-items-view.ts`（搜索 / 排序 / 分页全本地派生；**拖拽只在手动顺序且无搜索时**，当页拖完 `toFullOrder` splice 回整字典再交给 `reorderItem`，因为它的归一化兜底需要整表）。产品表单里的字典下拉在 `components/products/extended-fields/`（一次拉全部字典再分发给 6 个下拉）。

## integrations（第三方集成）

`apps/api/plane/integrations/`（纯 Python 包，无 models，不进 INSTALLED_APPS）：`base.py`（`IntegrationError` / `IntegrationSpec` / `run_integration` / 「上次同步」快照）、`jiandaoyun.py`（网关客户端）、`project_code.py`（简道云 `proj_no` → 字典 `project_code` 的同步 + `SPEC`）、`registry.py`（`INTEGRATIONS` 元组 + `describe_integration`）。**`__init__.py` 必须留空**：子模块 import 模型，包被导入时 apps 可能还没 ready。新增集成 = 新模块写一个 `IntegrationSpec`（`key / provider / direction pull|push / required_settings / run(workspace, actor) / target_dictionary_key / remote_info`）并追加到 `INTEGRATIONS`。

- **配置只走 env**（用户明确不要 InstanceConfiguration）：`settings/common.py` **与 `local_common.py` 两处**都有 `JIANDAOYUN_API_BASE_URL / JIANDAOYUN_API_TOKEN / JIANDAOYUN_APP_KEY / JIANDAOYUN_PROJECT_CODE_APP_ID / JIANDAOYUN_PROJECT_CODE_ENTRY_ID / JIANDAOYUN_TIMEOUT_SECONDS`；属性名 == env 名，`spec.missing_settings()` 直接回显给设置页。模板同步在 `apps/api/.env.example`、根 `.env.example`、`dev.env`、`apps/api/local.env`、两份 docker-compose 的 `x-public-env`（api / worker / beat 共用）。`load_dotenv` 不 override、runserver 不监听 `.env`，改完要重启。
- **简道云客户端**：`POST {base}/v5/app/entry/data/list`，`data_id` 游标分页；终止条件是「一页 < 100 条（官方上限）」而不是 `< PAGE_LIMIT(10000)`（网关若把 limit 钳到 100 会静默丢数据），另有游标不前进 / `MAX_PAGES=50` / 90s 总预算三道保护。`timeout=(5, JIANDAOYUN_TIMEOUT_SECONDS)`。上游 401/403 翻译成 `INTEGRATION_REMOTE_UNAUTHORIZED`（不透传 401，前端会当会话过期）。
- **同步语义（用户决定）**：只新增缺失 label，不删除、不改名；`normalize_labels` 做 strip / 去 NUL / 去空 / >255 跳过 / 按出现顺序去重，**不做大小写归一**（与字典唯一约束、`validate_label` 口径一致）。写入在 `transaction.atomic()` 内先 `ensure_system_dictionaries` 再 `select_for_update()` 锁字典头（并发串行化，`created` 才精确），`bulk_create(ignore_conflicts=True)` 且显式给 `workspace / sort_order / created_by_id`（绕过 `save()`）。HTTP 全在事务外。若工作区自建了 `key=project_code` 的字典，按 key 写进那本。汇总 `{remote_total, unique, created, existing, skipped_blank, skipped_too_long, local_only, pages}`。
- **快照不建表**（用户决定）：Redis cache `external_integration:last_sync:{workspace_id}:{key}`，`timeout=None`；`{status, finished_at, duration_ms, triggered_by{id,display_name}|null(定时), summary|null, error{code,detail}|null}`。未配置时抛 `INTEGRATION_NOT_CONFIGURED` 不写快照。
- 接口 `workspaces/<slug>/external-integrations/`（GET，`WORKSPACE_SETTINGS_VIEW`）与 `.../<key>/sync/`（POST，`WORKSPACE_SETTINGS_EDIT`，同步阻塞执行）。view 自己 catch `IntegrationError`（`BaseAPIView.handle_exception` 会把 requests 异常变成裸 500）：`ERROR_HTTP_STATUS` 映射 400 / 409 / 502 / 500，错误体 `{error, detail, missing_settings, integration}`（带回更新后的集成，前端就地刷新卡片）。Redis 防重入锁 `external_integration:lock:{ws}:{key}` 120s → 409 `INTEGRATION_SYNC_IN_PROGRESS`。
- 定时：`bgtasks/external_integration_sync_task.py::sync_external_integrations`（所有活跃工作区 × pull 型集成，逐个 `run_integration(spec, workspace)`，单个失败不中断），`CELERY_IMPORTS`（common 与 local_common 两处）+ `celery.py` beat `sync-external-integrations-daily`（UTC 21:00 = 北京 05:00）。
- 前端：`packages/types/src/external-integration.ts`、`core/services/external-integration.service.ts`、`core/hooks/store/use-external-integrations.ts`（局部 state；sync 失败体里的 `integration` 也就地替换）、页面 `settings/(workspace)/integrations/`（改写自上游遗留孤儿页，路由在 `app/routes/core.ts` 手动登记）、`components/workspace/settings/integrations/`。导航：`WORKSPACE_SETTINGS.integrations`（`permissionKeys: [workspace.settings.view]`）挂在已有的 `DEVELOPER` 分类下（与 webhooks 并列）；tab key 加进 `TWorkspaceSettingsTabs` 与 `sidebar/item-icon.tsx`（`Record<TWorkspaceSettingsTabs, …>` 漏了会 TS 报错）。已知集成的名称 / 描述走 i18n `workspace_settings.settings.integrations.catalog.<key>`，未知 key 回落后端文案。
- `JIANDAOYUN_API_BASE_URL` 填域名地址 `http://gw-api.kaifametering.com:8045/gw/API-JDY/240619036`（2026-09-03 早先服务器网段到 8045 被防火墙丢包、临时改过内网 IP，现已放行）；内网地址 `http://10.32.232.60:8045/gw/API-JDY/240619036` 仍可直连、不依赖 Host 头，可作为域名不通时的备用。网关接受 `limit: 10000`（2026-09-03 实测 1053 条一页返回，第二页空）。离线验证 monkeypatch `plane.integrations.jiandaoyun.requests.post`。上游遗留的 `core/services/integrations/`、`core/components/integration/`、后端 `Integration` 模型与本模块无关，未动。

## release（发布）

`db/models/release.py`（344 行，全部 `ProjectBaseModel`）。

- **project 级**。整套是原生 `Cycle` 的克隆放大版：`ReleaseIssue` / `ReleaseMember` / `ReleaseLink` / `ReleaseUserProperties` / `ReleaseActivity` 一一对应 Cycle 的同名结构。本质是 project 下与 Cycle、Module 平级的第三种聚合容器。
- 特有：`test_handoff_date`（提测日）、`ReleaseOverdueRecord`（延期留痕，带 phase / trigger 枚举 + `snapshot_owner`）。
- `ReleaseComment` 支持 parent 自引用做楼中楼；`ReleaseActivity` 结构对齐 IssueActivity，系统触发时 actor 可空。
- 前端 release 域**走 MobX root store**（`core/store/release*.store.ts`）。

## qa（测试）

`db/models/qa.py`（668 行，16 个 model，全部 `BaseModel` 而非 `ProjectBaseModel`）。

**作用域是混合的，这是最容易搞错的点（2026-11 用例归产品）：**
- 用例库 / 用例 / 用例评审归**产品**：`TestCaseRepository.product`、`CaseReview.product`、`CaseReviewModule.product`（迁移 `0434`；三表的 `project` 列只为存量迁移保留、代码不读，迁完后删）。CRUD 走 `workspaces/<slug>/products/<product_id>/test/{case,review}/`，其余用例侧接口仍是 workspace 级 `workspaces/<slug>/test/...`，参数从 `project_id` 换成 `product_id`。模板库 `is_template=True` 且 `product` 为空。权限暂不细分（只要工作区成员，`views/qa/product_scope.py::allow_product_scope`），等权限重构。
- 计划 / 报告留在**项目**：`workspaces/<slug>/projects/<pid>/test/{plane,report}/`。项目能用的用例 = **项目已关联产品（`ProductProject`）下的用例库**，口径只在 `plane/utils/qa.py::project_case_repository_ids` —— 计划加用例、按迭代/模块/发布导入、工作项关联用例、工时挂用例、项目概览/分析统计都走它。
- 新用例编号 `{产品开发编号}-TC-{n}`（产品内流水）；存量编号不动。删产品时若其用例在任何计划里 → 409 `PRODUCT_HAS_PLAN_CASES`。
- 存量迁移：`python manage.py move_cases_to_product --export 清单.csv` → 填「目标产品开发编号」→ `--apply 清单.csv [--commit]`（一个项目整体迁到一个产品，顺带补 ProductProject）。
- 前端：产品页「测试」tab（`products/[productId]/testhub/`，用例 / 用例评审）；项目「测试」四个页签：测试用例 / 用例评审 / 测试计划 / 测试报告。前两个只是**入口**，数据仍归产品（2026-11-12）：路径把产品 id 带进项目路由 `projects/<pid>/testhub/products/<productId>/{cases,reviews,…}`，页面与弹窗照常从路由取 `productId`，与产品入口共用同一套页面；没带产品的 `testhub/cases`、`testhub/reviews` 是入口页，挑「上次看的 / 第一个」关联产品再跳。跳转根路径统一用 `route-helpers.ts::tmCaseBasePath` / `use-case-base-path.ts`，不要再写死 `/products/<id>/testhub`。共用页签栏与外壳在 `core/components/qa/shared/testhub/`。

结构分四块：
- 用例：`TestCaseRepository`（根容器）→ `CaseModule`（目录树）/ `CaseLabel` → `TestCase` → `TestCaseVersion` / `TestCaseComment` / `TestCaseActivity`
- 计划执行：`PlanModule` → `TestPlan` →（through `PlanCase`）→ `PlanCaseRecord`（单次执行记录）
- 计划复核：`PlanCaseReviewRecord`，复核对象是**执行结果**（同时挂 `plan_case` 与该次执行的 `plan_case_record`）。计划上配 `reviewers` + 通过规则 `review_approval_type`（只有 `all` / `n_of_m`，**没有 any**，见 `ReviewApprovalType`），折算结果落在 `PlanCase.review_status`（未复核/复核中/通过/不通过）。重新执行会作废旧票（`invalidated_at`）并重置状态。判定逻辑在 `plane/utils/qa.py::compute_plan_case_review_status`。**界面统一叫「复核」**，代码标识符仍是 `review_*`
- 用例评审：`CaseReviewModule` → `CaseReview` →（through `CaseReviewThrough`）→ `CaseReviewRecord`。与上面的计划复核是**两套独立功能**（URL `/test/review/` vs `/test/plan/review/`），不要混用
- 报告：`TestReport`，M2M plans，**统计实时算不落库**

`TestPlan` 是挂钩原生概念最密集的地方：一对一 FK `cycle`，M2M `modules`（原生 Module）、M2M `releases`。`TestCase.issues` 和 `PlanCase.issue` 双向连到 Issue。

## timesheet（工时）

`db/models/timesheet.py`（367 行）。`TimesheetCategory`（字典表，7 个预置 key）+ `TimeSheet`。

挂靠规则全写在 `clean()` 里，改之前先读：
- `issue` 与 `test_case` **至多填一个**（有 CheckConstraint 兜底），具体哪个必填由 `category.key` 决定。
- `project` 由 issue / test_case 自动回填。
- 同一成员同一天**时间段不可重叠**；只允许填报本月和上月。
- ⚠️ `ISSUE_TYPE_NAME_TO_CATEGORY_KEY` 按 `IssueType.name` 的**中文名**（史诗/特性/用户故事/任务/缺陷）路由到子类别。这是硬编码的中文字符串耦合 —— **重命名 issue type 会让工时归类静默回落到通用 ISSUE**。

## project_stage（项目阶段，原 milestone）

`db/models/project_stage.py`（PMS-101，2026-09-24 第一期，迁移 `0395`–`0397`）。project 级，一个项目自己的一份阶段列表。**原 `Milestone` 模型、表、7 个 `milestone.*` 权限 key 已整体删除**，存量数据没有迁移。「里程碑」降级为阶段上的 `is_milestone` 标记（照禅道）。

- 字段：`stage_type`（FK `StageType`，RESTRICT）、`name`、`description`、`is_milestone`、`parent`（自引用 RESTRICT，**创建后不可改**）、`workload_ratio`（Decimal 5,2）、`owner`、`start_date / end_date`、`duration_days`（周期，天）、`actual_start / actual_end`、`status`（`not_started / in_progress / paused / completed`，英文 snake 值）、`sort_order`、`source_stage`（FK `DevModeStage` SET_NULL，记来处）。
- **从研发模式带出**：项目创建时（app 与外部 API 两条路径）`utils/project_stage.py::copy_stages_from_dev_mode` 拷一份模式阶段，`0395` 给存量项目回填。**只在创建时带一次**：阶段页手动补带的入口（`stages/sync-from-dev-mode/`）2026-09-28 已下线，模式后来新增的阶段要在项目里手工新建。拷贝语义：模式里改名 / 调顺序 / 加阶段**不传播**到项目。
- **占比只算叶子**：有子的阶段不能填占比（400 `PROJECT_STAGE_RATIO_ON_PARENT`），它的占比 = 子之和（`computed_workload_ratio`，算出来不存）；全项目叶子累计 ≤ 100；父第一次挂子时父的占比下移给这个子。
- **子阶段日期必须落在父范围内**，两边都校验（`PROJECT_STAGE_DATE_OUT_OF_PARENT` / `PROJECT_STAGE_CHILD_OUT_OF_RANGE`）。
- **周期与起止互相推导**（2026-09-28，迁移 `0405`）：周期按**自然日、首尾都算**，`end_date = start_date + (duration_days − 1)`，开始 = 结束是 1 天，上限 9999。规则只在 `utils/project_stage.py::resolve_schedule` 一处，在父子范围校验之前跑：结束和周期谁给了就由谁推另一个，两个都给必须对得上（`PROJECT_STAGE_DURATION_MISMATCH`），给 null 则两个一起清；**只改开始时周期不变、结束顺延**；清空一个本来就空的字段视为没动。**计划开始新建必填、请求里带了就不能为空**（`PROJECT_STAGE_START_DATE_REQUIRED`），有结束或周期必须有开始；但请求没碰排期字段就不校验，行内改状态、批量改负责人对没填开始的存量 / 带出阶段照常可用。从模式带出时把 `DevModeStage.standard_days`（1 ~ 9999）拷成周期，起止留空，合法中间态是「无开始、无结束、周期 = N」；已带出的存量阶段不回填。前端表单的即时联动在 `core/components/project-stages/project-stage-schedule.ts`，规则与后端一致。
- **规划**（2026-10-30）：项目子菜单「规划」（`/projects/:projectId/plan`，紧跟「阶段」，权限同阶段），阶段 › 迭代 › 工作项一棵树 + 时间轴，组件在 `core/components/project-stages/plan/`（入口 `ProjectPlan`）。迭代 / 工作项走只读接口 `stages/plan/`（`utils/project_stage_plan.py`，迭代起止按项目时区折成日期）。显示归属：迭代按自己的阶段挂；工作项在迭代里就跟迭代显示、否则按自己的阶段进「不在迭代中」；都没挂的进末尾「未关联阶段」；显示位置与工作项自己的阶段不一致时行内带「阶段 X」标签——只是显示，不改数据。三类条都能拖（整条 / 两端 / 未排期行拖出一条；窄过 24px 没拉手只能挪），拖动逻辑在 `use-plan-bar-drag.ts`：阶段提交时开始、结束一起带，避开「只改开始结束顺延」，父子范围前端先判，超出标红、松手弹回；迭代走迭代 store（`sprints.edit`；整条挪时测试移交日期跟着挪，拉两端不能把它甩出范围）、工作项直接打工作项接口（项目成员），成功后只改本地一条；工作项负责人多选先改本地、同一条排队发、失败退回。时间轴两头无限延伸（`extendPlanRange`，离边 400px 就接整月、往前接的宽度补回 scrollLeft），按住**右键**在时间轴上拖动平移（`use-plan-pan.ts`，左键在未排期行上是拖出排期，两者不能共用）；条上右键出「清除排期」（`plan-bar-menu.tsx`：阶段只清结束，开始日期系统不允许清空；工作项清两头；迭代不提供）。负责人列点头像出成员下拉直接换人（`plan-owner-cell.tsx`，复用 `MemberDropdown` 自定义按钮）：阶段可清空、迭代只有当前负责人能换（后端规则）、工作项多选（接口返回 `assignee_ids` 全量）；工作流不允许的负责人后端会 403，前端只弹提示。
- **状态下拉直接改**，无 action 端点。副作用（`apply_status`）：→ 进行中补实际开始；→ 已完成补实际开始 / 完成；→ 未开始清两个实际日期；已完成 → 进行中 / 已暂停清实际完成；同一次 PATCH 显式传了 `actual_*` 以显式值为准。「已延期」`is_delayed` 是派生字段不落库。
- 带 `source_stage` 的阶段不能改 `stage_type`（第二期评审换挂靠它对应）。
- **只硬删**（理由同 `DevModeStage`）；有子不能删（409 `PROJECT_STAGE_HAS_CHILDREN`）。`parent` 用 RESTRICT 不用 PROTECT：项目硬删任务级联收阶段时 PROTECT 会炸。
- 批量改属性 `stages/bulk-update/`（负责人 / 计划日期，逐条保存点部分成功，父先子后）。计划开始不可清空；不含周期字段，周期随开始 / 结束按上面的规则连带变化。
- 权限 `project.stage.view / manage`（`0396` 把原 `milestone.view` → view、`milestone.create|edit` → manage 折算到角色上）。**`PermissionKey` 枚举与迁移必须同提交删旧 key**：`permission_bootstrap.ensure_static_permissions` 是 additive 的，post_migrate 会按枚举把删掉的行补回来。
- **第二期（2026-09-24）已换挂**：`StageReview.stage`、`ReviewTailoringItem.stage / origin_stage` 指向本表（迁移 `0398`–`0400`，按 `source_stage` → 同类型同名 → 自动补建三级映射，快照里的 id 一并改写，不支持反向）。被活跃评审 / 格子引用的阶段不能删（409 `PROJECT_STAGE_IN_USE`）、不能改类型（400 `PROJECT_STAGE_TYPE_IN_USE`），`utils/project_stage.py::stage_in_use` 只算活跃行。**阶段顺序对外一律是树先序 rank**（`tree_order`）：`sort_order` 是项目全局单调，跨层不可比，评审线的 `sort_order / stage_sort_order` 字段吐的都是 rank，另带 `parent_id / depth`。
- **迭代 / 工作项挂阶段**（2026-10-29，迁移 `0432`）：`Issue.stage`、`Cycle.stage` 都是 SET_NULL 单选外键，规则只有一条「阶段必须属于同一项目」（`utils/issue_stage.py::validate_stage_in_project`，工作项与迭代序列化器共用，错误码 `STAGE_NOT_IN_PROJECT`）；两边互不派生。工作项这条线照 `product` 接法全套（随行 `stage_name`、分组 `stage_id`、筛选 `stage_id` / 富筛选 `stage`、活动 field `stage`、批量、Excel 导出）；迭代只在序列化 / 四处 values / 迭代活动日志加了字段，列表按阶段筛选是前端本地过滤。前端阶段候选统一读 `core/store/project-stage.store.ts`（`project-wrapper` 预热，阶段页增删改后同步），下拉在 `components/dropdowns/project-stage/`。
- **阶段详情页**（2026-11-18）：`/projects/:projectId/stages/:stageId`，阶段页的名称和「工作项」计数点进去，列的是挂在该阶段（**含子阶段**）上的工作项，只算工作项自己的 `stage`、不算所在迭代挂的阶段。做法同缺陷页：复用项目工作项 store 与全部布局，`scope=stage`（前端 `core/store/issue/project/scope.ts` 与后端 `views/issue/base.py` 的 `PROJECT_ISSUE_PAGE_SCOPE_PERMISSION_KEYS` 两处登记，权限看工作项查看），页面把 `stage_id__in = 子树 id` 并进筛选表达式（后端筛选只精确匹配，子树由前端给），本页筛选与显示设置不回写后端。组件在 `core/components/project-stages/detail/`（root 自己渲染页头 + 右侧信息栏）。页面上的工作项数、进度与状态分布来自阶段列表接口的 `issue_state_counts`（直接挂在该阶段上的工作项按状态组计数，口径 `Issue.issue_objects`，即列表口径），父阶段由前端按子树求和；`issue_count` 是全部引用（含已归档 / 草稿），只给删除确认框用（删除会把它们的阶段都置空）；单条写入成功后由 `ProjectIssues.fetchParentStats` 重取阶段统计（`refetchStages` 保证排在落库之后），阶段改到本阶段之外的工作项由页面从列表里拿掉；完成进度 = 已完成 ÷（总数 − 已取消）。在本页新建工作项（弹窗 / 快速新建）默认带上路由里的阶段；「添加已有工作项」复用添加工作项弹窗的 `kind="stage"`（`search-issues` 的 `stage / stage_id / include_other_stages`，默认只列没挂阶段的，本阶段子树里的始终不出现），提交走 `batch-update` 改 `stage_id`，阶段是单选所以已挂别处的是移动。
- 前端：`packages/types/src/project-stage.ts`、`core/services/project-stage.service.ts`、`core/hooks/store/use-project-stages.ts`（局部 state）、`core/components/project-stages/`、路由 `projects/(detail)/[projectId]/stages/`；tab key `stages`（旧 `milestones` 键在 `tab-navigation-utils.ts` 里仍映射到同一 URL）。

## stage_review（阶段评审 / 评审裁剪）

`db/models/stage_review.py` 一个文件装三层，**改动前先读文件顶部的模块 docstring**。命名一律带 `StageReview` 前缀 —— 本仓库「评审」已经有需求变更评审和 QA 用例评审两个既有含义。

### 三层关系

1. **模板 `StageReviewTemplate`** —— 工作区级标准流程，树最多两层：评审恒在顶层，评审活动挂在同族评审下**或直接挂在阶段下**（O-SV1 / O-C / O-T1 三个阶段没有汇总评审）。没有「模板头」表，*阶段 + 这棵树* 就是模板。
2. **裁剪 `ReviewTailoring` + 两个轴 + `ReviewTailoringItem`** —— 项目级二维矩阵。**两个轴都是人挑出来的**：横轴 `ReviewTailoringProduct`（候选来自 `ProductProject`）、纵轴 `ReviewTailoringTemplate`（只存顶层评审，它的评审活动跟着整块进来）。`ReviewTailoringItem` 是两者的交叉积。勾上 = 要做，不勾 = 裁剪掉且**必须填 `reason`**（提交签批时校验）。
3. **评审实例 `StageReview`** —— 裁剪签批生效时按勾选生成，绑定项目 + 产品。评审活动同样落这张表（`kind ∈ ACTIVITY_KINDS` + `parent`），不是独立表。

**阶段有两层，都不是 `product_stage` 字典**：模板节点的 `stage` 指向工作区级的**阶段类型** `StageType`；格子（`ReviewTailoringItem.stage`）和评审实例（`StageReview.stage`）指向**项目阶段** `ProjectStage`（PMS-101 第二期，迁移 `0398`–`0400`；之前是模式阶段 `DevModeStage`）。**父阶段、子阶段都能挂评审**，父子各自成行、各自生成实例；父子实例不跨阶段认父（汇总评审在父、活动在子时活动不挂父下的评审）。产品的阶段字段继续用 `product_stage` 字典，互不相关。详见 `## project_stage` 与 `## dev_mode`。

`kind` 四值编码了**两件事**（层级 × 是否 O 阶段），所以判定层级走 `ROOT_KINDS` / `ACTIVITY_KINDS`、判定 O 阶段走 `O_STAGE_KINDS`，别在业务代码里写 `kind == "review"`。

### 裁剪的状态机（2026-09-10）

`draft → pending → approved → revising → pending → …`，**没有终态**：驳回与撤回都回到可编辑态，从未生效过回 `draft`、生效过回 `revising`（判据是 `approved_at` 是否为空，`_editable_status()`）。`revision` 是**生效次数**（0 = 从未生效），不是版本号；`round` 是签批轮次，每提交一次 +1 并新建一批 `ReviewTailoringApproval` 行，历史轮次留着当审计线索。

**修订是原地改**，不复制新表 —— 生效那一刻把每个格子的 `{selected, reason, stage_review_id}` 写进 `effective_snapshot`，「取消修订」按它回滚，快照之外的格子（修订期 `sync_items` 补进来的）硬删。格子的键是（产品 × 模式阶段 × 模板节点），快照里同样带 `stage_id`；批次 4 之前的旧快照没有 `stage_id`，读取时按模板节点的阶段名在项目模式里补。

**同一项目允许多张表**，同一格子被两张表勾中就生成两条评审（产品决策）。所以 `sr_unique_project_product_template_active` 与两条 `rt_unique_*` 已在迁移 `0364` 删除，生成时的去重只看「本格子 `stage_review` 指针是否为空」。

**表不绑定阶段、两个轴都自己挑（2026-09-11，迁移 `0369` + `0370`）**：`ReviewTailoring.stage` 已删列，一张表跨全部阶段；建表只填标题，建出来是一张**零行零列的空表**（`create_tailoring` 不铺任何格子）。

为什么纵轴不自动铺满全部模板：那样一来**凡是没勾的格子都得写裁剪原因**，而很多评审跟这个项目本来就没关系，逼着为它们编理由只是噪音。所以纵轴改成挑 —— 没加进来的评审不占行，也就不必解释。「这个评审要做但其中某个活动不做」仍然由矩阵里取消勾选 + 写原因表达。

- 加减轴：`add_products` / `remove_product` / `add_reviews` / `remove_review`（`utils/review_tailoring.py`），对应 `POST|DELETE .../products/` 与 `.../reviews/`。纵轴**只收顶层节点**（`parent_id is None`），展开成「它自己 + 当前启用的子活动」放在读的时候做（`axis_templates()`），这样模板库后来加的新活动才进得来。
- 移除的分寸：行 / 列下只要有格子生成过评审实例就拦（`REVIEW_TAILORING_AXIS_IN_USE`）—— 那条评审是既成事实，要下线请走修订取消勾选。没生成过的一律硬删，留着软删行会让唯一约束挡住下次重新加回来。
- 详情接口另给一段 `rows`（纵轴展开后的节点），**不从格子反推** —— 只加了一个轴的表一个格子都没有，反推会画出一张空表。
- 纵轴展开成行时按项目阶段做：行集合 = 项目的全部阶段（父子皆有，树先序）× 该阶段可选的、且在纵轴里的节点（`sync_items`）。「可选」= 有 `source_stage` 的按模式阶段的勾选（硬边界），自建阶段按 `stage_type` 取全部活跃节点（`utils/project_stage.py::selectable_template_ids_by_stage`）。同一节点在父子 / 同类型阶段下各出一行、各自生成实例。**已生效表发起修订时，项目新加的阶段补出来的格子默认不勾、原因自动填「阶段新增，默认未纳入」**（`NEW_STAGE_DEFAULT_REASON`），免得随手加个子阶段签批就成批生成评审。
- 生成评审实例时阶段取自 `item.stage_id`（项目阶段）；父子实例必须在同一项目阶段。
- **跨阶段移动（批次 5）**：只有评审活动能挪到本项目的任一阶段（父子皆可，不限类型，错误码 `REVIEW_TAILORING_STAGE_NOT_IN_PROJECT`），挪后 `parent` 置空、`origin_stage` 记来处；草稿态直接改格子的 `stage_id`，已生效走修订签批（`_apply_effective` 的「移动」分支改实例的 `stage` 而不删建，终态实例跳过、部分成功），无模板的手工评审在详情抽屉直接改。
- 连带看：`ReviewTailoringItem` 已经没有 `clean()`，裁剪通知的摘要只剩标题，列表的 `product_count` / `review_count` 从轴表 annotate 而不是数格子。
- 四个进度数（本轮签批人数 / 已通过、已生成评审格数、修订中改动格数）：列表由 `attach_list_progress()` 在 `list()` 里分组查完挂到对象上；详情由 `attach_detail_progress()` 拿 `_detail_response` 已经查好的格子与本轮签批直接数，不再发查询（2026-09-11）。详情页头部「本次改了 N 格未提交」读 `pending_change_count`；「生效后 +N −M」与提交弹窗的摘要则由前端按本地格子算（含未保存的改动），口径同 `_apply_effective`。

### 评审实例的执行台（2026-09-11）

评审实例自己的那一屏在 `projects/(detail)/[projectId]/stage-reviews/`，布局照工作项（2026-09-14 改版）：**左侧分组栏**（`stage-reviews/group-sidebar/`，照 `issue-layouts/list/group-sidebar.tsx`：「分组方式 : 维度」+ 可收起 + 点组右侧只看这一组；维度由「显示 → 分组方式」决定：研发阶段（默认，每行带阶段四色完成度）/ 产品 / 状态 / 负责人 / 审核者 / 结论 / 类型 / 无，「无」不出分组栏）+ 右侧选中组的摘要（状态图例 = 筛选行里的「状态」条件，数字按这一组未筛选的评审算）+ 属性列表格（按研发阶段 / 产品分组或不分组时评审活动缩进挂在所属评审下，按其它维度分组时铺平带「所属评审 ›」；子活动标题去掉「所属评审-」前缀）+ 右侧详情抽屉。项目的评审一次取全，分组与筛选都在前端做；阶段汇总接口只给「研发阶段」分组提供阶段名、顺序与完成度。筛选行复用 `components/rich-filters/`，本地匹配（`stage-reviews/filters/`，负责人 / 审核者的「我」「未指定」是占位值）；显示是显示属性 / 分组方式 / 排序方式 / 显示评审活动 / 显示空组，按「项目 + 人」存 localStorage（`stage-reviews/display/`）。

- **状态只能一步步推进**：`未评审 → 评审中 → 审核中 → 已评审`，接口只有 `advance/`（往前一步）与 `rollback/`（退回一步），**没有「改成某个状态」的写入口**，前端也就没有状态下拉。状态机在 `utils/stage_review.py`。
- **已评审是终态（2026-09-14）**：`rollback/`、`PATCH`、附件上传 / 标记 / 删除一律 409 `STAGE_REVIEW_LOCKED`（`assert_not_locked`）；评论仍开放。点错了的纠错出口是**裁剪表**：修订里取消勾选已评审的格子 → 签批生效时 `_delete_stage_reviews` 连同轨迹 / 评论 / 附件删掉 → 重新勾选生成新的。裁剪表因此不再拦已评审（`REVIEW_TAILORING_REVIEW_COMPLETED` 已删），改为格子红色警示 + 提交弹窗提示删除条数。手工评审（无模板）已评审后仍可直接删除。
- **结论在「提交审核」那一刻定稿**：`result` 只由 `advance`（评审中 → 审核中）写入。落点只有不通过是特例（留在评审中整改），**通过 / 免审 / 条件通过一律进审核中** —— 免审免的是评审本身，不是审核。**结论说明（`conditional_reason`）除「通过」外都必填**，O 阶段两种 kind 必须同时给生产方式与出货评估。`PATCH` 的序列化器**刻意不含 status / result**。
- **退回必须写理由（2026-09-16）**：`rollback/` 的 `reason` 必填（空则 400 `STAGE_REVIEW_ROLLBACK_REASON_REQUIRED`），两种退回（审核中 → 评审中、评审中 → 未评审）一视同仁。理由是**事件属性**，落在那条轨迹的 `extra.rollback_reason` 里**单独一项**，不进评审字段，也不与结论说明（`conditional_reason`）共用 —— 前者说「结论为什么是它」，后者说「为什么退回重来」。前端在活动流里单独起一行显示，图标用回退箭头。
- **审核通过可带审核意见（2026-09-16，选填）**：`advance/` 在审核中那一跳接受 `approval_comment`，同样是事件属性，落在那条 status 轨迹的 `extra.approval_comment` 里，不进评审字段；前端活动流里挂成绿色引用块「审核意见」，留空则不显示。
- **负责人 / 审核者都是名单（2026-09-28 改多选）**：模型上是两个多对多 `leaders` / `auditors`（中间表 `stage_review_leaders` / `stage_review_auditors`，迁移 `0406` / `0407`），接口读写统一用 `leader_ids` / `leader_details` / `auditor_ids` / `auditor_details`，写入是**整份替换**（空数组 = 清空）。生成时是空的，候选人由 `candidates/?role=leader|auditor` 三级回退：产品下担任 `leader_role` / `auditor_role` 的成员 → 工作区里担任这个角色的人 → 全部项目成员，`source` 说明是哪一档。轨迹**逐人一条**：只有新值 = 添加了这个人，只有旧值 = 移除了这个人。
- **每一步由这一步的主人推进和退回，不允许代推**（2026-09-16 用户拍板；2026-09-28 起主人是名单，**名单里任意一人操作即可**，名单之外的人仍不能代推）：未评审 / 评审中归负责人（开始评审、提交审核、退回到未评审），审核中归审核者（审核通过、退回到评审中）；提交审核前还必须已指定至少一位审核者。`project.stage_review.manage` 只是前提。后端 `utils/stage_review.py::_assert_step_owner`，错误码 `STAGE_REVIEW_LEADER_REQUIRED` / `STAGE_REVIEW_AUDITOR_REQUIRED`（400）与 `STAGE_REVIEW_NOT_LEADER` / `STAGE_REVIEW_NOT_AUDITOR`（403）；前端 `stage-reviews/detail/stage-review-action-guard.ts` 置灰按钮并说明原因。
- **前端不再提供手工新建 / 删除**（2026-09-14 用户拍板：评审只由裁剪表生成）。后端 `create` / `destroy` 端点与 `is_manual`（`template` 为空）暂时保留未动，库里若有旧的手工评审仍会正常列出。
- 轨迹是新表 `StageReviewActivity`，**同步写**，口径同 `ReviewTailoringActivity`；`_delete_stage_reviews` 也要跟着删它。
- **标准编号 `standard_code`（2026-10-09，迁移 `0409` / `0410`）**：模板节点必填，**工作区内唯一**（`srt_unique_workspace_code_active`；需求原话是「同一研发模型内唯一」，模板库工作区级共享、混合模式默认全勾，用户拍板按工作区做）。预置节点按 `{阶段类型编码}-{两位序号}`、阶段内树序编号（根评审 01、活动顺延；无根阶段活动从 01 起），种子 `iter_template_rows()` 与 0409 回填同一口径，`_create_templates` 必须传它，否则新工作区撞约束、整批预置被吞。生成评审时**快照**到 `StageReview.standard_code`（同三个角色字段，只读，手工评审为空）；裁剪表的行 / 格子 / 候选读的是模板当前值。重排、换父不重新编号。错误码 `STAGE_REVIEW_TEMPLATE_CODE_REQUIRED` / `_ALREADY_EXISTS` 放在 `standard_code` 字段消息里。
- 权限 `project.stage_review.view/manage`（迁移 `0368`），推进状态不另给 key。

### 必须记住的三个陷阱

- **软删级联是异步 Celery 任务**（`db/mixins.py:72` 的 `soft_delete_related_objects.delay`），投递发生在事务提交之前、没有 worker 就永远不跑。所以 `_apply_effective` 删评审**不调 `instance.delete()`**，而是 queryset 级删除 + 手动置空 `ReviewTailoringItem.stage_review` + 手动删评论与附件（见 `_delete_stage_reviews`）。**新写「删一批带反向引用的行」时照此办理。**
- 同一个任务把 **PROTECT 当 CASCADE** 处理，所以模板的 `destroy` 不能靠 `ReviewTailoringItem.template` 的 PROTECT 兜底 —— `views/stage_review/template.py` 自己查引用后返 409 `STAGE_REVIEW_TEMPLATE_IN_USE`，引导改停用。
- `bulk_create` 绕过 `save()`：建格子要显式给 `title` 快照与 `created_by`，建评审要显式给 `workspace/project/product/stage/sort_order`（`save()` 里那段从 parent 抄的传播不会跑）。父子分两批、先根后子。

### 权限

模板库是工作区级 `workspace.review_template.view/manage`（迁移 `0363`）；裁剪是项目级 `project.review_tailoring.view/manage`（迁移 `0365`，授予来源 key 分别是 `project.requirement_link.view` 与 `project.product_link.manage`）。**签批没有单独的 key** —— 能不能签批由「是不是本轮签批人」判定，`act` 端点只要 view。

### 文件落点

| 层 | 路径 |
|---|---|
| Model | `db/models/stage_review.py`（模板 / 裁剪 / 评审 / 签批 / 活动 / 评论 共 8 个 model） |
| 领域编排 | `utils/stage_review.py`（评审实例状态机 + 负责人解析）、`utils/review_tailoring.py`（裁剪状态机 + 生效编排）、`utils/review_tailoring_notification.py`、`utils/stage_review_template.py`（模板 bootstrap） |
| Views | `app/views/stage_review/template.py`（工作区级）/ `tailoring.py`（项目级，含评论与活动端点）/ `review.py`（评审实例：CRUD + advance/rollback + candidates + 评论 / 活动 / 附件） |
| Serializers | `app/serializers/stage_review_template.py` / `review_tailoring.py` / `stage_review.py` |
| URLs | `app/urls/stage_review.py`（模板 / 裁剪 / 评审实例三套路由都在这个文件里） |
| 预置数据 | `db/seed_data/stage_review_templates.py`（10 阶段 / 7 根评审 / 59 活动，零 import 的纯常量模块，迁移与运行时共用） |
| 迁移 | `0360`（建表）`0361`（放宽 kind-parent）`0362`（预置模板）`0363`（模板库权限）`0364`（裁剪状态机改造）`0365`（裁剪权限）`0367`（评审活动表）`0368`（评审实例权限）`0382`–`0384`（模板挂到阶段类型）`0388`–`0390`（格子与实例挂到模式阶段）`0391`（格子 `origin_stage`）`0398`–`0400`（格子与实例换挂项目阶段）`0409`–`0410`（标准编号 + 回填 + 工作区唯一） |
| 前端类型 | `packages/types/src/stage-review-template.ts`、`review-tailoring.ts`、`stage-review.ts` |
| 前端 service | `core/services/stage-review-template.service.ts`、`review-tailoring.service.ts`、`stage-review.service.ts` |
| 前端 hook | `core/hooks/store/use-stage-review-templates.ts`、`use-review-tailorings.ts`、`use-review-tailoring-detail.ts`、`use-review-tailoring-feed.ts`、`use-stage-reviews.ts`、`use-stage-review-detail.ts`（**都走局部 state，不进 MobX root store**） |
| 前端组件 | `core/components/template-management/reviews/`（模板库）、`core/components/review-tailorings/`（裁剪）、`core/components/stage-reviews/`（评审执行台，含 `detail/` 抽屉） |
| 前端页面 | `templates/reviews/`（工作区）、`projects/(detail)/[projectId]/review-tailorings/`（项目，列表 + 详情两组路由）、`projects/(detail)/[projectId]/stage-reviews/`（评审执行台，单路由 + 抽屉） |

## dev_mode（研发模式 / 阶段类型 / 模式阶段）

来源 PMS-94，2026-09-22 至 09-23 分六批落地，需求与拆分见 `docs/dev-mode/`。**三个词条与 `product_stage` 字典互不相关**：字典只服务产品的「阶段」字段，评审这条线从批次 1 起不再引用它，只是初始词表同源（`seed_data/stage_review_templates.py` 里 `PRODUCT_STAGE_LABELS` 由 `STAGE_TYPE_SPECS` 派生）。

- **阶段类型 `StageType`**（`db/models/stage_type.py`，工作区级）—— 阶段词表：`code`（如 `M010`）、`name`、`description`、`sort_order`、`is_system`，`(workspace, code)` 与 `(workspace, name)` 条件唯一。标准评审树 `StageReviewTemplate.stage` 挂在它上面（RESTRICT）。预置 10 个（编码 `M010`–`M100` 步进 10，与原字典值同名），预置的不可改编码 / 名称、不可删（400 `STAGE_TYPE_SYSTEM_PROTECTED`）；被评审树或任一模式阶段引用的不可删（409 `STAGE_TYPE_IN_USE`）。工作区设置「阶段类型」页维护，权限只校验活跃工作区成员，同数据字典。
- **研发模式 `DevMode`**（`db/models/dev_mode.py`，工作区级）—— 开发方式定义：`name`（工作区内唯一）、`icon_props`、`features`（九个布尔 key：`cycle_view / module_view / release_view / issue_views_view / page_view / intake_view / is_time_tracking_enabled / is_issue_type_enabled / review_view`，`normalize_features` 保证形状）、`is_system`。预置 IDOV（迭代关）/ Scrum（评审关、无阶段）/ 混合模式（全开，现状等价物，存量项目回填到它，`DEFAULT_DEV_MODE_NAME`）。预置的不可删、不可改名，组件开关和阶段可改。**模式是上限不是初始值**：`Project` 上原有功能位语义变成「上限内的自选值」，serializer 用 `DEV_MODE_FEATURE_TO_PROJECT_FIELD` 做上限校验（模式关的位强制 False、硬开回 400 `PROJECT_FEATURE_NOT_ALLOWED_BY_DEV_MODE`），侧栏按「模式位 AND 项目位」渲染。项目创建必选（`Project.dev_mode` RESTRICT），创建后不可切换（400 `PROJECT_DEV_MODE_IMMUTABLE`）。被项目引用的不可删（409 `DEV_MODE_IN_USE`；只剩软删 / 模板项目占引用时 `DEV_MODE_IN_USE_BY_INACTIVE_PROJECTS`）。模板中心第四个页签维护，权限 `workspace.dev_mode.view/manage`。
- **模式阶段 `DevModeStage`** —— 模式里的一行：`stage_type`（RESTRICT）、`name`（模式内唯一，默认取类型名，可改）、`workload_ratio`（模式内累计 ≤ 100）、`standard_days`（两者模式里只存不算，带出到项目阶段时拷成占比 / 周期的默认值）、`sort_order`（就是项目里评审按阶段分组的顺序）。**同一模式允许两个阶段指向同一类型**（o-1 / o-2 都是 O阶段类型）。`code` 不落库，serializer 从 `stage_type.code` 带出。每个阶段通过 `DevModeStageTemplate` 勾选该类型下的评审节点（只存引用不复制树；勾选是硬边界，项目裁剪时看不到没勾的节点；新建阶段默认全勾；删模板节点时同步硬删这些引用）。**项目有自己的阶段副本 `ProjectStage`（PMS-101）**：格子与评审实例挂在项目阶段上（第二期），模式阶段只剩 `ProjectStage.source_stage`（SET_NULL）与 `DevModeStageTemplate` 两处引用。模式里改名、调顺序、删阶段都不再影响项目：删了只是项目副本的来源变空，该阶段的可选评审节点退化为按类型全集；`DEV_MODE_STAGE_IN_USE` 已退役。

**删除语义**：`StageType` / `DevMode` / `DevModeStage` / `DevModeStageTemplate` 四个模型的 `delete()` 都强制硬删（理由同数据字典：异步软删级联把 RESTRICT 当 CASCADE），引用检查在 view 里按活跃行预检、DB 的 RESTRICT 兜并发与软删残留（撞上时收成 409）。queryset 级批量删除**不会**走模型的 `delete()`，默认 `soft=True` 只是 UPDATE，要真删必须显式 `delete(soft=False)`。

**预置顺序固定为 阶段类型 → 评审树 → 研发模式**（`ensure_stage_types` → `ensure_stage_review_templates` → `ensure_dev_modes`，靠 `ensure_dev_modes` 内部嵌套保证，工作区创建入口只调最外层）。三个 ensure 的幂等锚点都是「该工作区已有任意一行（含软删）就整体跳过」，种子只增不改，改名 / 删行要配 RunPython。

| 层 | 路径 |
|---|---|
| Model | `db/models/stage_type.py`、`db/models/dev_mode.py`；`Project.dev_mode / release_view / review_view` 在 `db/models/project.py` |
| 种子 / 编排 | `db/seed_data/stage_review_templates.py`（`STAGE_TYPE_SPECS`）、`db/seed_data/dev_modes.py`（`DEV_MODE_SPECS` / `FEATURE_KEYS`）、`utils/stage_review_template.py`、`utils/dev_mode.py`（`ensure_dev_modes` / `default_dev_mode` / `resolve_default_dev_mode_id`） |
| Views | `app/views/stage_type.py`、`app/views/dev_mode/{mode,stage}.py` |
| Serializers | `app/serializers/stage_type.py`、`app/serializers/dev_mode.py`（`DevModeLiteSerializer` 给项目的 `dev_mode_detail`）、`app/serializers/project.py`（上限校验） |
| URLs | `app/urls/stage_type.py`（`workspaces/<slug>/stage-types/`）、`app/urls/dev_mode.py`（`workspaces/<slug>/dev-modes/[<id>/stages/…]`） |
| 迁移 | `0382`–`0384`（阶段类型 + 评审树换挂）`0385`–`0386`（三张表 + 预置模式 + 权限）`0387`（`Project.dev_mode` + 两个布尔位 + 回填混合模式）`0388`–`0390`（格子与实例挂到模式阶段）`0391`（格子 `origin_stage`） |
| 前端类型 / service / hook | `packages/types/src/stage-type.ts`、`dev-mode.ts`；`core/services/stage-type.service.ts`、`dev-mode.service.ts`；`core/hooks/store/use-stage-types.ts`、`use-dev-modes.ts`、`use-dev-mode-detail.ts`（局部 state） |
| 前端组件 | `core/components/workspace/settings/stage-types/`（模板中心「阶段类型」页，路由 `/templates/stage-types`，2026-11-19 从工作区设置挪入）、`core/components/template-management/dev-modes/`（模板中心页签：列表 / 详情 / 阶段表 / 勾选面板）、`core/components/settings/project/content/{feature-control-item,dev-mode-feature-lock}.tsx`（项目功能页灰显）、`packages/utils/src/project.ts`（`isProjectFeatureEnabled`，侧栏与功能页共用） |

## workflow（工作流审批）

`db/models/workflow.py`（510 行）。**与 requirement 的审批是两套完全独立的机制，不要互相参照实现。**

- 配置侧：`Workflow`（project + issue_type 维度，同组合同时只允许一个激活）→ `WorkflowTransition`（`from_state → to_state`，from_state 为 null 表示初始流转）→ `WorkflowTransitionPrincipal`（`dimension` initiator/assignee/approver × `kind` member/role/dynamic，三列恰好一列有值）+ `WorkflowTransitionRequiredField`。
- 运行侧：`IssueTransitionRecord`（无审批人时直接 approved 落状态，有审批人时 pending）→ `IssueTransitionApprovalRecord`。
- **对上游代码侵入性最强的模块** —— 它给原生的「随便改 state」加了一层审批闸门，会拦截原生写路径。
- ⚠️ `WorkflowTransitionRequiredField.workflow` 字段名有误导，它实际指向的是 `WorkflowTransition`。
- 详细改动指引见 `apps/api/plane/app/views/workflow/AGENTS.md`（自动加载）和 `plane-workflow-approval-e2e` skill。

## changelog / releasenote（更新公告）

- Model **不在 `db/models/`**，在 `plane/license/models/instance.py:86`：`ChangeLog` + `ChangeLogRead`。
- **instance 全局级**，无 workspace / project 外键。URL 是 `/api/changelog/`，没有 workspace 前缀。写权限靠 `InstanceAdmin` 判定。
- 前端叫 releasenote，在 `core/modules/releasenote/`（自成一个 module）。另有原生残留 `components/global/product-updates/`（上游的 GitHub releases 弹窗），别搞混。
- 生成公告内容见 `plane-release-changelog-format` skill。

## custom（杂物抽屉）

不是业务模块，无自己的 model，四个互不相关的定制端点：
- `project_analytics.py`（693 行）— 覆盖上游的项目高级分析 + 缺陷分析
- `ldap_sync.py` — LDAP 用户同步（配套 `db/models/ldap.py`）
- `no_auth_bug_export.py`（472 行）— ⚠️ **免鉴权**的缺陷报表导出，走 `app/urls/no_auth.py` 单独注册。改动前留意安全边界。
- `simple_api.py` — 探活 / 调试

---

## 模块间关系

```
Product (workspace 级，与 Project 无 FK)
  ├─FK×6(RESTRICT)── DataDictionaryItem ──FK── DataDictionary   （阶段/类别/状态/三个研发等级）
  └─FK── Requirement / ChangeRequest / Baseline / Version
              （requirement 的 product | project | library 三选一作用域）

StageType (工作区级阶段词表，预置 10 个，与 product_stage 字典无关)
  ├─FK(RESTRICT)◄── StageReviewTemplate.stage          （标准评审树挂在类型上）
  └─FK(RESTRICT)◄── DevModeStage.stage_type

DevMode (工作区级研发模式，预置 IDOV / Scrum / 混合模式)
  ├── DevModeStage ──DevModeStageTemplate──▶ StageReviewTemplate（阶段勾选的评审节点，只存引用）
  └─FK(RESTRICT)◄── Project.dev_mode                   （必选、不可切换；features 是项目功能位的上限）

Project (原生)
  ├─FK×3(RESTRICT)── DataDictionaryItem                （所属BU/项目状态/项目类型，0348）
  ├─FK(RESTRICT)── DevMode                             （0387）
  ├── ReviewTailoring ──Item──▶ (Product × ProjectStage × StageReviewTemplate)
  │        └─生效时生成─▶ StageReview ──FK── Product / ProjectStage(阶段，父子皆可)
  ├─FK(SET_NULL)── User (product_manager，不进 ProjectMember)
  ├── Issue ──FK(SET_NULL)── Product / RequirementModule（2026-09-23：product / product_module 单选挂靠，
  │        规则集中在 utils/issue_product.py；产品须在 ProductProject 池内、模块须属于该产品、换产品清模块；
  │        首次挂需求时自动带出需求的产品 / 模块；候选池端点 projects/<pid>/products/<product_id>/requirement-modules/）
  │        2026-11-25：真值改为 IssueProduct 关联行（每行一个产品 + 该产品下一个模块），Issue.product /
  │        product_module 只是「第一个」的镜像。类型分类名为「缺陷」的可关联多个、至少一个（只拦新建与改产品，
  │        存量没产品的照常改别的）；其余类型至多一个、选填。单值写入落到缺陷上 = 整组换成这一个；
  │        products 里只给产品 id 的项沿用它现在的模块。筛选 / 按产品分组 / 产品工作项页签 / 缺陷计数 /
  │        审批人按角色解析都按关联行算（一条缺陷出现在它关联的每个产品组里）。详情「产品」区块接口
  │        issues/<id>/products/（GET / POST 追加 / PUT 整组）与 products/<product_id>/（PATCH 模块 / DELETE）。
  │        同日起工作项类型建好后不能改（IssueCreateSerializer 拒 ISSUE_TYPE_IMMUTABLE，弹窗里类型选择置灰）。
  │        关联的读改写都在事务里先锁工作项（_with_issue_lock）；列表拖拽换组发 product_move（from/to 产品或模块），
  │        后端在库里的完整关联上算，不信前端可能被分页截断的 product_ids；产品软删后 deletion_task 调
  │        resync_primary_mirror 把镜像换成剩下的第一个；关联接口的权限同工作项 PATCH（has_project_issue_permission）。
  ├── Release ──ReleaseIssue── Issue
  ├── ProjectStage ──FK── StageType / DevModeStage(source_stage)   （项目阶段，自引用 parent）
  │        └─FK(SET_NULL)◄── Issue.stage / Cycle.stage            （2026-10-29：两边各自单选挂阶段，互不派生）
  ├── TimeSheet ──FK── Issue | TestCase           （二选一，由 category 决定）
  ├── TestPlan ──FK── Cycle
  │      ├──M2M── Module (原生)
  │      └──M2M── Release                         ← QA 与 release 唯一的直接关联
  ├── TestCase ──M2M── Issue                      （用例覆盖工作项；用例库归 Product，只能挂已关联产品的用例）
  │   PlanCase ──M2M── Issue                      （执行中提出的缺陷）
  └── Workflow ──FK── IssueType，Transition ──FK── State，审批人 ──FK── ProjectRole
      IssueTransitionRecord ──FK── Issue
```

**已知的断链（不要以为有关联而去找）：**
- 需求 ↔ Cycle / Release / Issue 已由 `RequirementCycle` / `RequirementRelease` / `RequirementIssue` 关联表打通，但它们只圈定范围、供计数，不派生需求状态（见 requirement 节轴 A）。`RequirementBaseline` 的 docstring 说它「用于发版留痕」，但与 Release 表仍无外键关系，只能人工对应。
- **product 和 project 之间没有直接外键**，关系走 `ProductProject` 关联表（见上）。
- project_stage 不关联需求；评审 / 裁剪格子挂在它上面（第二期）。**工作项与迭代各有一个 `stage` 单选外键**（2026-10-29，迁移 `0432`），两边互不派生、互不限制（工作项可以和它所在迭代填不同的阶段），父子阶段都可挂，删阶段时 SET_NULL；阶段列表的 `cycle_count / issue_count` 只算直接挂的，前端按子树求和。
- 数据字典被 Product（6 个 FK）与 Project（3 个 FK）引用，与 requirement 无关联；工作项的选择字段可以把字典当选项来源（见 data_dictionary 小节，值按文字存）；**评审这条线（模板 / 格子 / 实例）不再引用 `product_stage` 字典**，阶段走 StageType / DevModeStage。
- changelog 与所有模块零关联。

---

## 前端接线约定（apps/web）

### service
- 一律 `export class XxxService extends APIService`（`core/services/api.service.ts`），构造 `super(API_BASE_URL)`。
- **service 文件里不导出单例**，只导出 class；调用方在模块作用域 `const xxxService = new XxxService()`。
- 方法固定 `.then(res => res?.data).catch(err => { throw err?.response?.data })`。
- 通用领域类型放 `@plane/types`；局部请求/响应类型就地导出（qa、timesheet 就是这么干的）。

### 状态：两条路线并存，不要硬套
- **走 MobX root store**：release 域、test-case 域。`core/store/xxx.store.ts` → 在 `core/store/root.store.ts` constructor 注册 → `core/hooks/store/use-xxx.ts` 用 `useContext(StoreContext)` 取。
- **走局部 state hook**：requirements / products / timesheets / workflow。直接在 hook 里 `new XxxService()` + `useState` 维护 `list / isLoading / isMutating / error`。
- **自研模块没有「必须进 root store」的规定**，跟随目标模块现有路线即可。

### 路由 —— 这是 React Router v7 framework mode，不是 Next.js
- 目录里的括号分组 `(all)` / `(projects)` / `(detail)` **只是组织习惯，不参与 URL 推导**。
- 路由是**显式配置**的：`app/routes.ts` → `app/routes/core.ts`（`layout()` / `route()` / `index()` 嵌套）。
- **新增页面必须手动在 `app/routes/core.ts` 里追加一条，否则页面不生效。** 只建 `page.tsx` 没用。
- 参考写法：`routes/core.ts` 中 products(112-146) / timesheets(180-183) / 项目需求(217-220) / releases(277-292) / testhub(363-401)。

### packages/types
- 单一 barrel `src/index.ts`，全部 `export *`，消费方一律从 `@plane/types` 平铺引入。
- 主实体单文件 `requirement.ts`；元模型独立成 `xxx-type.ts`；多实体域拆目录（`release/`、`test-case/`）。
- 顶层单文件用**连字符**（`requirement-type.ts`），目录内文件用**下划线**（`release_activity.ts`）。
- 类型前缀统一 `T`（`TRequirementType`、`TCreateXxxPayload` / `TUpdateXxxPayload` / `TXxxsResponse`）；少量老代码用 `I`。
- **新增域必须在 `src/index.ts` 补 `export * from "./xxx"`**，否则 `@plane/types` 取不到。
