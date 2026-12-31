import { useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { IUserLite, TRequirement } from "@plane/types";
import { Avatar } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import type {
  TCustomerRequirementAnalysis,
  TCustomerRequirementAnalysisStance,
} from "@/types/customer-requirement";
import {
  CR_CARD_SEC_BTN,
  CR_PILL_BASE_CLASS,
  CR_PILL_TONE,
  cx,
  formatCustomerRequirementTime,
  getRequirementAssignees,
} from "../constants";

type TProps = {
  requirement: TRequirement;
  analyses: TCustomerRequirementAnalysis[];
  members?: IUserLite[];
  currentUser: IUserLite | null;
  canEdit: boolean;
  canCreateClarification: boolean;
  isSaving: boolean;
  onSaveAnalysis: (payload: {
    stance: TCustomerRequirementAnalysisStance;
    content: string;
    assumptions: string[];
  }) => Promise<boolean>;
  onDeleteAnalysis: (analysisId: string) => Promise<boolean>;
  onConvertToClarification: (analysis: TCustomerRequirementAnalysis) => void;
  onOpenClarificationDetail: (clarificationId: string) => void;
};

/**
 * 需求分析区块（含负责人分析完成状态提示条、单条通栏 / 多条双列卡片、统一 14px 正文）。
 */
export function SectionAnalysis({
  requirement,
  analyses,
  members = [],
  currentUser,
  canEdit,
  canCreateClarification,
  isSaving,
  onSaveAnalysis,
  onDeleteAnalysis,
  onConvertToClarification,
  onOpenClarificationDetail,
}: TProps) {
  const isClosed = requirement.status === "closed";
  const editable = canEdit && !isClosed;

  const myExisting = useMemo(
    () => (currentUser ? analyses.find((a) => a.author_id === currentUser.id) : undefined),
    [analyses, currentUser]
  );

  const [composerOpen, setComposerOpen] = useState(false);
  const [stance, setStance] = useState<TCustomerRequirementAnalysisStance>("aligned");
  const [content, setContent] = useState("");
  const [assumptionsText, setAssumptionsText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const openComposer = (seed?: TCustomerRequirementAnalysis) => {
    const target = seed ?? myExisting;
    setStance(target?.stance === "question" ? "question" : "aligned");
    setContent(target?.content ?? "");
    setAssumptionsText((target?.assumptions ?? []).join("；"));
    setComposerOpen(true);
    setTimeout(() => textareaRef.current?.focus(), 30);
  };

  const handleSave = async () => {
    if (!content.trim()) {
      setToast({ type: TOAST_TYPE.WARNING, title: "请填写需求分析内容" });
      return;
    }
    const assumptions = assumptionsText
      .split(/[；;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const ok = await onSaveAnalysis({
      stance,
      content: content.trim(),
      assumptions,
    });
    if (ok) {
      setComposerOpen(false);
    }
  };

  const cs = requirement.consensus_summary ?? {
    total: analyses.length,
    aligned: analyses.filter((a) => a.stance === "aligned").length,
    question: analyses.filter((a) => a.stance === "question").length,
  };

  // 计算负责人需求分析完成度（优先用后端 analysis_completion，本地兜底实时同步）
  const assigneeList = useMemo(() => getRequirementAssignees(requirement), [requirement]);
  const memberLookup = useMemo(() => {
    const map = new Map<string, IUserLite>();
    for (const m of members) map.set(m.id, m);
    for (const a of assigneeList) map.set(a.id, a);
    return map;
  }, [assigneeList, members]);

  const writtenAuthorIdSet = useMemo(
    () =>
      new Set(
        analyses
          .filter((a) => Boolean(a.author_id) && Boolean(a.content?.trim()))
          .map((a) => a.author_id)
      ),
    [analyses]
  );

  const assigneeIds = useMemo(() => {
    if (requirement.analysis_completion?.assignee_ids) {
      return requirement.analysis_completion.assignee_ids;
    }
    if (requirement.assignee_ids && requirement.assignee_ids.length > 0) {
      return requirement.assignee_ids;
    }
    return assigneeList.map((a) => a.id);
  }, [assigneeList, requirement.analysis_completion?.assignee_ids, requirement.assignee_ids]);

  const completedIds = useMemo(
    () => assigneeIds.filter((uid) => writtenAuthorIdSet.has(uid)),
    [assigneeIds, writtenAuthorIdSet]
  );
  const missingIds = useMemo(
    () => assigneeIds.filter((uid) => !writtenAuthorIdSet.has(uid)),
    [assigneeIds, writtenAuthorIdSet]
  );
  const isAllAssigneesComplete = assigneeIds.length > 0 && missingIds.length === 0;
  const isMineMissing = Boolean(currentUser && missingIds.includes(currentUser.id));

  const headerBadge = !isAllAssigneesComplete ? (
    <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.warn)}>
      {assigneeIds.length === 0 ? "未指派负责人" : `缺 ${missingIds.length} 位负责人未填`}
    </span>
  ) : (
    <span
      className={cx(
        CR_PILL_BASE_CLASS,
        cs.question > 0 ? CR_PILL_TONE.warn : CR_PILL_TONE.ok
      )}
    >
      {cs.question > 0
        ? `${cs.aligned}/${cs.total} 已一致 · ${cs.question} 疑问`
        : `${cs.aligned}/${cs.total} 达成共识`}
    </span>
  );

  return (
    <section
      id="sec-cr-analysis"
      className="scroll-mt-4 overflow-hidden rounded-[10px] border border-subtle bg-surface-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle-1 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-14 font-semibold text-primary">需求分析</h3>
          {headerBadge}
        </div>

        {editable && (
          <button
            type="button"
            onClick={() => (composerOpen ? setComposerOpen(false) : openComposer())}
            className={CR_CARD_SEC_BTN}
          >
            {composerOpen ? "收起编辑" : myExisting ? "编辑分析" : "撰写分析"}
          </button>
        )}
      </div>

      <div className="px-5 py-[18px]">
        {/* 负责人分析完成状态提示条 */}
        <div
          className={cx(
            "mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5",
            isAllAssigneesComplete
              ? "border-success-subtle bg-success-subtle"
              : "border-warning-subtle bg-warning-subtle"
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              className={cx(
                "text-13 font-semibold whitespace-nowrap tabular-nums",
                isAllAssigneesComplete ? "text-success-primary" : "text-warning-primary"
              )}
            >
              {isAllAssigneesComplete
                ? `负责人分析已完成（${completedIds.length}/${assigneeIds.length}）`
                : `负责人分析未完成（${completedIds.length}/${assigneeIds.length}）`}
            </span>

            {assigneeIds.length === 0 ? (
              <span className="text-12 text-warning-primary/90">
                请先在上方属性区指派需求负责人
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {assigneeIds.map((uid) => {
                  const done = writtenAuthorIdSet.has(uid);
                  const name = memberLookup.get(uid)?.display_name ?? "成员";
                  return (
                    <span
                      key={uid}
                      className={cx(
                        "inline-flex h-[22px] items-center gap-1 rounded-full border px-2 text-12 font-medium whitespace-nowrap",
                        done
                          ? "border-success-subtle bg-surface-1 text-success-primary"
                          : "border-warning-subtle bg-surface-1 text-warning-primary"
                      )}
                    >
                      {done && <Check className="size-3 shrink-0" strokeWidth={2.5} />}
                      <span>{done ? name : `待填 · ${name}`}</span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {editable && isMineMissing && !composerOpen && (
            <button
              type="button"
              onClick={() => openComposer()}
              className="inline-flex h-7 shrink-0 items-center justify-center rounded-md border border-accent-strong bg-accent-primary px-2.5 text-12 font-medium whitespace-nowrap text-on-color transition-colors hover:bg-accent-primary-hover"
            >
              立即填写我的分析
            </button>
          )}
        </div>

        {analyses.length === 0 ? (
          <div className="py-5 text-center text-13 text-placeholder">暂无需求分析记录</div>
        ) : (
          <div
            className={cx(
              "grid gap-3",
              analyses.length === 1 ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
            )}
          >
            {analyses.map((item) => {
              const isQuestion = item.stance === "question";
              const isMine = Boolean(currentUser && item.author_id === currentUser.id);

              return (
                <article
                  key={item.id}
                  className={cx(
                    "flex flex-col gap-2.5 rounded-lg border border-subtle border-l-[3px] px-4 py-3.5",
                    isQuestion
                      ? "border-l-[#f59e0b] bg-[#fffefb] dark:border-l-warning-primary dark:bg-warning-subtle/10"
                      : "border-l-[#10b981] bg-surface-1 dark:border-l-success-primary"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {item.author_detail && (
                        <Avatar
                          name={item.author_detail.display_name}
                          src={getFileURL(item.author_detail.avatar_url ?? "")}
                          fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(
                            item.author_detail
                          )}
                          size={18}
                          showTooltip={false}
                        />
                      )}
                      {item.role_label && (
                        <span className="text-13 font-semibold whitespace-nowrap text-primary">
                          {item.role_label}
                        </span>
                      )}
                      <span className="truncate text-13 text-tertiary">
                        {item.author_detail?.display_name ?? "项目成员"}
                      </span>
                    </div>

                    <span
                      className={cx(
                        CR_PILL_BASE_CLASS,
                        isQuestion ? CR_PILL_TONE.warn : CR_PILL_TONE.ok
                      )}
                    >
                      {isQuestion ? "存在疑问" : "理解一致"}
                    </span>
                  </div>

                  <p className="text-14 leading-[1.65] whitespace-pre-wrap text-secondary">
                    {item.content}
                  </p>

                  {item.assumptions && item.assumptions.length > 0 && (
                    <div className="flex flex-col gap-1 rounded-md bg-layer-1 px-3 py-2 text-12 text-secondary">
                      {item.assumptions.map((asmp, idx) => (
                        <div key={idx}>前提：{asmp}</div>
                      ))}
                    </div>
                  )}

                  <div className="mt-auto flex items-center justify-between gap-2 pt-0.5 text-12 text-placeholder">
                    <span className="tabular-nums">
                      {formatCustomerRequirementTime(item.updated_at)}
                    </span>

                    <div className="flex items-center gap-1">
                      {isMine && editable && (
                        <>
                          <button
                            type="button"
                            onClick={() => openComposer(item)}
                            className="rounded px-1.5 py-0.5 text-12 font-medium text-secondary transition-colors hover:bg-layer-1-hover hover:text-primary"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteAnalysis(item.id)}
                            className="rounded px-1.5 py-0.5 text-12 font-medium text-tertiary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
                          >
                            删除
                          </button>
                        </>
                      )}

                      {isQuestion &&
                        (item.linked_clarification_id ? (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenClarificationDetail(item.linked_clarification_id as string)
                            }
                            className={cx(
                              CR_PILL_BASE_CLASS,
                              CR_PILL_TONE.info,
                              "hover:underline"
                            )}
                          >
                            已转澄清 {item.linked_clarification_code || "RQ"}
                          </button>
                        ) : (
                          canCreateClarification &&
                          !isClosed && (
                            <button
                              type="button"
                              onClick={() => onConvertToClarification(item)}
                              className="rounded px-1.5 py-0.5 text-12 font-medium text-accent-primary transition-colors hover:bg-accent-subtle"
                            >
                              转为需求澄清
                            </button>
                          )
                        ))}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* 底部内联撰写框 */}
        {composerOpen && editable && (
          <div className="mt-3.5 flex flex-col gap-2.5 rounded-lg border border-accent-subtle bg-accent-subtle/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="text-13 font-semibold text-primary">撰写需求分析</div>

              <div className="inline-flex items-center gap-0.5 rounded-lg bg-layer-3 p-0.5">
                <button
                  type="button"
                  onClick={() => setStance("aligned")}
                  className={cx(
                    "h-[26px] rounded-md px-2.5 text-12 whitespace-nowrap transition-all",
                    stance === "aligned"
                      ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                      : "font-medium text-secondary hover:text-primary"
                  )}
                >
                  理解一致
                </button>
                <button
                  type="button"
                  onClick={() => setStance("question")}
                  className={cx(
                    "h-[26px] rounded-md px-2.5 text-12 whitespace-nowrap transition-all",
                    stance === "question"
                      ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                      : "font-medium text-secondary hover:text-primary"
                  )}
                >
                  存在疑问
                </button>
              </div>
            </div>

            <textarea
              ref={textareaRef}
              rows={3}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="填写对需求边界、实现前提或待澄清问题的分析..."
              className="min-h-[80px] w-full rounded-md border border-subtle bg-surface-1 px-2.5 py-2 text-13 leading-[1.6] text-primary outline-none placeholder:text-placeholder focus:border-accent-strong focus:ring-2 focus:ring-accent-subtle"
            />

            <input
              type="text"
              value={assumptionsText}
              onChange={(e) => setAssumptionsText(e.target.value)}
              placeholder="前提假设（多条用分号隔开）"
              className="h-8 w-full rounded-md border border-subtle bg-surface-1 px-2.5 text-13 text-primary outline-none placeholder:text-placeholder focus:border-accent-strong focus:ring-2 focus:ring-accent-subtle"
            />

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className={CR_CARD_SEC_BTN}
              >
                取消
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSave()}
                className="inline-flex h-7 items-center justify-center rounded-md border border-accent-strong bg-accent-primary px-3 text-12 font-medium text-on-color transition-colors hover:bg-accent-primary-hover disabled:opacity-50"
              >
                {isSaving ? "保存中..." : "保存"}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
