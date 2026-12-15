/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ChevronLeft, ChevronRight, Download, Minus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { NewTabIcon, PlusIcon, CloseIcon } from "@plane/propel/icons";
// plane imports
import { cn } from "@plane/utils";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_SPEED = 0.05;
const ZOOM_STEPS = [0.5, 1, 1.5, 2, 3];

export type TImagePreviewItem = {
  src: string;
  downloadSrc?: string;
  alt?: string;
};

export type TImageFullScreenModalProps = {
  isFullScreenEnabled: boolean;
  isTouchDevice?: boolean;
  src?: string;
  downloadSrc?: string;
  images?: TImagePreviewItem[];
  initialIndex?: number;
  toggleFullScreenMode: (val: boolean) => void;
};

function ImageFullScreenModalWithoutPortal(props: TImageFullScreenModalProps) {
  const {
    isFullScreenEnabled,
    isTouchDevice = false,
    downloadSrc,
    src,
    images,
    initialIndex = 0,
    toggleFullScreenMode,
  } = props;

  const resolvedImages = useMemo<TImagePreviewItem[]>(() => {
    if (images && images.length > 0) return images;
    if (src) return [{ src, downloadSrc }];
    return [];
  }, [images, src, downloadSrc]);

  const totalImages = resolvedImages.length;
  const hasMultipleImages = totalImages > 1;

  // refs
  const dragStart = useRef({ x: 0, y: 0 });
  const dragOffset = useRef({ x: 0, y: 0 });
  const modalRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.min(Math.max(initialIndex, 0), Math.max(totalImages - 1, 0))
  );
  const [magnification, setMagnification] = useState<number>(1);
  const [isDragging, setIsDragging] = useState(false);

  const safeIndex = Math.min(Math.max(currentIndex, 0), Math.max(totalImages - 1, 0));
  const currentImage = resolvedImages[safeIndex];
  const canGoPrev = safeIndex > 0;
  const canGoNext = safeIndex < totalImages - 1;

  const resetTransform = useCallback(() => {
    setMagnification(1);
    setIsDragging(false);
    dragOffset.current = { x: 0, y: 0 };
    if (imgRef.current) {
      imgRef.current.style.left = "0px";
      imgRef.current.style.top = "0px";
    }
  }, []);

  useEffect(() => {
    modalRef.current?.focus({ preventScroll: true });
  }, []);

  const handleClose = useCallback(() => {
    if (isDragging) return;
    toggleFullScreenMode(false);
    resetTransform();
  }, [isDragging, toggleFullScreenMode, resetTransform]);

  const handlePrev = useCallback(() => {
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : prev));
    resetTransform();
  }, [resetTransform]);

  const handleNext = useCallback(() => {
    setCurrentIndex((prev) => (prev < totalImages - 1 ? prev + 1 : prev));
    resetTransform();
  }, [totalImages, resetTransform]);

  const handleMagnification = useCallback((direction: "increase" | "decrease") => {
    setMagnification((prev) => {
      let targetZoom: number;
      if (direction === "increase") {
        targetZoom = ZOOM_STEPS.find((step) => step > prev) ?? MAX_ZOOM;
      } else {
        targetZoom = [...ZOOM_STEPS].reverse().find((step) => step < prev) ?? MIN_ZOOM;
      }

      if (targetZoom <= 1 && imgRef.current) {
        imgRef.current.style.left = "0px";
        imgRef.current.style.top = "0px";
        dragOffset.current = { x: 0, y: 0 };
      }

      return targetZoom;
    });
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "+" || e.key === "=" || e.key === "-") {
        e.preventDefault();
        e.stopPropagation();

        if (e.key === "Escape") handleClose();
        if (e.key === "+" || e.key === "=") handleMagnification("increase");
        if (e.key === "-") handleMagnification("decrease");
        return;
      }

      if (hasMultipleImages && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        e.stopPropagation();

        if (e.key === "ArrowLeft") handlePrev();
        if (e.key === "ArrowRight") handleNext();
      }
    },
    [handleClose, handleMagnification, hasMultipleImages, handlePrev, handleNext]
  );

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!imgRef.current) return;

    const imgWidth = imgRef.current.offsetWidth * magnification;
    const imgHeight = imgRef.current.offsetHeight * magnification;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    if (imgWidth > viewportWidth || imgHeight > viewportHeight) {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(true);
      dragStart.current = { x: e.clientX, y: e.clientY };
      dragOffset.current = {
        x: parseFloat(imgRef.current.style.left || "0") || 0,
        y: parseFloat(imgRef.current.style.top || "0") || 0,
      };
    }
  };

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!isDragging || !imgRef.current) return;

      const dx = e.clientX - dragStart.current.x;
      const dy = e.clientY - dragStart.current.y;

      imgRef.current.style.left = `${dragOffset.current.x + dx}px`;
      imgRef.current.style.top = `${dragOffset.current.y + dy}px`;
    },
    [isDragging]
  );

  const handleMouseUp = useCallback(() => {
    if (!isDragging) return;
    setIsDragging(false);
  }, [isDragging]);

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      if (!imgRef.current || !isFullScreenEnabled) return;

      e.preventDefault();

      // Handle pinch-to-zoom
      if (e.ctrlKey || e.metaKey) {
        const delta = e.deltaY;
        setMagnification((prev) => {
          const newZoom = prev * (1 - delta * ZOOM_SPEED);
          const clampedZoom = Math.min(Math.max(newZoom, MIN_ZOOM), MAX_ZOOM);

          if (clampedZoom <= 1 && imgRef.current) {
            imgRef.current.style.left = "0px";
            imgRef.current.style.top = "0px";
            dragOffset.current = { x: 0, y: 0 };
          }

          return clampedZoom;
        });
      }
    },
    [isFullScreenEnabled]
  );

  // Event listeners
  useEffect(() => {
    if (!isFullScreenEnabled) return;

    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("wheel", handleWheel, { passive: false });

    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("wheel", handleWheel);
    };
  }, [isFullScreenEnabled, handleKeyDown, handleMouseMove, handleMouseUp, handleWheel]);

  if (!isFullScreenEnabled || !currentImage) return null;

  const canOpenInNewTab = !isTouchDevice && !!currentImage.src && !currentImage.src.startsWith("data:");
  const canDownload = !isTouchDevice && !!currentImage.downloadSrc;

  return (
    <div
      data-prevent-outside-click
      onDoubleClick={(e) => e.stopPropagation()}
      className={cn(
        "editor-image-full-screen-modal pointer-events-auto fixed inset-0 z-[1400] size-full bg-black/90 opacity-100 transition-opacity",
        {
          "cursor-default": !isDragging,
          "cursor-grabbing": isDragging,
        }
      )}
      role="dialog"
      aria-modal="true"
      aria-label="全屏图片查看器"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        onMouseDown={(e) => {
          if (e.target === modalRef.current) handleClose();
        }}
        className="relative grid size-full place-items-center overflow-hidden outline-none"
      >
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            handleClose();
          }}
          className="fixed top-6 right-6 z-20 grid size-9 cursor-pointer place-items-center rounded-full bg-black/50 text-white/75 transition-colors hover:bg-black/80 hover:text-white sm:top-8 sm:right-8"
          aria-label="关闭图片查看器"
          title="关闭 (Esc)"
        >
          <CloseIcon className="size-6" />
        </button>

        {hasMultipleImages && (
          <>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handlePrev();
              }}
              disabled={!canGoPrev}
              className="fixed top-1/2 left-4 z-20 grid size-10 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-white/15 bg-black/60 text-white/85 transition-colors hover:bg-black/85 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-black/60 disabled:hover:text-white/85 sm:left-6 sm:size-11"
              aria-label="上一张"
              title="上一张 (←)"
            >
              <ChevronLeft className="size-6" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleNext();
              }}
              disabled={!canGoNext}
              className="fixed top-1/2 right-4 z-20 grid size-10 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-white/15 bg-black/60 text-white/85 transition-colors hover:bg-black/85 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-black/60 disabled:hover:text-white/85 sm:right-6 sm:size-11"
              aria-label="下一张"
              title="下一张 (→)"
            >
              <ChevronRight className="size-6" />
            </button>
          </>
        )}

        <img
          key={`${safeIndex}-${currentImage.src}`}
          ref={imgRef}
          src={currentImage.src}
          alt={currentImage.alt ?? ""}
          draggable={false}
          className={cn("read-only-image select-none rounded-lg object-contain", {
            "cursor-grab": magnification > 1 && !isDragging,
            "cursor-grabbing": isDragging,
          })}
          style={{
            maxWidth: hasMultipleImages ? (isTouchDevice ? "calc(100vw - 112px)" : "calc(100vw - 160px)") : "90vw",
            maxHeight: "78vh",
            width: "auto",
            height: "auto",
            position: "relative",
            transform: `scale(${magnification})`,
            transformOrigin: "center",
            transition: isDragging ? "none" : "transform 0.2s ease",
          }}
          onMouseDown={handleMouseDown}
        />

        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed bottom-8 left-1/2 z-20 flex -translate-x-1/2 items-center justify-center gap-1 divide-x divide-subtle-1 rounded-md border border-subtle-1 bg-black/90 px-1 py-1.5 sm:bottom-10"
        >
          {hasMultipleImages && (
            <span className="px-2.5 text-13 tabular-nums text-white/90 select-none">
              {safeIndex + 1} / {totalImages}
            </span>
          )}
          <div className="flex items-center px-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isTouchDevice) {
                  e.preventDefault();
                }
                handleMagnification("decrease");
              }}
              className="grid size-6 cursor-pointer place-items-center text-white/60 transition-colors duration-200 hover:text-white disabled:cursor-not-allowed disabled:text-white/30"
              disabled={magnification <= MIN_ZOOM}
              aria-label="缩小"
              title="缩小"
            >
              <Minus className="size-4" />
            </button>
            <span className="w-12 text-center text-13 tabular-nums text-white select-none">
              {Math.round(100 * magnification)}%
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isTouchDevice) {
                  e.preventDefault();
                }
                handleMagnification("increase");
              }}
              className="grid size-6 cursor-pointer place-items-center text-white/60 transition-colors duration-200 hover:text-white disabled:cursor-not-allowed disabled:text-white/30"
              disabled={magnification >= MAX_ZOOM}
              aria-label="放大"
              title="放大"
            >
              <PlusIcon className="size-4" />
            </button>
          </div>
          {canDownload && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (currentImage.downloadSrc) {
                  window.open(currentImage.downloadSrc, "_blank");
                }
              }}
              className="grid size-8 flex-shrink-0 cursor-pointer place-items-center text-white/60 transition-colors duration-200 hover:text-white"
              aria-label="下载图片"
              title="下载图片"
            >
              <Download className="size-4" />
            </button>
          )}
          {canOpenInNewTab && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                window.open(currentImage.src, "_blank");
              }}
              className="grid size-8 flex-shrink-0 cursor-pointer place-items-center text-white/60 transition-colors duration-200 hover:text-white"
              aria-label="在新标签页打开图片"
              title="在新标签页打开图片"
            >
              <NewTabIcon className="size-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ImageFullScreenModal(props: TImageFullScreenModalProps) {
  if (!props.isFullScreenEnabled) return null;
  if (typeof document === "undefined") return null;

  const modal = <ImageFullScreenModalWithoutPortal {...props} />;
  const portal = document.querySelector("#editor-portal");
  if (portal) {
    return ReactDOM.createPortal(modal, portal);
  }
  if (document.body) {
    return ReactDOM.createPortal(modal, document.body);
  }
  return modal;
}
