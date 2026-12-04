/**
 * 新建弹窗里「先选好、建成后再挂上」的关联：一组 = 字段名 +「选择」+ 已选的条目（编号 + 标题，可移除）。
 * 新建客户需求（工作项 / 研发需求两组）和项目里「创建需求」（客户需求一组）共用。
 * 只管展示，选择弹窗和暂存都在调用方。
 */
import { X } from "lucide-react";
import { cn } from "@plane/utils";

export type TLinkSelectionItem = { id: string; code: string; title: string };

type Props = {
  label: string;
  items: TLinkSelectionItem[];
  onPick: () => void;
  onRemove: (id: string) => void;
  disabled?: boolean;
  className?: string;
};

/** 一条已选：编号 + 标题 + 移除 */
export const LinkSelectionChip = ({
  item,
  disabled = false,
  onRemove,
}: {
  item: TLinkSelectionItem;
  disabled?: boolean;
  onRemove: (id: string) => void;
}) => (
  <div className="flex h-8 min-w-0 items-center gap-2 rounded-md border border-subtle bg-surface-1 pr-1 pl-2.5 text-12">
    <span className="font-mono shrink-0 text-11 text-tertiary">{item.code}</span>
    <span className="min-w-0 flex-1 truncate text-primary" title={item.title}>
      {item.title}
    </span>
    <button
      type="button"
      disabled={disabled}
      aria-label={`移除 ${item.code}`}
      onClick={() => onRemove(item.id)}
      className="grid size-5.5 shrink-0 place-items-center rounded text-placeholder hover:bg-layer-1 hover:text-secondary disabled:opacity-50"
    >
      <X className="size-3" />
    </button>
  </div>
);

/** 已选的关联并进来：按 id 去重，先选的在前 */
export const mergeLinkSelection = (current: TLinkSelectionItem[], next: TLinkSelectionItem[]) => {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...next.filter((item) => !seen.has(item.id))];
};

export const LinkSelectionGroup = ({ label, items, onPick, onRemove, disabled = false, className }: Props) => (
  <div className={cn("flex flex-col gap-1.5", className)}>
    <div className="flex h-7 items-center justify-between text-13 text-tertiary">
      <span>{label}</span>
      <button
        type="button"
        disabled={disabled}
        onClick={onPick}
        className="rounded px-1 text-12 font-medium text-accent-primary hover:underline disabled:opacity-50"
      >
        选择
      </button>
    </div>
    {items.map((item) => (
      <LinkSelectionChip key={item.id} item={item} disabled={disabled} onRemove={onRemove} />
    ))}
  </div>
);
