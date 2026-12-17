import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import type { TDevModeCustomerRequirementModuleDeletePreview } from "@plane/types";
import { EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { getDevModeErrorMessage } from "@/hooks/store/use-dev-modes";
import type { TAnnotatedCustomerModuleNode } from "./dev-mode-customer-module-tree-utils";

type Props = {
  target: TAnnotatedCustomerModuleNode | null;
  isDeleting: boolean;
  onClose: () => void;
  onLoadPreview: (moduleId: string) => Promise<TDevModeCustomerRequirementModuleDeletePreview>;
  onConfirm: () => Promise<void>;
};

export function DevModeCustomerModuleDeleteModal({
  target,
  isDeleting,
  onClose,
  onLoadPreview,
  onConfirm,
}: Props) {
  const [preview, setPreview] = useState<TDevModeCustomerRequirementModuleDeletePreview | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) {
      setPreview(null);
      setLoadError(null);
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);
    setPreview(null);
    void onLoadPreview(target.id)
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(getDevModeErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target, onLoadPreview]);

  const childCount = preview?.template_child_count ?? target?.descendantCount ?? 0;
  const hasAffectedData =
    preview !== null && (preview.affected_requirement_count > 0 || preview.custom_child_module_count > 0);

  return (
    <ModalCore isOpen={Boolean(target)} handleClose={onClose} position={EModalPosition.CENTER} width={EModalWidth.LG}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <h2 className="text-16 font-semibold text-primary">删除模块</h2>
        <button
          type="button"
          onClick={onClose}
          disabled={isDeleting}
          className="grid size-8 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover disabled:opacity-50"
          aria-label="关闭"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-col gap-3.5 px-5 py-5 text-14 text-secondary">
        {target && (
          <p className="leading-relaxed">
            确定删除模块「<strong className="font-semibold text-primary">{target.name}</strong>」
            {childCount > 0 ? (
              <>
                及其下辖的 <strong className="font-semibold text-primary">{childCount}</strong> 个子模块
              </>
            ) : null}
            ？
          </p>
        )}

        {isLoading ? (
          <Loader className="space-y-2">
            <Loader.Item height="56px" />
          </Loader>
        ) : loadError ? (
          <p className="rounded-lg bg-danger-subtle px-3.5 py-2.5 text-13 text-danger-primary">{loadError}</p>
        ) : hasAffectedData && preview ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-warning-subtle bg-warning-subtle px-3.5 py-3 text-13">
            <div className="flex items-start gap-2 text-primary">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-primary" />
              <div className="min-w-0 flex-1 leading-relaxed">
                <span>
                  当前有 <strong className="font-semibold">{preview.affected_project_count}</strong> 个项目在该模块下存在关联数据：
                </span>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-12 text-secondary">
                  {preview.affected_requirement_count > 0 && (
                    <li>
                      共 <strong className="font-semibold text-primary">{preview.affected_requirement_count}</strong>{" "}
                      条客户需求将自动移至「未归类」（需求本身不会删除）
                    </li>
                  )}
                  {preview.custom_child_module_count > 0 && (
                    <li>
                      共 <strong className="font-semibold text-primary">{preview.custom_child_module_count}</strong>{" "}
                      个项目自建子模块将一并移除
                    </li>
                  )}
                </ul>
              </div>
            </div>

            {preview.projects.length > 0 && (
              <div className="max-h-36 overflow-y-auto rounded-md bg-surface-1/80 px-2.5 py-1.5 text-12">
                {preview.projects.map((proj) => (
                  <div
                    key={proj.id}
                    className="flex items-center justify-between gap-3 border-b border-subtle/60 py-1 last:border-b-0"
                  >
                    <span className="truncate text-primary">{proj.name}</span>
                    <span className="shrink-0 tabular-nums text-secondary">
                      {proj.requirement_count > 0 ? `${proj.requirement_count} 条需求` : ""}
                      {proj.requirement_count > 0 && proj.custom_module_count > 0 ? " · " : ""}
                      {proj.custom_module_count > 0 ? `${proj.custom_module_count} 个自建子模块` : ""}
                    </span>
                  </div>
                ))}
                {preview.affected_project_count > preview.projects.length && (
                  <div className="pt-1 text-tertiary">
                    另有 {preview.affected_project_count - preview.projects.length} 个项目未展开
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-13 leading-relaxed text-tertiary">
            删除后将实时同步移除本研发模式关联项目中的对应受控模块（当前各项目在该模块下暂无归属客户需求）。
          </p>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-subtle px-5 py-3">
        <Button variant="secondary" size="xl" className="px-3" type="button" onClick={onClose} disabled={isDeleting}>
          取消
        </Button>
        <Button
          variant="danger"
          size="xl"
          className="px-3"
          type="button"
          loading={isDeleting}
          disabled={isLoading || Boolean(loadError)}
          onClick={() => void onConfirm()}
        >
          删除
        </Button>
      </div>
    </ModalCore>
  );
}
