import { ArrowUpDown } from "lucide-react";
import { useTranslation } from "@plane/i18n";

/** 「调整顺序」模式下页签行下面的提示条（字典值、分类两个页签共用）；取消 / 保存顺序按钮在页签行右侧 */
export function DictionarySortingNotice() {
  const { t } = useTranslation();
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 rounded-md bg-accent-subtle px-3 text-13 text-primary">
      <ArrowUpDown className="size-4 shrink-0 text-accent-primary" />
      {t("workspace_settings.settings.data_dictionaries.category.sorting_hint")}
    </div>
  );
}
