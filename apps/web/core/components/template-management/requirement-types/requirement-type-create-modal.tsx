import { useEffect, useState } from "react";
import { Copy, FilePlus2, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type {
  TCreateRequirementTypePayload,
  TCustomerRequirementPresetFieldKey,
  TRequirementType,
  TRequirementTypeScope,
} from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import {
  getRandomTypeIconOption,
  getTypeIconOption,
  TypeIconPicker,
  toTypeIconProps,
} from "@/components/common/type-icon-picker";
import type { TTypeIconOption } from "@/components/common/type-icon-picker";

const CUSTOMER_PRESET_FIELD_OPTIONS: {
  key: TCustomerRequirementPresetFieldKey;
  label: string;
  meta: string;
}[] = [
  { key: "acceptance", label: "验收标准", meta: "富文本" },
  { key: "source", label: "来源", meta: "单选 · 客户需求来源" },
  { key: "category", label: "需求分类", meta: "单选 · 客户需求类型" },
];

const DEFAULT_CUSTOMER_PRESET_KEYS: TCustomerRequirementPresetFieldKey[] = ["acceptance", "source", "category"];

type Props = {
  isOpen: boolean;
  onClose: () => void;
  scope?: TRequirementTypeScope;
  onCreate: (payload: TCreateRequirementTypePayload) => Promise<TRequirementType>;
  onCreated: (requirementType: TRequirementType) => void;
  isSubmitting: boolean;
  /** 复制模式：名称、图标从这个类型带出，onCreate 由调用方接到复制接口 */
  copySource?: TRequirementType | null;
  /** 复制模式下预填的名称 */
  copyName?: string;
};

/** 纯 props 驱动，不依赖模板管理的 context —— 那个 provider 以后要删。 */
export function RequirementTypeCreateModal(props: Props) {
  const { isOpen, onClose, scope = "dev", onCreate, onCreated, isSubmitting, copySource, copyName } = props;
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [presetFields, setPresetFields] = useState<TCustomerRequirementPresetFieldKey[]>(DEFAULT_CUSTOMER_PRESET_KEYS);
  const [error, setError] = useState<string | null>(null);
  // 先随机给一套，比让所有新类型长得一模一样好认
  const [iconOption, setIconOption] = useState<TTypeIconOption>(getRandomTypeIconOption);
  const [isIconPickerOpen, setIsIconPickerOpen] = useState(false);
  // 关闭动画期间调用方已把 copySource 清空，标题不该闪回「新建」：关着的时候沿用上一次打开时的来源
  const [lastSource, setLastSource] = useState<TRequirementType | null>(null);
  const source = isOpen ? (copySource ?? null) : lastSource;
  const isCustomerCreate = !source && scope === "customer";

  useEffect(() => {
    if (!isOpen) return;
    setLastSource(copySource ?? null);
    setName(copySource ? (copyName ?? copySource.name) : "");
    setPresetFields(DEFAULT_CUSTOMER_PRESET_KEYS);
    setError(null);
    setIconOption(copySource ? getTypeIconOption(copySource.logo_props?.icon) : getRandomTypeIconOption());
    setIsIconPickerOpen(false);
  }, [isOpen, copySource, copyName]);

  const togglePreset = (key: TCustomerRequirementPresetFieldKey) => {
    setPresetFields((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
    );
  };

  const handleCreate = async () => {
    const normalizedName = name.trim();
    if (!normalizedName) {
      setError(t("workspace_templates.requirement_types.validation.name_required"));
      return;
    }
    setError(null);
    try {
      const payload: TCreateRequirementTypePayload = {
        name: normalizedName,
        logo_props: { icon: toTypeIconProps(iconOption) },
        ...(!source ? { scope } : {}),
        ...(isCustomerCreate ? { preset_fields: presetFields } : {}),
      };
      onCreated(await onCreate(payload));
    } catch (requestError) {
      const payload = requestError as { name?: string[]; error?: string };
      setError(payload?.name?.[0] ?? payload?.error ?? t("workspace_templates.requirement_types.toast.failed"));
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.CENTER} width={EModalWidth.LG}>
      <div className="flex items-center justify-between gap-3 border-b border-subtle px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-layer-2 text-secondary">
            {source ? <Copy className="size-4" /> : <FilePlus2 className="size-4" />}
          </span>
          <h2 className="truncate text-14 font-medium text-primary">
            {source
              ? "复制需求模板"
              : isCustomerCreate
                ? "新建客户需求类型"
                : t("workspace_templates.requirement_types.create")}
          </h2>
        </div>
        <button
          type="button"
          className="grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-layer-transparent-hover"
          onClick={onClose}
          aria-label={t("close")}
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="space-y-4 px-5 py-5">
        <div className="block">
          <span className="mb-1.5 block text-12 font-medium text-secondary">
            {t("workspace_templates.requirement_types.fields.name")}
            <span className="ml-0.5 text-danger-primary">*</span>
          </span>
          {/* 图标与名称同属「这个类型是什么」，排在一行 —— 与工作项类型的创建弹窗同构 */}
          <div className="relative flex items-center gap-2">
            <TypeIconPicker
              value={iconOption}
              isOpen={isIconPickerOpen}
              onChange={setIconOption}
              onToggle={setIsIconPickerOpen}
              buttonClassName="border border-subtle bg-surface-1"
            />
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={255}
              className="focus:border-accent-primary h-9 min-w-0 flex-1 rounded-md border border-subtle bg-surface-1 px-3 text-13 text-primary outline-none placeholder:text-placeholder"
              placeholder={
                isCustomerCreate
                  ? "例如：标书条款、客户定制需求"
                  : t("workspace_templates.requirement_types.fields.name_placeholder")
              }
            />
          </div>
        </div>

        {isCustomerCreate && (
          <div className="block">
            <span className="mb-1.5 block text-12 font-medium text-secondary">预置常用字段</span>
            <div className="divide-y divide-subtle rounded-md border border-subtle bg-layer-1/50">
              {CUSTOMER_PRESET_FIELD_OPTIONS.map((option) => (
                <label
                  key={option.key}
                  className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-12 hover:bg-layer-1-hover"
                >
                  <span className="flex items-center gap-2 text-primary">
                    <input
                      type="checkbox"
                      checked={presetFields.includes(option.key)}
                      onChange={() => togglePreset(option.key)}
                      className="size-3.5 rounded border border-subtle accent-accent-primary"
                    />
                    <span className="font-medium">{option.label}</span>
                  </span>
                  <span className="text-11 text-tertiary">{option.meta}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {error && <p className="text-11 text-danger-primary">{error}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-subtle px-5 py-3">
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          {t("cancel")}
        </Button>
        <Button variant="primary" onClick={() => void handleCreate()} loading={isSubmitting}>
          {source ? "复制并配置" : t("workspace_templates.requirement_types.create_and_edit")}
        </Button>
      </div>
    </ModalCore>
  );
}
