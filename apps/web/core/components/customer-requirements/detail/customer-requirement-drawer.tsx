import { Fragment, useState } from "react";
import { createPortal } from "react-dom";
import { Transition } from "@headlessui/react";
import { cn } from "@plane/utils";
import type { TRiskPeekMode } from "@/components/risks/detail/risk-peek-mode";
import { RISK_PEEK_PANEL_CLASS } from "@/components/risks/detail/risk-peek-mode";
import type { TCustomerRequirementDetailRootProps } from "./customer-requirement-detail-root";
import { CustomerRequirementDetailRoot } from "./customer-requirement-detail-root";

/**
 * 客户需求详情抽屉：遮罩 + 面板的外壳，内容是 `CustomerRequirementDetailRoot`（独立详情页也用它）。
 * 三种摆法（侧边 / 居中 / 全屏）与风险抽屉同一套，模式记在组件里，换一条需求不会跳回侧边。
 */
export const CustomerRequirementDrawer = (
  props: Omit<TCustomerRequirementDetailRootProps, "variant" | "peekMode" | "onPeekModeChange" | "onClose"> & {
    onClose: () => void;
  }
) => {
  const { requirementId, onClose } = props;
  const [peekMode, setPeekMode] = useState<TRiskPeekMode>("side-peek");
  const isOpen = Boolean(requirementId);

  const portalContainer = typeof document !== "undefined" ? document.getElementById("full-screen-portal") : null;
  if (!portalContainer) return null;

  return createPortal(
    <Transition show={isOpen} as={Fragment}>
      <div className="absolute inset-0 z-[25]">
        <Transition.Child
          as={Fragment}
          enter="transition-opacity duration-200"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="transition-opacity duration-150"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="absolute inset-0 bg-black/25" onClick={onClose} />
        </Transition.Child>

        {/* 侧边模式从右滑入；居中 / 全屏没有「边」可滑，改淡入 */}
        <Transition.Child
          as={Fragment}
          enter={peekMode === "side-peek" ? "transition-transform duration-200 ease-out" : "transition-opacity duration-200"}
          enterFrom={peekMode === "side-peek" ? "translate-x-full" : "opacity-0"}
          enterTo={peekMode === "side-peek" ? "translate-x-0" : "opacity-100"}
          leave={peekMode === "side-peek" ? "transition-transform duration-150 ease-in" : "transition-opacity duration-150"}
          leaveFrom={peekMode === "side-peek" ? "translate-x-0" : "opacity-100"}
          leaveTo={peekMode === "side-peek" ? "translate-x-full" : "opacity-0"}
        >
          <div
            className={cn(
              "absolute flex flex-col overflow-hidden border-subtle bg-surface-1 shadow-overlay-200 transition-all duration-300",
              RISK_PEEK_PANEL_CLASS[peekMode]
            )}
          >
            <CustomerRequirementDetailRoot
              {...props}
              variant="drawer"
              peekMode={peekMode}
              onPeekModeChange={setPeekMode}
              onClose={onClose}
            />
          </div>
        </Transition.Child>
      </div>
    </Transition>,
    portalContainer
  );
};
