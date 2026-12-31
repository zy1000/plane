import { useEffect, useState } from "react";
import { Listbox, Portal } from "@headlessui/react";
import { Check, ChevronDown } from "lucide-react";
import { usePopper, type Modifier } from "react-popper";
import type {
  TDataDictionary,
  TRequirementCloseReasonDetail,
  TRequirementStatusUpdatePayload,
} from "@plane/types";
import { cx } from "./constants";
import { CustomerRequirementDialog, DIALOG_TEXTAREA_CLASS, DialogFieldLabel, DialogRequirementList } from "./modal-parts";

const SELECT_BUTTON_CLASS =
  "flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-subtle-1 bg-layer-2 px-3 text-left text-14 text-primary outline-none transition-colors hover:border-strong focus:border-accent-strong";

const SAME_WIDTH_MODIFIER: Modifier<"sameWidth"> = {
  name: "sameWidth",
  enabled: true,
  phase: "beforeWrite",
  requires: ["computeStyles"],
  fn: ({ state }) => {
    state.styles.popper.width = `${state.rects.reference.width}px`;
  },
  effect: ({ state }) => {
    const refWidth =
      state.elements.reference instanceof HTMLElement
        ? state.elements.reference.offsetWidth
        : state.elements.reference.getBoundingClientRect().width;
    state.elements.popper.style.width = `${refWidth}px`;
  },
};

const POPPER_MODIFIERS: ReadonlyArray<Modifier<"offset" | "preventOverflow" | "sameWidth">> = [
  { name: "offset", options: { offset: [0, 4] } },
  { name: "preventOverflow", options: { padding: 12 } },
  SAME_WIDTH_MODIFIER,
];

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
  const [referenceElement, setReferenceElement] = useState<HTMLButtonElement | null>(null);
  const [popperElement, setPopperElement] = useState<HTMLUListElement | null>(null);

  const { styles, attributes } = usePopper(referenceElement, popperElement, {
    placement: "bottom-start",
    strategy: "fixed",
    modifiers: POPPER_MODIFIERS,
  });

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
        <Listbox value={reasonId} onChange={setReasonId} disabled={isSubmitting}>
          {({ open }) => (
            <div className="relative w-full">
              <Listbox.Button
                ref={setReferenceElement}
                className={cx(
                  SELECT_BUTTON_CLASS,
                  open && "border-accent-strong",
                  isSubmitting && "cursor-not-allowed opacity-60"
                )}
              >
                <span className={cx("truncate", selectedReason ? "text-primary" : "text-placeholder")}>
                  {selectedReason?.label ?? "请选择"}
                </span>
                <ChevronDown
                  className={cx("size-4 shrink-0 text-tertiary transition-transform", open && "rotate-180")}
                />
              </Listbox.Button>
              {open && (
                <Portal>
                  <Listbox.Options
                    static
                    ref={setPopperElement}
                    style={styles.popper}
                    {...attributes.popper}
                    data-prevent-outside-click
                    className="scrollbar-sm vertical-scrollbar z-50 max-h-60 overflow-y-auto rounded-lg border border-subtle-1 bg-surface-1 p-1 shadow-raised-200 focus:outline-none"
                  >
                    {reasonItems.length > 0 ? (
                      reasonItems.map((item) => (
                        <Listbox.Option
                          key={item.id}
                          value={item.id}
                          className={({ active, selected }) =>
                            cx(
                              "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-14 transition-colors select-none",
                              active && "bg-layer-transparent-hover",
                              selected ? "font-medium text-accent-primary" : "text-primary"
                            )
                          }
                        >
                          {({ selected }) => (
                            <>
                              <span className="truncate">{item.label}</span>
                              {selected && <Check className="size-4 shrink-0 text-accent-primary" />}
                            </>
                          )}
                        </Listbox.Option>
                      ))
                    ) : (
                      <div className="px-2.5 py-2 text-13 text-placeholder">暂无可选关闭原因</div>
                    )}
                  </Listbox.Options>
                </Portal>
              )}
            </div>
          )}
        </Listbox>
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
