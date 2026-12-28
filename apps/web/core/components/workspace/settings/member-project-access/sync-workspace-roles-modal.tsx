/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@plane/propel/button";
import type { TDataDictionaryItem } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { JobRoleTags } from "@/components/workspace/settings/permission-groups/job-role-tags";
import { extractErrorMessage } from "./helpers";

export type TSyncWorkspaceRoleMode = "append" | "replace";

type Props = {
  isOpen: boolean;
  projectCount: number;
  workspaceJobRoleIds: string[];
  jobRoleMap: Map<string, TDataDictionaryItem>;
  isColored: boolean;
  onClose: () => void;
  onConfirm: (mode: TSyncWorkspaceRoleMode) => Promise<void>;
};

const SYNC_MODES: { value: TSyncWorkspaceRoleMode; label: string }[] = [
  { value: "append", label: "追加缺失角色" },
  { value: "replace", label: "完全覆盖为工作区角色" },
];

/** 将勾选项目的角色一键同步为该成员当前的工作区角色（支持追加缺失 / 完全覆盖） */
export function SyncWorkspaceRolesModal(props: Props) {
  const { isOpen, projectCount, workspaceJobRoleIds, jobRoleMap, isColored, onClose, onConfirm } = props;
  const [mode, setMode] = useState<TSyncWorkspaceRoleMode>("append");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setMode(workspaceJobRoleIds.length > 0 ? "append" : "replace");
    setError(null);
  }, [isOpen, workspaceJobRoleIds.length]);

  const handleSubmit = async () => {
    if (mode === "append" && workspaceJobRoleIds.length === 0) {
      setError("该成员当前工作区未设置角色，如需清空所选项目角色请选择「完全覆盖为工作区角色」。");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onConfirm(mode);
    } catch (submitError) {
      setError(extractErrorMessage(submitError, "同步失败，请重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore
      isOpen={isOpen}
      position={EModalPosition.TOP}
      width={EModalWidth.XXXL}
      className="min-h-[340px]"
      dialogClassName="z-50"
    >
      <div className="flex h-full min-h-[340px] flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-4">
          <div className="flex items-baseline gap-2">
            <h3 className="text-14 font-medium text-primary">同步工作区角色</h3>
            <span className="text-12 tabular-nums text-tertiary">已选 {projectCount} 个项目</span>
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

        <div className="flex flex-1 flex-col gap-5 px-5 py-6">
          <div className="flex flex-col gap-1.5">
            <span className="text-12 font-medium text-secondary">当前工作区角色</span>
            <div className="rounded-md border border-subtle bg-surface-2 px-3 py-2.5">
              <JobRoleTags
                jobRoleIds={workspaceJobRoleIds}
                jobRoleMap={jobRoleMap}
                isColored={isColored}
                max={20}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-12 font-medium text-secondary">同步方式</span>
            <div className="inline-flex w-fit items-center rounded-md bg-layer-3 p-0.5">
              {SYNC_MODES.map((item) => {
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
                将覆盖所选项目当前的角色，各项目原有但工作区未配置的角色将被移除。
              </p>
            )}
          </div>

          {error && <p className="text-12 leading-4 text-danger-primary">{error}</p>}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-subtle px-5 py-3.5">
          <Button variant="secondary" size="lg" type="button" onClick={onClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button variant="primary" size="lg" type="button" loading={isSubmitting} onClick={() => void handleSubmit()}>
            确定
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
