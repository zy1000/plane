import type {
  TCustomerRequirementFieldDiff,
  TRequirement,
  TRequirementVersion,
} from "@plane/types";
import { ClarificationStatusBadge } from "@/components/requirement-clarifications";
import type {
  TCustomerRequirementLifecycleLog,
  TCustomerRequirementWorkbenchClarification,
} from "@/types/customer-requirement";
import {
  CR_CARD_ACCENT_BTN,
  CR_CARD_SEC_BTN,
  CR_PILL_BASE_CLASS,
  CR_PILL_TONE,
  cx,
  formatCustomerRequirementTime,
  getDisplayVersionNumber,
} from "../constants";

export type TGovernanceTab = "diff" | "clarifications" | "activities";

type TProps = {
  requirement: TRequirement;
  activeTab: TGovernanceTab;
  onTabChange: (tab: TGovernanceTab) => void;
  baselineDiffs: TCustomerRequirementFieldDiff[];
  versions: TRequirementVersion[];
  clarifications: TCustomerRequirementWorkbenchClarification[];
  activities: TCustomerRequirementLifecycleLog[];
  canEdit: boolean;
  canCreateClarification: boolean;
  onCreateClarification: () => void;
  onPickClarification: () => void;
  onOpenClarificationDetail: (clarificationId: string) => void;
  onUnlinkClarification: (clarificationId: string) => Promise<boolean>;
  onOpenChangeRequest: (changeRequestId: string) => void;
};

const DOT_TONE_HEX: Record<string, string> = {
  ok: "#10b981",
  warn: "#f59e0b",
  danger: "#ef4444",
  info: "#0062a8",
};

const EMPTY_PLACEHOLDER_VALUES = new Set(["", "—", "-", "未设置", "未填写", "未指定", "未分类", "无", "无附件", "未归类"]);

const isPlaceholderValue = (val?: string | null) => EMPTY_PLACEHOLDER_VALUES.has((val ?? "").trim());

/**
 * 底部治理区：变更差异与版本历史 / 关联需求澄清 / 全周期操作动态。
 */
export function SectionGovernance({
  requirement,
  activeTab,
  onTabChange,
  baselineDiffs,
  versions,
  clarifications,
  activities,
  canEdit,
  canCreateClarification,
  onCreateClarification,
  onPickClarification,
  onOpenClarificationDetail,
  onUnlinkClarification,
  onOpenChangeRequest,
}: TProps) {
  const isClosed = requirement.status === "closed";
  const editable = canEdit && !isClosed;
  const verNum = getDisplayVersionNumber(requirement);

  return (
    <section
      id="sec-cr-governance"
      className="scroll-mt-4 overflow-hidden rounded-[10px] border border-subtle bg-surface-1"
    >
      {/* 44px 底边下划线页签栏 */}
      <div className="flex flex-wrap items-center gap-1 border-b border-subtle-1 px-5" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "diff"}
          onClick={() => onTabChange("diff")}
          className={cx(
            "relative inline-flex h-11 items-center gap-1.5 px-3 text-13 whitespace-nowrap transition-colors",
            activeTab === "diff"
              ? "font-semibold text-accent-primary after:absolute after:right-2.5 after:bottom-0 after:left-2.5 after:h-0.5 after:rounded-t after:bg-accent-primary"
              : "font-medium text-secondary hover:text-primary"
          )}
        >
          <span>变更差异与版本历史</span>
          {baselineDiffs.length > 0 && (
            <span className="inline-flex h-[18px] items-center rounded-full bg-warning-subtle px-1.5 text-12 font-medium text-warning-primary tabular-nums">
              {baselineDiffs.length}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "clarifications"}
          onClick={() => onTabChange("clarifications")}
          className={cx(
            "relative inline-flex h-11 items-center gap-1.5 px-3 text-13 whitespace-nowrap transition-colors",
            activeTab === "clarifications"
              ? "font-semibold text-accent-primary after:absolute after:right-2.5 after:bottom-0 after:left-2.5 after:h-0.5 after:rounded-t after:bg-accent-primary"
              : "font-medium text-secondary hover:text-primary"
          )}
        >
          <span>关联需求澄清</span>
          <span className="inline-flex h-[18px] items-center rounded-full bg-layer-3 px-1.5 text-12 font-medium text-secondary tabular-nums">
            {clarifications.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "activities"}
          onClick={() => onTabChange("activities")}
          className={cx(
            "relative inline-flex h-11 items-center gap-1.5 px-3 text-13 whitespace-nowrap transition-colors",
            activeTab === "activities"
              ? "font-semibold text-accent-primary after:absolute after:right-2.5 after:bottom-0 after:left-2.5 after:h-0.5 after:rounded-t after:bg-accent-primary"
              : "font-medium text-secondary hover:text-primary"
          )}
        >
          <span>全周期操作动态</span>
          <span className="inline-flex h-[18px] items-center rounded-full bg-layer-3 px-1.5 text-12 font-medium text-secondary tabular-nums">
            {activities.length}
          </span>
        </button>
      </div>

      {/* 页签正文 */}
      <div className="px-5 py-[18px]">
        {activeTab === "diff" && (
          <div>
            {baselineDiffs.length > 0 ? (
              <div className="mb-5">
                <div className="mb-2.5 text-13 font-semibold text-warning-primary">
                  相对已通过基线 v{requirement.approved_version ?? 1} 的变更项（
                  {baselineDiffs.length} 项）
                </div>
                <div className="overflow-hidden rounded-lg border border-subtle-1">
                  <table className="w-full border-collapse text-left text-13">
                    <thead>
                      <tr className="border-b border-subtle-1 bg-layer-1 text-12 font-medium text-tertiary">
                        <th className="w-[18%] px-3 py-2">字段</th>
                        <th className="w-[41%] px-3 py-2">
                          已通过基线（v{requirement.approved_version ?? 1}）
                        </th>
                        <th className="w-[41%] px-3 py-2">当前草稿（v{verNum}）</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-subtle-1">
                      {baselineDiffs.map((d) => {
                        const oldEmpty = isPlaceholderValue(d.old_value);
                        return (
                          <tr key={d.field_key} className="align-top">
                            <td className="px-3 py-2.5 font-semibold text-primary">
                              {d.field_label}
                            </td>
                            <td
                              className={cx(
                                "px-3 py-2.5 whitespace-pre-wrap",
                                oldEmpty
                                  ? "bg-layer-1/50 text-placeholder"
                                  : "bg-[#fff7f7] text-danger-primary dark:bg-danger-subtle/25"
                              )}
                            >
                              {d.old_value || "未设置"}
                            </td>
                            <td className="bg-[#f3fdf7] px-3 py-2.5 font-medium whitespace-pre-wrap text-success-primary dark:bg-success-subtle/25">
                              {d.new_value || "未设置"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="mb-4 text-13 text-tertiary">
                {requirement.approved_version
                  ? "当前版本与已通过基线一致，暂无未审批差异。"
                  : "当前处于首次草稿阶段，评审通过后将建立 v1 需求基线。"}
              </div>
            )}

            <div className="mb-3 text-13 font-semibold text-primary">版本演进记录</div>
            {versions.length === 0 ? (
              <div className="text-13 text-placeholder">尚无已发布的基线版本记录</div>
            ) : (
              <div className="flex flex-col gap-3">
                {versions.map((v) => {
                  const crCode = v.change_request_sequence_id
                    ? `CR-${String(v.change_request_sequence_id).padStart(3, "0")}`
                    : null;
                  return (
                    <div key={v.id} className="flex items-start gap-2.5 text-13">
                      <span
                        className="mt-1.5 size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: "#10b981" }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-code font-semibold text-primary">
                            v{v.version} 基线
                          </span>
                          <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.ok)}>已通过</span>
                          {crCode && v.change_request_id && (
                            <button
                              type="button"
                              onClick={() => onOpenChangeRequest(v.change_request_id as string)}
                              className="rounded px-1.5 py-0.5 font-code text-12 font-medium text-accent-primary hover:bg-accent-subtle"
                            >
                              {crCode}
                            </button>
                          )}
                        </div>
                        {v.change_request_reason && (
                          <div className="mt-1 text-13 text-secondary">
                            {v.change_request_reason}
                          </div>
                        )}
                        <div className="mt-0.5 text-12 text-placeholder tabular-nums">
                          {v.created_by_detail?.display_name ?? "系统"} ·{" "}
                          {formatCustomerRequirementTime(v.created_at)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === "clarifications" && (
          <div>
            {(canCreateClarification || editable) && !isClosed && (
              <div className="mb-3 flex items-center justify-end gap-2">
                {editable && (
                  <button
                    type="button"
                    onClick={onPickClarification}
                    className={CR_CARD_SEC_BTN}
                  >
                    关联澄清
                  </button>
                )}
                {canCreateClarification && (
                  <button
                    type="button"
                    onClick={onCreateClarification}
                    className={CR_CARD_ACCENT_BTN}
                  >
                    发起澄清
                  </button>
                )}
              </div>
            )}

            {clarifications.length === 0 ? (
              <div className="py-5 text-center text-13 text-placeholder">
                暂无关联的需求澄清单
              </div>
            ) : (
              <div className="divide-y divide-subtle-1 border-t border-subtle-1">
                {clarifications.map((cl) => (
                  <div
                    key={cl.id}
                    className="flex items-center justify-between gap-3 px-1 py-2.5 text-13 hover:bg-layer-1/60"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenClarificationDetail(cl.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className="shrink-0 font-code text-12 font-semibold whitespace-nowrap text-accent-primary">
                          {cl.code}
                        </span>
                        <span className="truncate font-medium text-primary hover:text-accent-primary hover:underline">
                          {cl.question_stripped || "需求澄清"}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-12 text-tertiary">
                        跟进人：{cl.assignee_detail?.display_name ?? "未分配"}
                        {cl.open_date ? ` · ${cl.open_date}` : ""}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-2">
                      <ClarificationStatusBadge status={cl.status} />
                      {editable && (
                        <button
                          type="button"
                          onClick={() => void onUnlinkClarification(cl.id)}
                          className="rounded px-1.5 py-0.5 text-12 font-medium whitespace-nowrap text-tertiary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
                        >
                          解除
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === "activities" && (
          <div>
            {activities.length === 0 ? (
              <div className="py-5 text-center text-13 text-placeholder">暂无操作动态</div>
            ) : (
              <div className="flex flex-col gap-3">
                {activities.map((log) => (
                  <div key={log.id} className="flex items-start gap-2.5 text-13">
                    <span
                      className="mt-1.5 size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: DOT_TONE_HEX[log.tone] ?? "#0062a8" }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-primary">
                        <span className="font-semibold">
                          {log.actor_detail?.display_name ?? "系统"}
                        </span>{" "}
                        <span className="text-secondary">{log.action}</span>
                      </div>
                      <div className="mt-0.5 text-12 text-placeholder tabular-nums">
                        {formatCustomerRequirementTime(log.created_at)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
