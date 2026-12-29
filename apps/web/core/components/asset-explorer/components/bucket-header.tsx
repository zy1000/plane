import { PanelLeft } from "lucide-react";
import { Button } from "@plane/propel/button";
import { Tooltip } from "@plane/ui";
import { cn } from "@plane/utils";
import { formatBytes } from "../utils/format";

type TBucketHeaderProps = {
  /** Title shown at the top; pass the current folder name. */
  title: string;
  pathBar?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  /** Whether the on-demand left directory tree is currently expanded. */
  treeOpen: boolean;
  onToggleTree: () => void;
  /** Direct child folder count (current level only). */
  directFolderCount?: number;
  /** Direct child file count (current level only). */
  directFileCount?: number;
  /** Recursive total size in bytes (current folder + all descendants). */
  recursiveSize?: number;
  /** Whether stats are still being loaded. */
  statsLoading?: boolean;
  canUpload: boolean;
  uploading: boolean;
  onRefresh: () => void;
  onUpload: () => void;
};

const MetaPiece = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <span className="flex items-baseline gap-1.5 whitespace-nowrap">
    <span className="text-[11.5px] text-tertiary">{label}:</span>
    <span className="text-[12.5px] font-medium tabular-nums text-secondary">{value}</span>
  </span>
);

const StatsValue = ({ value, loading }: { value: React.ReactNode; loading?: boolean }) =>
  loading ? (
    <span className="inline-block h-3 w-12 animate-pulse rounded bg-layer-2 align-middle" />
  ) : (
    <>{value}</>
  );

export const BucketHeader = ({
  title,
  pathBar,
  secondaryActions,
  treeOpen,
  onToggleTree,
  directFolderCount,
  directFileCount,
  recursiveSize,
  statsLoading,
  canUpload,
  uploading,
  onRefresh,
  onUpload,
}: TBucketHeaderProps) => {
  const directTotal =
    (Number(directFolderCount ?? 0) || 0) + (Number(directFileCount ?? 0) || 0);
  const objectLabel = `${directTotal} 项`;

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-subtle px-5 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Tooltip tooltipContent={treeOpen ? "收起目录" : "展开目录"} position="bottom">
          <button
            type="button"
            aria-label={treeOpen ? "收起目录" : "展开目录"}
            aria-pressed={treeOpen}
            onClick={onToggleTree}
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-md border transition-colors",
              treeOpen
                ? "border-accent-subtle bg-accent-subtle text-accent-primary"
                : "border-subtle bg-surface-1 text-secondary hover:border-strong hover:bg-layer-1 hover:text-primary"
            )}
          >
            <PanelLeft className="size-4" strokeWidth={1.85} />
          </button>
        </Tooltip>
        <div className="min-w-0 flex-1">
          {pathBar ?? (
            <h1
              className="truncate text-[16px] font-semibold leading-tight tracking-tight text-primary"
              title={title}
            >
              {title}
            </h1>
          )}
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 pl-1 text-[12px] text-secondary">
            <MetaPiece
              label="大小"
              value={
                <StatsValue
                  loading={statsLoading}
                  value={recursiveSize && recursiveSize > 0 ? formatBytes(recursiveSize) : "—"}
                />
              }
            />
            <span className="text-tertiary/60" aria-hidden>·</span>
            <MetaPiece
              label="项目"
              value={<StatsValue loading={statsLoading} value={objectLabel} />}
            />
          </div>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {secondaryActions}
        <Button type="button" onClick={onRefresh} variant="secondary" size="lg">
          刷新
        </Button>
        <Button
          type="button"
          onClick={onUpload}
          disabled={!canUpload || uploading}
          loading={uploading}
          variant="primary"
          size="lg"
        >
          上传
        </Button>
      </div>
    </div>
  );
};
