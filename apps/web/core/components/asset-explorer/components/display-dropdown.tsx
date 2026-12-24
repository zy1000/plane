import { useState } from "react";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
import { FilterHeader, FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import { useListDisplayProperties } from "@/components/products/use-list-display-properties";
import type { TListDisplay } from "@/components/products/use-list-display-properties";
import type { TAssetExplorerFile, TAssetFileVersion } from "@/services/asset-explorer.service";

export type TFilestoreDisplayPropertyKey =
  | "current_version"
  | "created_by"
  | "updated_by"
  | "updated_at"
  | "size";

export type TFilestoreColumnKey = "name" | TFilestoreDisplayPropertyKey;

export type TFilestoreColumnDef = {
  key: TFilestoreColumnKey;
  label: string;
  locked?: boolean;
  defaultWidth: number;
  minWidth: number;
  align?: "left" | "right";
};

export const FILESTORE_COLUMNS: TFilestoreColumnDef[] = [
  { key: "name", label: "名称", locked: true, defaultWidth: 340, minWidth: 180, align: "left" },
  { key: "current_version", label: "当前版本", defaultWidth: 128, minWidth: 88, align: "left" },
  { key: "created_by", label: "创建者", defaultWidth: 132, minWidth: 96, align: "left" },
  { key: "updated_by", label: "最后修改人", defaultWidth: 132, minWidth: 96, align: "left" },
  { key: "updated_at", label: "最后修改时间", defaultWidth: 168, minWidth: 130, align: "left" },
  { key: "size", label: "大小", defaultWidth: 100, minWidth: 76, align: "right" },
];

export const DEFAULT_FILESTORE_DISPLAY_PROPERTIES: Record<TFilestoreDisplayPropertyKey, boolean> = {
  current_version: true,
  created_by: true,
  updated_by: true,
  updated_at: true,
  size: true,
};

export const DEFAULT_FILESTORE_COLUMN_WIDTHS: Record<string, number> = Object.fromEntries(
  FILESTORE_COLUMNS.map((col) => [col.key, col.defaultWidth])
);

export const useFilestoreDisplayProperties = (
  workspaceSlug: string
): TListDisplay<TFilestoreDisplayPropertyKey> =>
  useListDisplayProperties<TFilestoreDisplayPropertyKey>(
    `filestore-display:v1:${workspaceSlug}`,
    DEFAULT_FILESTORE_DISPLAY_PROPERTIES
  );

const extractCustomAlias = (
  alias: string | null | undefined,
  versionFilename?: string | null,
  assetName?: string | null
): string | null => {
  const cleaned = (alias ?? "").trim();
  if (!cleaned || cleaned === "文件版本") return null;
  if (versionFilename && cleaned === versionFilename.trim()) return null;
  if (assetName && cleaned === assetName.trim()) return null;
  return cleaned;
};

export const resolveVersionItemDisplay = (
  version: TAssetFileVersion | null | undefined,
  options?: { fallbackSeq?: number; assetName?: string | null }
): { text: string; seq: number; hasAlias: boolean; customAlias: string } => {
  const seq = Math.max(Number(version?.version_number ?? options?.fallbackSeq ?? 1) || 1, 1);
  if (!version) {
    return { text: `V${seq}`, seq, hasAlias: false, customAlias: "" };
  }
  const customAlias =
    version.is_custom_alias !== undefined
      ? version.is_custom_alias
        ? (version.alias ?? "").trim() || null
        : null
      : extractCustomAlias(version.alias, version.filename, options?.assetName);

  if (customAlias) {
    return { text: customAlias, seq, hasAlias: true, customAlias };
  }
  return {
    text: version.display_version && !version.is_custom_alias ? version.display_version : `V${seq}`,
    seq,
    hasAlias: false,
    customAlias: "",
  };
};

export const resolveFileCurrentVersion = (
  file: TAssetExplorerFile,
  currentVersion?: TAssetFileVersion | null
): { text: string; seq: number; hasAlias: boolean } => {
  if (currentVersion) {
    const resolved = resolveVersionItemDisplay(currentVersion, {
      fallbackSeq: file.version_number ?? 1,
      assetName: file.name || file.filename,
    });
    return { text: resolved.text, seq: resolved.seq, hasAlias: resolved.hasAlias };
  }
  const seq = Math.max(Number(file.version_number ?? 1) || 1, 1);
  const customAlias = extractCustomAlias(
    file.current_version_alias,
    file.filename,
    file.name || file.filename
  );
  if (customAlias) {
    return { text: customAlias, seq, hasAlias: true };
  }
  return {
    text: file.current_version_label || `V${seq}`,
    seq,
    hasAlias: false,
  };
};

type TFilestoreDisplayDropdownProps = {
  display: TListDisplay<TFilestoreDisplayPropertyKey>;
};

/**
 * 项目「文件」列表顶栏的「显示」列显隐配置下拉面板。
 * 不传 icon / miniIcon，保持全站统一的纯文字「显示」按钮样式。
 */
export const FilestoreDisplayDropdown = ({ display }: TFilestoreDisplayDropdownProps) => {
  const { t } = useTranslation();
  const { displayProperties, toggleDisplayProperty } = display;
  const [isPropertiesOpen, setIsPropertiesOpen] = useState(true);

  return (
    <FiltersDropdown title={t("common.display")} placement="bottom-end">
      <div className="vertical-scrollbar relative scrollbar-sm h-full w-full overflow-hidden overflow-y-auto px-2.5">
        <div className="py-2">
          <FilterHeader
            title={t("issue.display.properties.label")}
            isPreviewEnabled={isPropertiesOpen}
            handleIsPreviewEnabled={() => setIsPropertiesOpen((open) => !open)}
          />
          {isPropertiesOpen && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {FILESTORE_COLUMNS.map((column) => {
                const isLocked = Boolean(column.locked);
                const isActive = isLocked || displayProperties[column.key as TFilestoreDisplayPropertyKey];
                return (
                  <button
                    key={column.key}
                    type="button"
                    disabled={isLocked}
                    title={isLocked ? "名称列固定显示" : undefined}
                    className={cn(
                      "rounded-sm border px-2 py-0.5 text-11 transition-all",
                      isActive
                        ? "border-accent-strong bg-accent-primary text-on-color"
                        : "border-subtle hover:bg-layer-1",
                      isLocked && "cursor-not-allowed opacity-60"
                    )}
                    onClick={() => {
                      if (!isLocked) {
                        toggleDisplayProperty(column.key as TFilestoreDisplayPropertyKey);
                      }
                    }}
                  >
                    {column.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </FiltersDropdown>
  );
};
