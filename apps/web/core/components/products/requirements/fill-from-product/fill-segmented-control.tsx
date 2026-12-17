"use client";

type TOption<T extends string> = {
  value: T;
  label: string;
};

type TFillSegmentedControlProps<T extends string> = {
  value: T;
  options: TOption<T>[];
  onChange: (next: T) => void;
};

export function FillSegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: TFillSegmentedControlProps<T>) {
  return (
    <div className="inline-flex flex-wrap items-center gap-0.5 rounded-md bg-layer-3 p-0.5">
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={`inline-flex h-[26px] shrink-0 items-center whitespace-nowrap rounded-[5px] px-2.5 text-12 transition-colors ${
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
