/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { Avatar, CustomMenu } from "@plane/ui";
import { cn, getFileURL, renderFormattedPayloadDate } from "@plane/utils";
import { HoverInlineTextCell } from "@/components/common/hover-editable-cell";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { TableExternalLink } from "@/components/common/table-external-link";
import { handleTableRowClick } from "@/helpers/table-interaction";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import { ProductCompactName, ProductIdentifierBadge, ProductInfoTooltip } from "@/components/products/product-display";
import { useMember } from "@/hooks/store/use-member";
import { useProjectProducts } from "@/hooks/store/use-project-products";
import { getPlanReviewRuleLabel, type TPlanListRow } from "@/services/qa/plan.service";
import { PlanPassRate } from "./plan-pass-rate";
import { PlanStateTag } from "./plan-case-tags";

/** 各列默认按比例分宽度；手动拖宽后切换为像素宽并持久化在本地 */
const PLAN_COLUMNS = [
  { key: "name", label: "计划名称", track: "minmax(320px, 2.4fr)", defaultWidth: 320, minWidth: 180 },
  { key: "case_count", label: "用例数", track: "minmax(76px, 0.6fr)", defaultWidth: 84, minWidth: 64 },
  { key: "pass_rate", label: "通过率", track: "minmax(84px, 0.7fr)", defaultWidth: 96, minWidth: 72 },
  { key: "state", label: "状态", track: "minmax(96px, 0.8fr)", defaultWidth: 104, minWidth: 76 },
  { key: "result", label: "执行结果", track: "minmax(92px, 0.8fr)", defaultWidth: 100, minWidth: 76 },
  { key: "assignees", label: "执行人", track: "minmax(112px, 1fr)", defaultWidth: 124, minWidth: 84 },
  { key: "reviewers", label: "复核人", track: "minmax(116px, 1fr)", defaultWidth: 128, minWidth: 84 },
  { key: "product", label: "产品", track: "minmax(120px, 1fr)", defaultWidth: 140, minWidth: 88 },
  { key: "cycle", label: "迭代", track: "minmax(120px, 1fr)", defaultWidth: 132, minWidth: 84 },
  { key: "release", label: "发布", track: "minmax(120px, 1fr)", defaultWidth: 132, minWidth: 84 },
  { key: "period", label: "计划周期", track: "minmax(112px, 1fr)", defaultWidth: 128, minWidth: 96 },
] as const;

const DEFAULT_PLAN_COLUMN_WIDTHS: Record<string, number> = Object.fromEntries(
  PLAN_COLUMNS.map((col) => [col.key, col.defaultWidth])
);

/** 每格自己带右竖线和内边距，最后一格不画线 */
const CELL = "flex h-full min-w-0 items-center border-r border-subtle px-3 last:border-r-0";

const TAG = "inline-flex h-[22px] items-center rounded px-2 text-12 font-medium";

/** 没有值就留空，不放占位符 */
const Empty = () => null;

const shortDate = (value: string) => value.slice(5, 10);

/** 单人显示头像 + 名字，多人显示叠放头像组 */
const People = observer(function People({ userIds }: { userIds: string[] }) {
  const { getUserDetails } = useMember();
  if (userIds.length === 1) {
    const user = getUserDetails(userIds[0]);
    return (
      <span className="flex min-w-0 items-center gap-2">
        <Avatar size="sm" name={user?.display_name ?? ""} src={getFileURL(user?.avatar_url ?? "")} showTooltip={false} />
        <span className="truncate text-13 text-secondary">{user?.display_name ?? ""}</span>
      </span>
    );
  }
  return <ButtonAvatars userIds={userIds} size="sm" showTooltip={false} />;
});

/** 只读：无编辑权限也能点开查看完整人员名单 */
const ViewOnlyPeople = observer(function ViewOnlyPeople({
  userIds,
  caption,
}: {
  userIds: string[];
  caption?: string;
}) {
  if (userIds.length === 0) return <Empty />;
  return (
    <div data-row-click-ignore="true" onClick={(event) => event.stopPropagation()} className="min-w-0 max-w-full">
      <MemberDropdown
        multiple
        value={userIds}
        onChange={() => {}}
        disabled
        caption={caption}
        button={<People userIds={userIds} />}
        buttonContainerClassName="min-w-0 max-w-full overflow-hidden text-left p-0 cursor-pointer text-secondary"
        optionsClassName="z-[60]"
      />
    </div>
  );
});

type Props = {
  plans: TPlanListRow[];
  canEdit: boolean;
  canDelete: boolean;
  onOpen: (plan: TPlanListRow) => void;
  onEdit: (plan: TPlanListRow) => void;
  onRename?: (plan: TPlanListRow, name: string) => Promise<void>;
  onDelete: (plan: TPlanListRow) => void;
};

/**
 * 测试计划列表：点计划名称进计划用例页；编辑 / 删除收在名称格右端的「⋯」里，悬停该行才出现。
 */
export const PlanListTable = ({ plans, canEdit, canDelete, onOpen, onEdit, onRename, onDelete }: Props) => {
  const { workspaceSlug, projectId } = useParams();
  const { links: productLinks } = useProjectProducts({
    workspaceSlug: workspaceSlug?.toString(),
    projectId: projectId?.toString(),
  });
  const productById = useMemo(
    () => new Map(productLinks.map((link) => [String(link.product), link])),
    [productLinks]
  );
  const today = renderFormattedPayloadDate(new Date()) ?? "";
  const showMenu = canEdit || canDelete;

  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    DEFAULT_PLAN_COLUMN_WIDTHS,
    workspaceSlug ? `qa-plan-list-widths:v1:${String(workspaceSlug)}` : undefined
  );

  const gridTemplateColumns = useMemo(() => {
    const allLeadingLocked = PLAN_COLUMNS.slice(0, -1).every((col) => hasWidth(col.key));
    return PLAN_COLUMNS.map((col, idx) => {
      const isLast = idx === PLAN_COLUMNS.length - 1;
      if (isLast && allLeadingLocked) {
        return `minmax(${widthOf(col.key)}px, 1fr)`;
      }
      return hasWidth(col.key) ? `${widthOf(col.key)}px` : col.track;
    }).join(" ");
  }, [hasWidth, widthOf]);

  return (
    <div className="min-w-fit border-b border-subtle">
      <div
        className="sticky top-0 z-[2] grid h-9 border-b border-subtle bg-layer-1 text-12 text-tertiary"
        style={{ gridTemplateColumns }}
      >
        {PLAN_COLUMNS.map((col) => (
          <span key={col.key} data-col-key={col.key} className={cn(CELL, "group/header relative")}>
            <span className="truncate">{col.label}</span>
            <ColumnResizeHandle
              minWidth={col.minWidth}
              onResizeStart={lockPrecedingColumns}
              onResize={(w) => setWidth(col.key, w)}
            />
          </span>
        ))}
      </div>

      {plans.map((plan) => {
        const assignees = (plan.assignee_ids ?? []).map(String);
        const reviewers = (plan.reviewers ?? []).map(String);
        const ruleLabel = getPlanReviewRuleLabel(plan);
        const releaseNames = plan.release_names ?? [];
        const releaseIds = plan.releases ?? [];
        const releaseText = releaseNames.join("、");
        const isLate = Boolean(plan.end_time) && String(plan.end_time) < today && plan.state !== "已完成";
        const ws = workspaceSlug?.toString();
        const pid = projectId?.toString();
        return (
          <div
            key={plan.id}
            onClick={(event) => handleTableRowClick(event, () => onOpen(plan))}
            className="group/row grid h-[50px] cursor-pointer border-b border-subtle transition-colors hover:bg-layer-1"
            style={{ gridTemplateColumns }}
          >
            <span className={cn(CELL, "gap-1 !px-0")}>
              <HoverInlineTextCell
                value={plan.name}
                canEdit={Boolean(canEdit && onRename)}
                onSave={(name) => onRename?.(plan, name)}
                editLabel="编辑计划名称"
                className={cn("min-w-0 flex-1 pl-3", !(canEdit && onRename) && "pr-3")}
                inputClassName="text-13 font-medium"
                renderDisplay={() => (
                  <span title={plan.name} className="min-w-0 flex-1 truncate text-left text-13 font-medium text-primary">
                    {plan.name}
                  </span>
                )}
              />
              {showMenu && (
                <span data-row-click-ignore="true" onClick={(event) => event.stopPropagation()} className="shrink-0 pr-2">
                  <CustomMenu
                    ellipsis
                    closeOnSelect
                    placement="bottom-end"
                    buttonClassName="opacity-0 transition-opacity group-hover/row:opacity-100 aria-expanded:opacity-100"
                  >
                    {canEdit && (
                      <CustomMenu.MenuItem onClick={() => onEdit(plan)}>
                        <span className="flex items-center gap-2">
                          <Pencil className="size-3.5" strokeWidth={1.75} />
                          编辑
                        </span>
                      </CustomMenu.MenuItem>
                    )}
                    {canDelete && (
                      <CustomMenu.MenuItem onClick={() => onDelete(plan)}>
                        <span className="flex items-center gap-2 text-danger-primary">
                          <Trash2 className="size-3.5" strokeWidth={1.75} />
                          删除
                        </span>
                      </CustomMenu.MenuItem>
                    )}
                  </CustomMenu>
                </span>
              )}
            </span>
            <span className={cn(CELL, "text-13 tabular-nums text-secondary")}>{plan.case_count ?? 0}</span>
            <span className={CELL}>
              <PlanPassRate plan={plan} />
            </span>
            <span className={CELL}>
              <PlanStateTag state={plan.state} />
            </span>
            <span className={CELL}>
              {plan.result === "通过" || plan.result === "不通过" ? (
                <span
                  className={cn(
                    TAG,
                    plan.result === "通过"
                      ? "bg-success-subtle text-success-primary"
                      : "bg-danger-subtle text-danger-primary"
                  )}
                >
                  {plan.result}
                </span>
              ) : (
                <Empty />
              )}
            </span>
            <span className={CELL}>
              <ViewOnlyPeople userIds={assignees} />
            </span>
            <span className={CELL}>
              <ViewOnlyPeople userIds={reviewers} caption={ruleLabel || undefined} />
            </span>
            <span className={cn(CELL, "text-13 text-secondary")}>
              {(() => {
                const link = plan.product ? productById.get(String(plan.product)) : undefined;
                const name = link?.product_name ?? plan.product_name ?? null;
                if (!name && !link?.product_identifier) return <Empty />;
                const content = (
                  <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                    <ProductIdentifierBadge identifier={link?.product_identifier} size="xs" />
                    <span className="flex min-w-0 flex-1 overflow-hidden">
                      <ProductCompactName name={name} shortName={link?.product_short_name} tailChars={8} />
                    </span>
                  </span>
                );
                return (
                  <ProductInfoTooltip
                    products={{
                      id: plan.product ?? undefined,
                      name,
                      shortName: link?.product_short_name,
                      identifier: link?.product_identifier,
                      isSet: link?.product_is_set,
                      logoProps: link?.product_logo_props,
                    }}
                  >
                    {ws && plan.product ? (
                      <TableExternalLink href={`/${ws}/products/${plan.product}/overview`} className="text-13">
                        {content}
                      </TableExternalLink>
                    ) : (
                      content
                    )}
                  </ProductInfoTooltip>
                );
              })()}
            </span>
            <span className={cn(CELL, "text-13 text-secondary")}>
              {ws && pid && plan.cycle && plan.cycle_name ? (
                <TableExternalLink
                  href={`/${ws}/projects/${pid}/cycles/${plan.cycle}/overview`}
                  title={plan.cycle_name}
                  className="text-13"
                >
                  <span className="truncate">{plan.cycle_name}</span>
                </TableExternalLink>
              ) : (
                <span className="truncate" title={plan.cycle_name ?? undefined}>
                  {plan.cycle_name}
                </span>
              )}
            </span>
            <span className={cn(CELL, "text-13 text-secondary")}>
              {ws && pid && releaseNames.length > 0 && releaseIds.length === releaseNames.length ? (
                <span className="flex min-w-0 items-center gap-1 overflow-hidden" title={releaseText}>
                  {releaseNames.map((relName, idx) => (
                    <span key={releaseIds[idx]} className="inline-flex min-w-0 items-center">
                      {idx > 0 && <span className="mr-0.5 text-tertiary">、</span>}
                      <TableExternalLink
                        href={`/${ws}/projects/${pid}/releases/${releaseIds[idx]}/overview`}
                        title={relName}
                        className="text-13"
                      >
                        <span className="truncate">{relName}</span>
                      </TableExternalLink>
                    </span>
                  ))}
                </span>
              ) : (
                <span className="truncate" title={releaseText || undefined}>
                  {releaseText}
                </span>
              )}
            </span>
            <span className={cn(CELL, "text-13 tabular-nums", isLate ? "text-danger-primary" : "text-secondary")}>
              {plan.begin_time || plan.end_time
                ? [plan.begin_time, plan.end_time].map((value) => (value ? shortDate(String(value)) : "")).join(" → ")
                : <Empty />}
            </span>
          </div>
        );
      })}

      {plans.length === 0 && (
        <div className="flex h-48 items-center justify-center text-13 text-placeholder">暂无测试计划</div>
      )}
    </div>
  );
};
