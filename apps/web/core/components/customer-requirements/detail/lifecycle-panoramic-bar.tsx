import { useMemo } from "react";
import { Ban, Check, Copy, Minus, SkipForward, X } from "lucide-react";
import type { TCustomerRequirementLifecycleStage, TRequirement } from "@plane/types";
import {
  CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES,
  type TCustomerRequirementLifecycleStep,
} from "@/types/customer-requirement";
import {
  CR_PILL_BASE_CLASS,
  CR_PILL_TONE,
  cx,
  getCloseReasonVisual,
  getLifecycleStageMeta,
  type TCloseReasonVisual,
} from "../constants";
import { DetailSelect, type TDetailSelectOption } from "./detail-select";

type TProps = {
  requirement: TRequirement;
  steps: TCustomerRequirementLifecycleStep[];
  canEdit: boolean;
  onOverrideStage?: (stage: TCustomerRequirementLifecycleStage | null) => void;
};

function CloseStepIcon({ kind }: { kind: TCloseReasonVisual["icon"] }) {
  if (kind === "check") return <Check className="size-3" strokeWidth={2.5} />;
  if (kind === "copy") return <Copy className="size-3" strokeWidth={2.2} />;
  if (kind === "minus") return <Minus className="size-3" strokeWidth={2.5} />;
  if (kind === "x") return <X className="size-3" strokeWidth={2.5} />;
  return <Ban className="size-3" strokeWidth={2.2} />;
}

/**
 * 顶部一体式 6 步全生命周期轨道条（去 6 张独立厚框卡片与冗长说明，省出首屏高度）。
 */
export function LifecyclePanoramicBar({
  requirement,
  steps,
  canEdit,
  onOverrideStage,
}: TProps) {
  const stageMeta = getLifecycleStageMeta(requirement.lifecycle_stage);
  const isClosed = requirement.status === "closed";
  const closeVisual = isClosed
    ? getCloseReasonVisual(requirement.close_reason_detail?.label)
    : null;

  const overrideOptions = useMemo<TDetailSelectOption[]>(
    () => [
      { value: "", label: "自动推导阶段" },
      ...CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES.filter((s) => s.key !== "closed").map((s) => ({
        value: s.key,
        label: `手动：${s.num} ${s.name}`,
      })),
    ],
    []
  );

  const scrollToAnchor = (stageKey: TCustomerRequirementLifecycleStage) => {
    const meta = CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES.find((s) => s.key === stageKey);
    if (!meta) return;
    const el = document.getElementById(meta.anchorId);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section className="rounded-[10px] border border-subtle bg-surface-1 px-[18px] pt-3 pb-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <h3 className="text-14 font-semibold text-primary">全生命周期进度</h3>
          <span
            className={cx(
              CR_PILL_BASE_CLASS,
              isClosed && closeVisual ? closeVisual.pillClass : CR_PILL_TONE.slate
            )}
          >
            {isClosed && closeVisual
              ? `${closeVisual.badgePrefix} · ${closeVisual.label}`
              : `当前：${stageMeta.name}`}
          </span>
        </div>

        {canEdit && !isClosed && onOverrideStage && (
          <DetailSelect
            value={requirement.lifecycle_stage_override ?? ""}
            options={overrideOptions}
            onChange={(val) =>
              onOverrideStage(val ? (val as TCustomerRequirementLifecycleStage) : null)
            }
            variant="compact"
            placement="bottom-end"
            ariaLabel="生命周期阶段覆写"
          />
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        {steps.map((step, index) => {
          const isClosedStep = step.key === "closed" && isClosed && Boolean(closeVisual);
          const isDone = step.state === "done";
          const isActive = step.state === "active";
          const isRejected = step.state === "rejected";
          const isSkipped = step.state === "skipped";
          const isLast = index === steps.length - 1;

          const circleClass =
            isClosedStep && closeVisual
              ? closeVisual.circleClass
              : isDone
                ? "border-transparent bg-[#10b981] text-white"
                : isRejected
                  ? "border-transparent bg-danger-primary text-on-color"
                  : isActive
                    ? "border-transparent bg-accent-primary text-on-color shadow-[0_0_0_3px_rgba(0,98,168,0.16)]"
                    : isSkipped
                      ? "border-warning-subtle bg-warning-subtle text-warning-primary"
                      : "border-subtle bg-layer-3 text-tertiary";

          const lineClass = isDone
            ? "bg-[#a7f3d0] dark:bg-success-subtle"
            : isSkipped
              ? "bg-[repeating-linear-gradient(90deg,#fcd34d_0_4px,transparent_4px_8px)]"
              : isActive
                ? "bg-strong"
                : "bg-subtle";

          const subText =
            step.summary ||
            [step.owner_name, step.time_label].filter(Boolean).join(" · ") ||
            "—";

          return (
            <button
              key={step.key}
              type="button"
              onClick={() => scrollToAnchor(step.key)}
              title={`${step.name}${step.summary ? ` · ${step.summary}` : ""}`}
              className={cx(
                "flex min-w-0 flex-col items-start rounded-lg px-2.5 py-2 text-left transition-colors",
                isActive ? "bg-accent-subtle" : "hover:bg-layer-1-hover"
              )}
            >
              <div className="mb-1.5 flex w-full items-center">
                <span
                  className={cx(
                    "inline-flex size-[22px] shrink-0 items-center justify-center rounded-full border text-12 font-semibold",
                    circleClass
                  )}
                >
                  {isClosedStep && closeVisual ? (
                    <CloseStepIcon kind={closeVisual.icon} />
                  ) : isDone ? (
                    <Check className="size-3" strokeWidth={2.5} />
                  ) : isRejected ? (
                    <X className="size-3" strokeWidth={2.5} />
                  ) : isSkipped ? (
                    <SkipForward className="size-3" strokeWidth={2.2} />
                  ) : (
                    step.num
                  )}
                </span>
                {!isLast && (
                  <span
                    aria-hidden
                    className={cx("mx-1.5 h-[2px] flex-1 rounded-full", lineClass)}
                  />
                )}
              </div>

              <div
                className={cx(
                  "w-full truncate text-13",
                  isActive
                    ? "font-semibold text-accent-primary"
                    : isDone || isClosedStep
                      ? "font-semibold text-primary"
                      : isRejected
                        ? "font-semibold text-danger-primary"
                        : "font-medium text-secondary"
                )}
              >
                {step.name}
              </div>

              <div
                className={cx(
                  "mt-0.5 w-full truncate text-12",
                  isSkipped
                    ? "text-warning-primary"
                    : isRejected
                      ? "text-danger-primary"
                      : "text-tertiary"
                )}
              >
                {isSkipped ? "已跳过" : subText}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
