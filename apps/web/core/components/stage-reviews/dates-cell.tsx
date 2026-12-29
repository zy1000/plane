import { useState } from "react";
import { observer } from "mobx-react";
import { CalendarDays } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { Matcher } from "@plane/propel/calendar";
import { Calendar } from "@plane/propel/calendar";
import { Popover } from "@plane/propel/popover";
import { getDate, renderFormattedPayloadDate } from "@plane/utils";
import { useUserProfile } from "@/hooks/store/user";

// 字号与文字色写成整串：两个都是 text-*，过 cn() 会被当成同一组互相吞掉
const TEXT_CLASS = {
  normal: "truncate text-13 tabular-nums text-secondary",
  late: "truncate text-13 tabular-nums text-danger-primary",
};

/**
 * 列表「开始时间 / 结束时间」单日期格子：点开是单日日历，选中即保存并关闭。
 *
 * 没有日期时是灰色日历图标 + 列名；只读时只显示文字，没有就什么都不显示。
 * `idle` 时不挂浮层，只画长得一样的静态格子（列表里鼠标移到行上才换成真的）。
 */
export const StageReviewDateCell = observer(function StageReviewDateCell({
  value,
  minDate,
  maxDate,
  isLate = false,
  placeholder,
  disabled,
  idle = false,
  onChange,
  onClose,
}: {
  value: string | null;
  minDate?: string | null;
  maxDate?: string | null;
  isLate?: boolean;
  placeholder: string;
  disabled: boolean;
  idle?: boolean;
  onChange: (next: string | null) => void;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const { data: profile } = useUserProfile();
  const [isOpen, setIsOpen] = useState(false);

  const text = value ? value.slice(0, 10) : "";
  if (disabled) return text ? <span className={isLate ? TEXT_CLASS.late : TEXT_CLASS.normal}>{text}</span> : null;

  const content = text ? (
    <span className={isLate ? TEXT_CLASS.late : TEXT_CLASS.normal}>{text}</span>
  ) : (
    <span className="flex min-w-0 items-center gap-1.5 text-placeholder">
      <CalendarDays className="mx-1 size-3 shrink-0" />
      <span className="truncate text-13">{placeholder}</span>
    </span>
  );
  if (idle) return <span className="-mx-3 flex h-full w-[calc(100%+1.5rem)] min-w-0 items-center px-3">{content}</span>;

  const selectedDate = getDate(value);
  const minDateObj = getDate(minDate);
  const maxDateObj = getDate(maxDate);
  const disabledDays: Matcher[] = [];
  if (minDateObj) disabledDays.push({ before: minDateObj });
  if (maxDateObj) disabledDays.push({ after: maxDateObj });

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    if (!open) onClose?.();
  };

  const handleSelect = (date: Date | undefined) => {
    const next = date ? renderFormattedPayloadDate(date) : null;
    if (next !== value) onChange(next);
    setIsOpen(false);
    onClose?.();
  };

  const handleClear = () => {
    if (value !== null) onChange(null);
    setIsOpen(false);
    onClose?.();
  };

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <Popover.Button className="-mx-3 flex h-full w-[calc(100%+1.5rem)] min-w-0 cursor-pointer items-center px-3 text-left outline-none hover:bg-layer-transparent-hover data-[popup-open]:bg-layer-transparent-hover">
        {content}
      </Popover.Button>
      <Popover.Panel
        placement="bottom-start"
        sideOffset={4}
        className="z-30 rounded-md border-[0.5px] border-subtle-1 bg-surface-1 shadow-overlay-200"
      >
        <Calendar
          className="p-3 text-12"
          captionLayout="dropdown"
          mode="single"
          selected={selectedDate}
          defaultMonth={selectedDate}
          onSelect={handleSelect}
          disabled={disabledDays}
          showOutsideDays
          fixedWeeks
          weekStartsOn={profile?.start_of_the_week}
        />
        {value && (
          <div className="flex justify-end border-t border-subtle px-3 py-2">
            <button type="button" className="text-12 text-tertiary hover:text-primary" onClick={handleClear}>
              {t("common.clear")}
            </button>
          </div>
        )}
      </Popover.Panel>
    </Popover>
  );
});
