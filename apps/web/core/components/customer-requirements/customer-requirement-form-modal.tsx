import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { ISearchIssueResponse, TProjectRequirement, TRequirementModule } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  MemberValueButton,
  ModalFieldLabel,
  ModalInlineError,
  PROPERTY_VALUE_CLASS,
  PropertyRailGroup,
  PropertyRailRow,
} from "@/components/common/form-modal";
import { AddWorkItemsModal } from "@/components/core/modals/add-work-items-modal";
import { DictionaryItemSelect } from "@/components/dropdowns/dictionary-item-select";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { RequirementPickerModal } from "@/components/requirements/requirement-picker-modal";
import { RiskFormAttachments } from "@/components/risks/form/risk-form-attachments";
import { getCustomerRequirementError } from "@/hooks/store/use-customer-requirements";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type {
  TCustomerRequirementDetail,
  TCustomerRequirementOptions,
  TCustomerRequirementWritePayload,
} from "@/types/customer-requirement";
import {
  CustomerRequirementRichTextEditor,
  areCustomerRequirementUploadsDone,
  discardCustomerRequirementAssetDeletions,
  flushCustomerRequirementAssetDeletions,
  isCustomerRequirementHtmlEmpty,
} from "./customer-requirement-rich-text";
import type { TLinkSelectionItem } from "./link-selection-group";
import { LinkSelectionGroup, mergeLinkSelection } from "./link-selection-group";
import { CustomerRequirementModuleSelect } from "./module-select";
import { useCustomerRequirementFormAttachments } from "./use-customer-requirement-form-attachments";

const service = new CustomerRequirementService();

type TFormValue = {
  title: string;
  descriptionHtml: string;
  acceptanceHtml: string;
  moduleId: string | null;
  ownerId: string | null;
  sourceId: string | null;
  requirementTypeId: string | null;
  priorityId: string | null;
};

const EMPTY_FORM: TFormValue = {
  title: "",
  descriptionHtml: "",
  acceptanceHtml: "",
  moduleId: null,
  ownerId: null,
  sourceId: null,
  requirementTypeId: null,
  priorityId: null,
};

/** 必填只有标题、描述两项 */
const REQUIRED_TOTAL = 2;

/** 编辑器里不放「按 / 使用命令」之类的占位字 */
const NO_PLACEHOLDER = () => "";

/** 右栏属性行：不带图标，字段名列收窄 */
const RAIL_ROW_CLASS = "min-h-10 grid-cols-[84px_minmax(0,1fr)]";

const UNSET = "未设置";

/**
 * 新建客户需求：两栏弹窗（同项目里「创建需求」、产品弹窗那一套）。
 *
 * - 左栏写内容：标题、描述（拿最多的高度）、验收标准、附件；右栏是浅底属性栏：
 *   「分类」（模块 / 需求类型 / 来源 / 优先级 / 负责人，值不画输入框）+「关联」（工作项 / 研发需求）。
 * - 所属项目就是当前项目，弹窗里不再显示；不放状态和评审：新建恒为「未开始」+「草稿」。
 * - 关联和附件一样先暂存：需求建好后挂上关联、逐个上传附件，这期间弹窗关不掉。
 *   关联没挂上（比如选的研发需求刚被关闭）不回滚需求本身，提示去详情里重新关联。
 *
 * 编辑不走这个弹窗：详情里「编辑 → 保存 / 取消」。
 */
export const CustomerRequirementFormModal = observer(function CustomerRequirementFormModal({
  isOpen,
  workspaceSlug,
  projectId,
  modules,
  options,
  defaultModuleId,
  onClose,
  onCreate,
}: {
  isOpen: boolean;
  workspaceSlug: string;
  projectId: string;
  modules: TRequirementModule[];
  options: TCustomerRequirementOptions;
  /** 左栏正选着的模块：新建时默认归到它下面 */
  defaultModuleId: string | null;
  onClose: () => void;
  /** 返回新建的需求：暂存的附件、关联要挂到它名下。失败直接抛出来，弹窗在页脚显示 */
  onCreate: (payload: TCustomerRequirementWritePayload) => Promise<TCustomerRequirementDetail>;
}) {
  const titleRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState<TFormValue>(EMPTY_FORM);
  /** 点过提交：缺的必填项开始标红 */
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** 新建成功后正在传暂存的附件：一共几个 */
  const [uploadTotal, setUploadTotal] = useState(0);
  /** 先选好、建成后再挂上的关联 */
  const [linkedIssues, setLinkedIssues] = useState<TLinkSelectionItem[]>([]);
  const [linkedRequirements, setLinkedRequirements] = useState<TLinkSelectionItem[]>([]);
  const [picker, setPicker] = useState<"issue" | "requirement" | null>(null);

  const attachments = useCustomerRequirementFormAttachments({ workspaceSlug, projectId, isOpen });
  const isUploading = uploadTotal > 0;
  const busy = isSubmitting || isUploading;
  const handleClose = () => {
    if (!busy) onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    discardCustomerRequirementAssetDeletions();
    setValue({ ...EMPTY_FORM, moduleId: defaultModuleId });
    setTouched(false);
    setServerError(null);
    setLinkedIssues([]);
    setLinkedRequirements([]);
    setPicker(null);
    // defaultModuleId 只在打开那一刻取一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const patch = (next: Partial<TFormValue>) => {
    setValue((current) => ({ ...current, ...next }));
    setServerError(null);
  };

  const hasTitle = value.title.trim().length > 0;
  const hasDescription = !isCustomerRequirementHtmlEmpty(value.descriptionHtml);
  const filled = Number(hasTitle) + Number(hasDescription);
  const titleError = touched && !hasTitle ? "请填写标题" : undefined;
  const descriptionError = touched && !hasDescription ? "请填写描述" : undefined;

  /** 需求建好后挂上暂存的关联；没挂上的收集成一句话，不抛 */
  const linkSelections = async (created: TCustomerRequirementDetail) => {
    const failures: string[] = [];
    if (linkedIssues.length > 0) {
      try {
        await service.linkIssues(
          workspaceSlug,
          projectId,
          created.id,
          linkedIssues.map((item) => item.id)
        );
      } catch (linkError) {
        failures.push(`工作项没关联上：${getCustomerRequirementError(linkError, "请稍后重试")}`);
      }
    }
    if (linkedRequirements.length > 0) {
      try {
        await service.linkDevRequirements(
          workspaceSlug,
          projectId,
          created.id,
          linkedRequirements.map((item) => item.id)
        );
      } catch (linkError) {
        failures.push(`研发需求没关联上：${getCustomerRequirementError(linkError, "请稍后重试")}`);
      }
    }
    if (failures.length > 0) {
      setToast({
        type: TOAST_TYPE.WARNING,
        title: `${created.code} 已创建，有关联没挂上`,
        message: `${failures.join("；")}。可以在详情里重新关联。`,
      });
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTouched(true);
    if (filled < REQUIRED_TOTAL) return;
    if (!areCustomerRequirementUploadsDone()) {
      setServerError("图片还在上传，稍等一下再提交");
      return;
    }
    setServerError(null);
    setIsSubmitting(true);
    try {
      const created = await onCreate({
        title: value.title.trim(),
        description_html: value.descriptionHtml,
        acceptance_criteria_html: value.acceptanceHtml,
        module_id: value.moduleId,
        owner_id: value.ownerId,
        source_id: value.sourceId,
        requirement_type_id: value.requirementTypeId,
        priority_id: value.priorityId,
      });
      // 填写时贴了又删掉的正文图片，需求建成了才真删
      void flushCustomerRequirementAssetDeletions(workspaceSlug, projectId, [
        created.description_html,
        created.acceptance_criteria_html,
      ]);
      await linkSelections(created);
      if (attachments.pendingCount > 0) {
        setUploadTotal(attachments.pendingCount);
        try {
          const failed = await attachments.uploadPending(created.id);
          if (failed.length > 0) {
            setToast({
              type: TOAST_TYPE.WARNING,
              title: `${failed.length} 个附件没有传上去，可以在详情里重新上传`,
              message: failed.join("、"),
            });
          }
        } finally {
          setUploadTotal(0);
        }
      }
      onClose();
    } catch (submitError) {
      setServerError(getCustomerRequirementError(submitError, "没有创建成功，请重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const pickerTargetLabel = value.title.trim() || "新建客户需求";

  const dictionaryRow = (
    field: "source" | "requirement_type" | "priority",
    key: "sourceId" | "requirementTypeId" | "priorityId",
    label: string
  ) => (
    <PropertyRailRow label={label} className={RAIL_ROW_CLASS}>
      {/* 字典下拉外层是 h-full，要包一层定高 */}
      <div className="h-8">
        <DictionaryItemSelect
          dictionary={options[field] ?? undefined}
          value={value[key]}
          onChange={(itemId) => patch({ [key]: itemId } as Partial<TFormValue>)}
          placeholder={UNSET}
          hideChevron
          triggerClassName="hover:bg-transparent"
          buttonClassName={PROPERTY_VALUE_CLASS}
        />
      </div>
    </PropertyRailRow>
  );

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={handleClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[70rem]"
      initialFocus={titleRef}
    >
      <form onSubmit={handleSubmit} className="flex h-[min(90vh,46.25rem)] min-h-0 flex-col text-left">
        <div className="flex h-15 shrink-0 items-center gap-2.5 border-b border-subtle pr-4 pl-7">
          <h2 className="text-18 font-semibold text-primary">新建客户需求</h2>
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            aria-label="关闭"
            className="ml-auto grid size-8 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary disabled:opacity-50"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* 左栏：内容 */}
          <div
            data-modal-wheel-scroll
            className="vertical-scrollbar scrollbar-sm flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-7 py-6"
          >
            <div className="min-w-0">
              <ModalFieldLabel htmlFor="customer-requirement-create-title" required>
                标题
              </ModalFieldLabel>
              <input
                ref={titleRef}
                id="customer-requirement-create-title"
                type="text"
                autoComplete="off"
                value={value.title}
                maxLength={255}
                aria-invalid={Boolean(titleError)}
                onChange={(event) => patch({ title: event.target.value })}
                className={cn(
                  "flex h-[42px] w-full min-w-0 items-center rounded-[10px] border border-subtle-1 bg-layer-2 px-3.5 text-16 font-medium text-primary outline-none hover:border-strong focus:border-accent-strong",
                  titleError && "border-danger-strong hover:border-danger-strong"
                )}
              />
              {titleError && <ModalInlineError message={titleError} />}
            </div>

            <div className="min-w-0">
              <ModalFieldLabel required>描述</ModalFieldLabel>
              <CustomerRequirementRichTextEditor
                editorId="create-description"
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                value={value.descriptionHtml}
                onChange={(html) => patch({ descriptionHtml: html })}
                placeholder={NO_PLACEHOLDER}
                hasError={Boolean(descriptionError)}
                minHeightClassName="min-h-[200px]"
              />
              {descriptionError && <ModalInlineError message={descriptionError} />}
            </div>

            <div className="min-w-0">
              <ModalFieldLabel>验收标准</ModalFieldLabel>
              <CustomerRequirementRichTextEditor
                editorId="create-acceptance"
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                value={value.acceptanceHtml}
                onChange={(html) => patch({ acceptanceHtml: html })}
                placeholder={NO_PLACEHOLDER}
              />
            </div>

            <RiskFormAttachments state={attachments} locked={busy} compact />
          </div>

          {/* 右栏：属性 + 关联 */}
          <aside
            data-modal-wheel-scroll
            className="vertical-scrollbar scrollbar-sm flex min-w-0 flex-col gap-5 border-subtle bg-surface-2 px-6 pt-5.5 pb-5 max-md:border-t md:w-[340px] md:shrink-0 md:overflow-y-auto md:border-l"
          >
            <PropertyRailGroup title="分类">
              <PropertyRailRow label="模块" className={RAIL_ROW_CLASS}>
                <CustomerRequirementModuleSelect
                  modules={modules}
                  value={value.moduleId}
                  onChange={(moduleId) => patch({ moduleId })}
                  buttonClassName={PROPERTY_VALUE_CLASS}
                />
              </PropertyRailRow>
              {dictionaryRow("requirement_type", "requirementTypeId", "需求类型")}
              {dictionaryRow("source", "sourceId", "来源")}
              {dictionaryRow("priority", "priorityId", "优先级")}
              <PropertyRailRow label="负责人" className={RAIL_ROW_CLASS}>
                <MemberDropdown
                  multiple={false}
                  projectId={projectId}
                  value={value.ownerId}
                  onChange={(next) => patch({ ownerId: next })}
                  buttonVariant="transparent-with-text"
                  className="w-full"
                  buttonContainerClassName="text-left"
                  button={<MemberValueButton userIds={value.ownerId ? [value.ownerId] : []} placeholder={UNSET} />}
                />
              </PropertyRailRow>
            </PropertyRailGroup>

            <div className="h-px shrink-0 bg-layer-3" aria-hidden />

            <PropertyRailGroup title="关联">
              <div className="flex flex-col gap-3">
                <LinkSelectionGroup
                  label="工作项"
                  items={linkedIssues}
                  disabled={busy}
                  onPick={() => setPicker("issue")}
                  onRemove={(id) => setLinkedIssues((current) => current.filter((item) => item.id !== id))}
                />
                <LinkSelectionGroup
                  label="研发需求"
                  items={linkedRequirements}
                  disabled={busy}
                  onPick={() => setPicker("requirement")}
                  onRemove={(id) => setLinkedRequirements((current) => current.filter((item) => item.id !== id))}
                />
              </div>
            </PropertyRailGroup>
          </aside>
        </div>

        {/* 页脚：上传进度 / 服务端错误 + 取消、创建。缺必填项只在各自框下提示 */}
        <div className="flex shrink-0 items-center gap-4 border-t border-subtle px-7 py-3.5">
          {isUploading ? (
            <span className="flex min-w-0 items-center gap-2 text-13 text-secondary">
              <LoaderCircle className="size-4 shrink-0 animate-spin text-accent-primary motion-reduce:animate-none" />
              <span className="truncate tabular-nums">
                需求已创建，正在上传附件 {attachments.settledCount}/{uploadTotal}
              </span>
            </span>
          ) : serverError ? (
            <span className="min-w-0 truncate text-13 font-medium text-danger-primary">{serverError}</span>
          ) : null}
          <div className="ml-auto flex shrink-0 gap-2.5">
            <Button type="button" variant="secondary" size="lg" onClick={handleClose} disabled={busy}>
              取消
            </Button>
            <Button type="submit" variant="primary" size="lg" loading={busy} disabled={busy}>
              创建
            </Button>
          </div>
        </div>
      </form>

      {/* 选择弹窗：需求还没建，候选不做排除，选重了按 id 去重 */}
      <AddWorkItemsModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        kind="customer_requirement"
        targetId={undefined}
        title="关联工作项"
        targetLabel={pickerTargetLabel}
        isOpen={picker === "issue"}
        handleClose={() => setPicker(null)}
        handleOnSubmit={async (rows: ISearchIssueResponse[]) => {
          setLinkedIssues((current) =>
            mergeLinkSelection(
              current,
              rows.map((row) => ({ id: row.id, code: `${row.project__identifier}-${row.sequence_id}`, title: row.name }))
            )
          );
        }}
      />
      <RequirementPickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={picker === "requirement"}
        targetKind="customer_requirement"
        targetLabel={pickerTargetLabel}
        exclude={{}}
        onClose={() => setPicker(null)}
        onSubmit={async (_ids, rows: TProjectRequirement[]) => {
          setLinkedRequirements((current) =>
            mergeLinkSelection(
              current,
              rows.map((row) => ({ id: row.id, code: row.display_id ?? "", title: row.title }))
            )
          );
        }}
      />
    </ModalCore>
  );
});
