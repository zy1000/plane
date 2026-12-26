/**
 * 研发需求详情的「需求澄清」块：支持项目侧与产品侧双向查看、直接新建（转为 Q&A）、关联与解除关联。
 * 没有任何关联记录时不占位，新建与关联入口统一收口在顶部紧凑纯图标操作条。
 */
import { useEffect, useMemo, useState } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TDataDictionary,
  TRequirement,
  TRequirementClarificationScope,
  TRequirementClarificationWritePayload,
} from "@plane/types";
import {
  ClarificationFormModal,
  ClarificationLinkRows,
  ClarificationPickerModal,
  buildOriginalRequirementHtmlFromSource,
  type TClarificationFormSeed,
} from "@/components/requirement-clarifications";
import { useDevRequirementClarifications } from "@/hooks/store/use-requirement-clarification-links";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import { SECTION_ACTION_BUTTON } from "./requirement-detail-section";
import { RequirementRelationCollapsible } from "./requirement-relation-collapsible";

const clarificationService = new RequirementClarificationService();

type TProps = {
  workspaceSlug: string;
  productId: string;
  requirement: TRequirement;
  /** 项目侧传本项目 ID；产品侧不传 */
  projectId?: string;
  canManage: boolean;
  canCreate?: boolean;
  onChanged?: () => void;
  createModalOpen: boolean;
  onCreateModalOpenChange: (open: boolean) => void;
  linkModalOpen: boolean;
  onLinkModalOpenChange: (open: boolean) => void;
};

export function RequirementClarificationsSection({
  workspaceSlug,
  productId,
  requirement,
  projectId,
  canManage,
  canCreate = false,
  onChanged,
  createModalOpen,
  onCreateModalOpenChange,
  linkModalOpen,
  onLinkModalOpenChange,
}: TProps) {
  const { clarifications, mutate, linkClarifications, unlinkClarification } = useDevRequirementClarifications({
    workspaceSlug,
    productId,
    requirementId: requirement.id,
    projectId,
  });

  const detailScope: TRequirementClarificationScope = useMemo(
    () => (projectId ? { kind: "project", projectId } : { kind: "product", productId }),
    [projectId, productId]
  );

  const [productCategoryDict, setProductCategoryDict] = useState<TDataDictionary | null>(null);
  const [loadedDictScopeKey, setLoadedDictScopeKey] = useState<string>("");
  const scopeKey = `${workspaceSlug}:${projectId ? `project:${projectId}` : `product:${productId}`}`;

  useEffect(() => {
    if (!createModalOpen || loadedDictScopeKey === scopeKey) return;
    let active = true;
    void clarificationService
      .options(workspaceSlug, detailScope)
      .then((res) => {
        if (!active) return;
        setProductCategoryDict(res.product_category);
        setLoadedDictScopeKey(scopeKey);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [createModalOpen, loadedDictScopeKey, scopeKey, workspaceSlug, detailScope]);

  const initialSeed = useMemo<TClarificationFormSeed>(
    () => ({
      modalTitle: "新建需求澄清",
      originalRequirementHtml: buildOriginalRequirementHtmlFromSource(requirement),
      devRequirements: [
        {
          id: requirement.id,
          code: requirement.display_id || "",
          title: requirement.title,
        },
      ],
    }),
    [requirement]
  );

  const handleCreate = async (payload: TRequirementClarificationWritePayload) => {
    const created = await clarificationService.create(workspaceSlug, detailScope, payload);
    await mutate();
    onChanged?.();
    return created;
  };

  const handleSubmit = async (ids: string[]) => {
    await linkClarifications(ids);
    onChanged?.();
    setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${ids.length} 条需求澄清` });
  };

  const handleUnlink = async (id: string) => {
    await unlinkClarification(id);
    onChanged?.();
  };

  const canLink = canManage && requirement.status !== "closed";
  const headerActions =
    canCreate || canLink ? (
      <>
        {canCreate && (
          <button
            type="button"
            className={SECTION_ACTION_BUTTON}
            onClick={() => onCreateModalOpenChange(true)}
          >
            新建
          </button>
        )}
        {canLink && (
          <button
            type="button"
            className={SECTION_ACTION_BUTTON}
            onClick={() => onLinkModalOpenChange(true)}
          >
            关联
          </button>
        )}
      </>
    ) : undefined;

  return (
    <>
      {clarifications.length > 0 && (
        <RequirementRelationCollapsible
          title="需求澄清"
          icon={MessageCircleQuestion}
          count={clarifications.length}
          actions={headerActions}
        >
          <ClarificationLinkRows
            workspaceSlug={workspaceSlug}
            scope={detailScope}
            items={clarifications}
            onUnlink={canManage ? handleUnlink : undefined}
          />
        </RequirementRelationCollapsible>
      )}

      <ClarificationFormModal
        isOpen={createModalOpen}
        workspaceSlug={workspaceSlug}
        scope={detailScope}
        productCategoryDictionary={productCategoryDict}
        initialSeed={initialSeed}
        onClose={() => onCreateModalOpenChange(false)}
        onCreate={handleCreate}
      />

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
        onCreateNew={
          canCreate
            ? () => {
                onLinkModalOpenChange(false);
                onCreateModalOpenChange(true);
              }
            : undefined
        }
      />
    </>
  );
}
