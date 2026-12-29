import { useState } from "react";
import { cn } from "@plane/utils";
import type { TAssetFolder } from "@/services/asset-explorer.service";
import { getFolderDisplayName } from "../utils/tree";

type TPathBarProps = {
  breadcrumbs: TAssetFolder[];
  onNavigate: (folderId: number) => void;
  canDropToFolder?: (targetFolderId: number) => boolean;
  onDropMoveToFolder?: (targetFolderId: number) => void;
};

export const BreadcrumbBar = ({
  breadcrumbs,
  onNavigate,
  canDropToFolder,
  onDropMoveToFolder,
}: TPathBarProps) => {
  const segments = breadcrumbs.length > 0 ? breadcrumbs : [];
  const [dropHoverId, setDropHoverId] = useState<number | null>(null);

  return (
    <div className="flex min-w-0 items-center gap-1.5 rounded-md px-0.5 py-0.5 text-[14px] leading-snug text-secondary">
      {segments.length === 0 ? (
        <span className="font-semibold text-primary">全部文件</span>
      ) : (
        <ol className="flex min-w-0 flex-wrap items-center gap-y-1">
          {segments.map((item, index) => {
            const isLast = index === segments.length - 1;
            const displayName = getFolderDisplayName(item);
            const isDropTarget = dropHoverId === item.id;
            return (
              <li
                key={item.id}
                className="flex items-center"
                onDragOver={(e) => {
                  if (isLast || !canDropToFolder?.(item.id)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "move";
                  if (dropHoverId !== item.id) setDropHoverId(item.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropHoverId === item.id) {
                    setDropHoverId(null);
                  }
                }}
                onDrop={(e) => {
                  setDropHoverId(null);
                  if (isLast || !canDropToFolder?.(item.id)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  onDropMoveToFolder?.(item.id);
                }}
              >
                {isLast ? (
                  <span
                    className="rounded px-1 py-0.5 font-semibold text-primary"
                    title={displayName}
                  >
                    {displayName}
                  </span>
                ) : (
                  <button
                    type="button"
                    className={cn(
                      "cursor-pointer rounded px-1 py-0.5 font-medium text-accent-primary transition-colors hover:bg-accent-primary/10 hover:text-accent-primary",
                      isDropTarget && "bg-accent-subtle ring-1 ring-accent-strong"
                    )}
                    onClick={() => onNavigate(item.id)}
                    title={displayName}
                  >
                    {displayName}
                  </button>
                )}
                {!isLast && <span className="select-none px-0.5 text-tertiary">/</span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};
