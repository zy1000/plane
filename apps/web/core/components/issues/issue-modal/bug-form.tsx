"use client";

import type { FC } from "react";
import React, { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { FormProvider, useForm } from "react-hook-form";
import { ETabIndices, DEFAULT_WORK_ITEM_FORM_VALUES } from "@plane/constants";
import type { EditorRefApi } from "@plane/editor";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TIssue } from "@plane/types";
import { ModalFullscreenButton, useModalFullscreen } from "@plane/ui";
import {
  cn,
  convertWorkItemDataToSearchResponse,
  getUpdateFormDataForReset,
  getTextContent,
  getTabIndex,
  withDefaultAssigneeIds,
} from "@plane/utils";
import { isTemplateRichTextEmpty } from "@/components/editor/rich-text";
import {
  DescriptionTemplateConfirm,
  IssueDefaultProperties,
  IssueDescriptionEditor,
  IssueExtraFields,
  IssueParentTag,
  IssueProjectSelect,
  IssueTitleInput,
} from "@/components/issues/issue-modal/components";
import { useIssueModal } from "@/hooks/context/use-issue-modal";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProject } from "@/hooks/store/use-project";
import { useProjectIssueTypes } from "@/hooks/store/use-project-issue-types";
import { useProjectState } from "@/hooks/store/use-project-state";
import { useUser } from "@/hooks/store/user/user-user";
import { useIssueDescriptionTemplate } from "@/hooks/use-issue-description-template";
import { usePlatformOS } from "@/hooks/use-platform-os";
import { useProjectIssueProperties } from "@/hooks/use-project-issue-properties";
import { DeDupeButtonRoot } from "@/plane-web/components/de-dupe/de-dupe-button";
import { DuplicateModalRoot } from "@/plane-web/components/de-dupe/duplicate-modal";
import { WorkItemTemplateSelect } from "@/plane-web/components/issues/issue-modal";
import { useDebouncedDuplicateIssues } from "@/plane-web/hooks/use-debounced-duplicate-issues";
import { ChevronRight } from "lucide-react";
import { IssueTypeSelect } from "@/plane-web/components/issues/issue-modal";
import { IssueService } from "@/services/issue/issue.service";
import { getIssueLayoutErrors } from "@/utils/issue-type-layout";

export interface BugIssueFormProps {
  data?: Partial<TIssue>;
  issueTitleRef: React.MutableRefObject<HTMLInputElement | null>;
  onAssetUpload: (assetId: string) => void;
  onChange?: (formData: Partial<TIssue> | null) => void;
  onClose: () => void;
  onSubmit: (values: Partial<TIssue>, is_draft_issue?: boolean) => Promise<void>;
  projectId: string;
  isDraft: boolean;
  moveToIssue?: boolean;
  modalTitle?: string;
  primaryButtonText?: {
    default: string;
    loading: string;
  };
  isDuplicateModalOpen: boolean;
  handleDuplicateIssueModal: (isOpen: boolean) => void;
  handleDraftAndClose?: () => void;
  isProjectSelectionDisabled?: boolean;
  showActionButtons?: boolean;
  dataResetProperties?: any[];
  initialDescriptionHtml?: string;
}

export const BugIssueFormRoot: FC<BugIssueFormProps> = observer((props) => {
  const { t } = useTranslation();
  const {
    data,
    issueTitleRef,
    onAssetUpload,
    onChange,
    onClose,
    onSubmit,
    projectId: defaultProjectId,
    isDraft,
    moveToIssue = false,
    modalTitle = `${data?.id ? t("update") : isDraft ? t("create_a_draft") : t("create_new_issue")}`,
    primaryButtonText = {
      default: `${data?.id ? t("update") : isDraft ? t("save_to_drafts") : t("save")}`,
      loading: `${data?.id ? t("updating") : t("saving")}`,
    },
    isDuplicateModalOpen,
    handleDuplicateIssueModal,
    handleDraftAndClose,
    isProjectSelectionDisabled = false,
    showActionButtons = true,
    dataResetProperties = [],
    initialDescriptionHtml,
  } = props;

  const [gptAssistantModal, setGptAssistantModal] = useState(false);

  const editorRef = useRef<EditorRefApi>(null);
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const modalContainerRef = useRef<HTMLDivElement | null>(null);
  const descriptionHtmlData = initialDescriptionHtml ?? data?.description_html ?? "<p></p>";

  const { workspaceSlug, projectId: routeProjectId } = useParams();

  const { getProjectById } = useProject();
  const {
    workItemTemplateId,
    isApplyingTemplate,
    selectedParentIssue,
    setWorkItemTemplateId,
    setSelectedParentIssue,
    handleTemplateChange,
    allowedProjectIds,
  } = useIssueModal();
  const { isMobile } = usePlatformOS();

  const {
    issue: { getIssueById },
  } = useIssueDetail();
  const { fetchCycles } = useProjectIssueProperties();
  const { getStateById } = useProjectState();
  const { data: currentUser } = useUser();

  const getCreateFormValues = (values: Partial<TIssue>) =>
    withDefaultAssigneeIds(
      {
        ...DEFAULT_WORK_ITEM_FORM_VALUES,
        ...values,
        description_html: values.description_html ?? initialDescriptionHtml ?? "<p></p>",
      },
      currentUser?.id,
      { isEditMode: !!data?.id }
    );

  const methods = useForm<TIssue>({
    defaultValues: getCreateFormValues({
      project_id: defaultProjectId,
      ...data,
      description_html: descriptionHtmlData,
    }),
    reValidateMode: "onChange",
  });
  const {
    formState,
    formState: { isDirty, isSubmitting },
    handleSubmit,
    reset,
    watch,
    control,
    getValues,
    setValue,
    setError,
  } = methods;

  const projectId = watch("project_id");
  const [creating, setCreating] = useState<boolean>(false);
  const [projectInitDone, setProjectInitDone] = useState<boolean>(false);

  const projectDetails = projectId ? getProjectById(projectId) : undefined;
  // 类型已加载、却没有已启用的缺陷类型：不能建。不带类型提交的话，后端会落到项目默认的普通类型上，建出来的不是缺陷
  const { issueTypes } = useProjectIssueTypes(workspaceSlug?.toString(), projectId || undefined);
  const isDefectTypeUnavailable =
    !!issueTypes && !issueTypes.some((type) => type.is_active !== false && type.category_name === "缺陷");
  const isDisabled = isSubmitting || isApplyingTemplate;
  const { getIndex } = getTabIndex(ETabIndices.ISSUE_FORM, isMobile);

  useEffect(() => {
    if (!projectInitDone && Array.isArray(allowedProjectIds) && allowedProjectIds.length > 0) {
      // 自动选择第一个可用项目
      if (!projectId) {
        setValue("project_id", allowedProjectIds[0], { shouldValidate: true });
      }
      setProjectInitDone(true);
    }
    if (Array.isArray(allowedProjectIds) && allowedProjectIds.length === 0) {
      setProjectInitDone(true);
    }
  }, [allowedProjectIds, projectId, setValue, projectInitDone]);

  useEffect(() => {
    if (isDirty) {
      // 调用方预置的产品（如产品集页「提缺陷」）对每个可选项目都有效，切项目时保留
      const presetProduct = !data?.id && data?.product_id ? { product_id: data.product_id } : {};
      if (workItemTemplateId) {
        setWorkItemTemplateId(null);
        reset(getCreateFormValues({ project_id: projectId, ...presetProduct }));
        editorRef.current?.clearEditor();
      } else {
        reset(getCreateFormValues({ ...getUpdateFormDataForReset(projectId, getValues()), ...presetProduct }));
      }
    }
    if (projectId && routeProjectId !== projectId) fetchCycles(workspaceSlug?.toString(), projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    if (data) {
      reset(
        getCreateFormValues({
          project_id: projectId,
          ...data,
          description_html: descriptionHtmlData,
        })
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...dataResetProperties]);

  useEffect(() => {
    if (data?.id) return;

    const assigneeIds = getValues("assignee_ids");
    if (assigneeIds?.length) return;
    if (!currentUser?.id) return;

    setValue("assignee_ids", [String(currentUser.id)], { shouldDirty: false });
  }, [currentUser?.id, data?.id, getValues, setValue]);

  // 切换工作项类型时清空已填的自定义字段值，避免跨类型脏数据。
  useEffect(() => {
    const currentTypeId = watch("type_id");
    if (!currentTypeId) return;
    if (data?.id && currentTypeId === data?.type_id) return;
    setValue("extra_field_values", [], { shouldValidate: false, shouldDirty: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watch("type_id")]);

  // 类型的描述模板：只在新建时自动填入 —— 调用方预置了描述的（如测试执行带过来的步骤）不套
  const descriptionTemplate = useIssueDescriptionTemplate({
    enabled: !data?.id && !data?.sourceIssueId && isTemplateRichTextEmpty(descriptionHtmlData),
    workspaceSlug: workspaceSlug?.toString(),
    projectId,
    typeId: watch("type_id"),
    editorRef,
    getDescription: () => getValues("description_html"),
    setDescription: (html) => setValue("description_html", html),
  });

  const condition =
    (watch("name") && watch("name") !== "") || (watch("description_html") && watch("description_html") !== "<p></p>");

  const handleFormChange = () => {
    if (!onChange) return;
    if (isDirty && condition) onChange(watch());
    else onChange(null);
  };

  const { duplicateIssues } = useDebouncedDuplicateIssues(
    workspaceSlug?.toString(),
    projectDetails?.workspace.toString(),
    projectId ?? undefined,
    {
      name: watch("name"),
      description_html: getTextContent(watch("description_html")),
      issueId: data?.id,
    }
  );

  useEffect(() => {
    const parentId = watch("parent_id") || undefined;
    if (!parentId) return;
    if (parentId === selectedParentIssue?.id || selectedParentIssue) return;
    const issue = getIssueById(parentId);
    if (!issue) return;
    const pd = getProjectById(issue.project_id);
    if (!pd) return;
    const sd = getStateById(issue.state_id);
    setSelectedParentIssue(convertWorkItemDataToSearchResponse(workspaceSlug?.toString(), issue, pd, sd));
  }, [watch, getIssueById, getProjectById, selectedParentIssue, getStateById]);

  useEffect(() => {
    if (!onChange) return;
    if (isDirty && condition) onChange(watch());
    else onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDirty]);

  useEffect(() => {
    const formElement = formRef?.current;
    const modalElement = modalContainerRef?.current;
    if (!formElement || !modalElement) return;
    const resizeObserver = new ResizeObserver(() => {
      modalElement.style.maxHeight = `${formElement?.offsetHeight}px`;
    });
    resizeObserver.observe(formElement);
    return () => resizeObserver.disconnect();
  }, [formRef, modalContainerRef]);

  const shouldRenderDuplicateModal = isDuplicateModalOpen && duplicateIssues?.length > 0;

  const handleFormSubmit = async (formData: Partial<TIssue>, is_draft_issue = false) => {
    if (!editorRef.current?.isEditorReadyToDiscard()) {
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t("editor_is_not_ready_to_discard_changes") });
      return;
    }
    if (!workspaceSlug || !projectId) {
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: "缺少项目或空间信息，无法创建缺陷" });
      return;
    }
    if (!getValues<"type_id">("type_id")) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message: isDefectTypeUnavailable ? "该项目没有已启用的缺陷类型，不能新增缺陷" : "请选择缺陷类型",
      });
      return;
    }
    const payload: Partial<TIssue> = {
      ...formData,
      project_id: projectId,
      type_id: getValues<"type_id">("type_id"),
      description_html: formData.description_html ?? "<p></p>",
    };
    const issueService = new IssueService();
    setCreating(true);
    try {
      const created = await issueService.createIssue(String(workspaceSlug), String(projectId), payload as any);
      setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: "创建成功" });
      await onSubmit(created, is_draft_issue);
      setGptAssistantModal(false);
      reset(
        getCreateFormValues({
          project_id: getValues<"project_id">("project_id"),
          type_id: getValues<"type_id">("type_id"),
          // 从测试计划页打开时连续创建，后续缺陷仍挂同一个计划
          test_plan_id: data?.test_plan_id ?? null,
          description_html: "<p></p>",
        })
      );
      editorRef?.current?.clearEditor();
      // 弹窗若还开着接着建下一条：把当前类型的描述模板重新填上
      descriptionTemplate.reapply();
    } catch (error: any) {
      const errors = getIssueLayoutErrors(error);
      if (Object.keys(errors).length) {
        setError("extra_field_values", { type: "server", message: "请检查自定义字段", types: errors });
      }
      const msg = error?.error || error?.detail || error?.message || "创建失败";
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: msg });
    } finally {
      setCreating(false);
    }
  };

  const isFullScreen = useModalFullscreen()?.isFullScreen ?? false;

  return (
    <FormProvider {...methods}>
      <div className={cn("flex gap-2 bg-transparent", isFullScreen && "h-full min-h-0")}>
        <div className={cn("max-h-full min-h-0 w-full rounded-lg", isFullScreen && "h-full")}>
          <form
            ref={formRef}
            onSubmit={handleSubmit((d) => handleFormSubmit(d))}
            className={cn("flex min-h-0 w-full flex-col", isFullScreen ? "h-full" : "max-h-[min(88vh,64rem)]")}
          >
            <div className="flex-shrink-0 rounded-t-lg bg-surface-1 p-5">
              <div className="flex items-center justify-between gap-2 pb-2">
                <h3 className="text-xl font-medium text-primary">{modalTitle}</h3>
                <ModalFullscreenButton />
              </div>
              <div className="flex items-center justify-between pt-2 pb-4">
                <div className="flex items-center gap-x-1">
                  <IssueProjectSelect
                    control={control}
                    disabled={!!data?.id || !!data?.sourceIssueId || isProjectSelectionDisabled}
                    handleFormChange={handleFormChange}
                  />
                  <ChevronRight className="h-3 w-3 text-placeholder flex-shrink-0" />
                  {projectId && (
                    <IssueTypeSelect
                      control={control as any}
                      projectId={projectId}
                      editorRef={editorRef}
                      categoryName="缺陷"
                      // 工作项类型建好后不能再改
                      disabled={!!data?.id}
                      handleFormChange={handleFormChange}
                      renderChevron
                    />
                  )}
                  {projectId && !data?.id && !data?.sourceIssueId && (
                    <WorkItemTemplateSelect
                      projectId={projectId}
                      typeId={watch("type_id")}
                      handleModalClose={() => {
                        if (handleDraftAndClose) {
                          handleDraftAndClose();
                        } else {
                          onClose();
                        }
                      }}
                      handleFormChange={handleFormChange}
                      renderChevron
                    />
                  )}
                </div>
                {duplicateIssues.length > 0 && (
                  <DeDupeButtonRoot
                    workspaceSlug={workspaceSlug?.toString()}
                    isDuplicateModalOpen={isDuplicateModalOpen}
                    label={
                      duplicateIssues.length === 1
                        ? `${duplicateIssues.length} ${t("duplicate_issue_found")}`
                        : `${duplicateIssues.length} ${t("duplicate_issues_found")}`
                    }
                    handleOnClick={() => handleDuplicateIssueModal(!isDuplicateModalOpen)}
                  />
                )}
              </div>
              {watch("parent_id") && selectedParentIssue && (
                <div className="pb-4">
                  <IssueParentTag
                    control={control}
                    selectedParentIssue={selectedParentIssue}
                    handleFormChange={handleFormChange}
                    setSelectedParentIssue={setSelectedParentIssue}
                  />
                </div>
              )}
              <div className="space-y-1">
                <IssueTitleInput
                  control={control}
                  issueTitleRef={issueTitleRef}
                  formState={formState}
                  handleFormChange={handleFormChange}
                />
              </div>
            </div>
            <div
              data-modal-wheel-scroll
              className="scrollbar-sm vertical-scrollbar min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto bg-surface-1 pb-4"
            >
              <div className="px-5">
                <IssueDescriptionEditor
                  control={control}
                  isDraft={isDraft}
                  issueName={watch("name")}
                  issueId={data?.id}
                  descriptionHtmlData={descriptionTemplate.templateHtml ?? descriptionHtmlData}
                  editorRef={editorRef}
                  submitBtnRef={submitBtnRef}
                  gptAssistantModal={gptAssistantModal}
                  workspaceSlug={workspaceSlug?.toString()}
                  projectId={projectId}
                  handleFormChange={handleFormChange}
                  handleDescriptionHTMLDataChange={(description_html) =>
                    setValue<"description_html">("description_html", description_html)
                  }
                  setGptAssistantModal={setGptAssistantModal}
                  handleGptAssistantClose={() => reset(getValues())}
                  onAssetUpload={onAssetUpload}
                  onClose={onClose}
                />
              </div>
              <div className="px-5">
                <IssueExtraFields
                  control={control}
                  workspaceSlug={workspaceSlug?.toString()}
                  projectId={projectId}
                  issueTypeId={watch("type_id")}
                  handleFormChange={handleFormChange}
                  context="create"
                  disabled={isSubmitting || creating}
                  embeddedFields={data?.type_id === watch("type_id") ? data?.type_extra_fields ?? null : null}
                />
              </div>
            </div>
            <div
              className="flex-shrink-0 rounded-b-lg border-t-[0.5px] border-subtle bg-surface-1 px-4 py-3"
            >
              <div className="pb-3 border-b-[0.5px] border-subtle">
                <IssueDefaultProperties
                  control={control}
                  id={data?.id}
                  projectId={projectId}
                  workspaceSlug={workspaceSlug?.toString()}
                  issueTypeId={watch("type_id")}
                  selectedParentIssue={selectedParentIssue}
                  startDate={watch("start_date")}
                  targetDate={watch("target_date")}
                  parentId={watch("parent_id")}
                  isDraft={isDraft}
                  handleFormChange={handleFormChange}
                  setSelectedParentIssue={setSelectedParentIssue}
                  setValue={setValue}
                  showTestPlan
                />
              </div>
              {showActionButtons && (
                <div
                  className="flex items-center justify-end gap-4 pb-3 pt-6 border-t-[0.5px] border-subtle"
                  tabIndex={getIndex("create_more")}
                >
                  {isDefectTypeUnavailable && (
                    <span className="mr-auto text-caption-md-regular text-danger-primary">
                      该项目没有已启用的缺陷类型，不能新增缺陷。
                    </span>
                  )}
                  <div className="flex items-center gap-2">
                    <div tabIndex={getIndex("discard_button")}>
                      <Button
                        variant="secondary"
                        size="lg"
                        onClick={() => {
                          if (editorRef.current?.isEditorReadyToDiscard()) {
                            onClose();
                          } else {
                            setToast({
                              type: TOAST_TYPE.ERROR,
                              title: "Error!",
                              message: "Editor is still processing changes. Please wait before proceeding.",
                            });
                          }
                        }}
                      >
                        {t("discard")}
                      </Button>
                    </div>
                    <div tabIndex={isDraft ? getIndex("submit_button") : getIndex("draft_button")}>
                      <Button
                        variant={moveToIssue ? "secondary" : "primary"}
                        type="submit"
                        size="lg"
                        ref={submitBtnRef}
                        loading={creating || isSubmitting}
                        disabled={
                          isDisabled ||
                          creating ||
                          !projectId ||
                          !(allowedProjectIds && allowedProjectIds.length > 0) ||
                          isDefectTypeUnavailable
                        }
                      >
                        {creating || isSubmitting ? primaryButtonText.loading : primaryButtonText.default}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </form>
        </div>
        <DescriptionTemplateConfirm
          typeName={descriptionTemplate.pendingTypeName}
          onKeep={descriptionTemplate.dismissReplace}
          onReplace={descriptionTemplate.confirmReplace}
        />
        {projectInitDone && (!allowedProjectIds || allowedProjectIds.length === 0) && (
          <div className="px-3 py-2 text-sm text-red-700 bg-red-50 rounded">
            当前无可创建项目，请联系管理员或检查项目权限。
          </div>
        )}
        {shouldRenderDuplicateModal && (
          <div
            ref={modalContainerRef}
            className="relative flex flex-col gap-2.5 px-3 py-4 rounded-lg shadow-xl bg-pi-50"
            style={{ maxHeight: formRef?.current?.offsetHeight ? `${formRef.current.offsetHeight}px` : "436px" }}
          >
            <DuplicateModalRoot
              workspaceSlug={workspaceSlug?.toString() ?? ""}
              issues={duplicateIssues}
              handleDuplicateIssueModal={handleDuplicateIssueModal}
            />
          </div>
        )}
      </div>
    </FormProvider>
  );
});
