import { useEffect, useState } from "react";
import type { TDataDictionary } from "@plane/types";
import { DictionaryItemSelect } from "@/components/dropdowns/dictionary-item-select";
import type { TCustomerRequirement, TCustomerRequirementStatusPayload } from "@/types/customer-requirement";
import { CustomerRequirementDialog, DIALOG_TEXTAREA_CLASS, DialogFieldLabel, DialogRequirementList } from "./modal-parts";

const SELECT_BUTTON_CLASS =
  "flex h-10 w-full items-center justify-between gap-1.5 rounded-lg border border-subtle-1 bg-layer-2 px-3 text-left text-14 text-primary hover:border-strong";

/**
 * 关闭需求：关闭原因（必填，取自数据字典）+ 关闭原因说明。单条与批量共用，批量时统一填一次。
 * 关闭后需求只读，要改先重新打开。
 */
export const CustomerRequirementCloseModal = ({
  isOpen,
  requirements,
  closeReasons,
  isSubmitting,
  error,
  onClose,
  onSubmit,
}: {
  isOpen: boolean;
  requirements: Pick<TCustomerRequirement, "id" | "code" | "title">[];
  /** 「客户需求关闭原因」字典 */
  closeReasons: TDataDictionary | null;
  isSubmitting: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (payload: TCustomerRequirementStatusPayload) => void;
}) => {
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setReasonId(null);
    setNote("");
  }, [isOpen]);

  return (
    <CustomerRequirementDialog
      isOpen={isOpen}
      title="关闭需求"
      submitText="关闭需求"
      isSubmitting={isSubmitting}
      canSubmit={Boolean(reasonId)}
      error={error}
      onClose={onClose}
      onSubmit={() => onSubmit({ status: "closed", close_reason_id: reasonId, close_reason_note: note.trim() })}
    >
      <DialogRequirementList requirements={requirements} />
      <div>
        <DialogFieldLabel required>关闭原因</DialogFieldLabel>
        <DictionaryItemSelect
          dictionary={closeReasons ?? undefined}
          value={reasonId}
          onChange={setReasonId}
          placeholder="请选择"
          buttonClassName={SELECT_BUTTON_CLASS}
        />
      </div>
      <div>
        <DialogFieldLabel>关闭原因说明</DialogFieldLabel>
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={4}
          maxLength={2000}
          aria-label="关闭原因说明"
          className={DIALOG_TEXTAREA_CLASS}
        />
      </div>
    </CustomerRequirementDialog>
  );
};
