import { Fragment, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { collectDescendantIds } from "@/hooks/documents";
import { computeAppendToParentSortOrder } from "../document-dnd.helper";
import {
  DocumentLocationIcon,
  DocumentLocationTree,
  resolveDocumentLocationMeta,
} from "./document-location-picker";

type Props = {
  isOpen: boolean;
  target: TPage | null;
  nodes: TPage[];
  onClose: () => void;
  onMoveNode: (pageId: string, targetParentId: string | null, sortOrder: number) => Promise<unknown>;
};

export function MoveDocumentModal(props: Props) {
  const { isOpen, target, nodes, onClose, onMoveNode } = props;
  const { t } = useTranslation();
  const [selectedLocation, setSelectedLocation] = useState<string>("root:public");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const targetAccess = ((target?.access ?? 0) as EPageAccess);
  const rootKey = targetAccess === EPageAccess.PRIVATE ? "root:private" : "root:public";
  const currentParentKey = target?.parent ? String(target.parent) : rootKey;

  useEffect(() => {
    if (!isOpen || !target) return;
    setSelectedLocation(currentParentKey);
  }, [isOpen, target, currentParentKey]);

  const excludeIds = useMemo(() => {
    if (!target?.id) return undefined;
    return new Set<string>([target.id, ...collectDescendantIds(nodes, target.id)]);
  }, [nodes, target]);

  const selectedMeta = useMemo(
    () => resolveDocumentLocationMeta(nodes, selectedLocation, t),
    [nodes, selectedLocation, t]
  );

  const targetTitle =
    target?.name?.trim() || (target?.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"));
  const isUnchanged = selectedLocation === currentParentKey;

  const handleConfirm = async () => {
    if (!target?.id || isUnchanged) return;
    const nextParentId =
      selectedLocation === "root:public" || selectedLocation === "root:private" ? null : selectedLocation;
    const nextOrder = computeAppendToParentSortOrder(nodes, target.id, nextParentId);
    setIsSubmitting(true);
    try {
      await onMoveNode(target.id, nextParentId, nextOrder);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.XL}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <h2 className="text-18 font-semibold text-primary">
          {target?.is_folder ? t("project_page.actions.move_folder") : t("project_page.actions.move")}
        </h2>
        <button
          type="button"
          className="grid size-8 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover disabled:opacity-50"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="关闭"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-col gap-4 px-5 py-5">
        <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-2 px-3.5 py-2.5 text-[13px]">
          <span className="shrink-0 text-tertiary">当前项</span>
          <span className="min-w-0 truncate font-medium text-primary" title={targetTitle}>
            {targetTitle}
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <span className="font-medium text-primary">选择目标位置</span>
            <div className="flex min-w-0 items-center gap-1 text-[12px] text-secondary">
              <DocumentLocationIcon kind={selectedMeta.kind} className="size-3.5" />
              <span className="truncate">
                {selectedMeta.ancestors.map((seg, i) => (
                  <Fragment key={`${seg}-${i}`}>
                    <span>{seg}</span>
                    <span className="mx-1 text-placeholder">/</span>
                  </Fragment>
                ))}
                <span className="font-medium text-primary">{selectedMeta.targetLabel}</span>
              </span>
            </div>
          </div>

          <div className="flex h-[310px] flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1">
            <DocumentLocationTree
              value={selectedLocation}
              nodes={nodes}
              foldersOnly={Boolean(target?.is_folder)}
              restrictAccess={targetAccess}
              excludeIds={excludeIds}
              disabled={isSubmitting}
              autoFocusSearch
              onSelect={setSelectedLocation}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" size="lg" type="button" onClick={onClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button
            variant="primary"
            size="lg"
            type="button"
            disabled={isUnchanged || isSubmitting}
            loading={isSubmitting}
            onClick={() => void handleConfirm()}
          >
            确定移动
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
