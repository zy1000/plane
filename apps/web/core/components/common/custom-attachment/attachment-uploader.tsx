import { observer } from "mobx-react";
import { Avatar } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import { useMember } from "@/hooks/store/use-member";

type TAttachmentUploaderProps = {
  userId?: string | null;
  fallbackName?: string;
};

/** 复用系统统一的「头像 + 姓名」人员展示方式 */
export const AttachmentUploader = observer(function AttachmentUploader({
  userId,
  fallbackName,
}: TAttachmentUploaderProps) {
  const { getUserDetails } = useMember();
  const member = userId ? getUserDetails(userId) : undefined;
  const displayName =
    member?.display_name?.trim() ||
    `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim() ||
    member?.email ||
    fallbackName?.trim() ||
    "";

  if (!member && !displayName) {
    return <span className="text-[13px] text-placeholder">—</span>;
  }

  return (
    <span className="flex min-w-0 items-center gap-1.5" title={displayName}>
      <Avatar
        src={getFileURL(member?.avatar_url ?? "")}
        name={displayName}
        size="md"
        showTooltip={false}
        fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(member)}
      />
      <span className="min-w-0 truncate text-[13px] text-secondary">{displayName}</span>
    </span>
  );
});
