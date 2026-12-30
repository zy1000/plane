import { GripVertical } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type {
  TParsedAttachmentColumnConfig,
  TParsedAttachmentColumnKey,
  TRequirementFieldDraft,
} from "@plane/types";
import { cn } from "@plane/utils";
import {
  PARSED_ATTACHMENT_META,
  getParsedColumnDisplayLabel,
} from "@/components/requirements/parsed-attachment";

export const ParsedAttachmentConfigBar = ({
  columns,
  onToggleColumn,
  onRemoveGroup,
}: {
  columns: TParsedAttachmentColumnConfig[];
  onToggleColumn: (key: TParsedAttachmentColumnKey, visible: boolean) => void;
  onRemoveGroup: () => void;
}) => {
  const { t } = useTranslation();

  return (
    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-accent-subtle bg-surface-1 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center gap-3.5">
        <span className="text-12 font-semibold text-primary">
          {t("requirement_fields.builder.parsed_attachment_columns")}
        </span>
        <div className="flex flex-wrap items-center gap-3.5">
          {columns.map((col) => {
            const meta = PARSED_ATTACHMENT_META[col.key];
            const label = getParsedColumnDisplayLabel(col);
            return (
              <label
                key={col.key}
                className={cn(
                  "inline-flex items-center gap-1.5 text-12 select-none",
                  meta.lockedVisible ? "cursor-default text-tertiary" : "cursor-pointer text-secondary"
                )}
              >
                <input
                  type="checkbox"
                  checked={col.visible}
                  disabled={meta.lockedVisible}
                  onChange={(event) => onToggleColumn(col.key, event.target.checked)}
                  className="size-3.5 rounded border border-subtle accent-accent-primary disabled:cursor-default"
                />
                <span>
                  {label}
                  {meta.lockedVisible ? "（必选）" : ""}
                </span>
              </label>
            );
          })}
        </div>
      </div>
      <button
        type="button"
        onClick={onRemoveGroup}
        className="shrink-0 text-12 font-medium text-danger-primary hover:underline"
      >
        {t("requirement_fields.builder.remove_parsed_attachment")}
      </button>
    </div>
  );
};

export const ParsedAttachmentColumnRow = ({
  col,
  parsedField,
  isEditing,
  showLibraryOption = true,
  onStartEdit,
  onFinishEdit,
  onUpdateLabel,
  onToggleShowInLibrary,
  onHide,
}: {
  col: TParsedAttachmentColumnConfig;
  parsedField: TRequirementFieldDraft;
  isEditing: boolean;
  showLibraryOption?: boolean;
  onStartEdit: () => void;
  onFinishEdit: () => void;
  onUpdateLabel: (nextLabel: string) => void;
  onToggleShowInLibrary: (next: boolean) => void;
  onHide?: () => void;
}) => {
  const { t } = useTranslation();
  const meta = PARSED_ATTACHMENT_META[col.key];
  const displayLabel = getParsedColumnDisplayLabel(col);

  if (isEditing) {
    return (
      <div className="overflow-hidden rounded-md border border-accent-strong bg-surface-1">
        <span data-sortable-drag-handle className="hidden" aria-hidden />
        <div className="grid grid-cols-1 divide-y divide-subtle md:grid-cols-[1fr_280px] md:divide-x md:divide-y-0">
          <div className="flex flex-col gap-3 p-3.5">
            <div>
              <label className="mb-1 block text-12 font-medium text-secondary">
                {t("requirement_fields.builder.field_name")}
                <span className="ml-0.5 text-danger-primary">*</span>
              </label>
              <input
                type="text"
                autoFocus
                maxLength={255}
                value={col.label ?? meta.defaultLabel}
                placeholder={meta.defaultLabel}
                onChange={(event) => onUpdateLabel(event.target.value)}
                className="focus:border-accent-primary h-8 w-full rounded-md border border-subtle-1 bg-surface-1 px-2.5 text-13 text-primary outline-none"
              />
            </div>
            {showLibraryOption && col.key === "file_name" && (
              <div className="mt-auto border-t border-subtle pt-2.5 text-12 text-secondary">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={parsedField.show_in_library}
                    onChange={(event) => onToggleShowInLibrary(event.target.checked)}
                    className="size-3.5 rounded border border-subtle accent-accent-primary"
                  />
                  {t("requirement_fields.builder.library_title")}
                </label>
              </div>
            )}
          </div>
          <div className="flex flex-col justify-between gap-3 bg-surface-2 p-3.5">
            <div>
              <span className="mb-1 block text-12 font-medium text-secondary">
                {t("requirement_fields.builder.field_type")}
              </span>
              <div className="flex h-8 items-center rounded-md border border-subtle bg-layer-1 px-2.5 text-12 text-tertiary">
                {meta.summary}
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onFinishEdit}
                className="inline-flex h-7 items-center rounded-md bg-accent-primary px-3 text-12 font-medium text-on-color hover:bg-accent-primary/90"
              >
                {t("requirement_fields.builder.done_editing")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-md border border-strong bg-surface-1 transition hover:border-accent-primary/40">
      <div
        onClick={onStartEdit}
        className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm transition hover:bg-layer-1-hover"
      >
        <span
          data-sortable-drag-handle
          onClick={(event) => event.stopPropagation()}
          className="grid size-5 shrink-0 cursor-grab place-items-center text-tertiary active:cursor-grabbing"
        >
          <GripVertical className="pointer-events-none size-4" />
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate text-left font-medium text-primary">
          <span className="truncate">{displayLabel}</span>
          {meta.lockedVisible && (
            <span className="shrink-0 font-normal text-secondary">({t("requirement_fields.fields.required")})</span>
          )}
          <span className="shrink-0 rounded border border-accent-subtle bg-accent-subtle px-1.5 py-0.5 text-11 font-medium text-accent-primary">
            {t("requirement_fields.builder.auto_parsed_badge")}
          </span>
        </span>
        <span className="shrink-0 text-xs text-secondary">{meta.summary}</span>
        <div className="flex shrink-0 items-center gap-2" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={onStartEdit}
            className="text-12 font-medium text-accent-primary hover:underline"
          >
            {t("edit")}
          </button>
          {!meta.lockedVisible && onHide && (
            <button
              type="button"
              onClick={onHide}
              className="text-12 font-medium text-secondary hover:text-primary hover:underline"
            >
              {t("requirement_fields.builder.hide_column")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
