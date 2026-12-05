import { useState } from "react";
import { useTranslation } from "@plane/i18n";
import { Popover } from "@plane/propel/popover";
import type { TDataDictionaryFieldUsage } from "@plane/types";

const I18N = "workspace_settings.settings.data_dictionaries";
const ROW_GRID = "grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-center gap-4 px-4";
/** 超出的收进「查看全部」弹层 */
const VISIBLE_FIELD_COUNT = 4;

/**
 * 标题下的「引用字段」一行：把这个字典当选项来源的工作项字段（字段库字段 / 类型私有字段），画法同产品模板的「在用产品」。
 * 没有字段引用时不渲染；被引用的字典不能删除（头部「删除」据此置灰）。
 */
export function DictionaryFieldUsage({ fields }: { fields: TDataDictionaryFieldUsage[] }) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);

  if (fields.length === 0) return null;

  const getOwner = (field: TDataDictionaryFieldUsage) => {
    if (field.source === "library") {
      return field.binding_count
        ? t(`${I18N}.field_usage.owner_library`, { count: field.binding_count })
        : t(`${I18N}.field_usage.owner_library_unbound`);
    }
    const name = field.issue_type_name ?? "";
    return field.project_name
      ? t(`${I18N}.field_usage.owner_type_project`, { name, project: field.project_name })
      : t(`${I18N}.field_usage.owner_type`, { name });
  };

  return (
    <dl className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-x-2">
      <dt className="text-13 text-tertiary">{t(`${I18N}.field_usage.label`)}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-2">
        {fields.slice(0, VISIBLE_FIELD_COUNT).map((field) => {
          const owner = getOwner(field);
          return (
            <span
              key={field.id}
              title={`${field.name} · ${owner}`}
              className="inline-flex h-7 max-w-80 min-w-0 items-center gap-2 rounded-md border border-subtle-1 bg-surface-1 px-2.5 text-13"
            >
              <span className="shrink-0 font-medium text-primary">{field.name}</span>
              <span className="truncate text-tertiary">{owner}</span>
            </span>
          );
        })}
        {fields.length > VISIBLE_FIELD_COUNT && (
          <Popover open={isOpen} onOpenChange={setIsOpen}>
            <Popover.Button type="button" className="text-13 text-accent-primary outline-none hover:underline">
              {t(`${I18N}.field_usage.view_all`, { count: fields.length })}
            </Popover.Button>
            <Popover.Panel
              side="bottom"
              align="start"
              sideOffset={6}
              // 层级要给定位层：值表格的表头是 sticky z-10，只给内容层加 z 浮层会被表头盖住
              positionerClassName="z-50"
              className="w-[440px] max-w-[calc(100vw-24px)] overflow-hidden rounded-lg border border-subtle bg-surface-1 shadow-raised-200"
            >
              <div className={`${ROW_GRID} h-9 border-b border-subtle bg-layer-1 text-12 font-medium text-tertiary`}>
                <span>{t(`${I18N}.field_usage.col_name`)}</span>
                <span>{t(`${I18N}.field_usage.col_owner`)}</span>
              </div>
              <div className="vertical-scrollbar scrollbar-sm max-h-72 overflow-y-auto">
                {fields.map((field) => {
                  const owner = getOwner(field);
                  return (
                    <div key={field.id} className={`${ROW_GRID} h-10 border-b border-subtle text-13 last:border-b-0`}>
                      <span className="truncate font-medium text-primary" title={field.name}>
                        {field.name}
                      </span>
                      <span className="truncate text-secondary" title={owner}>
                        {owner}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Popover.Panel>
          </Popover>
        )}
      </dd>
    </dl>
  );
}
