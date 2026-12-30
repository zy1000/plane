import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { AppModal } from "@/components/common/app-modal";
import { formatAttachmentSize, normalizeFileIconKey } from "@/components/common/custom-attachment/utils";
import { getFileIcon } from "@/components/icons/attachment";

export type TParsedAttachmentConflictEntry = {
  key: string;
  filename: string;
  oldSize: number;
  newSize: number;
};

type TParsedAttachmentConflictModalProps = {
  open: boolean;
  passedCount: number;
  conflicts: TParsedAttachmentConflictEntry[];
  isSubmitting?: boolean;
  onCancel: () => void;
  onOverwrite: () => void;
};

export const ParsedAttachmentConflictModal = ({
  open,
  passedCount,
  conflicts,
  isSubmitting = false,
  onCancel,
  onOverwrite,
}: TParsedAttachmentConflictModalProps) => {
  const { t } = useTranslation();

  return (
    <AppModal
      open={open}
      fullscreenable={false}
      width={520}
      zIndex={1260}
      destroyOnHidden
      title={t("requirement_detail.subform.duplicate_conflict_title")}
      onCancel={() => {
        if (!isSubmitting) onCancel();
      }}
      modalRender={(node) => <div data-prevent-outside-click>{node}</div>}
      footer={
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" size="lg" disabled={isSubmitting} onClick={onCancel}>
            {t("requirement_detail.subform.duplicate_cancel_upload")}
          </Button>
          <Button type="button" variant="primary" size="lg" loading={isSubmitting} onClick={onOverwrite}>
            {t("requirement_detail.subform.duplicate_overwrite")}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2.5 py-1">
        {passedCount > 0 && (
          <div className="flex items-center rounded-lg border border-success-subtle bg-success-subtle px-3 py-2 text-12 font-semibold text-success-primary">
            {t("requirement_detail.subform.duplicate_passed_notice", { count: passedCount })}
          </div>
        )}

        <div className="vertical-scrollbar scrollbar-sm max-h-72 overflow-y-auto rounded-lg border border-subtle-1 bg-surface-1">
          {conflicts.map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between gap-3 border-b border-subtle px-3.5 py-2.5 last:border-b-0"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="shrink-0">{getFileIcon(normalizeFileIconKey(item.filename), 18)}</span>
                <span className="min-w-0 truncate text-13 font-medium text-primary" title={item.filename}>
                  {item.filename}
                </span>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded bg-layer-1 px-2 py-0.5 text-11 text-secondary tabular-nums">
                <span>
                  {t("requirement_detail.subform.duplicate_old_size", {
                    size: formatAttachmentSize(item.oldSize),
                  })}
                </span>
                <span>→</span>
                <span className="font-semibold text-primary">
                  {t("requirement_detail.subform.duplicate_new_size", {
                    size: formatAttachmentSize(item.newSize),
                  })}
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </AppModal>
  );
};
