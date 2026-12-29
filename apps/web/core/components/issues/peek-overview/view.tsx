/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { FC } from "react";
import { useRef, useState } from "react";
import { observer } from "mobx-react";
import { createPortal } from "react-dom";
// plane imports
import type { EditorRefApi } from "@plane/editor";
import type { TNameDescriptionLoader } from "@plane/types";
import { EIssueServiceType } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import type { TDetailRecordNavController } from "@/hooks/use-detail-record-navigation";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useIssueEditSession } from "@/hooks/use-issue-edit-session";
import useKeypress from "@/hooks/use-keypress";
import usePeekOverviewOutsideClickDetector from "@/hooks/use-peek-overview-outside-click";
// local imports
import type { TIssueOperations } from "../issue-detail";
import { IssueEditModeActions } from "../issue-detail/edit-mode-actions";
import { IssueActivity } from "../issue-detail/issue-activity";
import { IssueStatusProperty } from "../issue-detail/status-property";
import { IssueDetailWidgets } from "../issue-detail-widgets";
import { IssuePeekOverviewError } from "./error";
import type { TPeekModes } from "./header";
import { IssuePeekOverviewHeader } from "./header";
import { PeekOverviewIssueDetails } from "./issue-detail";
import { IssuePeekOverviewLoader } from "./loader";
import { PeekOverviewProperties } from "./properties";

interface IIssueView {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  isLoading?: boolean;
  isError?: boolean;
  is_archived: boolean;
  disabled?: boolean;
  embedIssue?: boolean;
  embedRemoveCurrentNotification?: () => void;
  issueOperations: TIssueOperations;
  recordNavigation?: TDetailRecordNavController | null;
}

export const IssueView = observer(function IssueView(props: IIssueView) {
  const {
    workspaceSlug,
    projectId,
    issueId,
    isLoading,
    isError,
    is_archived,
    disabled = false,
    embedIssue = false,
    embedRemoveCurrentNotification,
    issueOperations,
    recordNavigation,
  } = props;
  // states
  const [peekMode, setPeekMode] = useState<TPeekModes>("side-peek");
  const [isSubmitting, setIsSubmitting] = useState<TNameDescriptionLoader>("saved");
  const [isDeleteIssueModalOpen, setIsDeleteIssueModalOpen] = useState(false);
  const [isArchiveIssueModalOpen, setIsArchiveIssueModalOpen] = useState(false);
  const [isDuplicateIssueModalOpen, setIsDuplicateIssueModalOpen] = useState(false);
  const [isEditIssueModalOpen, setIsEditIssueModalOpen] = useState(false);
  // ref
  const issuePeekOverviewRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<EditorRefApi>(null);
  // store hooks
  const {
    setPeekIssue,
    isAnyModalOpen,
    issue: { getIssueById },
  } = useIssueDetail();
  const { isAnyModalOpen: isAnyEpicModalOpen } = useIssueDetail(EIssueServiceType.EPICS);
  const issue = getIssueById(issueId);
  const canEdit = !disabled && !is_archived;
  // 点「编辑」或通过下拉修改值进入编辑会话，改动暂存本地，保存时一次提交
  const session = useIssueEditSession({
    workspaceSlug,
    projectId,
    issueId,
    canEdit,
    issueOperations,
    editorRef,
    isSubmitting,
    setIsSubmitting,
  });
  const isEditing = session.isEditing && !session.isSaving;
  const dropdownDisabled = !canEdit || session.isSaving;
  const onEdit = canEdit && !session.isSaving ? session.startEditing : undefined;
  const statusProps = { workspaceSlug, projectId, issueId, session, canEdit, isArchived: is_archived };
  // remove peek id
  const removeRoutePeekId = () => {
    setPeekIssue(undefined);
    if (embedIssue && embedRemoveCurrentNotification) embedRemoveCurrentNotification();
  };
  /** 关闭抽屉前先处理编辑会话：有改动要确认，确认后丢弃；返回是否真的关了 */
  const requestClose = (): boolean => {
    if (session.isEditing) {
      if (session.hasChanges && !window.confirm("有未保存的修改，确定放弃并关闭吗？")) return false;
      session.cancel();
    }
    removeRoutePeekId();
    return true;
  };

  const toggleDeleteIssueModal = (value: boolean) => setIsDeleteIssueModalOpen(value);
  const toggleArchiveIssueModal = (value: boolean) => setIsArchiveIssueModalOpen(value);
  const toggleDuplicateIssueModal = (value: boolean) => setIsDuplicateIssueModalOpen(value);
  const toggleEditIssueModal = (value: boolean) => setIsEditIssueModalOpen(value);

  const isAnyLocalModalOpen =
    isDeleteIssueModalOpen || isArchiveIssueModalOpen || isDuplicateIssueModalOpen || isEditIssueModalOpen;

  usePeekOverviewOutsideClickDetector(
    issuePeekOverviewRef,
    () => {
      const isAnyDropbarOpen = editorRef.current?.isAnyDropbarOpen();
      const hasActiveDialog = Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
      if (!embedIssue) {
        if (!isAnyModalOpen && !isAnyEpicModalOpen && !isAnyLocalModalOpen && !isAnyDropbarOpen && !hasActiveDialog) {
          requestClose();
        }
      }
    },
    issueId,
    ["main-sidebar"]
  );

  const handleKeyDown = () => {
    const editorImageFullScreenModalElement = document.querySelector(".editor-image-full-screen-modal");
    const hasActiveDialog = Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
    const dropdownElement = document.activeElement?.tagName === "INPUT";
    const isAnyDropbarOpen = editorRef.current?.isAnyDropbarOpen();
    if (!isAnyModalOpen && !dropdownElement && !isAnyDropbarOpen && !editorImageFullScreenModalElement && !hasActiveDialog) {
      if (!requestClose()) return;
      const issueElement = document.getElementById(`issue-${issueId}`);
      if (issueElement) issueElement?.focus();
    }
  };

  useKeypress("Escape", () => !embedIssue && handleKeyDown());

  const handleRestore = async () => {
    if (!issueOperations.restore) return;
    await issueOperations.restore(workspaceSlug, projectId, issueId);
    removeRoutePeekId();
  };

  const peekOverviewIssueClassName = cn(
    !embedIssue
      ? "absolute z-[25] flex flex-col overflow-hidden rounded-sm border border-subtle bg-surface-1 transition-all duration-300"
      : `h-full w-full`,
    !embedIssue && {
      "top-0 right-0 bottom-0 w-full border-0 border-l md:w-[80%] 2xl:w-[55%]": peekMode === "side-peek",
      "top-[8.33%] left-[8.33%] size-5/6": peekMode === "modal",
      "absolute inset-0 m-4": peekMode === "full-screen",
    }
  );

  const shouldUsePortal = !embedIssue;

  const portalContainer = document.getElementById("full-screen-portal") as HTMLElement;

  const content = (
    <div className="w-full text-body-sm-regular">
      {issueId && (
        <div
          ref={issuePeekOverviewRef}
          className={peekOverviewIssueClassName}
          style={{
            boxShadow:
              "0px 4px 8px 0px rgba(0, 0, 0, 0.12), 0px 6px 12px 0px rgba(16, 24, 40, 0.12), 0px 1px 16px 0px rgba(16, 24, 40, 0.12)",
          }}
        >
          {isError ? (
            <div className="relative h-screen w-full overflow-hidden">
              <IssuePeekOverviewError removeRoutePeekId={removeRoutePeekId} />
            </div>
          ) : (
            isLoading && <IssuePeekOverviewLoader removeRoutePeekId={removeRoutePeekId} />
          )}
          {!isLoading && !isError && issue && (
            <>
              {/* header */}
              <IssuePeekOverviewHeader
                peekMode={peekMode}
                setPeekMode={(value) => setPeekMode(value)}
                removeRoutePeekId={removeRoutePeekId}
                toggleDeleteIssueModal={toggleDeleteIssueModal}
                toggleArchiveIssueModal={toggleArchiveIssueModal}
                toggleDuplicateIssueModal={toggleDuplicateIssueModal}
                toggleEditIssueModal={toggleEditIssueModal}
                handleRestoreIssue={handleRestore}
                isArchived={is_archived}
                issueId={issueId}
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                // 编辑态下改动只是暂存，不显示「Saving / Saved」
                isSubmitting={session.isEditing ? "saved" : isSubmitting}
                disabled={disabled}
                embedIssue={embedIssue}
                editActions={<IssueEditModeActions session={session} canEdit={canEdit} />}
                onRequestClose={() => void requestClose()}
                recordNavigation={recordNavigation}
                hasUnsavedChanges={session.isEditing && session.hasChanges}
                onDiscardChanges={session.cancel}
              />
              {/* content */}
              <div className="vertical-scrollbar relative scrollbar-md h-full w-full overflow-hidden overflow-y-auto">
                {["side-peek", "modal"].includes(peekMode) ? (
                  // 抽屉够宽（≥ 48rem）时左内容、右属性两栏；窄时退回单栏，属性排在活动前
                  <div className="@container/peek px-5 py-6 sm:px-8">
                    <div className="relative grid grid-cols-1 gap-y-6 @3xl/peek:grid-cols-[minmax(0,1fr)_280px] @3xl/peek:grid-rows-[auto_auto_1fr] @3xl/peek:gap-x-8">
                      <div className="min-w-0 @3xl/peek:col-start-1">
                        <PeekOverviewIssueDetails
                          editorRef={editorRef}
                          workspaceSlug={workspaceSlug}
                          projectId={projectId}
                          issueId={issueId}
                          issueOperations={session.operations}
                          disabled={disabled}
                          isArchived={is_archived}
                          isSubmitting={isSubmitting}
                          setIsSubmitting={(value) => setIsSubmitting(value)}
                          isEditing={isEditing}
                          isSaving={session.isSaving}
                          sessionKey={session.sessionKey}
                          onTitleChange={session.onTitleChange}
                          onEdit={onEdit}
                          statusProperty={
                            <IssueStatusProperty {...statusProps} layout="inline" className="@3xl/peek:hidden" />
                          }
                        />
                      </div>

                      <div className="min-w-0 @3xl/peek:col-start-1">
                        <IssueDetailWidgets
                          workspaceSlug={workspaceSlug}
                          projectId={projectId}
                          issueId={issueId}
                          disabled={disabled || is_archived}
                          issueServiceType={EIssueServiceType.ISSUES}
                        />
                      </div>

                      <div
                        className={cn(
                          "min-w-0 @3xl/peek:col-start-2 @3xl/peek:row-span-3 @3xl/peek:row-start-1 @3xl/peek:border-l @3xl/peek:border-subtle @3xl/peek:pl-6",
                          is_archived && "pointer-events-none"
                        )}
                      >
                        <PeekOverviewProperties
                          workspaceSlug={workspaceSlug}
                          projectId={projectId}
                          issueId={issueId}
                          issueOperations={session.operations}
                          disabled={!canEdit || !isEditing}
                          dimmed={!canEdit}
                          dropdownDisabled={dropdownDisabled}
                          basicGroup={false}
                          statusProperty={<IssueStatusProperty {...statusProps} className="hidden @3xl/peek:block" />}
                        />
                      </div>

                      <div className="min-w-0 @3xl/peek:col-start-1">
                        <IssueActivity
                          workspaceSlug={workspaceSlug}
                          projectId={projectId}
                          issueId={issueId}
                          disabled={is_archived}
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="vertical-scrollbar flex h-full w-full overflow-auto">
                    <div className="relative h-full w-full min-w-0 space-y-6 overflow-auto p-4 py-5">
                      <div className="min-w-0 space-y-3">
                        <PeekOverviewIssueDetails
                          editorRef={editorRef}
                          workspaceSlug={workspaceSlug}
                          projectId={projectId}
                          issueId={issueId}
                          issueOperations={session.operations}
                          disabled={disabled}
                          isArchived={is_archived}
                          isSubmitting={isSubmitting}
                          setIsSubmitting={(value) => setIsSubmitting(value)}
                          isEditing={isEditing}
                          isSaving={session.isSaving}
                          sessionKey={session.sessionKey}
                          onTitleChange={session.onTitleChange}
                          onEdit={onEdit}
                        />

                        <div className="min-w-0 py-2">
                          <IssueDetailWidgets
                            workspaceSlug={workspaceSlug}
                            projectId={projectId}
                            issueId={issueId}
                            disabled={disabled || is_archived}
                            issueServiceType={EIssueServiceType.ISSUES}
                          />
                        </div>

                        <IssueActivity
                          workspaceSlug={workspaceSlug}
                          projectId={projectId}
                          issueId={issueId}
                          disabled={is_archived}
                        />
                      </div>
                    </div>
                    <div
                      className={`vertical-scrollbar scrollbar-sm h-full !w-[400px] flex-shrink-0 overflow-hidden border-l border-subtle p-4 py-5 ${
                        is_archived ? "pointer-events-none" : ""
                      }`}
                    >
                      <PeekOverviewProperties
                        workspaceSlug={workspaceSlug}
                        projectId={projectId}
                        issueId={issueId}
                        issueOperations={session.operations}
                        disabled={!canEdit || !isEditing}
                        dimmed={!canEdit}
                        dropdownDisabled={dropdownDisabled}
                        basicGroup={false}
                        statusProperty={<IssueStatusProperty {...statusProps} />}
                      />
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );

  return <>{shouldUsePortal && portalContainer ? createPortal(content, portalContainer) : content}</>;
});
