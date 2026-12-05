import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { Tooltip } from "@plane/propel/tooltip";
import type { TDataDictionary, TDataDictionaryFieldUsage } from "@plane/types";
import { ToggleSwitch } from "@plane/ui";
import { DictionaryFieldUsage } from "./dictionary-field-usage";
import { DictionaryTypeBadge } from "./dictionary-type-badge";

type Props = {
  dictionary: TDataDictionary;
  canEdit: boolean;
  /** 调整顺序期间头部操作全部置灰 */
  disabled: boolean;
  /** 引用该字典作为选项来源的工作项字段；非空时不能删除字典 */
  fieldUsage: TDataDictionaryFieldUsage[];
  /** 字典级「彩色显示」开关，切换即保存 */
  onToggleColored: (isColored: boolean) => Promise<unknown>;
  onEdit: () => void;
  onDelete: () => void;
};

const I18N = "workspace_settings.settings.data_dictionaries";

/**
 * 右栏头部：名称 + 系统徽标｜彩色显示 · 编辑 · 删除（系统字典不出删除）；下面一行是「引用字段」。
 * 改名改描述走「编辑」弹窗，key 与描述不展示。
 */
export function DictionaryHeader(props: Props) {
  const { dictionary, canEdit, disabled, fieldUsage, onToggleColored, onEdit, onDelete } = props;
  const { t } = useTranslation();
  const deleteBlockedReason =
    fieldUsage.length > 0 ? t(`${I18N}.detail.field_bound_locked`, { count: fieldUsage.length }) : undefined;

  return (
    <header className="flex shrink-0 flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <h2 className="truncate text-20 leading-7 font-semibold text-primary">{dictionary.name}</h2>
          <DictionaryTypeBadge dictionary={dictionary} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <label className="mr-2 flex items-center gap-2 text-13 text-secondary">
            {t(`${I18N}.detail.colored_toggle`)}
            <ToggleSwitch
              value={dictionary.is_colored}
              // 失败时 root 已 toast，开关跟着 store 里的值回弹
              onChange={(isColored) => void onToggleColored(isColored).catch(() => undefined)}
              disabled={!canEdit || disabled}
              size="sm"
            />
          </label>
          {canEdit && (
            <>
              <Button variant="secondary" size="xl" className="px-3" onClick={onEdit} disabled={disabled}>
                {t("edit")}
              </Button>
              {!dictionary.is_system && (
                <Tooltip disabled={!deleteBlockedReason} tooltipContent={deleteBlockedReason ?? ""} position="bottom">
                  <span className="inline-flex">
                    <Button
                      variant="secondary"
                      size="xl"
                      className="px-3 text-danger-primary"
                      onClick={onDelete}
                      disabled={disabled || Boolean(deleteBlockedReason)}
                    >
                      {t("delete")}
                    </Button>
                  </span>
                </Tooltip>
              )}
            </>
          )}
        </div>
      </div>
      <DictionaryFieldUsage fields={fieldUsage} />
    </header>
  );
}
