import { Tag } from "lucide-react";
import { Button } from "@plane/propel/button";
import { cn } from "@plane/utils";

type TProps = {
  title: string;
  description?: string;
  /** 有就显示一个主按钮（如「设置产品模板」） */
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
};

/**
 * 导入弹窗里「产品没设置产品模板 / 该模板下没有可导入的库」的空态：需求导入与用例「从模板导入」共用。
 */
export const ProductTemplateEmptyState = ({ title, description, actionLabel, onAction, className }: TProps) => (
  <div className={cn("flex flex-col items-center px-12 py-14 text-center", className)}>
    <span className="grid size-14 place-items-center rounded-xl bg-layer-1 text-tertiary">
      <Tag className="size-6" strokeWidth={1.7} />
    </span>
    <h3 className="mt-4 text-16 font-semibold text-primary">{title}</h3>
    {description && <p className="mt-2 max-w-[420px] text-14 leading-[22px] text-secondary">{description}</p>}
    {actionLabel && onAction && (
      <Button variant="primary" size="xl" className="mt-5 px-3" onClick={onAction}>
        {actionLabel}
      </Button>
    )}
  </div>
);
