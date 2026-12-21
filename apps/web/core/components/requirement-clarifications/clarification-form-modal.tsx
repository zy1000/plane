import { useEffect, useState } from "react";
import { observer } from "mobx-react";
import { X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TDataDictionary,
  TRequirementClarificationDetail,
  TRequirementClarificationScope,
  TRequirementClarificationStatus,
  TRequirementClarificationWritePayload,
} from "@plane/types";
import { CustomSelect, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn, renderFormattedPayloadDate } from "@plane/utils";
import {
  MemberValueButton,
  ModalFieldLabel,
  ModalInlineError,
  PROPERTY_VALUE_CLASS,
  PropertyRailGroup,
  PropertyRailRow,
} from "@/components/common/form-modal";
import type { TLinkSelectionItem } from "@/components/customer-requirements/link-selection-group";
import { mergeLinkSelection } from "@/components/customer-requirements/link-selection-group";
import { DateDropdown } from "@/components/dropdowns/date";
import { DictionaryMultiItemSelect } from "@/components/dropdowns/dictionary-multi-item-select";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { RiskFormAttachments } from "@/components/risks/form/risk-form-attachments";
import { getClarificationError } from "@/hooks/store/use-requirement-clarifications";
import { useUser } from "@/hooks/store/user";
import {
  ClarificationRequirementPickerModal,
  type TClarificationRequirementSelection,
} from "./clarification-requirement-picker-modal";
import {
  ClarificationRichTextEditor,
  areClarificationUploadsDone,
  discardClarificationAssetDeletions,
  flushClarificationAssetDeletions,
  isClarificationHtmlEmpty,
} from "./clarification-rich-text";
import {
  CLARIFICATION_STATUSES,
  CLARIFICATION_STATUS_LABEL,
  ClarificationStatusBadge,
  todayDateString,
} from "./constants";
import { useClarificationFormAttachments } from "./use-clarification-form-attachments";

type TFormValue = {
  originalRequirementHtml: string;
  questionHtml: string;
  answerHtml: string;
  remark: string;
  status: TRequirementClarificationStatus;
  assigneeId: string | null;
  proposerId: string | null;
  openDate: string;
  closeDate: string | null;
  productCategoryIds: string[];
  refDoc: string;
};

const NO_PLACEHOLDER = () => "";
const RAIL_ROW_CLASS = "min-h-10 grid-cols-[84px_minmax(0,1fr)]";

const toDateStr = (val: Date | null): string | null => {
  if (!val) return null;
  return renderFormattedPayloadDate(val) ?? null;
};

export const ClarificationFormModal = observer(function ClarificationFormModal({
  isOpen,
  workspaceSlug,
  scope,
  productCategoryDictionary,
  onClose,
  onCreate,
}: {
  isOpen: boolean;
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  productCategoryDictionary: TDataDictionary | null;
  onClose: () => void;
  onCreate: (payload: TRequirementClarificationWritePayload) => Promise<TRequirementClarificationDetail>;
}) {
  const { data: currentUser } = useUser();
  const projectId = scope.kind === "project" ? scope.projectId : undefined;

  const [value, setValue] = useState<TFormValue>(() => ({
    originalRequirementHtml: "",
    questionHtml: "",
    answerHtml: "",
    remark: "",
    status: "open",
    assigneeId: null,
    proposerId: currentUser?.id ?? null,
    openDate: todayDateString(),
    closeDate: null,
    productCategoryIds: [],
    refDoc: "",
  }));
  const [selectedDevReqs, setSelectedDevReqs] = useState<TLinkSelectionItem[]>([]);
  const [selectedCustReqs, setSelectedCustReqs] = useState<TLinkSelectionItem[]>([]);
  const [isReqPickerOpen, setIsReqPickerOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const attachments = useClarificationFormAttachments({ workspaceSlug, scope, isOpen });

  useEffect(() => {
    if (!isOpen) return;
    discardClarificationAssetDeletions();
    setValue({
      originalRequirementHtml: "",
      questionHtml: "",
      answerHtml: "",
      remark: "",
      status: "open",
      assigneeId: null,
      proposerId: currentUser?.id ?? null,
      openDate: todayDateString(),
      closeDate: null,
      productCategoryIds: [],
      refDoc: "",
    });
    setSelectedDevReqs([]);
    setSelectedCustReqs([]);
    setErrors({});
    setSubmitError(null);
  }, [isOpen, currentUser?.id]);

  const handleStatusChange = (nextStatus: TRequirementClarificationStatus) => {
    setValue((prev) => {
      let nextCloseDate = prev.closeDate;
      if (nextStatus === "closed" && prev.status !== "closed" && !nextCloseDate) {
        nextCloseDate = todayDateString();
      } else if (prev.status === "closed" && nextStatus !== "closed") {
        nextCloseDate = null;
      }
      return { ...prev, status: nextStatus, closeDate: nextCloseDate };
    });
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;
    const nextErrors: Record<string, string> = {};
    if (isClarificationHtmlEmpty(value.originalRequirementHtml)) nextErrors.originalRequirementHtml = "请填写原始需求";
    if (isClarificationHtmlEmpty(value.questionHtml)) nextErrors.questionHtml = "请填写问题";
    if (!value.assigneeId) nextErrors.assigneeId = "请选择负责人";
    if (!value.proposerId) nextErrors.proposerId = "请选择提出人";
    if (!value.openDate) nextErrors.openDate = "请选择提出日期";
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    if (!areClarificationUploadsDone()) {
      setSubmitError("富文本内仍有图片正在上传，请稍候再试。");
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const created = await onCreate({
        open_date: value.openDate,
        proposer_id: value.proposerId!,
        assignee_id: value.assigneeId!,
        status: value.status,
        close_date: value.closeDate,
        ref_doc: value.refDoc.trim(),
        original_requirement_html: value.originalRequirementHtml,
        question_html: value.questionHtml,
        answer_html: value.answerHtml,
        remark: value.remark,
        product_category_ids: value.productCategoryIds,
        dev_requirement_ids: selectedDevReqs.map((r) => r.id),
        ...(scope.kind === "project" ? { customer_requirement_ids: selectedCustReqs.map((r) => r.id) } : {}),
      });

      await flushClarificationAssetDeletions(workspaceSlug, scope, [
        value.originalRequirementHtml,
        value.questionHtml,
        value.answerHtml,
      ]);

      if (attachments.pendingCount > 0) {
        const failedNames = await attachments.uploadPending(created.id);
        if (failedNames.length > 0) {
          setToast({
            type: TOAST_TYPE.WARNING,
            title: `${created.code} 已创建`,
            message: `以下附件上传失败：${failedNames.join("、")}`,
          });
        } else {
          setToast({ type: TOAST_TYPE.SUCCESS, title: `已创建需求澄清 ${created.code}` });
        }
      } else {
        setToast({ type: TOAST_TYPE.SUCCESS, title: `已创建需求澄清 ${created.code}` });
      }
      onClose();
    } catch (error) {
      setSubmitError(getClarificationError(error, "创建失败，请重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const canClose = !isSubmitting && !attachments.isUploading;

  return (
    <>
      <ModalCore
        isOpen={isOpen}
        handleClose={() => canClose && onClose()}
        position={EModalPosition.CENTER}
        width={EModalWidth.XXXXL}
        className="rounded-2xl sm:max-w-[70rem]"
      >
        <div className="flex h-[min(90vh,48rem)] min-h-0 flex-col overflow-hidden">
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-subtle px-5">
            <h2 className="text-16 font-semibold text-primary">新建需求澄清</h2>
            <button
              type="button"
              disabled={!canClose}
              onClick={onClose}
              aria-label="关闭"
              className="grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-2 hover:text-primary disabled:opacity-40"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* 左栏：原始需求 / 问题 / 回复 / 备注 / 附件 */}
            <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
              <div className="flex flex-col gap-1.5">
                <ModalFieldLabel required>原始需求</ModalFieldLabel>
                <ClarificationRichTextEditor
                  editorId="create-orig"
                  workspaceSlug={workspaceSlug}
                  scope={scope}
                  value={value.originalRequirementHtml}
                  onChange={(html) => {
                    setValue((prev) => ({ ...prev, originalRequirementHtml: html }));
                    if (errors.originalRequirementHtml) setErrors((e) => ({ ...e, originalRequirementHtml: "" }));
                  }}
                  placeholder={NO_PLACEHOLDER}
                  hasError={Boolean(errors.originalRequirementHtml)}
                  minHeightClassName="min-h-[120px]"
                />
                {errors.originalRequirementHtml && <ModalInlineError message={errors.originalRequirementHtml} />}
              </div>

              <div className="flex flex-col gap-1.5">
                <ModalFieldLabel required>问题</ModalFieldLabel>
                <ClarificationRichTextEditor
                  editorId="create-question"
                  workspaceSlug={workspaceSlug}
                  scope={scope}
                  value={value.questionHtml}
                  onChange={(html) => {
                    setValue((prev) => ({ ...prev, questionHtml: html }));
                    if (errors.questionHtml) setErrors((e) => ({ ...e, questionHtml: "" }));
                  }}
                  placeholder={NO_PLACEHOLDER}
                  hasError={Boolean(errors.questionHtml)}
                  minHeightClassName="min-h-[120px]"
                />
                {errors.questionHtml && <ModalInlineError message={errors.questionHtml} />}
              </div>

              <div className="flex flex-col gap-1.5">
                <ModalFieldLabel>回复</ModalFieldLabel>
                <ClarificationRichTextEditor
                  editorId="create-answer"
                  workspaceSlug={workspaceSlug}
                  scope={scope}
                  value={value.answerHtml}
                  onChange={(html) => setValue((prev) => ({ ...prev, answerHtml: html }))}
                  placeholder={NO_PLACEHOLDER}
                  minHeightClassName="min-h-[96px]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <ModalFieldLabel>备注</ModalFieldLabel>
                <textarea
                  rows={2}
                  value={value.remark}
                  onChange={(e) => setValue((prev) => ({ ...prev, remark: e.target.value }))}
                  placeholder="请输入备注"
                  className="w-full rounded-md border border-subtle-1 bg-layer-2 px-3 py-2 text-13 text-primary outline-none placeholder:text-placeholder hover:border-strong focus:border-accent-strong"
                />
              </div>

              <RiskFormAttachments state={attachments} locked={isSubmitting || attachments.isUploading} compact />
            </div>

            {/* 右栏：基本信息 + 关联需求 */}
            <aside className="flex w-[340px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-subtle bg-layer-1 px-5 py-4">
              <PropertyRailGroup title="基本信息">
                <PropertyRailRow label="状态" required className={RAIL_ROW_CLASS}>
                  <CustomSelect
                    value={value.status}
                    onChange={(next: TRequirementClarificationStatus) => handleStatusChange(next)}
                    className="w-full"
                    customButtonClassName="w-full"
                    customButton={
                      <span className={cn(PROPERTY_VALUE_CLASS, "whitespace-nowrap")}>
                        <ClarificationStatusBadge status={value.status} />
                      </span>
                    }
                  >
                    {CLARIFICATION_STATUSES.map((st) => (
                      <CustomSelect.Option key={st} value={st}>
                        {CLARIFICATION_STATUS_LABEL[st]}
                      </CustomSelect.Option>
                    ))}
                  </CustomSelect>
                </PropertyRailRow>

                <PropertyRailRow label="负责人" required className={RAIL_ROW_CLASS}>
                  <div className="w-full">
                    <MemberDropdown
                      projectId={projectId}
                      value={value.assigneeId}
                      onChange={(next) => {
                        setValue((prev) => ({ ...prev, assigneeId: (next as string) || null }));
                        if (errors.assigneeId) setErrors((e) => ({ ...e, assigneeId: "" }));
                      }}
                      multiple={false}
                      buttonVariant="transparent-with-text"
                      button={
                        <MemberValueButton
                          userIds={value.assigneeId ? [value.assigneeId] : []}
                          placeholder="未设置"
                          error={errors.assigneeId || null}
                        />
                      }
                      className="h-9 w-full"
                    />
                    {errors.assigneeId && <ModalInlineError message={errors.assigneeId} />}
                  </div>
                </PropertyRailRow>

                <PropertyRailRow label="提出人" required className={RAIL_ROW_CLASS}>
                  <div className="w-full">
                    <MemberDropdown
                      projectId={projectId}
                      value={value.proposerId}
                      onChange={(next) => {
                        setValue((prev) => ({ ...prev, proposerId: (next as string) || null }));
                        if (errors.proposerId) setErrors((e) => ({ ...e, proposerId: "" }));
                      }}
                      multiple={false}
                      buttonVariant="transparent-with-text"
                      button={
                        <MemberValueButton
                          userIds={value.proposerId ? [value.proposerId] : []}
                          placeholder="未设置"
                          error={errors.proposerId || null}
                        />
                      }
                      className="h-9 w-full"
                    />
                    {errors.proposerId && <ModalInlineError message={errors.proposerId} />}
                  </div>
                </PropertyRailRow>

                <PropertyRailRow label="提出日期" required className={RAIL_ROW_CLASS}>
                  <DateDropdown
                    value={value.openDate}
                    onChange={(dt) => {
                      const next = toDateStr(dt);
                      if (next) setValue((prev) => ({ ...prev, openDate: next }));
                    }}
                    isClearable={false}
                    hideIcon
                    formatToken="yyyy-MM-dd"
                    buttonVariant="transparent-with-text"
                    buttonClassName={PROPERTY_VALUE_CLASS}
                    placeholder="选择日期"
                  />
                </PropertyRailRow>

                <PropertyRailRow label="关闭日期" className={RAIL_ROW_CLASS}>
                  <DateDropdown
                    value={value.closeDate}
                    onChange={(dt) => setValue((prev) => ({ ...prev, closeDate: toDateStr(dt) }))}
                    isClearable
                    hideIcon
                    formatToken="yyyy-MM-dd"
                    buttonVariant="transparent-with-text"
                    buttonClassName={PROPERTY_VALUE_CLASS}
                    placeholder="未设置"
                  />
                </PropertyRailRow>

                <PropertyRailRow label="产品类别" className="min-h-10 grid-cols-[84px_minmax(0,1fr)] items-start">
                  <DictionaryMultiItemSelect
                    dictionary={productCategoryDictionary}
                    value={value.productCategoryIds}
                    onChange={(ids) => setValue((prev) => ({ ...prev, productCategoryIds: ids }))}
                    placeholder="未设置"
                    hideChevron
                    className="-ml-2.5 w-[calc(100%+0.625rem)]"
                    buttonClassName="border-transparent bg-transparent px-2.5 hover:border-subtle hover:bg-surface-1"
                  />
                </PropertyRailRow>

                <PropertyRailRow label="参考文档" className={RAIL_ROW_CLASS}>
                  <input
                    type="text"
                    value={value.refDoc}
                    onChange={(e) => setValue((prev) => ({ ...prev, refDoc: e.target.value }))}
                    placeholder="文档名称"
                    className="-ml-2.5 h-8 w-[calc(100%+0.625rem)] rounded-lg border border-transparent bg-transparent px-2.5 text-14 text-primary outline-none placeholder:text-placeholder hover:border-subtle hover:bg-surface-1 focus:border-accent-strong focus:bg-surface-1"
                  />
                </PropertyRailRow>
              </PropertyRailGroup>

              <PropertyRailGroup title="关联需求">
                <div className="flex flex-col gap-1.5">
                  <div className="flex h-7 items-center justify-between text-13 text-tertiary">
                    <span>{scope.kind === "project" ? "研发 / 客户需求" : "研发需求"}</span>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => setIsReqPickerOpen(true)}
                      className="rounded px-1 text-12 font-medium text-accent-primary hover:underline disabled:opacity-50"
                    >
                      选择
                    </button>
                  </div>
                  {[
                    ...selectedDevReqs.map((item) => ({ ...item, kind: "dev" as const })),
                    ...selectedCustReqs.map((item) => ({ ...item, kind: "customer" as const })),
                  ].map((item) => (
                    <div
                      key={`${item.kind}:${item.id}`}
                      className="flex h-8 min-w-0 items-center gap-1.5 rounded-md border border-subtle bg-surface-1 pr-1 pl-2 text-12"
                    >
                      {scope.kind === "project" && (
                        <span
                          className={cn(
                            "shrink-0 rounded px-1 py-0.5 text-10 font-medium",
                            item.kind === "customer"
                              ? "bg-accent-subtle text-accent-primary"
                              : "bg-layer-2 text-secondary"
                          )}
                        >
                          {item.kind === "customer" ? "客户" : "研发"}
                        </span>
                      )}
                      <span className="font-mono shrink-0 text-11 text-tertiary">{item.code}</span>
                      <span className="min-w-0 flex-1 truncate text-primary" title={item.title}>
                        {item.title}
                      </span>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        aria-label={`移除 ${item.code}`}
                        onClick={() =>
                          item.kind === "dev"
                            ? setSelectedDevReqs((curr) => curr.filter((x) => x.id !== item.id))
                            : setSelectedCustReqs((curr) => curr.filter((x) => x.id !== item.id))
                        }
                        className="grid size-5.5 shrink-0 place-items-center rounded text-placeholder hover:bg-layer-1 hover:text-secondary disabled:opacity-50"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </PropertyRailGroup>
            </aside>
          </div>

          <div className="flex h-14 shrink-0 items-center justify-between border-t border-subtle px-5">
            <div className="min-w-0 flex-1 pr-4">
              {submitError && <span className="text-12 text-danger-primary">{submitError}</span>}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="xl" disabled={!canClose} onClick={onClose}>
                取消
              </Button>
              <Button variant="primary" size="xl" loading={isSubmitting} onClick={() => void handleSubmit()}>
                创建
              </Button>
            </div>
          </div>
        </div>
      </ModalCore>

      <ClarificationRequirementPickerModal
        workspaceSlug={workspaceSlug}
        scope={scope}
        isOpen={isReqPickerOpen}
        targetLabel="新建需求澄清"
        excludeDevRequirementIds={selectedDevReqs.map((r) => r.id)}
        excludeCustomerRequirementIds={selectedCustReqs.map((r) => r.id)}
        onClose={() => setIsReqPickerOpen(false)}
        onSubmit={(selection: TClarificationRequirementSelection) => {
          if (selection.devRequirements.length > 0) {
            setSelectedDevReqs((curr) => mergeLinkSelection(curr, selection.devRequirements));
          }
          if (selection.customerRequirements.length > 0) {
            setSelectedCustReqs((curr) => mergeLinkSelection(curr, selection.customerRequirements));
          }
        }}
      />
    </>
  );
});
