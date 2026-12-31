import { useEffect, useMemo, useRef, useState } from "react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirement } from "@plane/types";
import {
  CUSTOMER_REQUIREMENT_VERIFY_METHODS,
  type TCustomerRequirementAcceptanceCriterion,
  type TCustomerRequirementVerifyMethod,
  type TCustomerRequirementVerifyStatus,
} from "@/types/customer-requirement";
import {
  CR_PILL_BASE_CLASS,
  CR_PILL_TONE,
  cx,
  formatCustomerRequirementTime,
} from "../constants";
import { CustomerTestCasePickerModal } from "../modals/customer-testcase-picker-modal";
import { DetailSelect, type TDetailSelectOption } from "./detail-select";

type TAcFilter = "all" | TCustomerRequirementVerifyStatus;

const FILTER_TABS: { key: TAcFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "pending", label: "待验收" },
  { key: "failed", label: "未通过" },
  { key: "passed", label: "已通过" },
];

const VERIFY_STATUS_OPTIONS: TDetailSelectOption[] = [
  { value: "pending", label: "待验收", dotColor: "#94a3b8" },
  { value: "passed", label: "已通过", dotColor: "#10b981" },
  { value: "failed", label: "未通过", dotColor: "#ef4444" },
];

type TProps = {
  workspaceSlug: string;
  projectId: string;
  requirement: TRequirement;
  items: TCustomerRequirementAcceptanceCriterion[];
  canEdit: boolean;
  onAdd: (payload: {
    text: string;
    method: TCustomerRequirementVerifyMethod;
    test_case_id?: string | null;
    test_case_code?: string;
  }) => Promise<boolean>;
  onUpdate: (
    acId: string,
    payload: {
      text?: string;
      method?: TCustomerRequirementVerifyMethod;
      test_case_id?: string | null;
      test_case_code?: string;
      status?: TCustomerRequirementVerifyStatus;
    }
  ) => Promise<boolean>;
  onDelete: (acId: string) => Promise<boolean>;
};

function AcRowTextInput({
  value,
  disabled,
  onCommit,
}: {
  value: string;
  disabled: boolean;
  onCommit: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(28, el.scrollHeight)}px`;
  }, [draft]);

  if (disabled) {
    return (
      <p className="text-13 leading-[1.55] whitespace-pre-wrap text-primary">{value}</p>
    );
  }

  return (
    <textarea
      ref={taRef}
      rows={1}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const trimmed = draft.trim();
        if (!trimmed) {
          setDraft(value);
          return;
        }
        if (trimmed !== value) {
          onCommit(trimmed);
        }
      }}
      className="-ml-1.5 block min-h-[28px] w-full resize-none overflow-hidden rounded-md border border-transparent bg-transparent px-1.5 py-1 text-13 leading-[1.55] text-primary outline-none transition-colors hover:border-subtle hover:bg-surface-1 focus:border-accent-strong focus:bg-surface-1 focus:ring-2 focus:ring-accent-subtle"
    />
  );
}

/**
 * 验收标准区块（标准分段开关、统一自定义下拉、常显文字操作列、32px 单行添加栏）。
 */
export function SectionAcceptance({
  workspaceSlug,
  projectId,
  requirement,
  items,
  canEdit,
  onAdd,
  onUpdate,
  onDelete,
}: TProps) {
  const isClosed = requirement.status === "closed";
  const definitionEditable = canEdit && !requirement.is_locked && !isClosed;
  const verifyEditable = canEdit && !isClosed;

  const [filter, setFilter] = useState<TAcFilter>("all");
  const [newText, setNewText] = useState("");
  const [newMethod, setNewMethod] = useState<TCustomerRequirementVerifyMethod>("internal");
  const [newTcCode, setNewTcCode] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [pickingForAcId, setPickingForAcId] = useState<string | null>(null);

  const methodOptions = useMemo<TDetailSelectOption[]>(
    () => CUSTOMER_REQUIREMENT_VERIFY_METHODS.map((m) => ({ value: m.key, label: m.label })),
    []
  );

  const acSummary = requirement.acceptance_summary ?? {
    total: items.length,
    passed: items.filter((a) => a.status === "passed").length,
    failed: items.filter((a) => a.status === "failed").length,
    pending: items.filter((a) => a.status === "pending").length,
    pct: items.length
      ? Math.round((items.filter((a) => a.status === "passed").length / items.length) * 100)
      : 0,
  };

  const visibleItems = items.filter((a) => filter === "all" || a.status === filter);

  const handleAdd = async () => {
    if (!newText.trim()) {
      setToast({ type: TOAST_TYPE.WARNING, title: "请输入验收标准描述" });
      return;
    }
    setIsAdding(true);
    try {
      const ok = await onAdd({
        text: newText.trim(),
        method: newMethod,
        test_case_code: newTcCode.trim(),
      });
      if (ok) {
        setNewText("");
        setNewTcCode("");
      }
    } finally {
      setIsAdding(false);
    }
  };

  return (
    <section
      id="sec-cr-acceptance"
      className="scroll-mt-4 overflow-hidden rounded-[10px] border border-subtle bg-surface-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle-1 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-14 font-semibold text-primary">验收标准</h3>
          <span
            className={cx(
              CR_PILL_BASE_CLASS,
              acSummary.failed > 0
                ? CR_PILL_TONE.danger
                : acSummary.total > 0 && acSummary.passed === acSummary.total
                  ? CR_PILL_TONE.ok
                  : CR_PILL_TONE.slate
            )}
          >
            已通过 {acSummary.passed} / {acSummary.total}
            {acSummary.failed > 0 ? ` · ${acSummary.failed} 未通过` : ""}
          </span>
        </div>

        <div
          className="inline-flex items-center gap-0.5 rounded-lg bg-layer-3 p-0.5"
          role="tablist"
        >
          {FILTER_TABS.map((t) => {
            const isActive = filter === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setFilter(t.key)}
                className={cx(
                  "h-[26px] rounded-md px-2.5 text-12 whitespace-nowrap transition-all",
                  isActive
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "font-medium text-secondary hover:text-primary"
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="px-5 py-[18px]">
        <div className="horizontal-scrollbar scrollbar-sm overflow-x-auto rounded-lg border border-subtle-1">
          <table className="w-full min-w-[740px] border-collapse text-left">
            <thead>
              <tr className="border-b border-subtle-1 bg-layer-1 text-12 font-medium text-tertiary">
                <th className="w-[74px] px-3 py-2.5">编号</th>
                <th className="px-3 py-2.5">验收标准描述</th>
                <th className="w-[138px] px-3 py-2.5">验收方式</th>
                <th className="w-[116px] px-3 py-2.5">关联用例</th>
                <th className="w-[116px] px-3 py-2.5">验收状态</th>
                <th className="w-[136px] px-3 py-2.5">验证人与时间</th>
                {definitionEditable && (
                  <th className="w-[68px] px-3 py-2.5 text-right">操作</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle-1 text-13 text-primary">
              {visibleItems.length === 0 ? (
                <tr>
                  <td colSpan={definitionEditable ? 7 : 6} className="px-3 py-6 text-center text-13 text-placeholder">
                    暂无验收标准
                  </td>
                </tr>
              ) : (
                visibleItems.map((ac) => {
                  const statusPillTone =
                    ac.status === "passed"
                      ? CR_PILL_TONE.ok
                      : ac.status === "failed"
                        ? CR_PILL_TONE.danger
                        : CR_PILL_TONE.slate;

                  return (
                    <tr key={ac.id} className="align-middle hover:bg-layer-1/60">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-code text-12 text-tertiary">{ac.code}</span>
                      </td>

                      <td className="px-3 py-2.5">
                        <AcRowTextInput
                          value={ac.text}
                          disabled={!definitionEditable}
                          onCommit={(nextText) => void onUpdate(ac.id, { text: nextText })}
                        />
                      </td>

                      <td className="px-3 py-2.5">
                        <DetailSelect
                          variant="compact"
                          disabled={!definitionEditable}
                          value={ac.method}
                          options={methodOptions}
                          ariaLabel="验收方式"
                          onChange={(val) =>
                            void onUpdate(ac.id, {
                              method: val as TCustomerRequirementVerifyMethod,
                            })
                          }
                        />
                      </td>

                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {verifyEditable ? (
                          <button
                            type="button"
                            onClick={() => setPickingForAcId(ac.id)}
                            title={ac.test_case_title || "点击选择关联测试用例"}
                            className={cx(
                              "rounded px-1.5 py-0.5 text-12 font-medium text-accent-primary transition-colors hover:bg-accent-subtle",
                              ac.effective_test_case_code && "font-code"
                            )}
                          >
                            {ac.effective_test_case_code || "关联用例"}
                          </button>
                        ) : (
                          <span className="font-code text-12 text-accent-primary">
                            {ac.effective_test_case_code || "—"}
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <DetailSelect
                          variant="pill"
                          disabled={!verifyEditable}
                          value={ac.status}
                          options={VERIFY_STATUS_OPTIONS}
                          pillClassName={statusPillTone}
                          ariaLabel="验收状态"
                          onChange={(val) =>
                            void onUpdate(ac.id, {
                              status: val as TCustomerRequirementVerifyStatus,
                            })
                          }
                        />
                      </td>

                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="text-12 text-tertiary tabular-nums">
                          {ac.verifier_detail
                            ? `${ac.verifier_detail.display_name}${ac.verified_at ? ` · ${formatCustomerRequirementTime(ac.verified_at).slice(5, 16)}` : ""}`
                            : "—"}
                        </span>
                      </td>

                      {definitionEditable && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void onDelete(ac.id)}
                            className="rounded px-1.5 py-0.5 text-12 font-medium text-tertiary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
                          >
                            删除
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 32px 单行添加栏 */}
        {definitionEditable && (
          <div className="mt-3 grid grid-cols-1 items-center gap-2 md:grid-cols-[minmax(0,1fr)_132px_132px_auto]">
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleAdd();
              }}
              placeholder="新增验收标准，输入可量化、可验证的判定条件"
              className="h-8 rounded-md border border-subtle bg-surface-1 px-2.5 text-13 text-primary outline-none transition-colors placeholder:text-placeholder focus:border-accent-strong focus:ring-2 focus:ring-accent-subtle"
            />
            <DetailSelect
              variant="control"
              value={newMethod}
              options={methodOptions}
              ariaLabel="新增验收方式"
              onChange={(val) => setNewMethod(val as TCustomerRequirementVerifyMethod)}
            />
            <input
              type="text"
              value={newTcCode}
              onChange={(e) => setNewTcCode(e.target.value)}
              placeholder="用例编号"
              className="h-8 rounded-md border border-subtle bg-surface-1 px-2.5 font-code text-13 text-primary outline-none transition-colors placeholder:font-body placeholder:text-placeholder focus:border-accent-strong focus:ring-2 focus:ring-accent-subtle"
            />
            <button
              type="button"
              disabled={!newText.trim() || isAdding}
              onClick={() => void handleAdd()}
              className="inline-flex h-8 items-center justify-center rounded-md border border-accent-strong bg-accent-primary px-3.5 text-13 font-medium whitespace-nowrap text-on-color transition-colors hover:bg-accent-primary-hover disabled:opacity-45"
            >
              {isAdding ? "添加中..." : "添加"}
            </button>
          </div>
        )}
      </div>

      <CustomerTestCasePickerModal
        isOpen={Boolean(pickingForAcId)}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        multiple={false}
        title="为验收标准绑定测试用例"
        onClose={() => setPickingForAcId(null)}
        onSubmit={async (selected) => {
          const picked = selected[0];
          if (!picked || !pickingForAcId) return;
          await onUpdate(pickingForAcId, {
            test_case_id: picked.id,
            test_case_code: picked.code,
          });
        }}
      />
    </section>
  );
}
