import type { ReactNode } from "react";
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import { Tooltip } from "@plane/propel/tooltip";
import { cn } from "@plane/utils";
import { getAdaptiveFilterWidthClass, isElementTruncated } from "@/helpers/filter-dropdown.helper";
import { filterOptionsWithMultiTerm } from "@/helpers/member-search.helper";

/** 一个选项。`hint` 是右侧那行小字（可添加几条），`dim` 表示这一项没什么可选的 */
export type TMultiFilterOption = {
  id: string;
  label: string;
  hint?: string;
  dim?: boolean;
  /** 子阶段缩进一级 */
  depth?: number;
  /** 标签前的小图标（优先级、状态组、头像等） */
  icon?: ReactNode;
  /** 分组名：相邻选项的分组变了就插一行小标题（选项要按分组排好序传进来） */
  group?: string;
  /** 额外参与搜索匹配的文本（如产品开发编号、产品简称等） */
  searchText?: string;
  /** 自定义悬停提示内容（如产品完整信息卡）；不传时在文字截断时自动展示完整 label */
  tooltipContent?: ReactNode;
  /** 自定义悬停提示浮层类名 */
  tooltipClassName?: string;
};

const I18N = "multi_select_filter";
const MAX_RICH_TOOLTIP_ITEMS = 6;
const MAX_TEXT_TOOLTIP_ITEMS = 12;

/** 选项前的勾：画出来的，不是 input —— 整行是一个按钮，按钮里不能再套表单控件 */
const CheckMark = ({ checked }: { checked: boolean }) => (
  <span
    aria-hidden
    className={cn(
      "grid size-4 shrink-0 place-items-center rounded-sm border-[1.5px]",
      checked ? "border-accent-strong bg-accent-primary text-on-color" : "border-strong bg-surface-1"
    )}
  >
    {checked && <Check className="size-3" strokeWidth={3} />}
  </span>
);

const MultiSelectFilterChipOptionRow = ({
  option,
  checked,
  widthClassName,
  onToggle,
}: {
  option: TMultiFilterOption;
  checked: boolean;
  widthClassName: string;
  onToggle: (id: string) => void;
}) => {
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);

  const hasCustomTooltip = option.tooltipContent != null;
  const needsTruncateCheck = !hasCustomTooltip;

  useLayoutEffect(() => {
    if (!needsTruncateCheck) {
      setIsTruncated(false);
      return;
    }
    setIsTruncated(isElementTruncated(labelRef.current));
  }, [needsTruncateCheck, option.label, option.depth, option.hint, widthClassName]);

  const handleMouseEnter = () => {
    if (!needsTruncateCheck) return;
    const truncated = isElementTruncated(labelRef.current);
    if (truncated !== isTruncated) setIsTruncated(truncated);
  };

  const shouldShowTooltip = hasCustomTooltip || isTruncated;

  return (
    <Tooltip
      tooltipContent={option.tooltipContent ?? option.label}
      position="right"
      sideOffset={10}
      openDelay={250}
      disabled={!shouldShowTooltip}
      className={cn("pointer-events-none z-[1300] max-w-sm", option.tooltipClassName)}
    >
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={checked}
        className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-13 text-primary hover:bg-layer-transparent-hover"
        onMouseEnter={handleMouseEnter}
        onClick={() => onToggle(option.id)}
      >
        <CheckMark checked={checked} />
        {option.icon}
        <span
          ref={labelRef}
          className={cn("min-w-0 flex-1 truncate text-left", option.dim && "text-tertiary")}
          style={option.depth ? { paddingLeft: option.depth * 12 } : undefined}
        >
          {option.depth ? <span className="mr-1 text-placeholder">└</span> : null}
          {option.label}
        </span>
        {option.hint && <span className="shrink-0 text-12 text-placeholder tabular-nums">{option.hint}</span>}
      </button>
    </Tooltip>
  );
};

/**
 * 弹窗工具栏里的多选筛选药丸：「阶段 D阶段、O-F1 ✕」，点开是带搜索的勾选清单，
 * 底部「全选 / 清空」。没选时显示「全部」，选了之后药丸变蓝、尾巴换成清除。
 *
 * 浮层就地绝对定位、不走 portal：它长在 ModalCore 里，portal 到 body 的浮层会被
 * 弹窗当成「点了外面」直接关掉。Esc 只关浮层，不往上冒到弹窗。
 */
export const MultiSelectFilterChip = ({
  icon: Icon,
  label,
  options,
  value,
  onChange,
  searchable = true,
}: {
  icon: LucideIcon;
  label: string;
  options: TMultiFilterOption[];
  value: string[];
  onChange: (value: string[]) => void;
  /** 选项少（优先级、状态组）时不必搜索 */
  searchable?: boolean;
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [isSummaryTruncated, setIsSummaryTruncated] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLSpanElement | null>(null);
  useOutsideClickDetector(ref, () => setIsOpen(false));

  const picked = useMemo(() => new Set(value), [value]);
  const active = value.length > 0;
  const selectedOptions = useMemo(
    () => options.filter((option) => picked.has(option.id)),
    [options, picked]
  );
  const shownText = selectedOptions.map((option) => option.label).join("、");
  const visible = filterOptionsWithMultiTerm(
    options,
    query,
    (option) => (option.searchText ? `${option.label} ${option.searchText}` : option.label),
    {
      preserveOrder: true,
      wholePhraseFirst: true,
    }
  );
  const dropdownWidthClass = useMemo(
    () => getAdaptiveFilterWidthClass(options.map((option) => option.label), { minTier: "md" }),
    [options]
  );

  const hasCustomSelectedTooltip = selectedOptions.some((option) => option.tooltipContent != null);
  const selectedTooltipClassName = selectedOptions.find((option) => option.tooltipClassName)?.tooltipClassName;
  const needsSummaryTruncateCheck = active && !hasCustomSelectedTooltip;

  useLayoutEffect(() => {
    if (!needsSummaryTruncateCheck) {
      setIsSummaryTruncated(false);
      return;
    }
    setIsSummaryTruncated(isElementTruncated(summaryRef.current));
  }, [needsSummaryTruncateCheck, shownText]);

  const shouldShowSelectedTooltip =
    active && !isOpen && selectedOptions.length > 0 && (hasCustomSelectedTooltip || isSummaryTruncated);

  const selectedTooltipContent = hasCustomSelectedTooltip ? (
    <span className="flex flex-col text-left whitespace-normal">
      {selectedOptions.slice(0, MAX_RICH_TOOLTIP_ITEMS).map((option, idx) => (
        <span key={option.id} className={cn("block", idx > 0 && "mt-2 border-t border-subtle pt-2")}>
          {option.tooltipContent ?? option.label}
        </span>
      ))}
      {selectedOptions.length > MAX_RICH_TOOLTIP_ITEMS && (
        <span className="mt-2 block border-t border-subtle pt-1.5 text-11 text-tertiary">
          等共 {selectedOptions.length} 项
        </span>
      )}
    </span>
  ) : selectedOptions.length === 1 ? (
    selectedOptions[0].label
  ) : (
    <span className="flex flex-col gap-1 text-left whitespace-normal">
      {selectedOptions.slice(0, MAX_TEXT_TOOLTIP_ITEMS).map((option) => (
        <span key={option.id} className="block break-words">
          {option.label}
        </span>
      ))}
      {selectedOptions.length > MAX_TEXT_TOOLTIP_ITEMS && (
        <span className="mt-0.5 block border-t border-subtle pt-1 text-11 text-tertiary">
          等共 {selectedOptions.length} 项
        </span>
      )}
    </span>
  );

  const handleEscape = (event: React.KeyboardEvent) => {
    if (!isOpen || event.key !== "Escape") return;
    // ModalCore 的 Dialog 在 window 上听 Esc，并跳过 defaultPrevented 的事件
    event.preventDefault();
    event.stopPropagation();
    setIsOpen(false);
  };

  const toggle = (id: string) => onChange(picked.has(id) ? value.filter((entry) => entry !== id) : [...value, id]);

  return (
    // Esc 挂在外层：没有搜索框时焦点留在触发按钮上，挂在浮层上接不到，会一路冒到弹窗把整个弹窗关掉
    <div ref={ref} className="relative shrink-0" onKeyDown={handleEscape}>
      <div
        className={cn(
          "flex h-8 items-center rounded-md border text-13 whitespace-nowrap transition-colors",
          active ? "border-accent-subtle-1 bg-accent-subtle" : "border-subtle bg-surface-1 hover:bg-layer-1",
          isOpen && "border-accent-strong"
        )}
      >
        <Tooltip
          tooltipContent={selectedTooltipContent}
          position="top"
          openDelay={250}
          disabled={!shouldShowSelectedTooltip}
          className={cn("pointer-events-none z-[1300] max-w-sm", selectedTooltipClassName)}
        >
          <button
            type="button"
            aria-expanded={isOpen}
            className="flex h-full items-center gap-1.5 pr-1.5 pl-2.5"
            onMouseEnter={() => {
              if (!needsSummaryTruncateCheck) return;
              const truncated = isElementTruncated(summaryRef.current);
              if (truncated !== isSummaryTruncated) setIsSummaryTruncated(truncated);
            }}
            onClick={() => {
              setIsOpen((current) => !current);
              setQuery("");
            }}
          >
            <Icon className={cn("size-3.5 shrink-0", active ? "text-accent-primary" : "text-placeholder")} />
            <span className={active ? "text-accent-primary" : "text-tertiary"}>{label}</span>
            <span
              ref={summaryRef}
              className={cn("max-w-40 truncate font-medium", active ? "text-accent-primary" : "text-primary")}
            >
              {active ? shownText : t(`${I18N}.all`)}
            </span>
            {!active && <ChevronDown className="size-3.5 shrink-0 text-placeholder" />}
          </button>
        </Tooltip>
        {active && (
          <button
            type="button"
            aria-label={t("common.clear")}
            className="mr-1.5 grid size-5 place-items-center rounded text-accent-primary hover:bg-accent-subtle-hover"
            onClick={() => onChange([])}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {isOpen && (
        <div
          className={cn(
            "absolute top-full left-0 z-20 mt-1 overflow-hidden rounded-lg border border-subtle bg-surface-1 shadow-overlay-200",
            dropdownWidthClass
          )}
        >
          {searchable && (
            <label className="flex h-9 items-center gap-2 border-b border-subtle px-3">
              <Search className="size-3.5 shrink-0 text-placeholder" />
              <input
                // 点开就能直接打字筛选项
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                value={query}
                aria-label={t(`${I18N}.search`, { label })}
                placeholder={t(`${I18N}.search`, { label })}
                onChange={(event) => setQuery(event.target.value)}
                className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
              />
            </label>
          )}
          <div className="max-h-72 overflow-y-auto p-1">
            {visible.length === 0 ? (
              <p className="px-2 py-3 text-12 text-placeholder">{t(`${I18N}.no_match`)}</p>
            ) : (
              visible.map((option, index) => (
                <Fragment key={option.id}>
                  {option.group && option.group !== visible[index - 1]?.group && (
                    <div className={cn("px-2 pb-1 text-11 font-medium text-tertiary", index > 0 ? "pt-2" : "pt-1")}>
                      {option.group}
                    </div>
                  )}
                  <MultiSelectFilterChipOptionRow
                    option={option}
                    checked={picked.has(option.id)}
                    widthClassName={dropdownWidthClass}
                    onToggle={toggle}
                  />
                </Fragment>
              ))
            )}
          </div>
          <div className="flex items-center gap-3 border-t border-subtle bg-layer-1 px-3 py-2 text-12">
            <span className="mr-auto text-tertiary tabular-nums">{t(`${I18N}.selected`, { count: value.length })}</span>
            <button
              type="button"
              className="font-medium text-accent-primary hover:underline"
              onClick={() => onChange([...new Set([...value, ...visible.map((option) => option.id)])])}
            >
              {t(`${I18N}.select_all`)}
            </button>
            <button type="button" className="text-tertiary hover:text-secondary" onClick={() => onChange([])}>
              {t(`${I18N}.clear`)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
