import type { TLogoProps } from "./common";
import type { TProjectStageLite } from "./project-stage";
import type { EStageReviewKind } from "./stage-review-template";
import type { IUserLite } from "./users";

/**
 * 阶段评审实例：裁剪表签批生效后，勾中的格子变成的一条条真实评审。
 *
 * **评审与评审活动是同一张表的两行**，只有层级不同（`kind` + `parent_id`），列表与
 * 详情抽屉共用同一套结构；父评审不汇总子活动的结论，各自独立评审。
 *
 * 状态只能顺着走：未评审 → 评审中 → 审核中 → 已评审，没有「直接改成某个状态」的写
 * 入口，所以前端也不该出现状态下拉框。「提交审核」的落点由结论决定：不通过留在评审中，
 * 免审直接已评审，通过 / 条件通过进审核中。
 */

export enum EStageReviewStatus {
  NOT_STARTED = "not_started",
  IN_REVIEW = "in_review",
  IN_APPROVAL = "in_approval",
  COMPLETED = "completed",
}

/** 四步流程条的顺序，也是「下一步 / 上一步」的唯一依据 */
export const STAGE_REVIEW_STATUS_ORDER: EStageReviewStatus[] = [
  EStageReviewStatus.NOT_STARTED,
  EStageReviewStatus.IN_REVIEW,
  EStageReviewStatus.IN_APPROVAL,
  EStageReviewStatus.COMPLETED,
];

export enum EStageReviewResult {
  PASSED = "passed",
  REJECTED = "rejected",
  WAIVED = "waived",
  CONDITIONAL = "conditional",
}

/** 生产方式 / 出货评估只在 O 阶段的两种类型上出现 */
export type TProductionMode = "normal" | "risk";
export type TShipmentAssessment = "normal" | "refresh" | "risk";

export const PRODUCTION_MODES: TProductionMode[] = ["normal", "risk"];
export const SHIPMENT_ASSESSMENTS: TShipmentAssessment[] = ["normal", "refresh", "risk"];

/** 列表按产品分组，分组头要的就是这四个字段 */
export type TStageReviewProduct = {
  id: string;
  name: string;
  short_name?: string | null;
  code: string;
  identifier: string;
};

/** 所属项目：产品页横跨多个项目，按项目分组 / 项目列 / 抽屉面包屑都靠它 */
export type TStageReviewProject = {
  id: string;
  name: string;
  identifier: string;
  rd_project_no?: string | null;
  logo_props: TLogoProps;
};

export type TStageReview = {
  id: string;
  project_id: string;
  project_detail: TStageReviewProject | null;
  workspace_id: string;
  product_id: string;
  product_detail: TStageReviewProduct | null;
  stage_id: string;
  /** 评审活动指向它所属的评审；顶层评审为 null。前端靠它把列表折成两层 */
  parent_id: string | null;
  /** 来源模板节点，null = 手工新建（不进裁剪表） */
  template_id: string | null;
  /** 来源裁剪表，null = 手工新建。多张表都保留同一个评审时，靠它区分同名行 */
  tailoring_id: string | null;
  tailoring_title: string | null;
  kind: EStageReviewKind;
  title: string;
  /** 生成时从模板快照的标准编号，只读；手工评审为空串 */
  standard_code: string;
  status: EStageReviewStatus;
  /** 空串 = 还没有结论 */
  result: EStageReviewResult | "";
  /** 负责人 / 审核者都是名单：每一步由名单里任意一人推进即可。ids 与 details 同序 */
  leader_ids: string[];
  leader_details: IUserLite[];
  auditor_ids: string[];
  auditor_details: IUserLite[];
  start_date: string | null;
  end_date: string | null;
  attachment_count: number;
  comment_count: number;
  is_manual: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

/** 成品表的一行：一次 O 阶段评审过的一款成品 */
export type TStageReviewFinishedGood = {
  id: string;
  akf_code: string;
  production_quantity: number | null;
  product_config: string;
  baseline_archive_code: string;
  sort_order: number;
};

/** 组件版本表的一行，形如 主板 / 板内V2.2，板边V2.4 */
export type TStageReviewComponentVersion = {
  id: string;
  component: string;
  version: string;
  sort_order: number;
};

/** 两张表的名字，同时是详情里的 key 与轨迹「添加 / 删除一行」的 field */
export type TStageReviewRowTable = "finished_goods" | "component_versions";

export type TStageReviewRowPayload = {
  finished_goods: Partial<Omit<TStageReviewFinishedGood, "id" | "sort_order">>;
  component_versions: Partial<Omit<TStageReviewComponentVersion, "id" | "sort_order">>;
};

/** 父评审详情里「评审活动」区块的一行：只读，只带这一行要画的字段 */
export type TStageReviewChild = Pick<
  TStageReview,
  | "id"
  | "kind"
  | "title"
  | "standard_code"
  | "status"
  | "result"
  | "leader_ids"
  | "leader_details"
  | "end_date"
  | "sort_order"
> & {
  /** 结论说明，表里的「评审结论」列 */
  conditional_reason: string;
  production_mode: TProductionMode | "";
  shipment_assessment: TShipmentAssessment | "";
};

/**
 * 「评审活动」区块里被裁剪掉的一项：没有评审实例，取自裁剪表的生效快照。
 * ``id`` 是裁剪表格子的 id，``sort_order`` 与评审活动同口径（模板顺序），两者合起来排。
 */
export type TStageReviewCutChild = {
  id: string;
  title: string;
  standard_code: string;
  reason: string;
  sort_order: number;
};

export type TStageReviewDetail = TStageReview & {
  /** 项目阶段（父子皆可）。``label`` 是 ``name`` 的别名，后端两个都给 */
  stage_detail: TProjectStageLite | null;
  /** 评审活动才有：所属评审的标题，只用来画面包屑 */
  parent_title: string | null;
  description_html: string | null;
  work_instruction: string;
  conditional_reason: string;
  /** 模板上快照下来的角色名称文本，负责人候选人按它从产品成员里筛 */
  initiator_role: string;
  leader_role: string;
  auditor_role: string;
  production_mode: TProductionMode | "";
  shipment_assessment: TShipmentAssessment | "";
  /** 成品表：只有「O阶段评审」有行 */
  finished_goods: TStageReviewFinishedGood[];
  /** 组件版本表：同样只有「O阶段评审」有行 */
  component_versions: TStageReviewComponentVersion[];
  /** 挂在这条评审下的评审活动，顺序同列表；评审活动自己没有下一层，恒为空 */
  children: TStageReviewChild[];
  /** 来源裁剪表里被裁剪掉的评审活动（生效版）；手工新建的评审恒为空 */
  cut_children: TStageReviewCutChild[];
  created_by: string | null;
};

/** 左栏的一个阶段：只列出真的有评审的阶段，四个状态各自的条数给分段进度条用 */
export type TStageReviewStageSummary = {
  /**
   * 项目侧就是项目阶段 id；**产品侧是 `${project_id}:${stage_id}` 合成键**（历史口径保留）。
   */
  stage_id: string;
  label: string;
  /** 父阶段（产品侧同样是合成键）；根为 null。左栏按 depth 缩进 */
  parent_id?: string | null;
  depth?: number;
  /** 阶段类型编码，只有项目级汇总给 */
  code?: string;
  total: number;
  /** 只有产品级汇总有：这一组属于哪个项目，阶段名后面淡色缀项目名 */
  project_id?: string;
  project_name?: string;
  /** 只有产品级汇总有：这个阶段的评审分布在几个项目里 */
  project_count?: number;
  not_started: number;
  in_review: number;
  in_approval: number;
  completed: number;
};

/**
 * 产品页的阶段评审：关联项目里这个产品的全部评审（只含当前用户能看的项目）。
 * `linked_project_count` 为 0 时是「还没有关联项目」，而不是「关联了但还没生成评审」。
 */
export type TProductStageReviewsResponse = {
  linked_project_count: number;
  linked_project_ids: string[];
  reviews: TStageReview[];
};

export type TStageReviewComment = {
  id: string;
  workspace: string;
  project: string;
  stage_review: string;
  actor: string | null;
  actor_detail: IUserLite | null;
  comment_stripped: string;
  comment_json: unknown;
  comment_html: string;
  parent: string | null;
  edited_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
};

export type TStageReviewActivity = {
  id: string;
  stage_review: string;
  actor: string | null;
  actor_detail: IUserLite | null;
  verb: string;
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  /**
   * 负责人 / 审核者这类成员字段：值是显示名，identifier 是用户 id；老记录为空。
   * 名单逐人记：只有新值 = 添加了这个人，只有旧值 = 移除了这个人
   */
  old_identifier: string | null;
  new_identifier: string | null;
  comment: string;
  stage_review_comment: string | null;
  extra: Record<string, unknown>;
  created_at: string;
};

export type TStageReviewAttachment = {
  id: string;
  name: string;
  description?: string;
  size: number;
  type: string;
  is_uploaded: boolean;
  created_at: string;
  updated_at?: string | null;
  created_by_id: string | null;
  created_by_name?: string;
  created_by_detail: IUserLite | null;
  /** 大网 / 小网隔离：列表接口给，false = 当前用户不能下载；没带按可下载 */
  can_download?: boolean;
};

/**
 * 负责人 / 审核者的候选人。`source` 是这批人从哪一层找出来的：
 * `product` 该产品下担任这个角色的人 → `workspace` 工作区里担任这个角色的人 →
 * `project` 都没有，回落到全部项目成员。
 */
export type TStageReviewCandidateSource = "product" | "workspace" | "project";

export type TStageReviewCandidates = {
  role_name: string;
  source: TStageReviewCandidateSource;
  results: IUserLite[];
};

export type TCreateStageReviewPayload = {
  product_id: string;
  stage_id: string;
  kind: EStageReviewKind;
  parent_id?: string | null;
  title: string;
  description_html?: string;
  work_instruction?: string;
  leader_ids?: string[];
  auditor_ids?: string[];
  start_date?: string | null;
  end_date?: string | null;
};

/** 详情里能改的字段。**status 与 result 不在其中** —— 那两列只能由动作推进 */
export type TUpdateStageReviewPayload = Partial<{
  /** 只有手工评审的评审活动能改：挪到本项目模式的另一个阶段，脱离父评审 */
  stage_id: string;
  title: string;
  description_html: string;
  work_instruction: string;
  /** 整份名单，空数组 = 清空 */
  leader_ids: string[];
  auditor_ids: string[];
  start_date: string | null;
  end_date: string | null;
  /** 只有 O 阶段的两种类型能填；提交审核的必填项，能改不能清空 */
  production_mode: TProductionMode;
  shipment_assessment: TShipmentAssessment;
}>;

/**
 * 列表批量改属性能改的字段：出现即修改，不出现保持不变；成员是整份名单（替换），空数组表示清空。
 * 生产方式 / 出货评估只落到勾选里 O 阶段的那几条，不能清空（提交审核的必填项）。
 */
export type TStageReviewBulkChanges = Partial<{
  leader_ids: string[];
  auditor_ids: string[];
  start_date: string | null;
  end_date: string | null;
  production_mode: TProductionMode;
  shipment_assessment: TShipmentAssessment;
}>;

export type TBulkUpdateStageReviewPayload = TStageReviewBulkChanges & {
  review_ids: string[];
};

export type TBulkUpdateStageReviewResponse = {
  updated: number;
  /** 已评审（终态）被跳过的 id */
  skipped_locked: string[];
  /** 逐条校验没过的（比如新开始日期晚于它已有的结束日期），其余照改 */
  failed: { id: string; title: string; code: string; error: string }[];
  /** 改到的行，列表就地替换 */
  reviews: TStageReview[];
};

/**
 * 提交审核时的结论。除「通过」外都必须带结论说明（conditional_reason）。
 * 落点由结论决定：不通过留在评审中，其余进审核中。
 */
/**
 * 退回上一步的理由，必填。它只进轨迹（`extra.rollback_reason`），不落在评审字段上 ——
 * 一条评审可以被退回多次，每次的理由都属于那一次事件。与结论说明不是同一项。
 */
export type TRollbackStageReviewPayload = {
  reason: string;
};

/**
 * 审核通过时的审核意见，选填。同退回理由，只进轨迹（`extra.approval_comment`），不落评审字段。
 */
export type TApproveStageReviewPayload = {
  approval_comment?: string;
};

export type TSubmitStageReviewPayload = {
  result: EStageReviewResult;
  conditional_reason?: string;
};
