"use client";

import { ChevronDown, X } from "lucide-react";
import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { Avatar } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import { useMember } from "@/hooks/store/use-member";

type TRequirementImportAssigneeFieldProps = {
  value: string | null;
  onChange: (assigneeId: string | null) => void;
  disabled?: boolean;
};

export const RequirementImportAssigneeField = observer(function RequirementImportAssigneeField({
  value,
  onChange,
  disabled = false,
}: TRequirementImportAssigneeFieldProps) {
  const { t } = useTranslation();
  const { getUserDetails } = useMember();

  const selectedMember = value ? getUserDetails(value) : undefined;
  const hasValue = Boolean(value);
  const displayName = selectedMember?.display_name ?? value ?? "";

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-12 font-medium text-secondary">{t("requirement_fields.builtin.assignee")}</label>
      <div className="relative">
        <MemberDropdown
          multiple={false}
          value={value}
          onChange={(memberId) => onChange(memberId === value ? null : (memberId ?? null))}
          disabled={disabled}
          buttonVariant="transparent-with-text"
          className="w-full"
          buttonContainerClassName="w-full text-left"
          optionsClassName="z-[50]"
          button={
            <span
              className={cn(
                "flex h-8 w-full items-center justify-between gap-1.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-left text-13 transition-colors",
                disabled ? "cursor-not-allowed opacity-60" : "hover:border-strong"
              )}
            >
              <span className={cn("flex min-w-0 flex-1 items-center gap-2", hasValue && !disabled && "pr-6")}>
                {hasValue ? (
                  <>
                    <Avatar
                      size={18}
                      name={displayName}
                      src={getFileURL(selectedMember?.avatar_url ?? "")}
                      showTooltip={false}
                      fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(selectedMember)}
                    />
                    <span className="truncate text-primary" title={displayName}>
                      {displayName}
                    </span>
                  </>
                ) : (
                  <span className="truncate text-placeholder">{t("requirement_grid.data.select_member")}</span>
                )}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
            </span>
          }
        />
        {hasValue && !disabled && (
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={t("workspace_products.requirements.import_modal.clear")}
            className="absolute top-1/2 right-7 grid size-5 -translate-y-1/2 place-items-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
});
