import { useTranslation } from "@plane/i18n";
import type { TDataDictionaryCategory } from "@plane/types";
import { FieldChoiceSelect } from "@/components/project-issue-types/field-choice-select";

type Props = {
  /** 读屏用的名称 */
  label: string;
  categories: TDataDictionaryCategory[];
  /** null = 未分类 */
  value: string | null;
  onChange: (categoryId: string | null) => void;
  size?: "md" | "sm";
  disabled?: boolean;
};

const I18N = "workspace_settings.settings.data_dictionaries";
const UNCATEGORIZED = "__uncategorized__";

/** 给字典值选分类的下拉：行内编辑、批量添加、批量设置分类共用。第一项固定是「未分类」。 */
export function DictionaryCategorySelect(props: Props) {
  const { label, categories, value, onChange, size, disabled } = props;
  const { t } = useTranslation();
  // 分类刚被删掉时按未分类显示
  const current = value && categories.some((category) => category.id === value) ? value : UNCATEGORIZED;

  return (
    <FieldChoiceSelect
      label={label}
      size={size}
      disabled={disabled}
      value={current}
      choices={[
        { key: UNCATEGORIZED, label: t(`${I18N}.category.uncategorized`) },
        ...categories.map((category) => ({ key: category.id, label: category.name })),
      ]}
      panelMinWidth={180}
      onChange={(next) => onChange(next === UNCATEGORIZED ? null : next)}
    />
  );
}
