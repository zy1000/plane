import { cn } from "@plane/utils";
import type { TDepartmentSelection } from "./departments/helpers";

export type TMembersViewMode = "access" | "org";

type Props = {
  selection: TDepartmentSelection;
  /** 覆盖当前节点人数（与表格真实成员口径一致） */
  countOverride?: number;
  viewMode: TMembersViewMode;
  onViewModeChange: (mode: TMembersViewMode) => void;
  onSelectDepartment: (department: string | null) => void;
};

const VIEW_MODES: { value: TMembersViewMode; label: string }[] = [
  { value: "access", label: "授权信息" },
  { value: "org", label: "组织信息" },
];

/** 成员合并页右栏头部：父级面包屑 + 节点标题人数 + 授权/组织视角分段开关 + 三级子部门 chip */
export function MembersNodeHeader(props: Props) {
  const { selection, countOverride, viewMode, onViewModeChange, onSelectDepartment } = props;

  const title =
    selection.kind === "all"
      ? "全部成员"
      : selection.kind === "unassigned"
        ? "未分配部门"
        : selection.node.name;

  const baseCount =
    selection.kind === "all" || selection.kind === "unassigned" ? selection.count : selection.node.count;
  const count = countOverride ?? baseCount;
  const countLabel =
    selection.kind === "center" && selection.node.children.length > 0
      ? `${count} 人 · ${selection.node.children.length} 个部门`
      : `${count} 人`;

  return (
    <div className="flex shrink-0 flex-col gap-2.5 px-5 pt-3.5 pb-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          {selection.kind === "department" && (
            <div className="flex items-center gap-1.5 text-12 text-tertiary">
              <button
                type="button"
                onClick={() => onSelectDepartment(selection.parent.id)}
                className="text-secondary hover:text-accent-primary hover:underline"
              >
                {selection.parent.name}
              </button>
              <span>/</span>
            </div>
          )}
          <div className="flex items-baseline gap-2.5">
            <h2 className="truncate text-16 font-semibold text-primary">{title}</h2>
            <span className="shrink-0 text-13 tabular-nums text-tertiary">{countLabel}</span>
          </div>
        </div>

        {/* 统一分段开关样式（segmented-control-style） */}
        <div role="tablist" aria-label="成员信息视角" className="inline-flex shrink-0 items-center rounded-md bg-layer-3 p-0.5">
          {VIEW_MODES.map((option) => {
            const active = viewMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onViewModeChange(option.value)}
                className={cn(
                  "h-7 rounded px-3 text-12 transition-all",
                  active
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "font-medium text-secondary hover:text-primary"
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {selection.kind === "center" && selection.node.children.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selection.node.children.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => onSelectDepartment(child.id)}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-subtle bg-surface-1 px-2.5 text-12 text-secondary transition-colors hover:border-strong hover:bg-surface-2 hover:text-primary"
            >
              <span>{child.name}</span>
              <span className="tabular-nums text-tertiary">{child.count}</span>
            </button>
          ))}
        </div>
      )}

      {selection.kind === "unassigned" && (
        <p className="text-12 text-tertiary">不在主数据平台人员名单中的账号（多为域账号直接登录自动注册）</p>
      )}
    </div>
  );
}
