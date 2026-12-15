/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { FileText } from "lucide-react";
import { mutate as globalMutate } from "swr";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirement } from "@plane/types";
import { EntityLinkedDocumentsList } from "@/components/documents/entity-linked-documents-list";
import { DocumentPickerModal } from "@/components/documents/modals/document-picker-modal";
import { documentRelationsKey, entityPagesKey } from "@/hooks/documents/use-document-relations";
import { useEntityPages } from "@/hooks/store/use-entity-pages";
import { useUserPermissions } from "@/hooks/store/user";
import { pageRelationService } from "@/services/page/page-relation.service";
import { RequirementRelationCollapsible } from "./requirement-relation-collapsible";

type TProjectOption = { id: string; name: string };

const ProjectDocGroup = observer(function ProjectDocGroup(props: {
  workspaceSlug: string;
  projectId: string;
  requirementId: string;
  isClosed: boolean;
  projectName?: string;
  onReport: (projectId: string, pageIds: string[]) => void;
}) {
  const { workspaceSlug, projectId, requirementId, isClosed, projectName, onReport } = props;
  const { allowProjectPermissionKeys } = useUserPermissions();
  const { pages, docsEnabled, canViewDocs, isLoading, unlinkPage } = useEntityPages({
    entityType: "requirement",
    workspaceSlug,
    projectId,
    entityId: requirementId,
  });

  const canManage =
    !isClosed &&
    docsEnabled &&
    canViewDocs &&
    allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_EDIT], workspaceSlug, projectId);

  const pageIds = useMemo(() => pages.map((p) => p.page_id), [pages]);

  useEffect(() => {
    if (isLoading) return;
    onReport(projectId, pageIds);
  }, [isLoading, onReport, pageIds, projectId]);

  if (pages.length === 0) return null;

  return (
    <div>
      {projectName && (
        <div className="flex h-8 items-center pl-[26px] text-12 font-medium text-tertiary">{projectName}</div>
      )}
      <EntityLinkedDocumentsList
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        items={pages}
        onUnlink={canManage ? unlinkPage : undefined}
      />
    </div>
  );
});

export const RequirementDocumentsSection = observer(function RequirementDocumentsSection(props: {
  workspaceSlug: string;
  requirement: TRequirement;
  /** 项目侧传本项目 id；产品侧不传，用 projects */
  projectId?: string;
  /** 产品侧需求关联的全部项目 */
  projects?: TProjectOption[];
  pickerProjectId: string | null;
  onPickerClose: () => void;
}) {
  const { workspaceSlug, requirement, projectId, projects, pickerProjectId, onPickerClose } = props;
  const { t } = useTranslation();
  const projectIds = useMemo(
    () => (projectId ? [projectId] : (projects ?? []).map((p) => p.id)),
    [projectId, projects]
  );
  const nameById = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.name])), [projects]);

  const [linkedByProject, setLinkedByProject] = useState<Record<string, string[]>>({});
  const handleReport = useCallback((pid: string, ids: string[]) => {
    setLinkedByProject((prev) => {
      const curr = prev[pid];
      if (curr && curr.length === ids.length && curr.every((v, i) => v === ids[i])) return prev;
      return { ...prev, [pid]: ids };
    });
  }, []);

  const total = projectIds.reduce((sum, pid) => sum + (linkedByProject[pid]?.length ?? 0), 0);
  const showProjectNames = !projectId && projectIds.length > 1;
  const isClosed = requirement.status === "closed";

  const handleSubmit = async (pageIds: string[], targetProjectId: string) => {
    await pageRelationService.linkPagesToEntity(
      "requirement",
      workspaceSlug,
      targetProjectId,
      requirement.id,
      pageIds
    );
    await globalMutate(entityPagesKey("requirement", workspaceSlug, targetProjectId, requirement.id));
    pageIds.forEach((pid) => {
      void globalMutate(documentRelationsKey(workspaceSlug, targetProjectId, pid));
    });
    setToast({ type: TOAST_TYPE.SUCCESS, title: t("project_page.toasts.linked_count", { count: pageIds.length }) });
  };

  return (
    <>
      <div className={total === 0 ? "hidden" : undefined}>
        <RequirementRelationCollapsible title={t("project_page.actions.link")} icon={FileText} count={total}>
          <div className="pb-1">
            {projectIds.map((pid) => (
              <ProjectDocGroup
                key={pid}
                workspaceSlug={workspaceSlug}
                projectId={pid}
                requirementId={requirement.id}
                isClosed={isClosed}
                projectName={showProjectNames ? nameById.get(pid) : undefined}
                onReport={handleReport}
              />
            ))}
          </div>
        </RequirementRelationCollapsible>
      </div>

      <DocumentPickerModal
        workspaceSlug={workspaceSlug}
        projectId={pickerProjectId ?? undefined}
        availableProjects={!projectId ? projects : undefined}
        isOpen={pickerProjectId !== null}
        targetLabel={[requirement.display_id, requirement.title].filter(Boolean).join(" ")}
        excludePageIds={(pid) => linkedByProject[pid] ?? []}
        onClose={onPickerClose}
        onSubmit={handleSubmit}
      />
    </>
  );
});
