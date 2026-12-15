/**
 * 客户需求详情的关联区：一条操作条（关联工作项 / 关联研发需求）+ 两个折叠块。
 * 外观照研发需求详情的关联区（同一个折叠壳、同一种工作项行、同工作项详情「关联需求」的需求行）；空的块不显示。
 * 客户需求已关闭时只读：不出操作条、不出解除。关联不算内容，评审中 / 已通过也能改。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { FileText, Split } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { ISearchIssueResponse, TRequirementIssue } from "@plane/types";
import { AddWorkItemsModal } from "@/components/core/modals/add-work-items-modal";
import { EntityLinkedDocumentsList } from "@/components/documents/entity-linked-documents-list";
import { DocumentPickerModal } from "@/components/documents/modals/document-picker-modal";
import { WorkItemRequirementsCollapsibleContent } from "@/components/issues/issue-detail-widgets/work-item-requirements";
import { IssuePeekOverview } from "@/components/issues/peek-overview";
import { RequirementIssueRow } from "@/components/requirements/requirement-detail/requirement-issues-section";
import { RequirementRelationCollapsible } from "@/components/requirements/requirement-detail/requirement-relation-collapsible";
import { RequirementPickerModal } from "@/components/requirements/requirement-picker-modal";
import {
  useCustomerRequirementLinkedDevRequirements,
  useCustomerRequirementLinkedIssues,
} from "@/hooks/store/use-customer-requirement-links";
import { useEntityPages } from "@/hooks/store/use-entity-pages";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProject } from "@/hooks/store/use-project";
import type { TCustomerRequirementDetail } from "@/types/customer-requirement";

type Props = {
  workspaceSlug: string;
  projectId: string;
  requirement: TCustomerRequirementDetail;
  /** 有编辑权限且没关闭 */
  editable: boolean;
  /** 关联变了（不管在这里改的，还是在别处比如工作项抽屉里改的）：活动里多了记录，让详情重拉 */
  onChanged: () => unknown;
  /** 选择弹窗或工作项抽屉开着：详情抽屉的 Esc 要让给它们，不能连自己一起关掉 */
  onOverlayOpenChange?: (open: boolean) => void;
};

const errorMessage = (error: unknown) => (error as { error?: string } | null)?.error ?? "请稍后重试";

export const CustomerRequirementRelations = observer(function CustomerRequirementRelations(props: Props) {
  const { workspaceSlug, projectId, requirement, editable, onChanged, onOverlayOpenChange } = props;
  const { t } = useTranslation();
  const { getProjectIdentifierById } = useProject();
  const { peekIssue } = useIssueDetail();
  const scope = { workspaceSlug, projectId, requirementId: requirement.id };
  const { issues, isLoading: isIssuesLoading, linkIssues, unlinkIssue } = useCustomerRequirementLinkedIssues(scope);
  const {
    requirements,
    isLoading: isRequirementsLoading,
    linkRequirements,
    unlinkRequirement,
  } = useCustomerRequirementLinkedDevRequirements(scope);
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
  const [isDocPickerOpen, setIsDocPickerOpen] = useState(false);
  const [unlinkingIssueId, setUnlinkingIssueId] = useState<string | null>(null);

  // 两个列表的内容一变（本处操作，或别处改了关联后缓存失效重拉）就重拉活动。
  // 第一次加载完只记下来，不算变化
  const linkSignature = useMemo(
    () =>
      [...issues.map((issue) => issue.id).sort(), "|", ...requirements.map((item) => item.id).sort()].join(","),
    [issues, requirements]
  );
  const lastSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    if (isIssuesLoading || isRequirementsLoading) return;
    if (lastSignatureRef.current !== null && lastSignatureRef.current !== linkSignature) void onChanged();
    lastSignatureRef.current = linkSignature;
  }, [isIssuesLoading, isRequirementsLoading, linkSignature, onChanged]);

  const isOverlayOpen = isIssuePickerOpen || isRequirementPickerOpen || isDocPickerOpen || Boolean(peekIssue);
  useEffect(() => {
    onOverlayOpenChange?.(isOverlayOpen);
  }, [isOverlayOpen, onOverlayOpenChange]);
  // 卸载（换需求、关抽屉）时撤掉，免得详情一直以为还有东西开着
  useEffect(() => () => onOverlayOpenChange?.(false), [onOverlayOpenChange]);

  const targetLabel = `${requirement.code} ${requirement.title}`;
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

  const handleLinkDocuments = async (pageIds: string[]) => {
    await linkDocuments(pageIds);
    setToast({ type: TOAST_TYPE.SUCCESS, title: t("project_page.toasts.linked_count", { count: pageIds.length }) });
  };

  const canManageDocs = editable && docsEnabled && canViewDocs;

  if (!editable && issues.length === 0 && requirements.length === 0 && linkedDocuments.length === 0) return null;

  return (
    <section className="flex flex-col gap-4">
      {editable && (
        <div className="inline-flex self-start overflow-hidden rounded-md border border-subtle" role="group" aria-label="关联">
          <button
            type="button"
            className="h-7 px-3 text-13 font-medium text-secondary hover:bg-layer-1 hover:text-primary"
            onClick={() => setIsIssuePickerOpen(true)}
          >
            关联工作项
          </button>
          <button
            type="button"
            className="h-7 border-l border-subtle px-3 text-13 font-medium text-secondary hover:bg-layer-1 hover:text-primary"
            onClick={() => setIsRequirementPickerOpen(true)}
          >
            关联研发需求
          </button>
          {canManageDocs && (
            <button
              type="button"
              className="h-7 border-l border-subtle px-3 text-13 font-medium text-secondary hover:bg-layer-1 hover:text-primary"
              onClick={() => setIsDocPickerOpen(true)}
            >
              {t("project_page.actions.link")}
            </button>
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
