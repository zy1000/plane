import { Folder } from "lucide-react";
import { ChevronDownIcon } from "@plane/propel/icons";
import { CustomSearchSelect } from "@plane/ui";
import { cn } from "@plane/utils";
import type { TRequirementLibraryModule } from "@/services/requirement.service";

/** 「不选择」的哨兵值：CustomSearchSelect 的空串 / null 不好区分「没选」和「选了不选择」 */
const NONE = "__none__";

const FIELD_BOX = "flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-surface-1 px-3 text-left text-13";

type TFlatModule = { id: string; name: string; path: string; depth: number };

/** 树拍平成按层缩进的选项，搜索按完整路径匹配（同名模块靠路径区分） */
const flattenModules = (nodes: TRequirementLibraryModule[], depth = 0, prefix = ""): TFlatModule[] =>
  nodes.flatMap((node) => {
    const path = prefix ? `${prefix} / ${node.name}` : node.name;
    return [{ id: node.id, name: node.name, path, depth }, ...flattenModules(node.children ?? [], depth + 1, path)];
  });

type TProps = {
  modules: TRequirementLibraryModule[];
  value: string | null;
  onChange: (moduleId: string | null) => void;
  disabled?: boolean;
};

/** 标准库的「所属模块」：首项「不选择（放在未归类）」，下面按树缩进列出全部模块，可搜索 */
export function LibraryModuleSelect({ modules, value, onChange, disabled = false }: TProps) {
  const flat = flattenModules(modules);
  const selected = flat.find((module) => module.id === value) ?? null;

  const options = [
    {
      value: NONE,
      query: "不选择 未归类",
      content: <span className="truncate text-13 text-secondary">不选择（放在未归类）</span>,
    },
    ...flat.map((module) => ({
      value: module.id,
      query: module.path,
      content: (
        <span className="flex w-full min-w-0 items-center gap-2" style={{ paddingLeft: module.depth * 16 }}>
          <Folder className="size-3.5 shrink-0 text-tertiary" strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate text-13">{module.name}</span>
        </span>
      ),
    })),
  ];

  return (
    <CustomSearchSelect
      value={value ?? NONE}
      onChange={(next: string) => onChange(next === NONE ? null : next)}
      options={options}
      disabled={disabled}
      className="w-full"
      customButtonClassName="w-full rounded-md"
      optionsClassName="w-80"
      noResultsMessage="没有匹配的模块"
      customButton={
        <div className={cn(FIELD_BOX, "border-subtle", disabled && "cursor-not-allowed opacity-60")}>
          {selected ? (
            <span className="truncate text-primary" title={selected.path}>
              {selected.path}
            </span>
          ) : (
            <span className="text-placeholder">不选择（放在未归类）</span>
          )}
          <ChevronDownIcon className="size-3.5 shrink-0 text-secondary" />
        </div>
      }
    />
  );
}
