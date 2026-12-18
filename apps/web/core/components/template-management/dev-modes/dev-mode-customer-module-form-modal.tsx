import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { CustomSearchSelect, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { ModuleFolderIcon } from "@/components/qa/module-tree";
import { MODULE_NAME_MAX_LENGTH } from "@/components/qa/module-tree/module-bulk-utils";
import { getDevModeErrorMessage } from "@/hooks/store/use-dev-modes";
import {
  collectDescendantIds,
  type TAnnotatedCustomerModuleNode,
} from "./dev-mode-customer-module-tree-utils";

const TOP_LEVEL = "__top__";

export type TCustomerModuleEditorState =
  | { mode: "closed" }
  | { mode: "create"; defaultParentId: string | null }
  | { mode: "edit"; module: TAnnotatedCustomerModuleNode };

type TFlatParentOption = {
  id: string;
  name: string;
  fullPath: string;
  depth: number;
  disabled: boolean;
};

const flattenParentOptions = (
  nodes: TAnnotatedCustomerModuleNode[],
  forbiddenIds: Set<string>
): TFlatParentOption[] =>
  nodes.flatMap((node) => [
    {
      id: node.id,
      name: node.name,
      fullPath: node.fullPath,
      depth: node.depth,
      disabled: forbiddenIds.has(node.id),
    },
    ...flattenParentOptions(node.children, forbiddenIds),
  ]);

type Props = {
  editorState: TCustomerModuleEditorState;
  roots: TAnnotatedCustomerModuleNode[];
  byId: Map<string, TAnnotatedCustomerModuleNode>;
  onClose: () => void;
  onCreate: (payload: { name: string; parent: string | null }) => Promise<unknown>;
  onUpdate: (moduleId: string, payload: { name: string; parent: string | null }) => Promise<unknown>;
};

export function DevModeCustomerModuleFormModal({
  editorState,
  roots,
  byId,
  onClose,
  onCreate,
  onUpdate,
}: Props) {
  const isOpen = editorState.mode !== "closed";
  const [parentKey, setParentKey] = useState<string>(TOP_LEVEL);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (editorState.mode === "closed") return;
    setError(null);
    if (editorState.mode === "create") {
      setName("");
      setParentKey(editorState.defaultParentId ?? TOP_LEVEL);
    } else {
      setName(editorState.module.name);
      setParentKey(editorState.module.parent ?? TOP_LEVEL);
    }
  }, [editorState]);

  const forbiddenIds = useMemo(
    () => (editorState.mode === "edit" ? collectDescendantIds(byId, editorState.module.id) : new Set<string>()),
    [byId, editorState]
  );

  const flatParents = useMemo(() => flattenParentOptions(roots, forbiddenIds), [roots, forbiddenIds]);

  const selectOptions = useMemo(
    () => [
      {
        value: TOP_LEVEL,
        query: "顶级 一级模块",
        content: <span className="text-14 text-primary">顶级（一级模块）</span>,
      },
      ...flatParents.map((option) => ({
        value: option.id,
        query: option.fullPath,
        disabled: option.disabled,
        content: (
          <span
            className={cn("flex min-w-0 items-center gap-1.5", option.disabled && "opacity-45")}
            style={{ paddingLeft: option.depth * 16 }}
          >
            <ModuleFolderIcon />
            <span className="truncate" title={option.fullPath}>
              {option.name}
            </span>
          </span>
        ),
      })),
    ],
    [flatParents]
  );

  const selectedParentLabel =
    parentKey === TOP_LEVEL ? "顶级（一级模块）" : (byId.get(parentKey)?.fullPath ?? "顶级（一级模块）");

  const modalTitle =
    editorState.mode === "edit"
      ? "编辑模块"
      : editorState.mode === "create" && editorState.defaultParentId
        ? "添加子模块"
        : "新建模块";

  const handleSubmit = async () => {
    if (editorState.mode === "closed" || isSubmitting) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("请输入模块名称");
      return;
    }
    if (trimmed.length > MODULE_NAME_MAX_LENGTH) {
      setError(`模块名称不能超过 ${MODULE_NAME_MAX_LENGTH} 个字`);
      return;
    }

    const nextParentId = parentKey === TOP_LEVEL ? null : parentKey;
    const siblings = nextParentId ? (byId.get(nextParentId)?.children ?? []) : roots;
    const editingId = editorState.mode === "edit" ? editorState.module.id : null;
    if (
      siblings.some(
        (sibling) => sibling.id !== editingId && sibling.name.trim().toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setError("同一上级下已存在同名模块");
      return;
    }

    if (
      editorState.mode === "edit" &&
      trimmed === editorState.module.name &&
      nextParentId === (editorState.module.parent ?? null)
    ) {
      onClose();
      return;
    }

    setIsSubmitting(true);
    try {
      if (editorState.mode === "create") {
        await onCreate({ name: trimmed, parent: nextParentId });
      } else {
        await onUpdate(editorState.module.id, { name: trimmed, parent: nextParentId });
      }
      onClose();
    } catch (submitError) {
      setError(getDevModeErrorMessage(submitError));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.CENTER} width={EModalWidth.LG}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
          <h2 className="text-16 font-semibold text-primary">{modalTitle}</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="grid size-8 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover disabled:opacity-50"
            aria-label="关闭"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex flex-col gap-4 px-5 py-5">
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center text-13 font-medium text-primary">
              上级模块
              <span className="ml-0.5 text-danger-primary">*</span>
            </span>
            <CustomSearchSelect
              value={parentKey}
              onChange={(value: string) => {
                setParentKey(value);
                if (error) setError(null);
              }}
              options={selectOptions}
              searchPlaceholder="搜索模块"
              maxHeight="md"
              input
              buttonClassName="h-9 w-full rounded-md border border-subtle bg-surface-1 px-3 text-14"
              optionsClassName="w-[416px]"
              label={<span className="block truncate text-14 text-primary">{selectedParentLabel}</span>}
            />
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center text-13 font-medium text-primary">
              模块名称
              <span className="ml-0.5 text-danger-primary">*</span>
            </span>
            <span className="relative block">
              <input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (error) setError(null);
                }}
                maxLength={MODULE_NAME_MAX_LENGTH}
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                placeholder={`请输入模块名称（不超过 ${MODULE_NAME_MAX_LENGTH} 字）`}
                className={cn(
                  "h-9 w-full rounded-md border bg-surface-1 pr-14 pl-3 text-14 text-primary outline-none placeholder:text-placeholder focus:border-accent-strong",
                  error ? "border-danger-primary" : "border-subtle"
                )}
              />
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-12 tabular-nums text-tertiary">
                {name.trim().length}/{MODULE_NAME_MAX_LENGTH}
              </span>
            </span>
            {error && <span className="text-12 text-danger-primary">{error}</span>}
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-subtle px-5 py-3">
          <Button variant="secondary" size="xl" className="px-3" type="button" onClick={onClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button variant="primary" size="xl" className="px-3" type="submit" loading={isSubmitting}>
            {editorState.mode === "edit" ? "保存" : "确定"}
          </Button>
        </div>
      </form>
    </ModalCore>
  );
}
