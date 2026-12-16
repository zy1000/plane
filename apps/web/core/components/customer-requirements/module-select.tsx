import { useMemo } from "react";
import type { ReactNode } from "react";
import { ChevronDownIcon } from "@plane/propel/icons";
import type { TRequirementModule } from "@plane/types";
import { CustomSearchSelect } from "@plane/ui";

type TFlatModule = { id: string; name: string; path: string; depth: number };

/** 树拍平成带路径的选项：同名模块靠完整路径（A / B）区分 */
const flattenModules = (nodes: TRequirementModule[], depth = 0, prefix = ""): TFlatModule[] =>
  nodes.flatMap((node) => {
    const path = prefix ? `${prefix} / ${node.name}` : node.name;
    return [{ id: node.id, name: node.name, path, depth }, ...flattenModules(node.children ?? [], depth + 1, path)];
  });

/**
 * 单选模块（新建弹窗右栏、详情编辑态）。第一项「未归类」= 不挂模块。
 * 选项按层级缩进，按完整路径搜索；按钮回显完整路径。
 */
export const CustomerRequirementModuleSelect = ({
  modules,
  value,
  onChange,
  buttonClassName,
  disabled = false,
  showChevron = false,
  emptyLabel = "未归类",
}: {
  modules: TRequirementModule[];
  value: string | null;
  onChange: (moduleId: string | null) => void;
  /** 触发按钮的外观由调用方定（属性栏的透明行 / 编辑态的边框盒） */
  buttonClassName: string;
  disabled?: boolean;
  /** 带框的下拉（新建弹窗）在右端画箭头；属性行式的幽灵按钮不画 */
  showChevron?: boolean;
  /** 未选模块时的回显文案（表单用「未归类」，列表网格用「—」） */
  emptyLabel?: ReactNode;
}) => {
  const flat = useMemo(() => flattenModules(modules), [modules]);
  const current = value ? flat.find((item) => item.id === value) : undefined;
  const options = useMemo(
    () => [
      { value: "", query: "未归类", content: <span className="text-placeholder">未归类</span> },
      ...flat.map((item) => ({
        value: item.id,
        query: item.path,
        content: (
          <span className="block truncate" style={{ paddingLeft: item.depth * 14 }}>
            {item.name}
          </span>
        ),
      })),
    ],
    [flat]
  );

  return (
    <CustomSearchSelect
      value={value ?? ""}
      options={options}
      onChange={(next: string) => onChange(next || null)}
      disabled={disabled}
      className="w-full"
      customButton={
        <span className={buttonClassName}>
          {current ? (
            <span className="truncate">{current.path}</span>
          ) : (
            <span className="truncate text-placeholder">{emptyLabel}</span>
          )}
          {showChevron && <ChevronDownIcon className="ml-auto size-3 shrink-0 text-secondary" aria-hidden="true" />}
        </span>
      }
      customButtonClassName="w-full"
      optionsClassName="z-[50] min-w-[14rem]"
      maxHeight="lg"
    />
  );
};
