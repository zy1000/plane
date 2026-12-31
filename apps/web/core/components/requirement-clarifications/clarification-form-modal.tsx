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
  CLARIFICATION_FIELD_LABELS,
  CLARIFICATION_STATUSES,
  CLARIFICATION_STATUS_LABEL,
  ClarificationStatusBadge,
  todayDateString,
} from "./constants";
import { useClarificationFormAttachments } from "./use-clarification-form-attachments";

export type TClarificationFormSeed = {
  originalRequirementHtml?: string;
  questionHtml?: string;
  refDoc?: string;
  pageSection?: string;
  assigneeId?: string | null;
  devRequirements?: TLinkSelectionItem[];
  customerRequirements?: TLinkSelectionItem[];
  productCategoryIds?: string[];
  modalTitle?: string;
};

type TFormValue = {
  originalRequirementHtml: string;
  questionHtml: string;
  answerHtml: string;
  remark: string;
  status: TRequirementClarificationStatus;
  assigneeId: string | null;
  proposerIds: string[];
  openDate: string;
  closeDate: string | null;
  productCategoryIds: string[];
  refDoc: string;
  pageSection: string;
};

const NO_PLACEHOLDER = () => "";
const RAIL_ROW_CLASS = "min-h-10 grid-cols-[156px_minmax(0,1fr)]";

const toDateStr = (val: Date | null): string | null => {
  if (!val) return null;
  return renderFormattedPayloadDate(val) ?? null;
};

export const ClarificationFormModal = observer(function ClarificationFormModal({
  isOpen,
  workspaceSlug,
  scope,
  productCategoryDictionary,
  initialSeed,
  onClose,
  onCreate,
}: {
  isOpen: boolean;
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  productCategoryDictionary: TDataDictionary | null;
  initialSeed?: TClarificationFormSeed | null;
  onClose: () => void;
  onCreate: (payload: TRequirementClarificationWritePayload) => Promise<TRequirementClarificationDetail>;
}) {
  const { data: currentUser } = useUser();
  const projectId = scope.kind === "project" ? scope.projectId : undefined;

  const [value, setValue] = useState<TFormValue>(() => ({
    originalRequirementHtml: initialSeed?.originalRequirementHtml ?? "",
    questionHtml: initialSeed?.questionHtml ?? "",
    answerHtml: "",
    remark: "",
    status: "open",
    assigneeId: initialSeed?.assigneeId ?? null,
    proposerIds: currentUser?.id ? [currentUser.id] : [],
    openDate: todayDateString(),
    closeDate: null,
    productCategoryIds: initialSeed?.productCategoryIds ?? [],
    refDoc: initialSeed?.refDoc ?? "",
    pageSection: initialSeed?.pageSection ?? "",
  }));
  const [selectedDevReqs, setSelectedDevReqs] = useState<TLinkSelectionItem[]>(() => initialSeed?.devRequirements ?? []);
  const [selectedCustReqs, setSelectedCustReqs] = useState<TLinkSelectionItem[]>(
    () => initialSeed?.customerRequirements ?? []
  );
  const [isReqPickerOpen, setIsReqPickerOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const attachments = useClarificationFormAttachments({ workspaceSlug, scope, isOpen });

  useEffect(() => {
    if (!isOpen) {
      setIsReqPickerOpen(false);
      return;
    }
    discardClarificationAssetDeletions();
    setValue({
      originalRequirementHtml: initialSeed?.originalRequirementHtml ?? "",
      questionHtml: initialSeed?.questionHtml ?? "",
      answerHtml: "",
      remark: "",
      status: "open",
      assigneeId: initialSeed?.assigneeId ?? null,
      proposerIds: currentUser?.id ? [currentUser.id] : [],
      openDate: todayDateString(),
      closeDate: null,
      productCategoryIds: initialSeed?.productCategoryIds ?? [],
      refDoc: initialSeed?.refDoc ?? "",
      pageSection: initialSeed?.pageSection ?? "",
    });
    setSelectedDevReqs(initialSeed?.devRequirements ?? []);
    setSelectedCustReqs(initialSeed?.customerRequirements ?? []);
    setErrors({});
    setSubmitError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    if (isClarificationHtmlEmpty(value.questionHtml)) {
      nextErrors.questionHtml = `请填写 ${CLARIFICATION_FIELD_LABELS.question}`;
    }
    if (!value.assigneeId) nextErrors.assigneeId = `请选择 ${CLARIFICATION_FIELD_LABELS.assignee}`;
    if (value.proposerIds.length === 0) nextErrors.proposerIds = `请选择 ${CLARIFICATION_FIELD_LABELS.proposer}`;
    if (!value.openDate) nextErrors.openDate = `请选择 ${CLARIFICATION_FIELD_LABELS.open_date}`;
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
        proposer_ids: value.proposerIds,
        assignee_id: value.assigneeId!,
        status: value.status,
        close_date: value.closeDate,
        ref_doc: value.refDoc.trim(),
        page_section: value.pageSection.trim(),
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
    <ModalCore
      isOpen={isOpen}
      handleClose={() => canClose && !isReqPickerOpen && onClose()}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[74rem]"
    >
      <div className="flex h-[min(90vh,48rem)] min-h-0 flex-col overflow-hidden">
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-subtle px-5">
            <h2 className="text-16 font-semibold text-primary">{initialSeed?.modalTitle ?? "新建需求澄清"}</h2>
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
            {/* 左栏：Original Requirement / Question / Reply / Comments / 附件 */}
            <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
              <div className="flex flex-col gap-1.5">
                <ModalFieldLabel>{CLARIFICATION_FIELD_LABELS.original_requirement}</ModalFieldLabel>
                <ClarificationRichTextEditor
                  editorId="create-orig"
                  workspaceSlug={workspaceSlug}
                  scope={scope}
                  value={value.originalRequirementHtml}
                  onChange={(html) => {
                    setValue((prev) => ({ ...prev, originalRequirementHtml: html }));
                  }}
                  placeholder={NO_PLACEHOLDER}
                  minHeightClassName="min-h-[120px]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <ModalFieldLabel required>{CLARIFICATION_FIELD_LABELS.question}</ModalFieldLabel>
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
                <ModalFieldLabel>{CLARIFICATION_FIELD_LABELS.answer}</ModalFieldLabel>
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
                <ModalFieldLabel>{CLARIFICATION_FIELD_LABELS.remark}</ModalFieldLabel>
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
            <aside className="flex w-[392px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-subtle bg-layer-1 px-5 py-4">
              <PropertyRailGroup title="基本信息">
                <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.status} required className={RAIL_ROW_CLASS}>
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

                <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.assignee} required className={RAIL_ROW_CLASS}>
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

                <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.proposer} required className={RAIL_ROW_CLASS}>
                  <div className="w-full">
                    <MemberDropdown
                      projectId={projectId}
                      value={value.proposerIds}
                      onChange={(next) => {
                        const list = Array.isArray(next) ? next.filter(Boolean) : next ? [next] : [];
                        setValue((prev) => ({ ...prev, proposerIds: list }));
                        if (errors.proposerIds) setErrors((e) => ({ ...e, proposerIds: "" }));
                      }}
                      multiple
                      buttonVariant="transparent-with-text"
                      button={
                        <MemberValueButton
                          userIds={value.proposerIds}
                          placeholder="未设置"
                          error={errors.proposerIds || null}
                        />
                      }
                      className="h-9 w-full"
                    />
                    {errors.proposerIds && <ModalInlineError message={errors.proposerIds} />}
                  </div>
                </PropertyRailRow>

                <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.open_date} required className={RAIL_ROW_CLASS}>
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

                <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.close_date} className={RAIL_ROW_CLASS}>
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

                <PropertyRailRow
                  label={CLARIFICATION_FIELD_LABELS.product_categories}
                  className="min-h-10 grid-cols-[156px_minmax(0,1fr)] items-start"
                >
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

                <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.ref_doc} className={RAIL_ROW_CLASS}>
                  <input
                    type="text"
                    value={value.refDoc}
                    onChange={(e) => setValue((prev) => ({ ...prev, refDoc: e.target.value }))}
                    placeholder="文档名称"
                    className="-ml-2.5 h-8 w-[calc(100%+0.625rem)] rounded-lg border border-transparent bg-transparent px-2.5 text-14 text-primary outline-none placeholder:text-placeholder hover:border-subtle hover:bg-surface-1 focus:border-accent-strong focus:bg-surface-1"
                  />
                </PropertyRailRow>

                <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.page_section} className={RAIL_ROW_CLASS}>
                  <input
                    type="text"
                    value={value.pageSection}
                    onChange={(e) => setValue((prev) => ({ ...prev, pageSection: e.target.value }))}
                    placeholder="例如 P12 / 3.4"
                    className="-ml-2.5 h-8 w-[calc(100%+0.625rem)] rounded-lg border border-transparent bg-transparent px-2.5 text-14 text-primary outline-none placeholder:text-placeholder hover:border-subtle hover:bg-surface-1 focus:border-accent-strong focus:bg-surface-1"
                  />
                </PropertyRailRow>
              </PropertyRailGroup>

              <PropertyRailGroup title={CLARIFICATION_FIELD_LABELS.linked_requirements}>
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

      {/* 必须渲染在外层 ModalCore 内部，Headless UI Dialog 才能通过 StackContext 识别嵌套弹窗，避免点击子框触发外层 outside-click 关闭 */}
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
    </ModalCore>
  );
});
