/**
 * 「挂了哪些客户需求」的行：工作项详情「关联客户需求」、研发需求详情「客户需求」块共用。
 * 行几何对齐工作项详情的「关联需求」行：左缩进 + 箭头占位，属性收在右侧；点标题进客户需求详情页。
 * 已关闭的客户需求关联只读，不出解除按钮。解除直接执行，不二次确认（同「关联需求」）。
 */
import { useState } from "react";
import { Link2Off } from "lucide-react";
import { Link } from "react-router";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import { cn } from "@plane/utils";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import type { TCustomerRequirement } from "@/types/customer-requirement";
import { CustomerRequirementReviewBadge, CustomerRequirementStatusBadge, customerRequirementDetailPath } from "./constants";

type Props = {
  workspaceSlug: string;
  projectId: string;
  items: TCustomerRequirement[];
  /** 传了才渲染行尾的解除按钮 */
  onUnlink?: (customerRequirementId: string) => Promise<void>;
};

export const CustomerRequirementLinkRows = (props: Props) => {
  const { workspaceSlug, projectId, items, onUnlink } = props;
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);

  const handleUnlink = async (id: string) => {
    if (!onUnlink || unlinkingId) return;
    setUnlinkingId(id);
    try {
      await onUnlink(id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已取消关联" });
    } catch (error) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "取消关联失败",
        message: (error as { error?: string } | null)?.error ?? "请稍后重试",
      });
    } finally {
      setUnlinkingId(null);
    }
  };

  return (
    <div className="pb-1">
      {items.map((item) => (
        <div
          key={item.id}
          className={cn(
            "group relative flex h-full min-h-11 w-full items-center py-1 pr-2 transition-all hover:bg-surface-2",
            item.status === "closed" && "opacity-60"
          )}
          style={{ paddingLeft: 6 }}
        >
          <div className="flex size-5 shrink-0" aria-hidden />
          <Link
            to={customerRequirementDetailPath(workspaceSlug, projectId, item.id)}
            className="flex min-w-0 flex-1 items-center gap-3 hover:text-accent-primary"
          >
            <span className="font-mono shrink-0 text-12 font-medium text-tertiary">{item.code}</span>
            <Tooltip tooltipContent={item.title} position="top">
              <span className="min-w-0 max-w-full truncate text-13 text-primary">{item.title}</span>
            </Tooltip>
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            <CustomerRequirementStatusBadge status={item.status} className="text-12" />
            <CustomerRequirementReviewBadge status={item.review_status} />
            {item.owner_id && <ButtonAvatars showTooltip userIds={[item.owner_id]} />}
            {onUnlink && item.status !== "closed" ? (
              <Tooltip tooltipContent="取消关联">
                <button
                  type="button"
                  aria-label="取消关联"
                  disabled={unlinkingId !== null}
                  onClick={() => void handleUnlink(item.id)}
                  className="grid size-6 shrink-0 place-items-center rounded text-tertiary opacity-0 transition-opacity group-hover:opacity-100 hover:bg-layer-2 hover:text-secondary focus-visible:opacity-100 disabled:opacity-50"
                >
                  <Link2Off className="size-3.5" />
                </button>
              </Tooltip>
            ) : (
              onUnlink && <span className="size-6 shrink-0" aria-hidden />
            )}
          </div>
        </div>
      ))}
    </div>
  );
};
