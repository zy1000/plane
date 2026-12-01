import type { ReactNode } from "react";
import { observer } from "mobx-react";
import type { LucideIcon } from "lucide-react";
import {
  CalendarClock,
  CircleDot,
  CircleSlash,
  Flag,
  FolderClosed,
  History,
  Inbox,
  ListChecks,
  Lock,
  ShieldCheck,
  Tag,
  UserRound,
  UserRoundCheck,
  UserRoundPen,
} from "lucide-react";
import type { IUserLite, TDataDictionaryItemLite, TRequirementModule } from "@plane/types";
import { Avatar, CustomSelect } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { DictionaryItemSelect } from "@/components/dropdowns/dictionary-item-select";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import {
  DETAIL_LABEL_CLASS,
  EDIT_DROPDOWN_ARROW_CLASS,
  EDIT_DROPDOWN_BUTTON_CLASS,
} from "@/components/risks/detail/risk-detail-fields";
import { useMember } from "@/hooks/store/use-member";
import { useProject } from "@/hooks/store/use-project";
import type {
  TCustomerRequirementDetail,
  TCustomerRequirementOptions,
  TCustomerRequirementStatus,
} from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_STATUSES } from "@/types/customer-requirement";
import {
  CustomerRequirementReviewBadge,
  CustomerRequirementStatusBadge,
  formatCustomerRequirementTime,
  getApprovalTypeLabel,
} from "../constants";
import { CustomerRequirementModuleSelect } from "../module-select";
import type {
  TCustomerRequirementDraft,
  TCustomerRequirementEditSession,
} from "./use-customer-requirement-edit-session";

/** 编辑态的下拉按钮：带边框的 32px 盒子（同风险详情编辑态） */
const EDIT_SELECT_BUTTON_CLASS =
  "flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-md border border-subtle-1 bg-layer-2 px-2.5 text-left text-14 text-primary hover:border-strong";

const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col rounded-xl border border-subtle bg-surface-1 px-3.5 pt-0.5 pb-2">
    <h5 className="flex h-9.5 items-center text-13 font-semibold text-secondary">{title}</h5>
    {children}
  </section>
);

const Row = ({
  icon: Icon,
  label,
  isEditing = false,
  children,
}: {
  icon: LucideIcon;
  label: string;
  isEditing?: boolean;
  children: ReactNode;
}) => (
  <div className={cn("grid grid-cols-[6rem_minmax(0,1fr)] items-center", isEditing ? "min-h-10.5" : "min-h-9.5")}>
    <span className={cn(DETAIL_LABEL_CLASS, "flex min-w-0 items-center gap-2")}>
      <Icon className="size-3.75 shrink-0 text-placeholder" strokeWidth={1.8} />
      <span className="min-w-0 truncate">{label}</span>
    </span>
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-14 text-primary">{children}</div>
  </div>
);

const Placeholder = ({ text = "未设置" }: { text?: string }) => <span className="text-placeholder">{text}</span>;

const Person = ({ user }: { user: IUserLite }) => (
  <span className="flex min-w-0 items-center gap-2">
    <Avatar size="md" name={user.display_name} src={getFileURL(user.avatar_url ?? "")} showTooltip={false} />
    <span className="truncate">{user.display_name}</span>
  </span>
);

const DictionaryValue = ({ item }: { item: TDataDictionaryItemLite | null }) =>
  item ? <DictionaryValueTag label={item.label} color={resolveDictionaryItemColor(item)} /> : <Placeholder />;

/**
 * 详情右栏：基本信息 / 评审 / 记录三张卡。
 *
 * - 状态不进编辑会话：有权限就能直接改（选「已关闭」会先弹关闭弹窗；已关闭的选别的状态 = 重新打开）。
 * - 模块、负责人、来源、需求类型、优先级跟着「编辑 → 保存」走。
 * - 评审卡只读：评审人是这一轮提交时选的人，评审时间是结论落定的时间。
 */
export const CustomerRequirementSidebar = observer(function CustomerRequirementSidebar({
  projectId,
  detail,
  session,
  modules,
  modulePathMap,
  options,
  canChangeStatus,
  isMutating,
  onStatusChange,
}: {
  projectId: string;
  detail: TCustomerRequirementDetail;
  session: TCustomerRequirementEditSession;
  modules: TRequirementModule[];
  modulePathMap: Map<string, string>;
  options: TCustomerRequirementOptions;
  canChangeStatus: boolean;
  isMutating: boolean;
  onStatusChange: (status: TCustomerRequirementStatus) => void;
}) {
  const { getUserDetails } = useMember();
  const { getProjectById } = useProject();
  const { isEditing, value, patch } = session;
  if (!value) return null;

  const user = (id: string | null | undefined) => (id ? (getUserDetails(id) as IUserLite | undefined) : undefined);
  const owner = detail.owner_detail ?? user(detail.owner_id);
  const creator = user(detail.created_by);
  const review = detail.current_review;
  const reviewers = review?.reviewers ?? [];

  const dictionaryRow = (
    field: "source" | "requirement_type" | "priority",
    key: "sourceId" | "requirementTypeId" | "priorityId",
    label: string,
    icon: LucideIcon
  ) => (
    <Row icon={icon} label={label} isEditing={isEditing}>
      {isEditing ? (
        <DictionaryItemSelect
          dictionary={options[field] ?? undefined}
          value={value[key]}
          onChange={(itemId) => patch({ [key]: itemId } as Partial<TCustomerRequirementDraft>)}
          placeholder="未设置"
          fallbackItem={detail[`${field}_detail`]}
          className="w-full"
          buttonClassName={EDIT_SELECT_BUTTON_CLASS}
        />
      ) : (
        <DictionaryValue item={detail[`${field}_detail`]} />
      )}
    </Row>
  );

  return (
    <aside
      className={cn(
        "flex w-full shrink-0 flex-col gap-3 overflow-y-auto bg-layer-1 p-4",
        "border-t border-subtle lg:w-80 lg:border-t-0 lg:border-l"
      )}
    >
      <Card title="基本信息">
        <Row icon={CircleDot} label="状态">
          {canChangeStatus ? (
            <CustomSelect
              value={detail.status}
              onChange={(next: TCustomerRequirementStatus) => {
                if (next !== detail.status) onStatusChange(next);
              }}
              disabled={isMutating}
              customButton={
                <span className="-ml-2 flex h-8 items-center rounded-md px-2 hover:bg-layer-1-hover">
                  <CustomerRequirementStatusBadge status={detail.status} className="text-14" />
                </span>
              }
              customButtonClassName="flex"
              optionsClassName="min-w-36"
            >
              {CUSTOMER_REQUIREMENT_STATUSES.map((status) => (
                <CustomSelect.Option key={status} value={status}>
                  <CustomerRequirementStatusBadge status={status} />
                </CustomSelect.Option>
              ))}
            </CustomSelect>
          ) : (
            <CustomerRequirementStatusBadge status={detail.status} className="text-14" />
          )}
        </Row>
        {detail.status === "closed" && (
          <>
            <Row icon={CircleSlash} label="关闭原因">
              <DictionaryValue item={detail.close_reason_detail} />
            </Row>
            {detail.close_reason_note && (
              <Row icon={ListChecks} label="关闭原因说明">
                <span className="py-1.5 leading-[22px] break-words whitespace-pre-wrap">{detail.close_reason_note}</span>
              </Row>
            )}
          </>
        )}
        <Row icon={FolderClosed} label="模块" isEditing={isEditing}>
          {isEditing ? (
            <CustomerRequirementModuleSelect
              modules={modules}
              value={value.moduleId}
              onChange={(moduleId) => patch({ moduleId })}
              buttonClassName={EDIT_SELECT_BUTTON_CLASS}
            />
          ) : detail.module_id ? (
            <span className="truncate" title={modulePathMap.get(detail.module_id)}>
              {modulePathMap.get(detail.module_id) ?? "—"}
            </span>
          ) : (
            <Placeholder text="未归类" />
          )}
        </Row>
        <Row icon={UserRound} label="负责人" isEditing={isEditing}>
          {isEditing ? (
            <MemberDropdown
              multiple={false}
              value={value.ownerId}
              onChange={(next) => patch({ ownerId: next })}
              projectId={projectId}
              className="w-full min-w-0"
              placeholder="未设置"
              buttonVariant="border-with-text"
              buttonContainerClassName="w-full"
              buttonClassName={cn(EDIT_DROPDOWN_BUTTON_CLASS, "gap-2")}
              labelClassName="text-14"
              dropdownArrow
              dropdownArrowClassName={EDIT_DROPDOWN_ARROW_CLASS}
              showUserDetails
            />
          ) : owner ? (
            <Person user={owner} />
          ) : (
            <Placeholder />
          )}
        </Row>
        {dictionaryRow("source", "sourceId", "来源", Inbox)}
        {dictionaryRow("requirement_type", "requirementTypeId", "需求类型", Tag)}
        {dictionaryRow("priority", "priorityId", "优先级", Flag)}
        <Row icon={Lock} label="所属项目">
          <span className="truncate text-secondary">{getProjectById(projectId)?.name ?? "—"}</span>
        </Row>
      </Card>

      <Card title="评审">
        <Row icon={ShieldCheck} label="评审">
          <CustomerRequirementReviewBadge status={detail.review_status} />
        </Row>
        <Row icon={UserRoundCheck} label="评审人">
          {reviewers.length > 0 ? (
            <span className="truncate" title={reviewers.map((row) => row.reviewer_detail?.display_name).join("、")}>
              {reviewers.map((row) => row.reviewer_detail?.display_name ?? "—").join("、")}
            </span>
          ) : (
            <Placeholder text="—" />
          )}
        </Row>
        <Row icon={ListChecks} label="通过规则">
          {review ? getApprovalTypeLabel(review.approval_type, review.required_count) : <Placeholder text="—" />}
        </Row>
        <Row icon={CalendarClock} label="评审时间">
          {detail.reviewed_at ? (
            <span className="tabular-nums">{formatCustomerRequirementTime(detail.reviewed_at)}</span>
          ) : (
            <Placeholder text="—" />
          )}
        </Row>
      </Card>

      <Card title="记录">
        <Row icon={UserRoundPen} label="创建人">
          {creator ? <Person user={creator} /> : <Placeholder text="—" />}
        </Row>
        <Row icon={CalendarClock} label="创建时间">
          <span className="tabular-nums">{formatCustomerRequirementTime(detail.created_at)}</span>
        </Row>
        <Row icon={History} label="更新时间">
          <span className="tabular-nums">{formatCustomerRequirementTime(detail.updated_at)}</span>
        </Row>
      </Card>
    </aside>
  );
});
