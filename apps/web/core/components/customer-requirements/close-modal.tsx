import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type {
  TDataDictionary,
  TRequirementCloseReasonDetail,
  TRequirementStatusUpdatePayload,
} from "@plane/types";
import { CustomSelect } from "@plane/ui";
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
  requirements: { id: string; code?: string | null; display_id?: string | null; title: string }[];
  /** 「客户需求关闭原因」字典项列表（也兼容传入 TDataDictionary） */
  closeReasons: TRequirementCloseReasonDetail[] | TDataDictionary | null;
  isSubmitting: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (payload: TRequirementStatusUpdatePayload) => void;
}) => {
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setReasonId(null);
    setNote("");
  }, [isOpen]);

  const reasonItems: TRequirementCloseReasonDetail[] = Array.isArray(closeReasons)
    ? closeReasons
    : (closeReasons?.items ?? []);
  const selectedReason = reasonItems.find((item) => item.id === reasonId) ?? null;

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
        <CustomSelect
          value={reasonId ?? undefined}
          onChange={(next: string) => setReasonId(next)}
          className="w-full"
          customButtonClassName={SELECT_BUTTON_CLASS}
          optionsClassName="w-full"
          customButton={
            <span className="flex w-full items-center justify-between gap-2">
              <span className={selectedReason ? "truncate text-primary" : "truncate text-placeholder"}>
                {selectedReason?.label ?? "请选择"}
              </span>
              <ChevronDown className="size-4 shrink-0 text-tertiary" />
            </span>
          }
        >
          {reasonItems.map((item) => (
            <CustomSelect.Option key={item.id} value={item.id}>
              <span className="truncate">{item.label}</span>
            </CustomSelect.Option>
          ))}
        </CustomSelect>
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
