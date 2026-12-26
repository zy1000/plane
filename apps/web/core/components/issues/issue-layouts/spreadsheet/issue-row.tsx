/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Dispatch, MouseEvent, MutableRefObject, SetStateAction } from "react";
import { useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { SPREADSHEET_SELECT_GROUP } from "@plane/constants";
// plane helpers
import { useOutsideClickDetector } from "@plane/hooks";
import { ChevronRightIcon } from "@plane/propel/icons";
// types
import { Tooltip } from "@plane/propel/tooltip";
import type { IIssueDisplayProperties, TIssue } from "@plane/types";
import { EIssueServiceType } from "@plane/types";
// ui
import { Row } from "@plane/ui";
import { cn, generateWorkItemLink } from "@plane/utils";
import { handleTableRowClick } from "@/helpers/table-interaction";
// components
import { HoverInlineTextCell } from "@/components/common/hover-editable-cell";
import { MultipleSelectEntityAction } from "@/components/core/multiple-select";
import RenderIfVisible from "@/components/core/render-if-visible-HOC";
import { IssueApprovalTag } from "@/components/issues/issue-approval-tag";
// helper
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useIssues } from "@/hooks/store/use-issues";
import { useProject } from "@/hooks/store/use-project";
import useIssuePeekOverviewRedirection from "@/hooks/use-issue-peek-overview-redirection";
import type { TSelectionHelper } from "@/hooks/use-multiple-select";
import { usePlatformOS } from "@/hooks/use-platform-os";
// plane web components
import { IssueIdentifier } from "@/plane-web/components/issues/issue-details/issue-identifier";
import { projectIssueTypesCache } from "@/services/project";
// local components
import type { TRenderQuickActions } from "../list/list-view-types";
import { isIssueNew } from "../utils";
import { IssueColumn } from "./issue-column";
import { WorkItemTypeIcon } from "@/components/issues/work-item-type-icon";

interface Props {
  displayProperties: IIssueDisplayProperties;
  isEstimateEnabled: boolean;
  quickActions: TRenderQuickActions;
  canEditProperties: (projectId: string | undefined) => boolean;
  updateIssue: ((projectId: string | null, issueId: string, data: Partial<TIssue>) => Promise<void>) | undefined;
  portalElement: React.MutableRefObject<HTMLDivElement | null>;
  nestingLevel: number;
  issueId: string;
  isScrolled: MutableRefObject<boolean>;
  containerRef: MutableRefObject<HTMLTableElement | null>;
  spreadsheetColumnsList: (keyof IIssueDisplayProperties)[];
  spacingLeft?: number;
  selectionHelpers: TSelectionHelper;
  workItemColumnWidth: number;
  getPropertyColumnWidth: (property: keyof IIssueDisplayProperties) => number;
  trailingFillerProperty?: keyof IIssueDisplayProperties;
  shouldRenderByDefault?: boolean;
  isEpic?: boolean;
}

export const SpreadsheetIssueRow = observer(function SpreadsheetIssueRow(props: Props) {
  const {
    displayProperties,
    issueId,
    isEstimateEnabled,
    nestingLevel,
    portalElement,
    updateIssue,
    quickActions,
    canEditProperties,
    isScrolled,
    containerRef,
    spreadsheetColumnsList,
    spacingLeft = 6,
    selectionHelpers,
    workItemColumnWidth,
    getPropertyColumnWidth,
    trailingFillerProperty,
    shouldRenderByDefault,
    isEpic = false,
  } = props;
  // states
  const [isExpanded, setExpanded] = useState<boolean>(false);
  // router
  const { workspaceSlug } = useParams();
  // store hooks
  const { subIssues: subIssuesStore } = useIssueDetail(isEpic ? EIssueServiceType.EPICS : EIssueServiceType.ISSUES);
  const { issueMap } = useIssues();
  const { getProjectIdentifierById } = useProject();
  const { handleRedirection } = useIssuePeekOverviewRedirection(isEpic);
  const { isMobile } = usePlatformOS();

  // derived values
  const subIssues = subIssuesStore.subIssuesByIssueId(issueId);
  const isIssueSelected = selectionHelpers.getIsEntitySelected(issueId);
  const isIssueActive = selectionHelpers.getIsEntityActive(issueId);
  const rowIssue = issueMap[issueId];
  const rowWorkItemLink = rowIssue
    ? generateWorkItemLink({
        workspaceSlug: workspaceSlug?.toString(),
        projectId: rowIssue.project_id,
        issueId,
        projectIdentifier: getProjectIdentifierById(rowIssue.project_id),
        sequenceId: rowIssue.sequence_id,
        isEpic,
      })
    : undefined;

  const handleRowClick = (event: MouseEvent<HTMLElement>) => {
    if (!rowIssue || rowIssue.tempId) return;
    handleTableRowClick(
      event,
      () => handleRedirection(workspaceSlug?.toString(), rowIssue, isMobile, nestingLevel),
      { href: rowWorkItemLink }
    );
  };

  return (
    <>
      {/* first column/ issue name and key column */}
      <RenderIfVisible
        as="tr"
        root={containerRef}
        onClick={handleRowClick}
        placeholderChildren={
          <td
            colSpan={100}
            className="border-[0.5px] border-transparent border-b-subtle-1"
            style={{ height: "calc(2.75rem - 1px)" }}
          />
        }
        classNames={cn("group/row cursor-pointer bg-surface-1 transition-[background-color] hover:bg-layer-2-hover", {
          "group selected-issue-row": isIssueSelected,
          "border-[0.5px] border-strong-1": isIssueActive,
        })}
        verticalOffset={100}
        shouldRecordHeights={false}
        defaultValue={shouldRenderByDefault || isIssueNew(issueMap[issueId])}
      >
        <IssueRowDetails
          issueId={issueId}
          displayProperties={displayProperties}
          quickActions={quickActions}
          canEditProperties={canEditProperties}
          nestingLevel={nestingLevel}
          spacingLeft={spacingLeft}
          isEstimateEnabled={isEstimateEnabled}
          updateIssue={updateIssue}
          portalElement={portalElement}
          isScrolled={isScrolled}
          isExpanded={isExpanded}
          setExpanded={setExpanded}
          spreadsheetColumnsList={spreadsheetColumnsList}
          selectionHelpers={selectionHelpers}
          workItemColumnWidth={workItemColumnWidth}
          getPropertyColumnWidth={getPropertyColumnWidth}
          trailingFillerProperty={trailingFillerProperty}
          isEpic={isEpic}
        />
      </RenderIfVisible>

      {isExpanded &&
        !isEpic &&
        subIssues?.map((subIssueId: string) => (
          <SpreadsheetIssueRow
            key={subIssueId}
            issueId={subIssueId}
            displayProperties={displayProperties}
            quickActions={quickActions}
            canEditProperties={canEditProperties}
            nestingLevel={nestingLevel + 1}
            spacingLeft={spacingLeft + 12}
            isEstimateEnabled={isEstimateEnabled}
            updateIssue={updateIssue}
            portalElement={portalElement}
            isScrolled={isScrolled}
            containerRef={containerRef}
            spreadsheetColumnsList={spreadsheetColumnsList}
            selectionHelpers={selectionHelpers}
            workItemColumnWidth={workItemColumnWidth}
            getPropertyColumnWidth={getPropertyColumnWidth}
            trailingFillerProperty={trailingFillerProperty}
            shouldRenderByDefault={isExpanded}
          />
        ))}
    </>
  );
});

interface IssueRowDetailsProps {
  displayProperties: IIssueDisplayProperties;
  isEstimateEnabled: boolean;
  quickActions: TRenderQuickActions;
  canEditProperties: (projectId: string | undefined) => boolean;
  updateIssue: ((projectId: string | null, issueId: string, data: Partial<TIssue>) => Promise<void>) | undefined;
  portalElement: React.MutableRefObject<HTMLDivElement | null>;
  nestingLevel: number;
  issueId: string;
  isScrolled: MutableRefObject<boolean>;
  isExpanded: boolean;
  setExpanded: Dispatch<SetStateAction<boolean>>;
  spreadsheetColumnsList: (keyof IIssueDisplayProperties)[];
  spacingLeft?: number;
  selectionHelpers: TSelectionHelper;
  workItemColumnWidth: number;
  getPropertyColumnWidth: (property: keyof IIssueDisplayProperties) => number;
  trailingFillerProperty?: keyof IIssueDisplayProperties;
  isEpic?: boolean;
}

const IssueRowDetails = observer(function IssueRowDetails(props: IssueRowDetailsProps) {
  const {
    displayProperties,
    issueId,
    isEstimateEnabled,
    nestingLevel,
    portalElement,
    updateIssue,
    quickActions,
    canEditProperties,
    isScrolled,
    isExpanded,
    setExpanded,
    spreadsheetColumnsList,
    spacingLeft = 6,
    selectionHelpers,
    workItemColumnWidth,
    getPropertyColumnWidth,
    trailingFillerProperty,
    isEpic = false,
  } = props;
  // states
  const [isMenuActive, setIsMenuActive] = useState(false);
  // refs
  const cellRef = useRef(null);
  const menuActionRef = useRef<HTMLDivElement | null>(null);
  // router
  const { workspaceSlug, projectId } = useParams();
  // hooks
  const { getProjectIdentifierById } = useProject();
  const { getIsIssuePeeked, peekIssue } = useIssueDetail(isEpic ? EIssueServiceType.EPICS : EIssueServiceType.ISSUES);
  const { handleRedirection } = useIssuePeekOverviewRedirection(isEpic);
  const { isMobile } = usePlatformOS();

  // handlers
  const handleIssuePeekOverview = (issue: TIssue) =>
    handleRedirection(workspaceSlug?.toString(), issue, isMobile, nestingLevel);

  const { subIssues: subIssuesStore, issue } = useIssueDetail(
    isEpic ? EIssueServiceType.EPICS : EIssueServiceType.ISSUES
  );

  const issueDetail = issue.getIssueById(issueId);

  const subIssueIndentation = `${spacingLeft}px`;

  useOutsideClickDetector(menuActionRef, () => setIsMenuActive(false));

  const customActionButton = (
    <div
      ref={menuActionRef}
      className={`flex h-full w-full cursor-pointer items-center rounded-sm p-1 text-placeholder hover:bg-layer-1 ${
        isMenuActive ? "bg-layer-1 text-primary" : "text-secondary"
      }`}
      onClick={() => setIsMenuActive(!isMenuActive)}
    >
      <MoreHorizontal className="h-3.5 w-3.5" />
    </div>
  );
  if (!issueDetail) return null;

  const issueTypeLogoIcon =
    issueDetail.project_id && issueDetail.type_id
      ? projectIssueTypesCache.get(issueDetail.project_id)?.[issueDetail.type_id]?.logo_props?.icon
      : undefined;

  const handleToggleExpand = async (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (nestingLevel >= 3) {
      handleIssuePeekOverview(issueDetail);
    } else {
      if (isExpanded) {
        setExpanded(false);
        return;
      }

      // 预加载已填充则直接复用，避免展开时重复请求单接口
      if (
        workspaceSlug &&
        issueDetail &&
        issueDetail.project_id &&
        subIssuesStore.subIssuesByIssueId(issueDetail.id) === undefined
      ) {
        await subIssuesStore.fetchSubIssues(workspaceSlug.toString(), issueDetail.project_id, issueDetail.id);
      }
      setExpanded(true);
    }
  };

  const keyMinWidth = displayProperties?.key
    ? (getProjectIdentifierById(issueDetail.project_id)?.length ?? 0 + 5) * 7
    : 0;

  const disableUserActions = !canEditProperties(issueDetail.project_id ?? undefined);
  const subIssuesCount = issueDetail?.sub_issues_count ?? 0;
  const isIssueSelected = selectionHelpers.getIsEntitySelected(issueDetail.id);

  const canSelectIssues = !disableUserActions && !selectionHelpers.isSelectionDisabled;

  return (
    <>
      {/* Single sticky column containing both identifier and workitem */}
      <td
        id={`issue-${issueId}`}
        ref={cellRef}
        tabIndex={0}
        className="group/list-block relative left-0 z-10 bg-surface-1 transition-[background-color] group-hover/row:bg-layer-2-hover md:sticky"
        style={{
          width: workItemColumnWidth,
          minWidth: workItemColumnWidth,
          maxWidth: workItemColumnWidth,
        }}
      >
        <div className="block w-full outline-none">
          <Row
            className={cn(
              "group clickable z-10 flex h-11 w-full cursor-pointer items-center border-r-[0.5px] border-subtle-1 bg-transparent text-13 group-[.selected-issue-row]:bg-accent-primary/5 after:absolute group-[.selected-issue-row]:hover:bg-accent-primary/10",
              {
                "border-b-[0.5px]": !getIsIssuePeeked(issueDetail.id),
                "border border-accent-strong hover:border-accent-strong":
                  getIsIssuePeeked(issueDetail.id) && nestingLevel === peekIssue?.nestingLevel,
                "shadow-[8px_22px_22px_10px_rgba(0,0,0,0.05)]": isScrolled.current,
              }
            )}
          >
            {/* Workitem section */}
            <div className="flex w-full min-w-0 items-center gap-0.5 py-2">
              {/* select checkbox */}
              {projectId && canSelectIssues && (
                <Tooltip
                  tooltipContent={
                    <>
                      Only work items within the current
                      <br />
                      project can be selected.
                    </>
                  }
                  disabled={issueDetail.project_id === projectId}
                >
                  <div
                    className="absolute left-1 mr-1 grid w-3.5 flex-shrink-0 place-items-center"
                    data-row-click-ignore="true"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <MultipleSelectEntityAction
                      className={cn(
                        "pointer-events-none opacity-0 transition-opacity group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-hover/list-block:pointer-events-auto group-hover/list-block:opacity-100",
                        {
                          "pointer-events-auto opacity-100": isIssueSelected,
                        }
                      )}
                      groupId={SPREADSHEET_SELECT_GROUP}
                      id={issueDetail.id}
                      selectionHelpers={selectionHelpers}
                      disabled={issueDetail.project_id !== projectId}
                      isEpic={isEpic}
                    />
                  </div>
                </Tooltip>
              )}

              {/* sub issues indentation */}
              {nestingLevel !== 0 && <div style={{ width: subIssueIndentation }} />}

              {/* sub-issues chevron */}
              <div className="grid size-4 flex-shrink-0 place-items-center">
                {subIssuesCount > 0 && !isEpic && (
                  <button
                    type="button"
                    data-row-click-ignore="true"
                    className="grid size-4 place-items-center rounded-xs text-placeholder hover:text-tertiary"
                    onClick={handleToggleExpand}
                  >
                    <ChevronRightIcon
                      className={cn("size-4", {
                        "rotate-90": isExpanded,
                      })}
                      strokeWidth={2.5}
                    />
                  </button>
                )}
              </div>

              {(displayProperties?.key || displayProperties?.issue_type) && (
                <div className="relative flex h-full cursor-pointer items-center gap-2 flex-shrink-0">
                  <WorkItemTypeIcon
                    typeName={issueDetail.type_name}
                    fallbackIcon={issueTypeLogoIcon}
                    projectId={issueDetail.project_id}
                    typeId={issueDetail.type_id}
                  />
                  <p className="flex font-medium leading-7" style={{ minWidth: `${keyMinWidth}px` }}>
                    {issueDetail.project_id && (
                      <IssueIdentifier
                        issueId={issueDetail.id}
                        projectId={issueDetail.project_id}
                        size="xs"
                        variant="secondary"
                        displayProperties={displayProperties}
                      />
                    )}
                  </p>
                </div>
              )}

              <div className="my-auto flex h-full w-full min-w-0 items-center justify-between gap-2">
                <div className="flex h-full min-w-0 flex-1 items-center gap-2 text-14 text-primary">
                  <HoverInlineTextCell
                    value={issueDetail.name}
                    canEdit={!disableUserActions && Boolean(updateIssue) && !issueDetail.tempId}
                    editLabel="编辑标题"
                    compactPadding
                    className="h-9 flex-1 rounded"
                    onSave={(nextName) => {
                      if (updateIssue) {
                        return updateIssue(issueDetail.project_id, issueDetail.id, { name: nextName });
                      }
                    }}
                    renderDisplay={() => (
                      <div className="line-clamp-1 w-full">
                        <Tooltip tooltipContent={issueDetail.name} isMobile={isMobile}>
                          <div
                            className="h-full w-full cursor-pointer truncate text-left text-13 text-primary focus:outline-none"
                            tabIndex={-1}
                          >
                            {issueDetail.name}
                          </div>
                        </Tooltip>
                      </div>
                    )}
                  />
                  {issueDetail.project_id && workspaceSlug && (
                    <IssueApprovalTag
                      workspaceSlug={workspaceSlug.toString()}
                      projectId={issueDetail.project_id}
                      issueId={issueDetail.id}
                    />
                  )}
                </div>
                <div
                  className={`opacity-0 transition-opacity group-hover/row:opacity-100 group-hover:opacity-100 ${isMenuActive ? "!opacity-100" : ""}`}
                  data-row-click-ignore="true"
                  onClick={(e) => e.stopPropagation()}
                >
                  {quickActions({
                    issue: issueDetail,
                    parentRef: cellRef,
                    customActionButton,
                    portalElement: portalElement.current,
                  })}
                </div>
              </div>
            </div>
          </Row>
        </div>
      </td>
      {/* Rest of the columns */}
      {spreadsheetColumnsList.map((property) => (
        <IssueColumn
          key={property}
          displayProperties={displayProperties}
          issueDetail={issueDetail}
          disableUserActions={disableUserActions}
          property={property}
          updateIssue={updateIssue}
          isEstimateEnabled={isEstimateEnabled}
          columnWidth={getPropertyColumnWidth(property)}
          isFiller={trailingFillerProperty === property}
        />
      ))}
    </>
  );
});
