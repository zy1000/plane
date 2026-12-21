import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { Checkbox, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import type { TBulkAccessTarget } from "./members-bulk-bar";

export type TBulkAccessMode = "append" | "replace" | "remove";

export type TBulkOption = {
  id: string;
  label: string;
};

type Props = {
  target: TBulkAccessTarget | null;
  memberCount: number;
  options: TBulkOption[];
  onClose: () => void;
  onSubmit: (payload: { target: TBulkAccessTarget; mode: TBulkAccessMode; ids: string[] }) => Promise<void>;
};

const TARGET_META: Record<TBulkAccessTarget, { title: string; fieldLabel: string; searchPlaceholder: string }> = {
  job_role: { title: "批量设置角色", fieldLabel: "角色", searchPlaceholder: "搜索角色" },
  workspace: { title: "批量设置工作区权限组", fieldLabel: "工作区权限组", searchPlaceholder: "搜索工作区权限组" },
  data: { title: "批量设置数据权限", fieldLabel: "数据权限", searchPlaceholder: "搜索数据权限" },
};

const MODES: { value: TBulkAccessMode; label: string }[] = [
  { value: "append", label: "追加" },
  { value: "replace", label: "替换" },
  { value: "remove", label: "移除" },
];

/** 批量设置角色 / 工作区权限组 / 数据权限弹窗（支持追加 / 替换 / 移除） */
export function MemberBulkAccessModal(props: Props) {
  const { target, memberCount, options, onClose, onSubmit } = props;
  const [mode, setMode] = useState<TBulkAccessMode>("append");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!target) return;
    setMode("append");
    setSelectedIds([]);
    setQuery("");
    setError(null);
  }, [target]);

  const meta = target ? TARGET_META[target] : TARGET_META.job_role;
  const picked = new Set(selectedIds);
  const keyword = query.trim().toLowerCase();
  const visible = keyword ? options.filter((opt) => opt.label.toLowerCase().includes(keyword)) : options;
  const isRequired = mode !== "replace";

  const toggleId = (id: string) => {
    setError(null);
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const handleSubmit = async () => {
    if (!target) return;
    if (isRequired && selectedIds.length === 0) {
      setError(`请至少选择一个${meta.fieldLabel}`);
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit({ target, mode, ids: selectedIds });
    } catch (submitError) {
      const payload = submitError as { error?: string } | undefined;
      setError(payload?.error ?? "保存失败，请重试");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={Boolean(target)} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.LG}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <div className="flex items-baseline gap-2">
          <h2 className="text-14 font-medium text-primary">{meta.title}</h2>
          <span className="text-12 tabular-nums text-tertiary">已选 {memberCount} 人</span>
        </div>
        <button
          type="button"
          className="grid size-8 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover disabled:opacity-50"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="关闭"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-col gap-5 px-5 py-5">
        <div className="flex flex-col gap-1.5">
          <span className="text-12 font-medium text-secondary">操作方式</span>
          <div className="inline-flex w-fit items-center rounded-md bg-layer-3 p-0.5">
            {MODES.map((item) => {
              const active = mode === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => {
                    setMode(item.value);
                    setError(null);
                  }}
                  className={cn(
                    "h-7 rounded px-3.5 text-12 transition-all",
                    active
                      ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                      : "font-medium text-secondary hover:text-primary"
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          {mode === "replace" && (
            <p className="text-12 text-warning-primary">
              将覆盖所选成员当前直接绑定的{meta.fieldLabel}，不勾选则清空
              {target !== "job_role" ? "；经团队或角色继承的权限组不受影响" : ""}。
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-12 font-medium text-secondary">
              {meta.fieldLabel}
              {isRequired && <span className="ml-0.5 text-danger-primary">*</span>}
            </span>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-12 text-tertiary hover:text-primary"
              >
                清空已选（{selectedIds.length}）
              </button>
            )}
          </div>
          <div className="overflow-hidden rounded-md border border-subtle-1">
            {options.length > 8 && (
              <div className="flex h-8 items-center gap-1.5 border-b border-subtle bg-layer-2 px-2.5">
                <Search className="size-3.5 shrink-0 text-placeholder" />
                <input
                  className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                  placeholder={meta.searchPlaceholder}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
            )}
            <div className="max-h-56 overflow-y-auto py-1">
              {visible.length === 0 ? (
                <p className="px-3 py-3 text-center text-12 text-placeholder">没有可选项</p>
              ) : (
                visible.map((option) => (
                  <label
                    key={option.id}
                    className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-13 text-primary hover:bg-layer-1-hover"
                  >
                    <Checkbox checked={picked.has(option.id)} onChange={() => toggleId(option.id)} />
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  </label>
                ))
              )}
            </div>
          </div>
        </div>

        {error && <p className="text-12 leading-4 text-danger-primary">{error}</p>}

        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="lg" type="button" onClick={onClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button
            variant={mode === "remove" ? "error-fill" : "primary"}
            size="lg"
            type="button"
            loading={isSubmitting}
            onClick={() => void handleSubmit()}
          >
            确定
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
