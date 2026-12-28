/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import type {
  TDataDictionaryItem,
  TMemberBulkProjectAccessMode,
  TMemberBulkProjectAccessTarget,
  TMemberProjectAccessRow,
  TMemberProjectStandardGroup,
} from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { DictionaryColorDot, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { extractErrorMessage } from "./helpers";

type Props = {
  target: TMemberBulkProjectAccessTarget | null;
  selectedProjects: TMemberProjectAccessRow[];
  workspaceJobRoleIds: string[];
  jobRoles: TDataDictionaryItem[];
  jobRoleMap: Map<string, TDataDictionaryItem>;
  isColored: boolean;
  standardGroups: TMemberProjectStandardGroup[];
  onClose: () => void;
  onSubmit: (payload: {
    target: TMemberBulkProjectAccessTarget;
    mode: TMemberBulkProjectAccessMode;
    ids: string[];
  }) => Promise<void>;
};

const MODES: { value: TMemberBulkProjectAccessMode; label: string }[] = [
  { value: "append", label: "追加" },
  { value: "replace", label: "替换" },
  { value: "remove", label: "移除" },
];

/** 跨项目批量设置项目角色 / 项目标准权限组（支持追加 / 替换 / 移除） */
export function BulkProjectAccessModal(props: Props) {
  const {
    target,
    selectedProjects,
    workspaceJobRoleIds,
    jobRoles,
    jobRoleMap,
    isColored,
    standardGroups,
    onClose,
    onSubmit,
  } = props;

  const [mode, setMode] = useState<TMemberBulkProjectAccessMode>("append");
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

  const isRole = target === "job_role";
  const isRequired = mode !== "replace";
  const wsRoleSet = useMemo(() => new Set(workspaceJobRoleIds), [workspaceJobRoleIds]);
  const picked = useMemo(() => new Set(selectedIds), [selectedIds]);
  const keyword = query.trim().toLowerCase();

  const visibleRoles = useMemo(
    () => (keyword ? jobRoles.filter((item) => item.label.toLowerCase().includes(keyword)) : jobRoles),
    [jobRoles, keyword]
  );

  const visibleGroups = useMemo(
    () => (keyword ? standardGroups.filter((item) => item.name.toLowerCase().includes(keyword)) : standardGroups),
    [standardGroups, keyword]
  );

  // 统计每个标准权限组在所选项目里被排除了多少个，提交前给明确预期
  const excludedCountByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    if (isRole) return counts;
    for (const project of selectedProjects) {
      for (const gid of project.excluded_standard_group_ids) {
        counts.set(gid, (counts.get(gid) ?? 0) + 1);
      }
    }
    return counts;
  }, [isRole, selectedProjects]);

  const toggleId = (id: string) => {
    setError(null);
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const handleSubmit = async () => {
    if (!target) return;
    if (isRequired && selectedIds.length === 0) {
      setError(isRole ? "请至少选择一个项目角色" : "请至少选择一个项目标准权限组");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit({ target, mode, ids: selectedIds });
    } catch (submitError) {
      setError(extractErrorMessage(submitError, "保存失败，请重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore
      isOpen={Boolean(target)}
      position={EModalPosition.TOP}
      width={EModalWidth.XXXL}
      className="h-[min(68vh,580px)]"
      dialogClassName="z-50"
    >
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-4">
          <div className="flex items-baseline gap-2">
            <h3 className="text-14 font-medium text-primary">
              {isRole ? "批量设置项目角色" : "批量设置项目标准权限组"}
            </h3>
            <span className="text-12 tabular-nums text-tertiary">已选 {selectedProjects.length} 个项目</span>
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

        <div className="flex min-h-0 flex-1 flex-col gap-5 px-5 py-5">
          <div className="flex shrink-0 flex-col gap-1.5">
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
                {isRole
                  ? "将覆盖所选项目当前的角色，不勾选则清空。"
                  : "仅替换所选项目直绑的项目标准权限组，不勾选则清空；各项目自定义权限组及经角色、团队获得的权限组不受影响。"}
              </p>
            )}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-1.5">
            <div className="flex shrink-0 items-center justify-between gap-2">
              <span className="text-12 font-medium text-secondary">
                {isRole ? "项目角色" : "项目标准权限组"}
                {isRequired && <span className="ml-0.5 text-danger-primary">*</span>}
              </span>
              <div className="flex items-center gap-3">
                {isRole && workspaceJobRoleIds.length > 0 && (
                  <button
                    type="button"
                    className="text-12 font-medium text-accent-primary hover:underline"
                    onClick={() => {
                      setSelectedIds([...workspaceJobRoleIds]);
                      setError(null);
                    }}
                  >
                    勾选工作区角色
                  </button>
                )}
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    className="text-12 text-tertiary hover:text-primary"
                    onClick={() => setSelectedIds([])}
                  >
                    清空已选（{selectedIds.length}）
                  </button>
                )}
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-subtle-1 bg-surface-1">
              <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-subtle bg-layer-2 px-3">
                <Search className="size-3.5 shrink-0 text-placeholder" />
                <input
                  className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                  placeholder={isRole ? "搜索角色" : "搜索项目标准权限组"}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto py-1">
                {isRole ? (
                  visibleRoles.length === 0 ? (
                    <p className="px-3 py-3 text-center text-12 text-placeholder">没有可选项</p>
                  ) : (
                    visibleRoles.map((role) => (
                      <label
                        key={role.id}
                        className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-13 text-primary hover:bg-layer-1-hover"
                      >
                        <Checkbox checked={picked.has(role.id)} onChange={() => toggleId(role.id)} />
                        {isColored && (
                          <DictionaryColorDot
                            color={resolveDictionaryItemColor(role, { is_colored: true })}
                            size="sm"
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate">{role.label}</span>
                        {wsRoleSet.has(role.id) && <span className="shrink-0 text-11 text-tertiary">工作区角色</span>}
                      </label>
                    ))
                  )
                ) : visibleGroups.length === 0 ? (
                  <p className="px-3 py-3 text-center text-12 text-placeholder">没有可选项</p>
                ) : (
                  visibleGroups.map((group) => {
                    const excludedCount = excludedCountByGroup.get(group.id) ?? 0;
                    const boundRoleLabels = group.job_role_ids
                      .map((id) => jobRoleMap.get(id)?.label)
                      .filter(Boolean)
                      .join("、");
                    return (
                      <label
                        key={group.id}
                        className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-13 text-primary hover:bg-layer-1-hover"
                      >
                        <Checkbox checked={picked.has(group.id)} onChange={() => toggleId(group.id)} />
                        <span className="min-w-0 shrink truncate">{group.name}</span>
                        {excludedCount > 0 ? (
                          <span className="min-w-[3em] flex-1 truncate text-right text-11 text-warning-primary">
                            {excludedCount} 个所选项目已排除
                          </span>
                        ) : boundRoleLabels ? (
                          <span
                            className="min-w-[3em] flex-1 truncate text-right text-11 text-tertiary"
                            title={`已绑角色：${boundRoleLabels}`}
                          >
                            已绑角色：{boundRoleLabels}
                          </span>
                        ) : null}
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {error && <p className="text-12 leading-4 text-danger-primary">{error}</p>}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-subtle px-5 py-3.5">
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
