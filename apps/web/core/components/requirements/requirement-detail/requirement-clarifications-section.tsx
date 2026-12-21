/**
 * 研发需求详情的「需求澄清」块：支持项目侧与产品侧双向查看、关联与解除关联。
 * 没有任何关联记录时不占位，关联入口统一收口在顶部紧凑纯图标操作条（不提供新建按钮）。
 */
import { MessageCircleQuestion } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirement, TRequirementClarificationScope } from "@plane/types";
import { ClarificationLinkRows, ClarificationPickerModal } from "@/components/requirement-clarifications";
import { useDevRequirementClarifications } from "@/hooks/store/use-requirement-clarification-links";
import { RequirementRelationCollapsible } from "./requirement-relation-collapsible";

type TProps = {
  workspaceSlug: string;
  productId: string;
  requirement: TRequirement;
  /** 项目侧传本项目 ID；产品侧不传 */
  projectId?: string;
  canManage: boolean;
  linkModalOpen: boolean;
  onLinkModalOpenChange: (open: boolean) => void;
};

export function RequirementClarificationsSection({
  workspaceSlug,
  productId,
  requirement,
  projectId,
  canManage,
  linkModalOpen,
  onLinkModalOpenChange,
}: TProps) {
  const { clarifications, linkClarifications, unlinkClarification } = useDevRequirementClarifications({
    workspaceSlug,
    productId,
    requirementId: requirement.id,
    projectId,
  });

  const detailScope: TRequirementClarificationScope = projectId
    ? { kind: "project", projectId }
    : { kind: "product", productId };

  const handleSubmit = async (ids: string[]) => {
    await linkClarifications(ids);
    setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${ids.length} 条需求澄清` });
  };

  return (
    <>
      {clarifications.length > 0 && (
        <RequirementRelationCollapsible
          title="需求澄清"
          icon={MessageCircleQuestion}
          count={clarifications.length}
        >
          <ClarificationLinkRows
            workspaceSlug={workspaceSlug}
            scope={detailScope}
            items={clarifications}
            onUnlink={canManage ? unlinkClarification : undefined}
          />
        </RequirementRelationCollapsible>
      )}

      <ClarificationPickerModal
        workspaceSlug={workspaceSlug}
        isOpen={linkModalOpen}
        mode={{
          kind: "dev_requirement",
          productId,
          requirementId: requirement.id,
          projectId,
        }}
        targetLabel={[requirement.display_id, requirement.title].filter(Boolean).join(" ")}
        onClose={() => onLinkModalOpenChange(false)}
        onSubmit={handleSubmit}
      />
    </>
  );
}
