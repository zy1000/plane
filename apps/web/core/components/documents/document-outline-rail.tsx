import { useState } from "react";
import { Pin, X } from "lucide-react";
import type { IMarking } from "@plane/editor";
import { cn } from "@plane/utils";

type Props = {
  headings: IMarking[];
  activeHeadingKey?: string | null;
  isPinned: boolean;
  onPinChange: (pinned: boolean) => void;
  onJumpHeading: (heading: IMarking, key: string) => void;
};

export function DocumentOutlineRail(props: Props) {
  const { headings, activeHeadingKey, isPinned, onPinChange, onJumpHeading } = props;
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const visibleHeadings = headings.filter((h) => h.level <= 4 && h.text.trim().length > 0);
  if (visibleHeadings.length === 0) return null;

  const currentKey =
    activeHeadingKey ?? activeKey ?? `${visibleHeadings[0].level}-${visibleHeadings[0].sequence}-0`;

  const renderHeadingList = () => (
    <div className="flex flex-col gap-0.5">
      {visibleHeadings.map((h, idx) => {
        const key = `${h.level}-${h.sequence}-${idx}`;
        const active = key === currentKey;
        return (
          <button
            key={key}
            type="button"
            onClick={() => {
              setActiveKey(key);
              onJumpHeading(h, key);
            }}
            style={{ paddingLeft: `${8 + Math.max(0, h.level - 1) * 14}px` }}
            title={h.text}
            className={`text-left text-[13px] ${cn(
              "w-full truncate rounded-md py-1.5 pr-2.5 leading-snug transition-colors",
              active
                ? "bg-[#3370FF]/10 font-medium text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                : "text-secondary hover:bg-layer-1 hover:text-primary"
            )}`}
          >
            {h.text}
          </button>
        );
      })}
    </div>
  );

  // 固定在正文左侧的飞书目录栏
  if (isPinned) {
    return (
      <aside className="vertical-scrollbar scrollbar-sm hidden h-full w-[220px] shrink-0 flex-col overflow-y-auto bg-surface-1 pt-5 pr-2.5 pb-6 pl-4.5 lg:flex">
        <div className="mb-3 flex items-center justify-between px-1.5">
          <span className="text-[13px] font-semibold text-primary">目录</span>
          <button
            type="button"
            onClick={() => onPinChange(false)}
            title="收起目录"
            className="grid size-6 place-items-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
          >
            <X className="size-3.5" />
          </button>
        </div>
        {renderHeadingList()}
      </aside>
    );
  }

  // 非固定态：飞书标志性左侧极细微缩横杠，悬停弹出目录卡并支持一键图钉固定
  return (
    <div className="group/outline absolute top-14 left-4 z-20 hidden flex-col gap-2 py-2 pr-3 pl-1 lg:flex">
      {visibleHeadings.map((h, idx) => {
        const key = `${h.level}-${h.sequence}-${idx}`;
        const active = key === currentKey;
        const widthClass = h.level === 1 ? "w-4" : h.level === 2 ? "w-2.5" : "w-1.5";
        return (
          <span
            key={key}
            className={cn(
              "block h-[2px] rounded-full transition-colors",
              widthClass,
              active ? "bg-[#3370FF] dark:bg-[#5B8CFF]" : "bg-[#D0D3D8] dark:bg-[#464952]"
            )}
          />
        );
      })}

      {/* 悬停浮出的飞书目录浮卡 */}
      <div className="pointer-events-none invisible absolute top-0 left-0 max-h-[420px] w-[236px] -translate-x-1.5 overflow-y-auto rounded-xl border border-subtle bg-surface-1 p-3 opacity-0 shadow-raised-200 transition-all duration-150 group-hover/outline:pointer-events-auto group-hover/outline:visible group-hover/outline:translate-x-0 group-hover/outline:opacity-100">
        <div className="mb-2 flex items-center justify-between px-1.5">
          <span className="text-[13px] font-semibold text-primary">目录</span>
          <button
            type="button"
            onClick={() => onPinChange(true)}
            title="固定目录到左侧"
            className="grid size-6 place-items-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
          >
            <Pin className="size-3.5" />
          </button>
        </div>
        {renderHeadingList()}
      </div>
    </div>
  );
}
