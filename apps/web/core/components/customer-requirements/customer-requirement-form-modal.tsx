import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@plane/propel/button";
import { ChevronDownIcon, CloseIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementModule } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { ModalFieldLabel, ModalInlineError, PeopleValue } from "@/components/common/form-modal";
import { DictionaryItemSelect } from "@/components/dropdowns/dictionary-item-select";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { RiskFormAttachments } from "@/components/risks/form/risk-form-attachments";
import { getCustomerRequirementError } from "@/hooks/store/use-customer-requirements";
import { useMember } from "@/hooks/store/use-member";
import { useProject } from "@/hooks/store/use-project";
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
import { CustomerRequirementModuleSelect } from "./module-select";
import { useCustomerRequirementFormAttachments } from "./use-customer-requirement-form-attachments";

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

/** 带框的单行控件：标题输入和五个可选属性的下拉都按这个外形 */
const FIELD_BOX_CLASS =
  "flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-subtle-1 bg-layer-2 px-3 text-left text-14 font-normal text-primary hover:border-strong";

/** 编辑器里不放「按 / 使用命令」之类的占位字 */
const NO_PLACEHOLDER = () => "";

/** 负责人下拉的触发按钮：有人是头像 + 名字，没人是灰字「请选择」 */
const OwnerFieldButton = observer(function OwnerFieldButton({ userId }: { userId: string | null }) {
  const { getUserDetails } = useMember();
  const user = userId ? getUserDetails(userId) : undefined;
  return (
    <span className={FIELD_BOX_CLASS}>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {user ? <PeopleValue users={[user]} /> : <span className="truncate text-placeholder">请选择</span>}
      </span>
      <ChevronDownIcon className="size-3 shrink-0 text-secondary" aria-hidden="true" />
    </span>
  );
});

/**
 * 新建客户需求：单栏弹窗，顶部标题栏 + 正文 + 页脚（同本功能其他小弹窗的外壳）。
 *
 * - 正文自上而下：标题、六个属性（三列两行：所属项目带出不可改 / 模块 / 负责人 / 来源 / 需求类型 / 优先级）、
 *   描述、验收标准、附件。内容多了正文区滚动，标题栏和页脚不动。
 * - 不放状态和评审：新建恒为「未开始」+「草稿」。
 * - 附件先存在浏览器，需求建好后逐个上传，这期间弹窗关不掉；有失败照常关，提示去详情里重传。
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
  /** 返回新建的需求：暂存的附件要传到它名下。失败直接抛出来，弹窗在页脚显示 */
  onCreate: (payload: TCustomerRequirementWritePayload) => Promise<TCustomerRequirementDetail>;
}) {
  const { getProjectById } = useProject();
  const titleRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState<TFormValue>(EMPTY_FORM);
  /** 点过提交：缺的必填项开始标红 */
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** 新建成功后正在传暂存的附件：一共几个 */
  const [uploadTotal, setUploadTotal] = useState(0);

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

  const projectName = getProjectById(projectId)?.name ?? "";
  const dictionaryField = (
    field: "source" | "requirement_type" | "priority",
    key: "sourceId" | "requirementTypeId" | "priorityId",
    label: string
  ) => (
    <div className="min-w-0">
      <ModalFieldLabel>{label}</ModalFieldLabel>
      {/* 字典下拉外层是 h-full，要包一层定高 */}
      <div className="h-9">
        <DictionaryItemSelect
          dictionary={options[field] ?? undefined}
          value={value[key]}
          onChange={(itemId) => patch({ [key]: itemId } as Partial<TFormValue>)}
          placeholder="请选择"
          triggerClassName="rounded-lg hover:bg-transparent"
          buttonClassName={FIELD_BOX_CLASS}
        />
      </div>
    </div>
  );

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={handleClose}
      position={EModalPosition.TOP}
      width={EModalWidth.XXXXL}
      className="rounded-2xl"
      initialFocus={titleRef}
    >
      {/* 最大高度扣掉 ModalCore TOP 位置的上下外边距，否则弹窗比视口高，滚轮会把整个弹窗带着跑 */}
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[calc(100vh-5rem)] min-h-0 flex-col text-left md:max-h-[calc(100vh-10rem)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-subtle py-3.5 pr-4 pl-7">
          <h2 className="text-18 font-semibold text-primary">新建客户需求</h2>
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            aria-label="关闭"
            className="grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary disabled:opacity-50"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div
          data-modal-wheel-scroll
          className="vertical-scrollbar scrollbar-sm flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-7 py-6"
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
                FIELD_BOX_CLASS,
                "h-10 text-16 font-medium outline-none focus:border-accent-strong",
                titleError && "border-danger-strong hover:border-danger-strong"
              )}
            />
            {titleError && <ModalInlineError message={titleError} />}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="min-w-0">
              <ModalFieldLabel>所属项目</ModalFieldLabel>
              <span className="flex h-9 min-w-0 items-center rounded-lg bg-layer-1 px-3 text-14 text-secondary">
                <span className="truncate">{projectName}</span>
              </span>
            </div>
            <div className="min-w-0">
              <ModalFieldLabel>模块</ModalFieldLabel>
              <CustomerRequirementModuleSelect
                modules={modules}
                value={value.moduleId}
                onChange={(moduleId) => patch({ moduleId })}
                buttonClassName={FIELD_BOX_CLASS}
                showChevron
              />
            </div>
            <div className="min-w-0">
              <ModalFieldLabel>负责人</ModalFieldLabel>
              <MemberDropdown
                multiple={false}
                projectId={projectId}
                value={value.ownerId}
                onChange={(next) => patch({ ownerId: next })}
                buttonVariant="transparent-with-text"
                // 外层默认 h-full，会被网格格子撑高、按钮跟着下沉；钉成控件高度
                className="h-9 w-full"
                buttonContainerClassName="text-left"
                button={<OwnerFieldButton userId={value.ownerId} />}
              />
            </div>
            {dictionaryField("source", "sourceId", "来源")}
            {dictionaryField("requirement_type", "requirementTypeId", "需求类型")}
            {dictionaryField("priority", "priorityId", "优先级")}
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
              tall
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
    </ModalCore>
  );
});
