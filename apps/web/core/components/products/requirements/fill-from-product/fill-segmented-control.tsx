"use client";

type TOption<T extends string> = {
  value: T;
  label: string;
};

type TFillSegmentedControlProps<T extends string> = {
  value: T;
  options: TOption<T>[];
  onChange: (next: T) => void;
  fullWidth?: boolean;
  size?: "sm" | "md";
};

export function FillSegmentedControl<T extends string>({
  value,
  options,
  onChange,
  fullWidth = false,
  size = "sm",
}: TFillSegmentedControlProps<T>) {
  return (
    <div
      className={`${
        fullWidth ? "flex w-full" : "inline-flex flex-wrap"
      } items-center gap-0.5 rounded-[7px] bg-layer-3 p-0.5`}
    >
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={`inline-flex items-center justify-center whitespace-nowrap rounded-[5.5px] transition-all ${
              fullWidth ? "flex-1" : "shrink-0"
            } ${size === "md" ? "h-8 px-3 text-13" : "h-7 px-2.5 text-12"} ${
              isActive
                ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                : "text-secondary hover:text-primary"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
