/** 「变更记录」Tab：列表与对比页共用一个 Tab，靠 URL 上的变更单 ID 切换。 */
import type { TRequirementField, TRequirementTypeSchema, IUserLite } from "@plane/types";
import type { useRequirementChangeRequests } from "@/hooks/store/use-requirement-changes";
import { ChangeRequestDetail } from "./change-request-detail";
import { ChangeRequestList } from "./change-request-list";
import { useChangeRequestStatusCounts } from "./use-change-request-status-counts";

type TProps = {
  workspaceSlug: string;
  productId?: string;
  ownerScope?: { kind: "product" | "project_customer"; id: string };
  fields: TRequirementField[];
  /** 引用到的需求类型（含各自的内置字段布局），diff 网格按它排列序 */
  requirementTypes?: TRequirementTypeSchema[];
  members: IUserLite[];
  store: ReturnType<typeof useRequirementChangeRequests>;
  openedChangeRequestId: string | null;
  onOpenChangeRequest: (changeRequestId: string | null) => void;
  onSettled: () => void;
};

export function RequirementChangesTab(props: TProps) {
  const {
    workspaceSlug,
    productId,
    ownerScope,
    fields,
    requirementTypes,
    members,
    store,
    openedChangeRequestId,
    onOpenChangeRequest,
    onSettled,
  } = props;
  const resolvedScope = ownerScope ?? (productId ? { kind: "product" as const, id: productId } : undefined);
  const statusCounts = useChangeRequestStatusCounts({
    workspaceSlug,
    productId,
    ownerScope: resolvedScope,
    refreshKey: store.changeRequestsPage,
  });

  if (openedChangeRequestId) {
    return (
      <ChangeRequestDetail
        workspaceSlug={workspaceSlug}
        productId={productId}
        ownerScope={resolvedScope}
        changeRequestId={openedChangeRequestId}
        fields={fields}
        requirementTypes={requirementTypes}
        members={members}
        onBack={() => onOpenChangeRequest(null)}
        onSettled={onSettled}
      />
    );
  }

  return (
    <ChangeRequestList
      changeRequests={store.changeRequestsPage.results}
      totalCount={store.changeRequestsPage.total_count ?? 0}
      isLoading={store.isLoading}
      error={store.error}
      perPage={store.perPage}
      nextCursor={store.changeRequestsPage.next_cursor}
      prevCursor={store.changeRequestsPage.prev_cursor}
      nextPageResults={store.changeRequestsPage.next_page_results}
      prevPageResults={store.changeRequestsPage.prev_page_results}
      statusFilter={store.statusFilter}
      statusCounts={statusCounts}
      onStatusFilterChange={(value) => {
        // 换筛选回到第一页，旧游标指向的是另一组结果
        store.setCursor(undefined);
        store.setStatusFilter(value);
      }}
      onPerPageChange={store.setPerPage}
      onCursorChange={store.setCursor}
      onRetry={() => void store.fetchChangeRequests().catch(() => undefined)}
      onOpen={(changeRequest) => onOpenChangeRequest(changeRequest.id)}
    />
  );
}
