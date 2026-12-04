import { useCallback, useRef, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TProductTemplatePreview } from "@plane/types";
import { ProductService } from "@/services/product.service";

const productService = new ProductService();

type TConfirmState = {
  isOpen: boolean;
  templateName: string;
  preview: TProductTemplatePreview | null;
};

const CLOSED: TConfirmState = { isOpen: false, templateName: "", preview: null };

/**
 * 存量产品（含产品集）补选产品模板时，保存前的影响确认。
 *
 * `requestConfirm` 先取影响预览再弹确认框，返回用户是否点了「确定保存」；取预览失败给提示并返回 false。
 * 调用方把 `modalProps` 原样交给 `ProductTemplateConfirmModal`（放在自己的弹窗里面，才能叠在上层）。
 */
export const useProductTemplateConfirm = (workspaceSlug: string | undefined) => {
  const { t } = useTranslation();
  const [state, setState] = useState<TConfirmState>(CLOSED);
  const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const settle = useCallback((confirmed: boolean) => {
    resolverRef.current?.(confirmed);
    resolverRef.current = null;
    setState(CLOSED);
  }, []);

  const requestConfirm = useCallback(
    async (productId: string, template: { id: string; name: string }) => {
      if (!workspaceSlug) return false;
      let preview: TProductTemplatePreview;
      try {
        preview = await productService.getProductTemplatePreview(workspaceSlug, productId, template.id);
      } catch {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t("workspace_products.product_template.errors.preview_failed"),
        });
        return false;
      }
      return new Promise<boolean>((resolve) => {
        resolverRef.current = resolve;
        setState({ isOpen: true, templateName: template.name, preview });
      });
    },
    [t, workspaceSlug]
  );

  return {
    requestConfirm,
    modalProps: {
      ...state,
      onCancel: () => settle(false),
      onConfirm: () => settle(true),
    },
  };
};
