import { useTranslation } from "@plane/i18n";
import { SearchIcon } from "@plane/propel/icons";
import type { TDataDictionaryCategory, TDataDictionaryItemsSort } from "@plane/types";
import { FieldChoiceSelect } from "@/components/project-issue-types/field-choice-select";
import { CATEGORY_FILTER_ALL, CATEGORY_FILTER_UNCATEGORIZED } from "./use-dictionary-items-view";

type Props = {
  search: string;
  onSearchChange: (value: string) => void;
  categories: TDataDictionaryCategory[];
  /** CATEGORY_FILTER_ALL / CATEGORY_FILTER_UNCATEGORIZED / 分类 id */
  categoryFilter: string;
  onCategoryFilterChange: (value: string) => void;
  sort: TDataDictionaryItemsSort;
  onSortChange: (value: TDataDictionaryItemsSort) => void;
};

const I18N = "workspace_settings.settings.data_dictionaries";
const SORTS: TDataDictionaryItemsSort[] = ["manual", "name", "recent"];

/** 字典值的筛选行：搜索 · 分类（字典有分类才出）· 排序；操作按钮在页签行右侧 */
export function DictionaryItemsToolbar(props: Props) {
  const { search, onSearchChange, categories, categoryFilter, onCategoryFilterChange, sort, onSortChange } = props;
  const { t } = useTranslation();

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <div className="flex h-8 w-64 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong">
        <SearchIcon className="size-3.5 shrink-0 text-placeholder" />
        <input
          className="min-w-0 flex-1 border-none bg-transparent text-13 leading-4 outline-none placeholder:text-placeholder"
          placeholder={t(`${I18N}.toolbar.search_placeholder`)}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
        />
      </div>

      {categories.length > 0 && (
        <div className="w-44">
          <FieldChoiceSelect
            size="sm"
            prefix={t(`${I18N}.category.tab`)}
            label={t(`${I18N}.toolbar.category_filter`)}
            value={categoryFilter}
            choices={[
              { key: CATEGORY_FILTER_ALL, label: t(`${I18N}.toolbar.filter_all`) },
              ...categories.map((category) => ({ key: category.id, label: category.name })),
              { key: CATEGORY_FILTER_UNCATEGORIZED, label: t(`${I18N}.category.uncategorized`) },
            ]}
            panelMinWidth={180}
            onChange={onCategoryFilterChange}
          />
        </div>
      )}

      <div className="w-44">
        <FieldChoiceSelect
          size="sm"
          prefix={t(`${I18N}.toolbar.sort_label`)}
          label={t(`${I18N}.toolbar.sort_label`)}
          value={sort}
          choices={SORTS.map((option) => ({ key: option, label: t(`${I18N}.toolbar.sort_${option}`) }))}
          onChange={(value) => onSortChange(value as TDataDictionaryItemsSort)}
        />
      </div>
    </div>
  );
}
