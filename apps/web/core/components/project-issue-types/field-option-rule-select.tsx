import { useMemo, useState } from "react";
import { Popover, Portal } from "@headlessui/react";
import { usePopper } from "react-popper";
import { Check } from "lucide-react";
import { SearchIcon } from "@plane/propel/icons";
import { cn } from "@plane/utils";
import type { TLinkageCategory } from "@/utils/field-linkage";
import type { TFieldChoice } from "./field-choice-select";

/** 一条可选项规则放行的范围：按分类选的分类名 + 逐个选的值 */
export type TOptionRuleValue = { categories: string[]; options: string[] };

type Props = {
  label: string;
  /** 当前字段的全部选项 */
  choices: TFieldChoice[];
  /** 字段引用的数据字典的分类 */
  categories: TLinkageCategory[];
  value: TOptionRuleValue;
  disabled?: boolean;
  onChange: (value: TOptionRuleValue) => void;
};

const CHIP =
  "flex h-[26px] max-w-full min-w-0 items-center gap-1.5 rounded-md bg-accent-subtle px-2 text-13 text-accent-primary";
const ROW =
  "flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-14 outline-none focus-visible:bg-layer-1-hover";

function CheckBox({ checked, muted }: { checked: boolean; muted?: boolean }) {
  return (
    <span
      className={`grid size-[18px] shrink-0 place-items-center rounded-[5px] ${
        !checked ? "border-[1.5px] border-strong bg-surface-1" : muted ? "bg-layer-3" : "bg-accent-primary"
      }`}
    >
      {checked && <Check className={`size-3 ${muted ? "text-tertiary" : "text-on-color"}`} strokeWidth={3.2} />}
    </span>
  );
}

/**
 * 规则表「可选项」格：引用数据字典、且字典有分类的字段用它代替普通多选。
 * 面板分「按分类 | 按值」两个页签，一格里可以混着选。按分类选的是跟随的：以后分类里增减值自动生效，
 * 所以选上一个分类后，它下面逐个选过的值并进分类、不再单独列；「按值」里这些值显示为已按分类选择。
 */
export function FieldOptionRuleSelect(props: Props) {
  const { label, choices, categories, value, disabled, onChange } = props;
  const [reference, setReference] = useState<HTMLButtonElement | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [mode, setMode] = useState<"category" | "value">("category");
  const [search, setSearch] = useState("");
  const { styles, attributes } = usePopper(reference, panel, {
    placement: "bottom-start",
    strategy: "fixed",
    modifiers: [
      { name: "offset", options: { offset: [0, 4] } },
      { name: "preventOverflow", options: { padding: 12 } },
    ],
  });

  const categoryOf = useMemo(
    () => new Map(categories.flatMap((category) => category.values.map((key) => [key, category.name] as const))),
    [categories]
  );
  const pickedCategories = new Set(value.categories);
  const pickedOptions = new Set(value.options);
  const query = search.trim().toLowerCase();
  const visibleChoices = query ? choices.filter((choice) => choice.label.toLowerCase().includes(query)) : choices;

  const toggleCategory = (name: string) => {
    // 保持字典里的分类顺序
    const next = pickedCategories.has(name)
      ? value.categories.filter((item) => item !== name)
      : [
          ...categories.map((category) => category.name).filter((item) => item === name || pickedCategories.has(item)),
          ...value.categories.filter((item) => !categories.some((category) => category.name === item)),
        ];
    const covered = new Set(
      categories.filter((category) => next.includes(category.name)).flatMap((category) => category.values)
    );
    onChange({ categories: next, options: value.options.filter((key) => !covered.has(key)) });
  };
  const toggleOption = (key: string) => {
    const next = new Set(pickedOptions);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    // 保持选项顺序；已不在选项里的旧值留在最后，交给保存校验处理
    onChange({
      categories: value.categories,
      options: [
        ...choices.map((choice) => choice.key).filter((item) => next.has(item)),
        ...value.options.filter((item) => next.has(item) && !choices.some((choice) => choice.key === item)),
      ],
    });
  };

  return (
    <Popover className="min-w-0">
      {({ open }) => (
        <>
          <Popover.Button
            ref={setReference}
            aria-label={label}
            disabled={disabled}
            className={cn(
              "flex min-h-[52px] w-full items-center px-3 py-2.5 text-left text-14 text-primary outline-none hover:bg-layer-1-hover focus-visible:ring-2 focus-visible:ring-accent-strong focus-visible:ring-inset disabled:cursor-not-allowed disabled:hover:bg-transparent",
              open && "ring-2 ring-accent-strong ring-inset"
            )}
          >
            <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {value.categories.map((name) => (
                <span key={`category-${name}`} className={`${CHIP} pl-[3px] font-medium`}>
                  <span className="flex h-5 shrink-0 items-center rounded-[5px] bg-accent-primary/15 px-1.5 text-11">
                    分类
                  </span>
                  <span className="truncate">{name}</span>
                  <span className="shrink-0 font-normal tabular-nums opacity-80">
                    {categories.find((category) => category.name === name)?.values.length ?? 0}
                  </span>
                </span>
              ))}
              {value.options.map((key) => (
                <span key={`option-${key}`} className={CHIP}>
                  <span className="truncate">{choices.find((choice) => choice.key === key)?.label ?? key}</span>
                </span>
              ))}
              {!value.categories.length && !value.options.length && <span className="text-secondary">选择可选项</span>}
            </span>
          </Popover.Button>
          {open && (
            <Portal>
              <Popover.Panel
                static
                // 打开后焦点进面板、点面板空白处焦点也留在面板上：Esc 只关面板，不会连外层弹窗一起关
                focus
                tabIndex={-1}
                ref={setPanel}
                style={{
                  ...styles.popper,
                  width: Math.max(reference?.offsetWidth ?? 0, 340),
                  maxWidth: "calc(100vw - 24px)",
                }}
                {...attributes.popper}
                data-prevent-outside-click
                data-modal-wheel-scroll
                className="z-50 rounded-xl border border-subtle bg-surface-1 p-2 shadow-raised-200 outline-none"
              >
                <div role="tablist" aria-label="选择方式" className="grid h-[34px] grid-cols-2 gap-0.5 rounded-lg bg-layer-3 p-0.5">
                  {(
                    [
                      { key: "category", label: "按分类" },
                      { key: "value", label: "按值" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={mode === tab.key}
                      onClick={() => setMode(tab.key)}
                      className={`rounded-md text-13 transition-colors ${
                        mode === tab.key
                          ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {mode === "value" && (
                  <label className="mt-2 flex h-9 items-center gap-2 rounded-lg border border-subtle px-2.5 focus-within:border-accent-strong">
                    <SearchIcon className="size-3.5 shrink-0 text-placeholder" />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="搜索值"
                      aria-label="搜索值"
                      className="min-w-0 flex-1 border-none bg-transparent text-14 outline-none placeholder:text-placeholder"
                    />
                  </label>
                )}

                <div className="mt-1.5 flex max-h-64 flex-col overflow-y-auto" role="listbox" aria-multiselectable="true">
                  {mode === "category" ? (
                    categories.map((category) => (
                      <button
                        key={category.name}
                        type="button"
                        role="option"
                        aria-selected={pickedCategories.has(category.name)}
                        onClick={() => toggleCategory(category.name)}
                        className={`${ROW} cursor-pointer text-primary hover:bg-layer-1-hover`}
                      >
                        <CheckBox checked={pickedCategories.has(category.name)} />
                        <span className="min-w-0 flex-1 break-words">{category.name}</span>
                        <span className="shrink-0 text-13 text-tertiary tabular-nums">{category.values.length} 个值</span>
                      </button>
                    ))
                  ) : visibleChoices.length === 0 ? (
                    <p className="px-2.5 py-3 text-14 text-secondary">{choices.length ? "没有匹配的值" : "暂无可选项"}</p>
                  ) : (
                    visibleChoices.map((choice) => {
                      const category = categoryOf.get(choice.key);
                      const covered = category !== undefined && pickedCategories.has(category);
                      return (
                        <button
                          key={choice.key}
                          type="button"
                          role="option"
                          aria-selected={covered || pickedOptions.has(choice.key)}
                          disabled={covered}
                          onClick={() => toggleOption(choice.key)}
                          className={`${ROW} ${
                            covered ? "cursor-not-allowed text-tertiary" : "cursor-pointer text-primary hover:bg-layer-1-hover"
                          }`}
                        >
                          <CheckBox checked={covered || pickedOptions.has(choice.key)} muted={covered} />
                          <span className="min-w-0 flex-1 break-words">{choice.label}</span>
                          {category && (
                            <span className="shrink-0 text-13 text-tertiary">
                              {covered ? `${category} · 已按分类选择` : category}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </Popover.Panel>
            </Portal>
          )}
        </>
      )}
    </Popover>
  );
}
