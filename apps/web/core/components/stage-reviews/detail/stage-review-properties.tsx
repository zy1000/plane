import { useState } from "react";
import { observer } from "mobx-react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { Matcher } from "@plane/propel/calendar";
import { Calendar } from "@plane/propel/calendar";
import { Popover } from "@plane/propel/popover";
import type { TProductionMode, TShipmentAssessment, TStageReviewDetail, TUpdateStageReviewPayload } from "@plane/types";
import { STAGE_REVIEW_ACTIVITY_KINDS } from "@plane/types";
import { cn, getDate, renderFormattedDate, renderFormattedPayloadDate } from "@plane/utils";
import { useUserProfile } from "@/hooks/store/user";
import { StageReviewResultBadge } from "../badges";
import type { TOStageField, TOStageFieldValue } from "../o-stage-fields";
import { OStageFieldSelect, OStageValue, STAGE_REVIEW_O_STAGE_KINDS } from "../o-stage-fields";
import { RoleMemberSelect } from "./role-member-select";
import { INLINE_FIELD_CLASS } from "./stage-review-content";
import { StageSelect } from "./stage-select";

const I18N = "stage_review";

/**
 * 一项属性：标签固定 88px、值靠左，行高 40 —— 标签 13 号灰、值 14 号黑，与正文同一把尺子。
 * `wide` 独占一整行（长文本）；`top` 让标签对齐多行内容的第一行；`required` 在标签后挂红星；
 * 传 `htmlFor` 时标签是真正的 label，点它聚焦对应的输入框。
 */
const Row = ({
  label,
  required = false,
  wide = false,
  top = false,
  htmlFor,
  className,
  labelClassName,
  children,
}: {
  label: string;
  required?: boolean;
  wide?: boolean;
  top?: boolean;
  htmlFor?: string;
  className?: string;
  labelClassName?: string;
  children: React.ReactNode;
}) => {
  const Label = htmlFor ? "label" : "span";
  return (
    <div
      className={cn(
        "grid min-h-10 grid-cols-[88px_minmax(0,1fr)]",
        top ? "items-start" : "items-center",
        wide && "col-span-full",
        className
      )}
    >
      <Label htmlFor={htmlFor} className={cn("text-13 text-tertiary", top && "leading-5.5", labelClassName)}>
        {label}
        {required && <span className="ml-0.5 text-danger-primary">*</span>}
      </Label>
      <div className="min-w-0 text-14 text-primary">{children}</div>
    </div>
  );
};

/** 中文界面日期写成「2026年9月18日」，其它语言沿用 renderFormattedDate 的默认格式 */
const fullDateToken = (locale: string) => (locale.toLowerCase().startsWith("zh") ? "yyyy年M月d日" : undefined);

/**
 * 模板角色快照：负责人 / 审核人还没指定时，跟在「指定负责人」后面的小标签，告诉用户该去找哪个岗位。
 * 只是提示 —— 角色不是人，候选人在下拉里（按角色排在前面）。
 */
const RoleHint = ({ role }: { role: string }) => {
  const { t } = useTranslation();
  return (
    <span
      title={`${t(`${I18N}.detail.role_suggested`)} ${role}`}
      className="inline-flex h-5.5 min-w-0 items-center gap-1 rounded-md bg-accent-subtle px-1.5 text-12 text-accent-primary"
    >
      <span className="shrink-0">{t(`${I18N}.detail.role_suggested`)}</span>
      <span className="truncate font-medium">{role}</span>
    </span>
  );
};

/** 开始时间 / 结束时间一格：能改是轻量日期弹窗按钮，不能改是纯文本；统一 14px / 常规字重 / 主色 */
const PlanDate = observer(function PlanDate({
  value,
  minDate,
  maxDate,
  editable,
  placeholder,
  onChange,
}: {
  value: string | null;
  minDate?: string | null;
  maxDate?: string | null;
  editable: boolean;
  placeholder: string;
  onChange: (next: string | null) => void;
}) {
  const { t, currentLocale } = useTranslation();
  const { data: profile } = useUserProfile();
  const [isOpen, setIsOpen] = useState(false);
  const formatToken = fullDateToken(currentLocale);
  const formatted = value ? renderFormattedDate(value, formatToken) : "";

  if (!editable) {
    return (
      <span className={cn("text-14 tabular-nums", value ? "text-primary" : "text-placeholder")}>
        {formatted || "—"}
      </span>
    );
  }

  const selectedDate = getDate(value);
  const minDateObj = getDate(minDate);
  const maxDateObj = getDate(maxDate);
  const disabledDays: Matcher[] = [];
  if (minDateObj) disabledDays.push({ before: minDateObj });
  if (maxDateObj) disabledDays.push({ after: maxDateObj });

  const handleSelect = (date: Date | undefined) => {
    const next = date ? renderFormattedPayloadDate(date) : null;
    if (next !== value) onChange(next);
    setIsOpen(false);
  };

  const handleClear = () => {
    if (value !== null) onChange(null);
    setIsOpen(false);
  };

  return (
    // 能改时按钮左右有内边距，往左收一点让文字和上下行的值对齐
    <div className="group/date -ml-2 inline-flex max-w-full items-center gap-0.5">
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <Popover.Button
          className={cn(
            "inline-flex h-7 max-w-full cursor-pointer items-center rounded-md border border-transparent bg-transparent px-2 text-left text-14 font-normal tabular-nums outline-none transition",
            "hover:bg-layer-1 data-[popup-open]:bg-layer-1",
            value ? "text-primary" : "text-placeholder"
          )}
        >
          <span className="truncate">{formatted || placeholder}</span>
        </Popover.Button>
        <Popover.Panel
          placement="bottom-start"
          sideOffset={4}
          positionerClassName="z-40"
          className="rounded-md border-[0.5px] border-subtle-1 bg-surface-1 shadow-overlay-200"
        >
          <Calendar
            className="p-3 text-12"
            captionLayout="dropdown"
            mode="single"
            selected={selectedDate}
            defaultMonth={selectedDate}
            onSelect={handleSelect}
            disabled={disabledDays}
            showOutsideDays
            fixedWeeks
            weekStartsOn={profile?.start_of_the_week}
          />
          {value && (
            <div className="flex justify-end border-t border-subtle px-3 py-2">
              <button type="button" className="text-12 text-tertiary hover:text-primary" onClick={handleClear}>
                {t("common.clear")}
              </button>
            </div>
          )}
        </Popover.Panel>
      </Popover>
      {value && (
        <button
          type="button"
          aria-label={t("common.clear")}
          title={t("common.clear")}
          onClick={handleClear}
          className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-tertiary opacity-0 transition group-hover/date:opacity-100 hover:bg-layer-2 hover:text-primary focus-visible:opacity-100"
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  );
});

/** 生产方式 / 出货评估的一格：能改是下拉（空值灰字「设置…」），不能改是纯文本 */
const OStageFieldValue = ({
  field,
  value,
  editable,
  onChange,
}: {
  field: TOStageField;
  value: TOStageFieldValue | "";
  editable: boolean;
  onChange: (value: TOStageFieldValue) => void;
}) => {
  const { t } = useTranslation();
  if (!editable) return value ? <OStageValue field={field} value={value} /> : <span className="text-placeholder">—</span>;
  return (
    <div className="w-fit max-w-full">
      <OStageFieldSelect
        field={field}
        value={value}
        placeholder={t(`${I18N}.detail.set_${field}`)}
        buttonClassName={INLINE_FIELD_CLASS}
        onChange={onChange}
      />
    </div>
  );
};

/**
 * 标题行下面的属性区：「要查的东西」排成键值清单 —— 宽处一行三项（整页），窄处一行两项（抽屉），
 * 再窄一行一项。结论说明、通知对象是长内容，各占一整行；末尾一行小字是来源。
 *
 * 状态与结论都不在这里改：状态只能由标题行的按钮一步步推进，结论只在「提交审核」那一刻
 * 写入（见 utils/stage_review.py）。这里只显示。空值是灰字动词（指定负责人 / 设置日期），
 * 悬停才出底色，不画成空输入框。工作指引在正文描述下面（`stage-review-content.tsx`）。
 */
export const StageReviewProperties = ({
  workspaceSlug,
  projectId,
  detail,
  editable,
  canManage,
  onUpdate,
}: {
  workspaceSlug: string;
  projectId: string;
  detail: TStageReviewDetail;
  editable: boolean;
  canManage?: boolean;
  onUpdate: (payload: TUpdateStageReviewPayload) => void;
}) => {
  const { t, currentLocale } = useTranslation();
  const manageable = canManage ?? editable;
  const isOStage = STAGE_REVIEW_O_STAGE_KINDS.includes(detail.kind);

  return (
    <section className="@container shrink-0 border-b border-subtle px-7 pt-2.5 pb-4">
      <div className="grid grid-cols-1 gap-x-12 @2xl:grid-cols-2 @6xl:grid-cols-3">
        {/* 生成时从模板快照的标准编号，只读；手工评审没有模板，显示「—」 */}
        <Row label={t(`${I18N}.fields.standard_code`)}>
          <span className={cn("block truncate tabular-nums", !detail.standard_code && "text-placeholder")}>
            {detail.standard_code || "—"}
          </span>
        </Row>
        <Row label={t(`${I18N}.fields.product`)}>
          <span className={cn("block truncate", !detail.product_detail?.name && "text-placeholder")}>
            {detail.product_detail?.name ?? "—"}
          </span>
        </Row>
        <Row label={t(`${I18N}.fields.stage`)}>
          {/* 只有手工评审的评审活动能在这里挪阶段；裁剪表生成的要走裁剪表修订 */}
          <StageSelect
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            value={detail.stage_id}
            label={detail.stage_detail?.name ?? ""}
            editable={manageable}
            lockReason={
              detail.template_id ? "tailoring" : STAGE_REVIEW_ACTIVITY_KINDS.includes(detail.kind) ? null : "summary"
            }
            onChange={(stageId) => onUpdate({ stage_id: stageId })}
          />
        </Row>
        <Row label={t(`${I18N}.table.result`)}>
          {detail.result ? (
            <StageReviewResultBadge result={detail.result} />
          ) : (
            <span className="text-placeholder">{t(`${I18N}.detail.result_pending`)}</span>
          )}
        </Row>

        {/* 成员下拉收到内容那么宽：这里一格比原来的右栏宽得多，箭头要贴着值，不能甩到下一列的标签跟前 */}
        <Row label={t(`${I18N}.fields.leader`)}>
          <div className="w-fit max-w-full">
            <RoleMemberSelect
              workspaceSlug={workspaceSlug}
              projectId={projectId}
              reviewId={detail.id}
              role="leader"
              value={detail.leader_ids}
              valueDetail={detail.leader_details}
              disabled={!manageable}
              hint={detail.leader_ids.length === 0 && detail.leader_role && <RoleHint role={detail.leader_role} />}
              onChange={(userIds) => onUpdate({ leader_ids: userIds })}
            />
          </div>
        </Row>
        <Row label={t(`${I18N}.fields.auditor`)}>
          <div className="w-fit max-w-full">
            <RoleMemberSelect
              workspaceSlug={workspaceSlug}
              projectId={projectId}
              reviewId={detail.id}
              role="auditor"
              value={detail.auditor_ids}
              valueDetail={detail.auditor_details}
              disabled={!manageable}
              hint={detail.auditor_ids.length === 0 && detail.auditor_role && <RoleHint role={detail.auditor_role} />}
              onChange={(userIds) => onUpdate({ auditor_ids: userIds })}
            />
          </div>
        </Row>
        {/* 开始不能晚于结束，反过来同理 —— 后端 clean() 也会拦，这里先挡住；成对排在同一行 */}
        <Row label={t(`${I18N}.fields.start_date`)}>
          <PlanDate
            value={detail.start_date}
            maxDate={detail.end_date}
            editable={editable}
            placeholder={t(`${I18N}.fields.start_date`)}
            onChange={(next) => onUpdate({ start_date: next })}
          />
        </Row>
        <Row label={t(`${I18N}.fields.end_date`)}>
          <PlanDate
            value={detail.end_date}
            minDate={detail.start_date}
            editable={editable}
            placeholder={t(`${I18N}.fields.end_date`)}
            onChange={(next) => onUpdate({ end_date: next })}
          />
        </Row>

        {/* O 阶段两种类型常驻：随时可改、不能清空，提交审核前必须填好（2026-10-08）；已评审只读 */}
        {isOStage && (
          <>
            <Row label={t(`${I18N}.fields.production_mode`)} required className="@6xl:col-start-1">
              <OStageFieldValue
                field="production_mode"
                value={detail.production_mode}
                editable={editable}
                onChange={(next) => onUpdate({ production_mode: next as TProductionMode })}
              />
            </Row>
            <Row label={t(`${I18N}.fields.shipment_assessment`)} required>
              <OStageFieldValue
                field="shipment_assessment"
                value={detail.shipment_assessment}
                editable={editable}
                onChange={(next) => onUpdate({ shipment_assessment: next as TShipmentAssessment })}
              />
            </Row>
          </>
        )}

        {/* 结论说明：四种结论都可能有（通过是选填），有才出 */}
        {detail.conditional_reason && (
          <Row label={t(`${I18N}.fields.conditional_reason`)} wide top className="py-2.25">
            <p className="leading-5.5 break-words whitespace-pre-wrap">{detail.conditional_reason}</p>
          </Row>
        )}
      </div>

      {/* 来源与创建时间：查证用的一行小字，跟在属性后面 */}
      <p className="mt-3 text-12 leading-relaxed text-tertiary">
        {detail.is_manual ? t(`${I18N}.detail.source_manual`) : t(`${I18N}.detail.source_tailoring`)}
        {" · "}
        <span className="tabular-nums">
          {t(`${I18N}.detail.created_at`, {
            date: renderFormattedDate(detail.created_at, fullDateToken(currentLocale)),
          })}
        </span>
      </p>
    </section>
  );
};
