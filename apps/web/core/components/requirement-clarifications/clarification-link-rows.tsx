/**
 * 关联的「需求澄清」轻量列表行：供研发需求详情和客户需求详情共用。
 * 几何与交互对齐 CustomerRequirementLinkRows：左缩进 + 编号 + 问题截断 + 右侧来源/状态/负责人 + hover 解除图标按钮。
 */
import { useState } from "react";
import { Link2Off } from "lucide-react";
import { Link } from "react-router";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type { TRequirementClarification, TRequirementClarificationScope } from "@plane/types";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import { getClarificationError } from "@/hooks/store/use-requirement-clarifications";
import { ClarificationStatusBadge, clarificationDetailPath } from "./constants";

type TProps = {
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  items: TRequirementClarification[];
  onUnlink?: (clarificationId: string) => Promise<void>;
};

export const ClarificationLinkRows = ({ workspaceSlug, scope, items, onUnlink }: TProps) => {
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);

  const handleUnlink = async (id: string) => {
    if (!onUnlink || unlinkingId) return;
    setUnlinkingId(id);
    try {
      await onUnlink(id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已取消关联" });
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "取消关联失败", message: getClarificationError(error) });
    } finally {
      setUnlinkingId(null);
    }
  };

  return (
    <div className="pb-1">
      {items.map((item) => {
        const questionText = item.question_stripped || "未填写问题";
        return (
          <div
            key={item.id}
            className="group relative flex h-full min-h-11 w-full items-center py-1 pr-2 transition-all hover:bg-surface-2"
            style={{ paddingLeft: 6 }}
          >
            <div className="flex size-5 shrink-0" aria-hidden />
            <Link
              to={clarificationDetailPath(workspaceSlug, scope, item.id)}
              className="flex min-w-0 flex-1 items-center gap-3 hover:text-accent-primary"
            >
              <span className="font-mono shrink-0 text-12 font-medium text-tertiary">{item.code}</span>
              <Tooltip tooltipContent={questionText} position="top">
                <span className="min-w-0 max-w-full truncate text-13 text-primary">{questionText}</span>
              </Tooltip>
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden rounded border border-subtle bg-layer-1 px-1.5 py-0.5 text-11 text-secondary sm:inline-flex">
                {item.scope_type === "product" ? "产品创建" : "项目创建"}
              </span>
              <ClarificationStatusBadge status={item.status} className="text-12" />
              {item.assignee_id && <ButtonAvatars showTooltip userIds={[item.assignee_id]} />}
              {onUnlink ? (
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
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
};
