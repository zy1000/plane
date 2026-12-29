import { X } from "lucide-react";

type TSelectionBarProps = {
  open: boolean;
  count: number;
  folderCount?: number;
  fileCount?: number;
  canUpload: boolean;
  canDownload: boolean;
  /** 下载置灰的原因（大网 / 小网隔离），悬停显示 */
  downloadDisabledTitle?: string;
  canDelete: boolean;
  onClear: () => void;
  onBatchDownload: () => void;
  onBatchCopy: () => void;
  onBatchMove: () => void;
  onBatchDelete: () => void;
};

const Pill = ({
  onClick,
  children,
  danger,
  disabled,
  title,
}: {
  onClick: () => void;
  children: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={title}
    className={`flex items-center rounded-md px-2.5 py-1.5 text-[12.5px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
      danger
        ? "text-rose-300 hover:bg-rose-500/15 hover:text-rose-200 disabled:hover:bg-transparent disabled:hover:text-rose-300"
        : "text-zinc-200 hover:bg-white/[0.08] hover:text-white disabled:hover:bg-transparent disabled:hover:text-zinc-200"
    }`}
  >
    {children}
  </button>
);

export const SelectionBar = ({
  open,
  count,
  folderCount = 0,
  fileCount = 0,
  canUpload,
  canDownload,
  downloadDisabledTitle,
  canDelete,
  onClear,
  onBatchDownload,
  onBatchCopy,
  onBatchMove,
  onBatchDelete,
}: TSelectionBarProps) => {
  const detailParts: string[] = [];
  if (folderCount > 0) detailParts.push(`${folderCount} 个文件夹`);
  if (fileCount > 0) detailParts.push(`${fileCount} 个文件`);
  const summaryLabel = detailParts.length > 0 ? `已选（${detailParts.join("、")}）` : "项已选";

  return (
    <div
      className={`pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2 transition-all duration-300 ease-out ${
        open ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0"
      }`}
      aria-hidden={!open}
    >
      <div
        className={`flex items-center gap-1 rounded-xl bg-zinc-900/95 px-2 py-1.5 shadow-overlay-200 ring-1 ring-white/10 backdrop-blur-md dark:bg-zinc-950/95 ${
          open ? "pointer-events-auto" : "pointer-events-none"
        }`}
      >
        <div className="flex items-center gap-2 pl-2 pr-1 text-[12px] whitespace-nowrap">
          <span className="flex h-5 min-w-5 items-center justify-center rounded-md bg-accent-primary px-1.5 text-[11px] font-semibold text-on-color tabular-nums">
            {count}
          </span>
          <span className="tracking-tight text-zinc-300">{summaryLabel}</span>
        </div>
        <div className="mx-1 h-5 w-px bg-white/15" />
        <Pill onClick={onBatchDownload} disabled={!canDownload} title={canDownload ? undefined : downloadDisabledTitle}>
          下载
        </Pill>
        <Pill onClick={onBatchCopy} disabled={!canUpload}>
          复制到
        </Pill>
        <Pill onClick={onBatchMove} disabled={!canUpload}>
          移动到
        </Pill>
        <Pill onClick={onBatchDelete} danger disabled={!canDelete}>
          删除
        </Pill>
        <div className="mx-1 h-5 w-px bg-white/15" />
        <button
          type="button"
          onClick={onClear}
          title="取消选择"
          className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
};
