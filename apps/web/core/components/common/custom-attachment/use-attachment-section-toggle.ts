import { useCallback, useEffect, useRef, useState } from "react";
import type { TUniversalAttachmentPanelHandle } from "./universal-attachment-panel";

type TUseAttachmentSectionToggleParams = {
  /** 当前实体 ID（工作项 / 需求 / 风险 / 需求澄清等），切换时自动重置手动展开态 */
  entityId: string;
  /** 已有附件数量 */
  attachmentsCount: number;
  /** 是否存在进行中或失败的上传任务 */
  hasUploads?: boolean;
  /** 只读或禁用态 */
  disabled?: boolean;
  /** 外层折叠区当前是否处于展开状态 */
  isCollapsibleOpen: boolean;
  /** 控制外层折叠区展开/收起 */
  setCollapsibleOpen: (open: boolean) => void;
};

/**
 * 详情页附件区按需展开状态机：
 * - 0 附件且无上传任务时默认隐藏，不占正文空间；
 * - 点击顶部快捷「附件」按钮：
 *   - 0 附件未展开 → 展开附件区并滚入视野；再次点击（仍为 0 附件且开着）则收起隐藏；
 *   - 已有附件或上传中 → 若折叠着则先展开，已展开则直接唤起系统文件选择框；
 * - 删掉最后一个附件时在当前停留期间保持展开（方便重传），切换实体 ID 后自动恢复隐藏。
 */
export const useAttachmentSectionToggle = ({
  entityId,
  attachmentsCount,
  hasUploads = false,
  disabled = false,
  isCollapsibleOpen,
  setCollapsibleOpen,
}: TUseAttachmentSectionToggleParams) => {
  const [expandedEntityId, setExpandedEntityId] = useState<string | null>(null);
  const [prevTracker, setPrevTracker] = useState({ entityId, count: attachmentsCount });
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<TUniversalAttachmentPanelHandle | null>(null);
  const pendingScrollRef = useRef(false);

  if (prevTracker.entityId !== entityId || prevTracker.count !== attachmentsCount) {
    const justClearedLast =
      prevTracker.entityId === entityId && prevTracker.count > 0 && attachmentsCount === 0 && !disabled;
    setPrevTracker({ entityId, count: attachmentsCount });
    if (justClearedLast) {
      setExpandedEntityId(entityId);
    } else if (prevTracker.entityId !== entityId) {
      setExpandedEntityId(null);
    }
  }

  const isManuallyExpanded = !disabled && expandedEntityId === entityId;
  const shouldShowSection = attachmentsCount > 0 || hasUploads || isManuallyExpanded;

  const scrollToSection = useCallback(() => {
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);

  useEffect(() => {
    if (!pendingScrollRef.current || !shouldShowSection || !isCollapsibleOpen) return;
    pendingScrollRef.current = false;
    const raf = window.requestAnimationFrame(() => {
      scrollToSection();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isCollapsibleOpen, scrollToSection, shouldShowSection]);

  const handleActionClick = useCallback(() => {
    if (disabled) return;
    if (attachmentsCount === 0 && !hasUploads) {
      if (!isManuallyExpanded) {
        setExpandedEntityId(entityId);
        if (!isCollapsibleOpen) setCollapsibleOpen(true);
        pendingScrollRef.current = true;
      } else if (!isCollapsibleOpen) {
        setCollapsibleOpen(true);
        pendingScrollRef.current = true;
      } else {
        setExpandedEntityId(null);
      }
      return;
    }

    if (!isCollapsibleOpen) {
      setCollapsibleOpen(true);
      pendingScrollRef.current = true;
      return;
    }

    scrollToSection();
    panelRef.current?.openFilePicker();
  }, [
    attachmentsCount,
    disabled,
    entityId,
    hasUploads,
    isCollapsibleOpen,
    isManuallyExpanded,
    scrollToSection,
    setCollapsibleOpen,
  ]);

  return {
    shouldShowSection,
    isManuallyExpanded,
    sectionRef,
    panelRef,
    handleActionClick,
  };
};
