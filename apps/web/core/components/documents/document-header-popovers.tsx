import type { TCollaboratorUser, TDocumentInfo } from "@plane/editor";
import { useTranslation } from "@plane/i18n";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { cn } from "@plane/utils";
import {
  formatDocDateShort,
  formatDocDateTimeFull,
  getDocAvatarChar,
  getDocAvatarColor,
} from "./document-ui.helper";

/** 飞书风格：在线协作者名单浮卡 */
export function CollaboratorsPopover(props: {
  users: TCollaboratorUser[];
  currentUserId?: string;
}) {
  const { users, currentUserId } = props;
  return (
    <div className="absolute top-9 right-0 z-40 w-[236px] rounded-xl border border-subtle bg-surface-1 p-3 shadow-raised-200">
      <div className="mb-2 border-b border-subtle pb-2 text-[12.5px] font-semibold text-primary">
        当前在线协同（{users.length}）
      </div>
      <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
        {users.map((u) => {
          const isMe = u.id === currentUserId;
          const color = getDocAvatarColor(u.id || u.name);
          return (
            <div key={`${u.clientId}-${u.id}`} className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  style={{ backgroundColor: color }}
                  className="grid size-6 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold text-white"
                >
                  {getDocAvatarChar(u.name)}
                </span>
                <span className="truncate text-[13px] text-primary">
                  {u.name}
                  {isMe ? "（我）" : ""}
                </span>
              </div>
              <span className="shrink-0 text-[11.5px] text-success-primary">在线</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 飞书风格：顶栏「分享」权限与链接浮卡 */
export function ShareAccessPopover(props: {
  page: TPage;
  canEdit: boolean;
  canManageAccess: boolean;
  onSelectAccess: (nextAccess: EPageAccess) => void;
  onCopyLink: () => void;
  onOpenExport: () => void;
}) {
  const { page, canEdit, canManageAccess, onSelectAccess, onCopyLink, onOpenExport } = props;
  const { t } = useTranslation();
  const isPublic = (page.access ?? 0) === EPageAccess.PUBLIC;
  const canSwitch = canEdit && canManageAccess && !page.is_locked;

  return (
    <div className="absolute top-9 right-0 z-40 flex w-[340px] flex-col gap-3 rounded-xl border border-subtle bg-surface-1 p-4 shadow-raised-200">
      <div className="text-[14.5px] font-semibold text-primary">可见范围与分享</div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={!canSwitch || isPublic}
          onClick={() => onSelectAccess(EPageAccess.PUBLIC)}
          className={cn(
            "flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
            isPublic
              ? "border-[#3370FF] bg-[#3370FF]/8 dark:border-[#5B8CFF] dark:bg-[#5B8CFF]/14"
              : "border-subtle hover:bg-layer-1/70",
            !canSwitch && !isPublic && "cursor-not-allowed opacity-60"
          )}
        >
          <div className="min-w-0">
            <div className="text-[13.5px] font-medium text-primary">{t("project_page.sections.public")}</div>
            <div className="mt-0.5 text-[12px] text-tertiary">本项目内具备权限的成员可见与协同</div>
          </div>
          <span
            className={cn(
              "size-4 shrink-0 rounded-full border",
              isPublic
                ? "border-[5px] border-[#3370FF] dark:border-[#5B8CFF]"
                : "border-strong"
            )}
          />
        </button>

        <button
          type="button"
          disabled={!canSwitch || !isPublic}
          onClick={() => onSelectAccess(EPageAccess.PRIVATE)}
          className={cn(
            "flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
            !isPublic
              ? "border-[#3370FF] bg-[#3370FF]/8 dark:border-[#5B8CFF] dark:bg-[#5B8CFF]/14"
              : "border-subtle hover:bg-layer-1/70",
            !canSwitch && isPublic && "cursor-not-allowed opacity-60"
          )}
        >
          <div className="min-w-0">
            <div className="text-[13.5px] font-medium text-primary">{t("project_page.sections.private")}</div>
            <div className="mt-0.5 text-[12px] text-tertiary">{t("project_page.labels.private_desc")}</div>
          </div>
          <span
            className={cn(
              "size-4 shrink-0 rounded-full border",
              !isPublic
                ? "border-[5px] border-[#3370FF] dark:border-[#5B8CFF]"
                : "border-strong"
            )}
          />
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-subtle pt-3">
        <button
          type="button"
          onClick={onCopyLink}
          className="h-7.5 rounded-md border border-strong bg-surface-1 px-3 text-[12.5px] font-medium text-primary transition-colors hover:bg-layer-1"
        >
          {t("project_page.actions.copy_link")}
        </button>
        <button
          type="button"
          onClick={onOpenExport}
          className="h-7.5 rounded-md bg-[#3370FF] px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#245BDB]"
        >
          {t("project_page.actions.export")}
        </button>
      </div>
    </div>
  );
}

/** 飞书风格：顶栏「···」更多富面板（含标准/宽屏可视化双卡片） */
export function MoreActionsRichPopover(props: {
  page: TPage;
  isFullWidth: boolean;
  canEdit: boolean;
  canCreate: boolean;
  onUpdateFullWidth: (fullWidth: boolean) => void;
  onOpenExport: () => void;
  onCopyMarkdown: () => void;
  onOpenRename: () => void;
  onOpenMove: () => void;
  onDuplicate: () => void;
  onToggleLock: () => void;
  onOpenInfo: () => void;
  onArchive: () => void;
}) {
  const {
    page,
    isFullWidth,
    canEdit,
    canCreate,
    onUpdateFullWidth,
    onOpenExport,
    onCopyMarkdown,
    onOpenRename,
    onOpenMove,
    onDuplicate,
    onToggleLock,
    onOpenInfo,
    onArchive,
  } = props;
  const { t } = useTranslation();

  return (
    <div className="absolute top-9 right-0 z-40 w-[244px] rounded-xl border border-subtle bg-surface-1 p-2 shadow-raised-200">
      {/* 标准页宽 / 宽屏页宽可视化双卡片 */}
      <div className="grid grid-cols-2 gap-2 px-1 pt-0.5 pb-2">
        <button
          type="button"
          onClick={() => onUpdateFullWidth(false)}
          className={`text-[12px] ${cn(
            "flex flex-col items-center gap-1.5 rounded-lg border py-2 transition-colors",
            !isFullWidth
              ? "border-[#3370FF] bg-[#3370FF]/8 font-medium text-[#3370FF] dark:border-[#5B8CFF] dark:bg-[#5B8CFF]/15 dark:text-[#7BA4FF]"
              : "border-subtle bg-surface-2/70 text-secondary hover:bg-layer-1"
          )}`}
        >
          <span className="flex h-5 w-9 flex-col justify-center gap-0.5 rounded-[3px] border border-current px-1.5 opacity-80">
            <span className="h-[2px] w-full rounded-full bg-current" />
            <span className="h-[2px] w-full rounded-full bg-current" />
            <span className="h-[2px] w-3/4 rounded-full bg-current" />
          </span>
          <span>标准页宽</span>
        </button>
        <button
          type="button"
          onClick={() => onUpdateFullWidth(true)}
          className={`text-[12px] ${cn(
            "flex flex-col items-center gap-1.5 rounded-lg border py-2 transition-colors",
            isFullWidth
              ? "border-[#3370FF] bg-[#3370FF]/8 font-medium text-[#3370FF] dark:border-[#5B8CFF] dark:bg-[#5B8CFF]/15 dark:text-[#7BA4FF]"
              : "border-subtle bg-surface-2/70 text-secondary hover:bg-layer-1"
          )}`}
        >
          <span className="flex h-5 w-9 flex-col justify-center gap-0.5 rounded-[3px] border border-current px-0.5 opacity-80">
            <span className="h-[2px] w-full rounded-full bg-current" />
            <span className="h-[2px] w-full rounded-full bg-current" />
            <span className="h-[2px] w-4/5 rounded-full bg-current" />
          </span>
          <span>宽屏页宽</span>
        </button>
      </div>

      <div className="my-1 h-px bg-subtle" />

      <button
        type="button"
        onClick={onOpenExport}
        className="flex h-8.5 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
      >
        导出 PDF / Markdown
      </button>
      <button
        type="button"
        onClick={onCopyMarkdown}
        className="flex h-8.5 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
      >
        复制为 Markdown
      </button>

      <div className="my-1 h-px bg-subtle" />

      {canEdit && !page.is_locked && (
        <>
          <button
            type="button"
            onClick={onOpenRename}
            className="flex h-8.5 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
          >
            重命名
          </button>
          <button
            type="button"
            onClick={onOpenMove}
            className="flex h-8.5 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
          >
            移动到…
          </button>
        </>
      )}
      {canCreate && (
        <button
          type="button"
          onClick={onDuplicate}
          className="flex h-8.5 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
        >
          创建副本
        </button>
      )}
      {canEdit && (
        <button
          type="button"
          onClick={onToggleLock}
          className="flex h-8.5 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
        >
          {page.is_locked ? t("project_page.actions.unlock") : t("project_page.actions.lock")}
        </button>
      )}
      <button
        type="button"
        onClick={onOpenInfo}
        className="flex h-8.5 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
      >
        {t("project_page.actions.info")}
      </button>

      {canEdit && !page.is_locked && (
        <>
          <div className="my-1 h-px bg-subtle" />
          <button
            type="button"
            onClick={onArchive}
            className="flex h-8.5 w-full items-center rounded-md px-2.5 text-left text-[13px] text-danger-primary hover:bg-danger-subtle"
          >
            {t("project_page.actions.delete")}
          </button>
        </>
      )}
    </div>
  );
}

/** 飞书风格：右下角文档信息浮卡（完整承接全部 9 项元数据） */
export function DocumentInfoPopover(props: {
  page: TPage;
  docInfo: TDocumentInfo;
  namedVersionCount: number;
  subDocumentCount: number;
  documentPath?: string;
}) {
  const { page, docInfo, namedVersionCount, subDocumentCount, documentPath } = props;
  const { t } = useTranslation();
  const isPublic = (page.access ?? 0) === EPageAccess.PUBLIC;
  const sectionLabel = isPublic ? t("project_page.sections.public") : t("project_page.sections.private");
  const resolvedPath =
    documentPath || `${sectionLabel} › ${page.name?.trim() || t("project_page.untitled")}`;
  const rows: { label: string; value: string }[] = [
    { label: "可见范围", value: sectionLabel },
    { label: "编辑状态", value: page.is_locked ? "已锁定（只读）" : "实时协同编辑" },
    { label: "创建人", value: page.owned_by_detail?.display_name || "—" },
    { label: "创建日期", value: formatDocDateShort(page.created_at) },
    { label: "最近更新", value: formatDocDateTimeFull(page.updated_at) },
    { label: "命名版本", value: `${namedVersionCount} 个` },
    { label: t("project_page.labels.sub_notes"), value: `${subDocumentCount} 篇` },
    { label: "字符统计", value: `${docInfo.characters} 字符` },
    { label: t("project_page.labels.path"), value: resolvedPath },
  ];

  return (
    <div className="absolute right-0 bottom-11 z-40 w-[290px] rounded-xl border border-subtle bg-surface-1 p-4 shadow-raised-200">
      <div className="mb-2.5 border-b border-subtle pb-2 text-[13.5px] font-semibold text-primary">
        {t("project_page.actions.info")}
      </div>
      <div className="flex flex-col gap-2 text-[12.5px]">
        {rows.map((row) => (
          <div key={row.label} className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-tertiary">{row.label}</span>
            <span className="text-right font-medium break-all text-primary">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
