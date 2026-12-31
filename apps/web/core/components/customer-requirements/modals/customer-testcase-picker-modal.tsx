import { useEffect, useMemo, useState } from "react";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import { Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type { TCustomerRequirementLinkedTestCase } from "@/types/customer-requirement";
import { CR_PILL_BASE_CLASS, CR_PILL_TONE, cx } from "../constants";

const crService = new CustomerRequirementService();

const EXEC_STATUS_BADGE: Record<string, { label: string; className: string }> = {
  passed: { label: "通过", className: CR_PILL_TONE.ok },
  failed: { label: "失败", className: CR_PILL_TONE.danger },
  blocked: { label: "阻塞", className: CR_PILL_TONE.warn },
  pending: { label: "待执行", className: CR_PILL_TONE.slate },
};

type TProps = {
  isOpen: boolean;
  workspaceSlug: string;
  projectId: string;
  customerRequirementId?: string;
  multiple?: boolean;
  title?: string;
  linkedCaseIds?: string[];
  onClose: () => void;
  onSubmit: (selectedCases: TCustomerRequirementLinkedTestCase[]) => Promise<unknown>;
};

export function CustomerTestCasePickerModal({
  isOpen,
  workspaceSlug,
  projectId,
  customerRequirementId,
  multiple = true,
  title = "关联测试用例",
  linkedCaseIds = [],
  onClose,
  onSubmit,
}: TProps) {
  const [cases, setCases] = useState<TCustomerRequirementLinkedTestCase[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedMap, setSelectedMap] = useState<Map<string, TCustomerRequirementLinkedTestCase>>(
    new Map()
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!isOpen) {
      setSearch("");
      setDebouncedSearch("");
      setSelectedMap(new Map());
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !workspaceSlug || !projectId) return;
    let cancelled = false;
    setIsLoading(true);
    void crService
      .listCandidateTestCases(workspaceSlug, projectId, {
        customerRequirementId: multiple ? customerRequirementId : undefined,
        search: debouncedSearch || undefined,
      })
      .then((res) => {
        if (!cancelled) setCases(Array.isArray(res) ? res : []);
      })
      .catch(() => {
        if (!cancelled) setCases([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [customerRequirementId, debouncedSearch, isOpen, multiple, projectId, workspaceSlug]);

  const linkedSet = useMemo(() => new Set(multiple ? linkedCaseIds : []), [linkedCaseIds, multiple]);

  const toggleCase = (tc: TCustomerRequirementLinkedTestCase) => {
    if (linkedSet.has(tc.id)) return;
    setSelectedMap((prev) => {
      if (!multiple) {
        const next = new Map<string, TCustomerRequirementLinkedTestCase>();
        if (!prev.has(tc.id)) next.set(tc.id, tc);
        return next;
      }
      const next = new Map(prev);
      if (next.has(tc.id)) next.delete(tc.id);
      else next.set(tc.id, tc);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (selectedMap.size === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSubmit(Array.from(selectedMap.values()));
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.XXL}>
      <div className="flex items-center justify-between border-b border-[rgba(15,23,42,0.065)] px-[18px] py-[14px]">
        <h3 className="text-[14.5px] font-bold text-[#0f172a] dark:text-primary">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="grid size-7 place-items-center rounded-[6px] text-[#64748b] hover:bg-layer-2 hover:text-primary"
        >
          <CloseIcon className="size-4" />
        </button>
      </div>

      <div className="border-b border-[rgba(15,23,42,0.065)] px-[18px] py-3">
        <div className="relative">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#94a3b8]"
            aria-hidden
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="按用例编号或标题搜索项目关联产品的用例库..."
            className="h-[33px] w-full rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 pr-9 pl-9 text-[12.5px] text-[#0f172a] outline-none placeholder:text-[#94a3b8] focus:border-[#0062a8] focus:shadow-[0_0_0_3px_rgba(0,98,168,0.16)] dark:border-subtle dark:text-primary"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute top-1/2 right-3 -translate-y-1/2 rounded p-0.5 text-[#64748b] hover:bg-layer-2 hover:text-primary"
            >
              <CloseIcon className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="max-h-96 overflow-y-auto px-3 py-2" data-modal-wheel-scroll>
        {isLoading ? (
          <Loader className="space-y-2 p-2">
            <Loader.Item height="38px" />
            <Loader.Item height="38px" />
            <Loader.Item height="38px" />
          </Loader>
        ) : cases.length === 0 ? (
          <p className="px-3 py-8 text-center text-[12.5px] text-[#94a3b8]">
            暂无可关联的测试用例（请确认本项目已关联对应产品及其用例库）
          </p>
        ) : (
          cases.map((tc) => {
            const isLinked = linkedSet.has(tc.id);
            const isSelected = selectedMap.has(tc.id);
            const execMeta = EXEC_STATUS_BADGE[tc.execution_status] ?? EXEC_STATUS_BADGE.pending;
            return (
              <label
                key={tc.id}
                onClick={() => !multiple && !isLinked && toggleCase(tc)}
                className={cx(
                  "flex items-center gap-3 rounded-[7px] px-2.5 py-2 text-[12.5px] select-none",
                  isLinked
                    ? "cursor-not-allowed opacity-50"
                    : "cursor-pointer hover:bg-[#f3f7fc] dark:hover:bg-layer-1",
                  isSelected && "bg-[#eaf4fc]/60 dark:bg-accent-subtle/40"
                )}
              >
                {multiple ? (
                  <Checkbox checked={isSelected} disabled={isLinked} onChange={() => toggleCase(tc)} />
                ) : (
                  <span
                    className={cx(
                      "size-4 shrink-0 rounded-full",
                      isSelected ? "border-[5px] border-[#0062a8]" : "border-[1.5px] border-[#94a3b8]"
                    )}
                  />
                )}
                <span className="shrink-0 font-code text-11 font-semibold text-[#0062a8]">
                  {tc.code || "TC"}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-[#0f172a] dark:text-primary" title={tc.name}>
                    {tc.name}
                  </div>
                  <div className="truncate text-11 text-[#94a3b8]">
                    {[tc.product_name, tc.repository_name, tc.module_name].filter(Boolean).join(" / ")}
                  </div>
                </div>
                <span className={cx(CR_PILL_BASE_CLASS, execMeta.className)}>{execMeta.label}</span>
                {isLinked && (
                  <span className="shrink-0 rounded border border-subtle px-1.5 text-11 text-[#94a3b8]">
                    已关联
                  </span>
                )}
              </label>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-[rgba(15,23,42,0.065)] bg-[#f8fafc] px-[18px] py-[11px] dark:border-subtle dark:bg-layer-1">
        <span className="text-12 text-[#64748b]">已选择 {selectedMap.size} 条用例</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-[11px] text-12 font-medium text-[#334155] hover:bg-[#f3f7fc]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={selectedMap.size === 0 || isSubmitting}
            onClick={() => void handleConfirm()}
            className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[#0062a8] bg-[#0062a8] px-[12px] text-12 font-medium text-white hover:bg-[#004f88] disabled:opacity-45"
          >
            {isSubmitting ? "关联中..." : "确认关联"}
          </button>
        </div>
      </div>
    </ModalCore>
  );
}
