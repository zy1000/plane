import { useCallback, useState } from "react";
import { useTranslation } from "@plane/i18n";

type TProductTemplateOwner = { product_template_id?: string | null } | null | undefined;

const I18N = "workspace_products.product_template";

/** 后端对 product_template_id 的三个错误码 → 文案 key */
const SERVER_ERROR_KEYS: Record<string, string> = {
  PRODUCT_TEMPLATE_REQUIRED: `${I18N}.errors.required`,
  PRODUCT_TEMPLATE_LOCKED: `${I18N}.errors.locked`,
  PRODUCT_TEMPLATE_INVALID: `${I18N}.errors.invalid`,
};

/**
 * 产品 / 产品集表单里的「产品模板」字段状态（不放进扩展字段那套：它有自己的锁定与确认规则）。
 *
 * - 新建：必填。
 * - 编辑：已设置的只读（不可更改，也不再提交）；存量为空的可以补选，选了之后保存前要先确认影响。
 */
export const useProductTemplateField = (mode: "create" | "edit" | "view") => {
  const { t } = useTranslation();
  const [value, setValueState] = useState<string | null>(null);
  const [initialValue, setInitialValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isCreate = mode === "create";
  const locked = !isCreate && Boolean(initialValue);
  const isNewlySet = mode === "edit" && !initialValue && Boolean(value);

  const reset = useCallback((owner?: TProductTemplateOwner) => {
    const next = owner?.product_template_id ?? null;
    setValueState(next);
    setInitialValue(next);
    setError(null);
  }, []);

  const setValue = useCallback((next: string | null) => {
    setValueState(next);
    setError(null);
  }, []);

  /** 新建时必填；编辑时可空（存量产品） */
  const validate = useCallback(() => {
    if (isCreate && !value) {
      setError(t(`${I18N}.errors.required`));
      return false;
    }
    return true;
  }, [isCreate, t, value]);

  /** 只在新建或补选时提交；已设置的不再提交（改不了） */
  const getPayload = useCallback((): { product_template_id?: string } => {
    if (isCreate || isNewlySet) return value ? { product_template_id: value } : {};
    return {};
  }, [isCreate, isNewlySet, value]);

  const applyServerError = useCallback(
    (serverError: unknown) => {
      if (!serverError || typeof serverError !== "object") return false;
      const raw = (serverError as { product_template_id?: unknown }).product_template_id;
      const code = Array.isArray(raw) ? raw[0] : raw;
      if (typeof code !== "string" || !code) return false;
      const key = SERVER_ERROR_KEYS[code];
      setError(key ? t(key) : code);
      return true;
    },
    [t]
  );

  return {
    value,
    error,
    locked,
    isNewlySet,
    /** 必填计数用：新建必填；编辑态只有已设置（锁定）时才算进总数 */
    countsAsRequired: isCreate || locked,
    setValue,
    reset,
    validate,
    getPayload,
    applyServerError,
    clearError: () => setError(null),
  };
};

export type TProductTemplateField = ReturnType<typeof useProductTemplateField>;
