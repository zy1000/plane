import { useState } from "react";
import { observer } from "mobx-react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { IWorkspaceRole } from "@plane/types";
import { cn } from "@plane/utils";
import { CountChip } from "@/components/common/count-chip";
import { WorkspaceInvitationsListItem } from "./invitations-list-item";

type Props = {
  invitationIds: string[];
  roles: IWorkspaceRole[];
  isRolesLoading: boolean;
  /** 新增邀请后由父组件控制展开 */
  defaultOpen?: boolean;
};

/** 成员页底部折叠栏：待处理邀请。默认收起不占表格高度，点击展开查看并操作 */
export const MembersPendingInvitesDock = observer(function MembersPendingInvitesDock(props: Props) {
  const { invitationIds, roles, isRolesLoading, defaultOpen = false } = props;
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(defaultOpen);

  if (invitationIds.length === 0) return null;

  return (
    <div className="shrink-0 border-t border-subtle bg-surface-2">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className="flex h-10 w-full items-center justify-between px-5 text-13 font-medium text-primary transition-colors hover:bg-layer-1"
      >
        <span className="flex items-center gap-2">
          <span>{t("workspace_settings.settings.members.pending_invites")}</span>
          <CountChip count={invitationIds.length} className="h-5" />
        </span>
        <span className="flex items-center gap-1 text-12 font-normal text-secondary">
          <span>{isOpen ? "收起" : "展开"}</span>
          <ChevronDown className={cn("size-3.5 transition-transform", isOpen && "rotate-180")} />
        </span>
      </button>
      {isOpen && (
        <div className="vertical-scrollbar scrollbar-sm max-h-56 divide-y divide-subtle overflow-y-auto border-t border-subtle bg-surface-1 px-2">
          {invitationIds.map((invitationId) => (
            <WorkspaceInvitationsListItem
              key={invitationId}
              invitationId={invitationId}
              roles={roles}
              isRolesLoading={isRolesLoading}
            />
          ))}
        </div>
      )}
    </div>
  );
});
