import { useTranslation } from "@plane/i18n";
import type { TDataDictionary } from "@plane/types";

const I18N = "workspace_settings.settings.data_dictionaries";

/** 系统 / 自定义徽标（灰底小字）。key 不在页面上展示，系统徽标用 title 带出来（撞名时系统字典名带「（key）」后缀，靠它辨认） */
export function DictionaryTypeBadge({ dictionary }: { dictionary: Pick<TDataDictionary, "is_system" | "key"> }) {
  const { t } = useTranslation();
  return (
    <span
      title={dictionary.is_system ? dictionary.key : undefined}
      className="inline-flex h-5 shrink-0 items-center rounded bg-layer-1 px-1.5 text-12 text-secondary"
    >
      {t(`${I18N}.list.${dictionary.is_system ? "system_badge" : "custom_badge"}`)}
    </span>
  );
}
