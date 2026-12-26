/**
 * 供研发需求列表（项目侧 / 产品侧）与客户需求列表共用的快捷「发起澄清」弹窗与数量列徽章。
 *
 * 点击单行或批量「发起澄清」时，自动剔除已关闭需求（后端禁止对已关闭需求新增澄清关联），
 * 预填来源需求的编号 / 标题 / 描述到「Original Requirement 原始需求」并预绑定关联需求。
 */
import { useEffect, useMemo, useState } from "react";
import type {
  TDataDictionary,
  TRequirementClarificationScope,
  TRequirementClarificationWritePayload,
} from "@plane/types";
import type { TLinkSelectionItem } from "@/components/customer-requirements/link-selection-group";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import { ClarificationFormModal, type TClarificationFormSeed } from "./clarification-form-modal";
import {
  buildOriginalRequirementHtmlFromSources,
  type TClarificationRequirementSource,
} from "./constants";

const clarificationService = new RequirementClarificationService();

export type TClarifySourceRequirement = TClarificationRequirementSource & {
  id: string;
  status?: string | null;
};

export function RequirementClarificationCountCell({ count }: { count?: number | null }) {
  const n = count ?? 0;
  if (n <= 0) return <span className="text-placeholder">—</span>;
  return (
    <span className="inline-flex h-5 items-center rounded-full bg-accent-subtle px-2 text-11 font-semibold whitespace-nowrap text-accent-primary tabular-nums">
      {n} 条
    </span>
  );
}

export function RequirementClarifyModal({
  isOpen,
  workspaceSlug,
  scope,
  targetKind,
  requirements,
  onClose,
  onCreated,
}: {
  isOpen: boolean;
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  targetKind: "dev" | "customer";
  requirements: TClarifySourceRequirement[];
  onClose: () => void;
  onCreated?: () => void | Promise<void>;
}) {
  const [productCategoryDict, setProductCategoryDict] = useState<TDataDictionary | null>(null);
  const [loadedScopeKey, setLoadedScopeKey] = useState("");
  const scopeKey = `${workspaceSlug}:${scope.kind === "project" ? `project:${scope.projectId}` : `product:${scope.productId}`}`;

  useEffect(() => {
    if (!isOpen || !workspaceSlug || loadedScopeKey === scopeKey) return;
    let active = true;
    void clarificationService
      .options(workspaceSlug, scope)
      .then((res) => {
        if (!active) return;
        setProductCategoryDict(res.product_category);
        setLoadedScopeKey(scopeKey);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isOpen, loadedScopeKey, scope, scopeKey, workspaceSlug]);

  const activeRequirements = useMemo(
    () => requirements.filter((item) => item.status !== "closed"),
    [requirements]
  );

  const initialSeed = useMemo<TClarificationFormSeed>(() => {
    const linkItems: TLinkSelectionItem[] = activeRequirements.map((item) => ({
      id: item.id,
      code: item.display_id || item.code || "",
      title: item.title || "",
    }));
    return {
      modalTitle: "新建需求澄清",
      originalRequirementHtml: buildOriginalRequirementHtmlFromSources(activeRequirements),
      ...(targetKind === "dev" ? { devRequirements: linkItems } : { customerRequirements: linkItems }),
    };
  }, [activeRequirements, targetKind]);

  const handleCreate = async (payload: TRequirementClarificationWritePayload) => {
    const created = await clarificationService.create(workspaceSlug, scope, payload);
    await onCreated?.();
    return created;
  };

  return (
    <ClarificationFormModal
      isOpen={isOpen}
      workspaceSlug={workspaceSlug}
      scope={scope}
      productCategoryDictionary={productCategoryDict}
      initialSeed={initialSeed}
      onClose={onClose}
      onCreate={handleCreate}
    />
  );
}
