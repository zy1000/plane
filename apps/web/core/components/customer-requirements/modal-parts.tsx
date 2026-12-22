import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import type { TCustomerRequirement } from "@/types/customer-requirement";

/** 小弹窗里的字段标签：13 号中粗字，必填红星 */
export const DialogFieldLabel = ({ children, required }: { children: ReactNode; required?: boolean }) => (
  <p className="mb-2 flex items-center text-13 leading-5 font-medium text-primary">
    {children}
    {required && <span className="ml-0.5 text-danger-primary">*</span>}
  </p>
);

export const DIALOG_TEXTAREA_CLASS =
  "block w-full resize-none rounded-lg border border-subtle-1 bg-layer-2 px-3 py-2 text-14 leading-[22px] text-primary outline-none placeholder:text-placeholder hover:border-strong focus:border-accent-strong";

/** 这次操作的对象：一条时是「编号 + 标题」，多条时是可滚动的清单 */
export const DialogRequirementList = ({
  requirements,
}: {
  requirements: { id: string; code?: string | null; display_id?: string | null; title: string }[];
}) => {
  if (requirements.length === 0) return null;
  return (
    <ul className="scrollbar-sm vertical-scrollbar max-h-40 shrink-0 divide-y divide-subtle overflow-y-auto rounded-[10px] bg-layer-1">
      {requirements.map((requirement) => (
        <li key={requirement.id} className="flex h-10 min-w-0 items-center gap-2.5 px-3.5 text-13">
          <span className="shrink-0 font-mono text-12 font-medium text-tertiary">
            {requirement.display_id || requirement.code || "—"}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium text-primary" title={requirement.title}>
            {requirement.title}
          </span>
        </li>
      ))}
    </ul>
  );
};

/**
 * 客户需求的小表单弹窗外壳：标题 + 关闭、正文、页脚「取消 / 确定」。
 * 提交中两个按钮和关闭都锁住。
 */
export const CustomerRequirementDialog = ({
  isOpen,
  title,
  width = EModalWidth.XL,
  submitText = "确定",
  submitVariant = "primary",
  isSubmitting,
  canSubmit = true,
  error,
  onClose,
  onSubmit,
  children,
  bodyClassName,
}: {
  isOpen: boolean;
  title: string;
  width?: EModalWidth;
  submitText?: string;
  submitVariant?: "primary" | "error-fill";
  isSubmitting: boolean;
  canSubmit?: boolean;
  /** 提交失败的说明，显示在页脚左侧 */
  error?: string | null;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
  bodyClassName?: string;
}) => (
  <ModalCore
    isOpen={isOpen}
    handleClose={() => {
      if (!isSubmitting) onClose();
    }}
    position={EModalPosition.CENTER}
    width={width}
  >
    <div className="flex max-h-[90vh] min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between px-6 pt-5">
        <h2 className="text-18 font-semibold text-primary">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="关闭"
          className="-mr-1.5 grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary disabled:opacity-50"
        >
          <X className="size-4" />
        </button>
      </div>
      <div
        data-modal-wheel-scroll
        className={cn(
          "scrollbar-sm vertical-scrollbar flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pt-4 pb-6",
          bodyClassName
        )}
      >
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-subtle px-6 py-3.5">
        {error && <span className="min-w-0 truncate text-13 font-medium text-danger-primary">{error}</span>}
        <div className="ml-auto flex shrink-0 gap-2">
          <Button variant="secondary" size="lg" onClick={onClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button variant={submitVariant} size="lg" onClick={onSubmit} loading={isSubmitting} disabled={!canSubmit}>
            {submitText}
          </Button>
        </div>
      </div>
    </div>
  </ModalCore>
);
