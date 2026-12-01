import { Tag, Trash2 } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";

type Props = {
  selectedCount: number;
  onClearSelection: () => void;
  onSetCategory: () => void;
  onDelete: () => void;
};

const I18N = "workspace_settings.settings.data_dictionaries";

/**
 * 字典值勾选后的悬浮批量操作条：设置分类 / 删除。
 * 调用方须把本组件放进分页行的 relative 容器里（见 `BulkOperationsBar`）。
 */
export function DictionaryItemsBulkBar(props: Props) {
  const { selectedCount, onClearSelection, onSetCategory, onDelete } = props;
  const { t } = useTranslation();

  return (
    <BulkOperationsBar
      selectedCount={selectedCount}
      selectedLabel={t(`${I18N}.toolbar.selected_count`, { count: selectedCount })}
      onClearSelection={onClearSelection}
    >
      <Button variant="ghost" size="lg" onClick={onSetCategory}>
        <Tag className="size-3.5" />
        {t(`${I18N}.category.set`)}
      </Button>
      <span className="mx-0.5 h-4 border-l border-subtle" aria-hidden />
      <Button variant="ghost" size="lg" className="text-danger-primary" onClick={onDelete}>
        <Trash2 className="size-3.5" />
        {t("delete")}
      </Button>
    </BulkOperationsBar>
  );
}
