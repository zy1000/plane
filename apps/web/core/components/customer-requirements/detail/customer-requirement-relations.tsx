/**
 * 客户需求详情的关联区：一条紧凑纯图标操作条（关联工作项 / 关联研发需求 / 关联需求澄清 / 关联文档）+ 对应折叠块。
 * 外观对齐研发需求详情的关联区（同款 28px 分段图标条、同款折叠壳、轻量列表行）；空的块不显示。
 * 客户需求已关闭时只读：不出操作条、不出解除。关联不算内容，评审中 / 已通过也能改。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { BookText, FileText, Link2, MessageCircleQuestion, Split } from "lucide-react";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type {
  ISearchIssueResponse,
  TDataDictionary,
  TRequirement,
  TRequirementClarificationScope,
  TRequirementClarificationWritePayload,
  TRequirementIssue,
} from "@plane/types";
import { AddWorkItemsModal } from "@/components/core/modals/add-work-items-modal";
import { EntityLinkedDocumentsList } from "@/components/documents/entity-linked-documents-list";
import { DocumentPickerModal } from "@/components/documents/modals/document-picker-modal";
import { IssueDetailWidgetButton } from "@/components/issues/issue-detail-widgets/widget-button";
import { WorkItemRequirementsCollapsibleContent } from "@/components/issues/issue-detail-widgets/work-item-requirements";
import { IssuePeekOverview } from "@/components/issues/peek-overview";
import {
  ClarificationFormModal,
  ClarificationLinkRows,
  ClarificationPickerModal,
  buildOriginalRequirementHtmlFromSource,
  type TClarificationFormSeed,
} from "@/components/requirement-clarifications";
import { RequirementIssueRow } from "@/components/requirements/requirement-detail/requirement-issues-section";
import { SECTION_ACTION_BUTTON } from "@/components/requirements/requirement-detail/requirement-detail-section";
import { RequirementRelationCollapsible } from "@/components/requirements/requirement-detail/requirement-relation-collapsible";
import { RequirementPickerModal } from "@/components/requirements/requirement-picker-modal";
import {
  useCustomerRequirementLinkedDevRequirements,
  useCustomerRequirementLinkedIssues,
} from "@/hooks/store/use-customer-requirement-links";
import { useEntityPages } from "@/hooks/store/use-entity-pages";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProject } from "@/hooks/store/use-project";
import { useCustomerRequirementClarifications } from "@/hooks/store/use-requirement-clarification-links";
import { useUserPermissions } from "@/hooks/store/user";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";

const clarificationService = new RequirementClarificationService();

const WIDGET_GROUP_LAYOUT =
  "inline-flex w-fit max-w-full flex-nowrap items-stretch self-start divide-x divide-subtle overflow-hidden rounded-md border border-subtle bg-layer-1 shadow-raised-100";
const WIDGET_GROUP_SEGMENT = "flex min-w-0 shrink-0 items-stretch";
const WIDGET_GROUP_TRIGGER_CLASS =
  "inline-flex h-7 w-auto min-w-0 items-center justify-center gap-1 rounded-none !border-0 !bg-transparent !px-2 text-secondary !shadow-none hover:bg-layer-2-hover";

const GroupTooltip = ({ content, children }: { content: string; children: React.ReactElement }) => (
  <Tooltip tooltipContent={content} position="top" openDelay={200}>
    <div className="inline-flex h-full items-stretch">{children}</div>
  </Tooltip>
);

type Props = {
  workspaceSlug: string;
  projectId: string;
  requirement: Pick<TRequirement, "id" | "title"> & {
    display_id?: string | null;
    code?: string | null;
    description_html?: string | null;
  };
  /** 有编辑权限且没关闭 */
  editable: boolean;
  /** 关联变了（不管在这里改的，还是在别处比如工作项抽屉里改的）：通知外层刷新 */
  onChanged?: () => unknown;
  /** 选择弹窗或工作项抽屉开着：详情抽屉的 Esc 要让给它们，不能连自己一起关掉 */
  onOverlayOpenChange?: (open: boolean) => void;
};

const errorMessage = (error: unknown) => (error as { error?: string } | null)?.error ?? "请稍后重试";

export const CustomerRequirementRelations = observer(function CustomerRequirementRelations(props: Props) {
  const { workspaceSlug, projectId, requirement, editable, onChanged, onOverlayOpenChange } = props;
  const { t } = useTranslation();
  const { getProjectIdentifierById } = useProject();
  const { peekIssue } = useIssueDetail();
  const { allowProjectPermissionKeys } = useUserPermissions();
  const scope = { workspaceSlug, projectId, requirementId: requirement.id };
  const clarificationScope = useMemo<TRequirementClarificationScope>(
    () => ({ kind: "project", projectId }),
    [projectId]
  );
  const { issues, isLoading: isIssuesLoading, linkIssues, unlinkIssue } = useCustomerRequirementLinkedIssues(scope);
  const {
    requirements,
    isLoading: isRequirementsLoading,
    linkRequirements,
    unlinkRequirement,
  } = useCustomerRequirementLinkedDevRequirements(scope);
  const {
    clarifications,
    isLoading: isClarificationsLoading,
    mutate: mutateClarifications,
    linkClarifications,
    unlinkClarification,
  } = useCustomerRequirementClarifications({
    workspaceSlug,
    projectId,
    customerRequirementId: requirement.id,
  });
  const {
    pages: linkedDocuments,
    docsEnabled,
    canViewDocs,
    linkPages: linkDocuments,
    unlinkPage: unlinkDocument,
  } = useEntityPages({
    entityType: "customer_requirement",
    workspaceSlug,
    projectId,
    entityId: requirement.id,
  });
  const [isIssuePickerOpen, setIsIssuePickerOpen] = useState(false);
  const [isRequirementPickerOpen, setIsRequirementPickerOpen] = useState(false);
  const [isClarificationCreateOpen, setIsClarificationCreateOpen] = useState(false);
  const [isClarificationPickerOpen, setIsClarificationPickerOpen] = useState(false);
  const [isDocPickerOpen, setIsDocPickerOpen] = useState(false);
  const [unlinkingIssueId, setUnlinkingIssueId] = useState<string | null>(null);
  const [productCategoryDict, setProductCategoryDict] = useState<TDataDictionary | null>(null);
  const [loadedDictScopeKey, setLoadedDictScopeKey] = useState("");
  const dictScopeKey = `${workspaceSlug}:${projectId}`;

  useEffect(() => {
    if (!isClarificationCreateOpen || loadedDictScopeKey === dictScopeKey) return;
    let active = true;
    void clarificationService
      .options(workspaceSlug, clarificationScope)
      .then((res) => {
        if (!active) return;
        setProductCategoryDict(res.product_category);
        setLoadedDictScopeKey(dictScopeKey);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isClarificationCreateOpen, loadedDictScopeKey, dictScopeKey, workspaceSlug, clarificationScope]);

  // 三个列表的内容一变（本处操作，或别处改了关联后缓存失效重拉）就重拉活动。
  // 第一次加载完只记下来，不算变化
  const linkSignature = useMemo(
    () =>
      [
        ...issues.map((issue) => issue.id).sort(),
        "|",
        ...requirements.map((item) => item.id).sort(),
        "|",
        ...clarifications.map((item) => item.id).sort(),
      ].join(","),
    [issues, requirements, clarifications]
  );
  const lastSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    if (isIssuesLoading || isRequirementsLoading || isClarificationsLoading) return;
    if (lastSignatureRef.current !== null && lastSignatureRef.current !== linkSignature) void onChanged?.();
    lastSignatureRef.current = linkSignature;
  }, [isIssuesLoading, isRequirementsLoading, isClarificationsLoading, linkSignature, onChanged]);

  const isOverlayOpen =
    isIssuePickerOpen ||
    isRequirementPickerOpen ||
    isClarificationCreateOpen ||
    isClarificationPickerOpen ||
    isDocPickerOpen ||
    Boolean(peekIssue);
  useEffect(() => {
    onOverlayOpenChange?.(isOverlayOpen);
  }, [isOverlayOpen, onOverlayOpenChange]);
  // 卸载（换需求、关抽屉）时撤掉，免得详情一直以为还有东西开着
  useEffect(() => () => onOverlayOpenChange?.(false), [onOverlayOpenChange]);

  const targetLabel = `${requirement.display_id || requirement.code || ""} ${requirement.title}`.trim();
  const projectIdentifier = getProjectIdentifierById(projectId) || undefined;
  const completedCount = issues.filter((issue) => issue.state_group === "completed").length;

  /** 失败要抛回去，弹窗据此保持打开 */
  const handleLinkIssues = async (rows: ISearchIssueResponse[]) => {
    try {
      await linkIssues(rows.map((row) => row.id));
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "关联失败", message: errorMessage(error) });
      throw error;
    }
    setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${rows.length} 个工作项` });
  };

  const handleUnlinkIssue = async (issue: TRequirementIssue) => {
    if (unlinkingIssueId) return;
    setUnlinkingIssueId(issue.id);
    try {
      await unlinkIssue(issue.id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已取消关联" });
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "取消关联失败", message: errorMessage(error) });
    } finally {
      setUnlinkingIssueId(null);
    }
  };

  const handleLinkRequirements = async (ids: string[]) => {
    await linkRequirements(ids);
    setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${ids.length} 条研发需求` });
  };

  const handleUnlinkRequirement = (id: string) => unlinkRequirement(id);

  const handleLinkClarifications = async (ids: string[]) => {
    await linkClarifications(ids);
    setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${ids.length} 条需求澄清` });
  };

  const clarificationSeed = useMemo<TClarificationFormSeed>(
    () => ({
      modalTitle: "新建需求澄清",
      originalRequirementHtml: buildOriginalRequirementHtmlFromSource(requirement),
      customerRequirements: [
        {
          id: requirement.id,
          code: requirement.display_id || requirement.code || "",
          title: requirement.title,
        },
      ],
    }),
    [requirement]
  );

  const handleCreateClarification = async (payload: TRequirementClarificationWritePayload) => {
    const created = await clarificationService.create(workspaceSlug, clarificationScope, payload);
    await mutateClarifications();
    void onChanged?.();
    return created;
  };

  const canCreateClarification =
    editable && allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_CREATE], workspaceSlug, projectId);

  const handleLinkDocuments = async (pageIds: string[]) => {
    await linkDocuments(pageIds);
    setToast({ type: TOAST_TYPE.SUCCESS, title: t("project_page.toasts.linked_count", { count: pageIds.length }) });
  };

  const canManageDocs = editable && docsEnabled && canViewDocs;

  if (
    !editable &&
    issues.length === 0 &&
    requirements.length === 0 &&
    clarifications.length === 0 &&
    linkedDocuments.length === 0
  ) {
    return null;
  }

  return (
    <section className="flex flex-col gap-4">
      {editable && (
        <div className={WIDGET_GROUP_LAYOUT} role="group" aria-label="关联">
          <div className={WIDGET_GROUP_SEGMENT}>
            <GroupTooltip content="关联工作项">
              <IssueDetailWidgetButton
                title="关联工作项"
                showLabel={false}
                variant="ghost"
                className={WIDGET_GROUP_TRIGGER_CLASS}
                icon={<Link2 className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={2} />}
                onClick={() => setIsIssuePickerOpen(true)}
              />
            </GroupTooltip>
          </div>
          <div className={WIDGET_GROUP_SEGMENT}>
            <GroupTooltip content="关联研发需求">
              <IssueDetailWidgetButton
                title="关联研发需求"
                showLabel={false}
                variant="ghost"
                className={WIDGET_GROUP_TRIGGER_CLASS}
                icon={<FileText className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={2} />}
                onClick={() => setIsRequirementPickerOpen(true)}
              />
            </GroupTooltip>
          </div>
          <div className={WIDGET_GROUP_SEGMENT}>
            <GroupTooltip content="关联需求澄清">
              <IssueDetailWidgetButton
                title="关联需求澄清"
                showLabel={false}
                variant="ghost"
                className={WIDGET_GROUP_TRIGGER_CLASS}
                icon={<MessageCircleQuestion className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={2} />}
                onClick={() => setIsClarificationPickerOpen(true)}
              />
            </GroupTooltip>
          </div>
          {canManageDocs && (
            <div className={WIDGET_GROUP_SEGMENT}>
              <GroupTooltip content={t("project_page.actions.link")}>
                <IssueDetailWidgetButton
                  title={t("project_page.actions.link")}
                  showLabel={false}
                  variant="ghost"
                  className={WIDGET_GROUP_TRIGGER_CLASS}
                  icon={<BookText className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={2} />}
                  onClick={() => setIsDocPickerOpen(true)}
                />
              </GroupTooltip>
            </div>
          )}
        </div>
      )}

      {issues.length > 0 && (
        <RequirementRelationCollapsible
          title="工作项"
          icon={Split}
          progress={{ completed: completedCount, total: issues.length, doneLabel: "已完成" }}
        >
          <div className="pb-1">
            {issues.map((issue) => (
              <RequirementIssueRow
                key={issue.id}
                workspaceSlug={workspaceSlug}
                issue={issue}
                projectIdentifier={projectIdentifier}
                onUnlink={editable ? (row) => void handleUnlinkIssue(row) : undefined}
              />
            ))}
          </div>
        </RequirementRelationCollapsible>
      )}

      {requirements.length > 0 && (
        <RequirementRelationCollapsible title="研发需求" icon={FileText} count={requirements.length}>
          <WorkItemRequirementsCollapsibleContent
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            requirements={requirements}
            onUnlink={editable ? handleUnlinkRequirement : undefined}
          />
        </RequirementRelationCollapsible>
      )}

      {clarifications.length > 0 && (
        <RequirementRelationCollapsible
          title="需求澄清"
          icon={MessageCircleQuestion}
          count={clarifications.length}
          actions={
            editable || canCreateClarification ? (
              <>
                {canCreateClarification && (
                  <button
                    type="button"
                    className={SECTION_ACTION_BUTTON}
                    onClick={() => setIsClarificationCreateOpen(true)}
                  >
                    新建
                  </button>
                )}
                {editable && (
                  <button
                    type="button"
                    className={SECTION_ACTION_BUTTON}
                    onClick={() => setIsClarificationPickerOpen(true)}
                  >
                    关联
                  </button>
                )}
              </>
            ) : undefined
          }
        >
          <ClarificationLinkRows
            workspaceSlug={workspaceSlug}
            scope={{ kind: "project", projectId }}
            items={clarifications}
            onUnlink={editable ? unlinkClarification : undefined}
          />
        </RequirementRelationCollapsible>
      )}

      {linkedDocuments.length > 0 && (
        <RequirementRelationCollapsible
          title={t("project_page.actions.link")}
          icon={FileText}
          count={linkedDocuments.length}
        >
          <EntityLinkedDocumentsList
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            items={linkedDocuments}
            onUnlink={canManageDocs ? unlinkDocument : undefined}
          />
        </RequirementRelationCollapsible>
      )}

      <AddWorkItemsModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        kind="customer_requirement"
        targetId={requirement.id}
        title="关联工作项"
        targetLabel={targetLabel}
        isOpen={isIssuePickerOpen}
        handleClose={() => setIsIssuePickerOpen(false)}
        handleOnSubmit={handleLinkIssues}
      />
      <RequirementPickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={isRequirementPickerOpen}
        targetKind="customer_requirement"
        targetLabel={targetLabel}
        exclude={{ customerRequirementId: requirement.id }}
        onClose={() => setIsRequirementPickerOpen(false)}
        onSubmit={handleLinkRequirements}
      />
      <ClarificationFormModal
        isOpen={isClarificationCreateOpen}
        workspaceSlug={workspaceSlug}
        scope={clarificationScope}
        productCategoryDictionary={productCategoryDict}
        initialSeed={clarificationSeed}
        onClose={() => setIsClarificationCreateOpen(false)}
        onCreate={handleCreateClarification}
      />
      <ClarificationPickerModal
        workspaceSlug={workspaceSlug}
        isOpen={isClarificationPickerOpen}
        mode={{
          kind: "customer_requirement",
          projectId,
          customerRequirementId: requirement.id,
        }}
        targetLabel={targetLabel}
        onClose={() => setIsClarificationPickerOpen(false)}
        onSubmit={handleLinkClarifications}
        onCreateNew={
          canCreateClarification
            ? () => {
                setIsClarificationPickerOpen(false);
                setIsClarificationCreateOpen(true);
              }
            : undefined
        }
      />
      <DocumentPickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={isDocPickerOpen}
        targetLabel={targetLabel}
        excludePageIds={linkedDocuments.map((doc) => doc.page_id)}
        onClose={() => setIsDocPickerOpen(false)}
        onSubmit={handleLinkDocuments}
      />
      {/* 工作项行单击开工作项抽屉 */}
      <IssuePeekOverview />
    </section>
  );
});
