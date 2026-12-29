/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import type {
  DragLocationHistory,
  ElementDragPayload,
  DropTargetRecord,
} from "@atlaskit/pragmatic-drag-and-drop/dist/types/internal-types";
import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { pointerOutsideOfPreview } from "@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview";
import { setCustomNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview";

import { orderBy } from "lodash-es";
import { useParams } from "next/navigation";
import { createRoot } from "react-dom/client";
import { Star, MoreHorizontal, GripVertical } from "lucide-react";
import { Disclosure, Transition } from "@headlessui/react";
// plane imports
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import { DraftIcon, FavoriteFolderIcon, ChevronRightIcon } from "@plane/propel/icons";
import { Tooltip } from "@plane/propel/tooltip";
import type { IFavorite, InstructionType } from "@plane/types";
import { CustomMenu, DropIndicator, DragHandle } from "@plane/ui";
// helpers
import { cn } from "@plane/utils";
// hooks
import { usePlatformOS } from "@/hooks/use-platform-os";
// local imports
import { FavoriteRoot } from "./favorite-items";
import type { TargetData } from "./favorites.helpers";
import {
  FAVORITE_DRAG_TYPE,
  getCanDrop,
  getFolderHeaderInstruction,
  getInstructionFromPayload,
} from "./favorites.helpers";
import { NewFavoriteFolder } from "./new-fav-folder";

type FolderPanelProps = {
  favorite: IFavorite;
  isOpen: boolean;
  workspaceSlug: string;
  handleRemoveFromFavorites: (favorite: IFavorite) => void;
  handleDrop: (self: DropTargetRecord, source: ElementDragPayload, location: DragLocationHistory) => void;
};

function FavoriteFolderPanel(props: FolderPanelProps) {
  const { favorite, isOpen, workspaceSlug, handleRemoveFromFavorites, handleDrop } = props;
  const [isPanelDraggedOver, setIsPanelDraggedOver] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const handleDropRef = useRef(handleDrop);
  handleDropRef.current = handleDrop;

  useEffect(() => {
    const element = panelRef.current;
    if (!element) return;

    return dropTargetForElements({
      element,
      canDrop: ({ source }) => {
        const sourceData = source?.data as TargetData | undefined;
        return !!sourceData && !sourceData.isGroup && getCanDrop(source, favorite, false);
      },
      getData: () => ({
        id: favorite.id,
        parentId: null,
        isGroup: true,
        isChild: false,
        dragType: FAVORITE_DRAG_TYPE,
        customInstruction: "make-child" as InstructionType,
      }),
      onDragEnter: ({ self, location }) => {
        setIsPanelDraggedOver(location.current.dropTargets[0]?.element === self.element);
      },
      onDrag: ({ self, location }) => {
        setIsPanelDraggedOver(location.current.dropTargets[0]?.element === self.element);
      },
      onDragLeave: () => {
        setIsPanelDraggedOver(false);
      },
      onDrop: ({ self, source, location }) => {
        setIsPanelDraggedOver(false);
        handleDropRef.current(self, source, location);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favorite.id, isOpen]);

  return (
    <div
      ref={panelRef}
      className={cn("mt-1 flex flex-col gap-0.5 rounded-md px-2", {
        "ring-2 ring-inset ring-accent-strong": isPanelDraggedOver,
      })}
    >
      {orderBy(favorite.children, "sequence", "desc").map((child, index) => (
        <FavoriteRoot
          key={child.id}
          workspaceSlug={workspaceSlug}
          favorite={child}
          isLastChild={index === favorite.children.length - 1}
          parentId={favorite.id}
          handleRemoveFromFavorites={handleRemoveFromFavorites}
          handleDrop={handleDrop}
        />
      ))}
    </div>
  );
}

type Props = {
  isLastChild: boolean;
  favorite: IFavorite;
  handleRemoveFromFavorites: (favorite: IFavorite) => void;
  handleRemoveFromFavoritesFolder: (favoriteId: string) => void;
  handleDrop: (self: DropTargetRecord, source: ElementDragPayload, location: DragLocationHistory) => void;
};

export function FavoriteFolder(props: Props) {
  const { favorite, handleRemoveFromFavorites, isLastChild, handleDrop } = props;
  // store hooks
  const { isMobile } = usePlatformOS();
  const { workspaceSlug } = useParams();
  // states
  const [isMenuActive, setIsMenuActive] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [folderToRename, setFolderToRename] = useState<string | boolean | null>(null);
  const [instruction, setInstruction] = useState<InstructionType | undefined>(undefined);
  // refs
  const actionSectionRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const folderNameRef = useRef(favorite.name);
  folderNameRef.current = favorite.name;
  const isExpandedRef = useRef(false);
  const handleDropRef = useRef(handleDrop);
  handleDropRef.current = handleDrop;
  // translation
  const { t } = useTranslation();

  const isRenaming = Boolean(folderToRename);

  useEffect(() => {
    const element = headerRef.current;

    if (!element) return;
    const initialData: TargetData = {
      id: favorite.id,
      parentId: null,
      isGroup: true,
      isChild: false,
      dragType: FAVORITE_DRAG_TYPE,
    };

    return combine(
      draggable({
        element,
        getInitialData: () => initialData,
        onDragStart: () => setIsDragging(true),
        onGenerateDragPreview: ({ nativeSetDragImage }) => {
          setCustomNativeDragPreview({
            getOffset: pointerOutsideOfPreview({ x: "0px", y: "0px" }),
            render: ({ container }) => {
              const root = createRoot(container);
              root.render(
                <div className="flex gap-1 rounded-sm bg-surface-1 p-1 pr-2 text-13">
                  <div className="grid size-5 flex-shrink-0 place-items-center">
                    <FavoriteFolderIcon />
                  </div>
                  <p className="truncate text-13 font-medium text-secondary">{folderNameRef.current}</p>
                </div>
              );
              return () => root.unmount();
            },
            nativeSetDragImage,
          });
        },
        onDrop: () => {
          setIsDragging(false);
        }, // canDrag: () => isDraggable,
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => getCanDrop(source, favorite, false),
        getData: ({ input, element, source }) => {
          const sourceData = source?.data as TargetData | undefined;
          const customInstruction = getFolderHeaderInstruction({
            element,
            clientY: input.clientY,
            isLastChild,
            isExpanded: isExpandedRef.current,
            isSourceGroup: !!sourceData?.isGroup,
          });

          return {
            ...initialData,
            customInstruction,
          };
        },
        onDragEnter: ({ source, self, location }) => {
          const instruction = getInstructionFromPayload(self, source, location);
          setInstruction(instruction);
        },
        onDrag: ({ source, self, location }) => {
          const instruction = getInstructionFromPayload(self, source, location);
          setInstruction(instruction);
        },
        onDragLeave: () => {
          setInstruction(undefined);
        },
        onDrop: ({ self, source, location }) => {
          setInstruction(undefined);
          handleDropRef.current(self, source, location);
        },
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favorite.id, isLastChild, isRenaming]);

  useOutsideClickDetector(actionSectionRef, () => setIsMenuActive(false));

  return folderToRename ? (
    <NewFavoriteFolder
      setCreateNewFolder={setFolderToRename}
      actionType="rename"
      defaultName={favorite.name}
      favoriteId={favorite.id}
    />
  ) : (
    <>
      <Disclosure key={`${favorite.id}`} defaultOpen={false}>
        {({ open }) => {
          const hasChildren = !!(favorite.children && favorite.children.length > 0);
          isExpandedRef.current = open && hasChildren;

          return (
            <div
              // id={`sidebar-${projectId}-${projectListType}`}
              className={cn("relative", {
                "bg-layer-1 opacity-60": isDragging,
              })}
            >
              {/* draggable drop top indicator */}
              <DropIndicator
                classNames="pointer-events-none absolute top-0 right-0 left-0 z-10"
                isVisible={instruction === "reorder-above"}
              />
              <div
                ref={headerRef}
                className={cn(
                  "group/project-item relative flex w-full items-center rounded-md px-2 py-1.5 text-primary select-none hover:bg-layer-1-hover",
                  {
                    "bg-surface-2": isMenuActive,
                    "bg-layer-1-hover ring-2 ring-inset ring-accent-strong": instruction === "make-child",
                  }
                )}
              >
              {/* draggable indicator */}

              <div className="absolute left-0 hidden h-3 w-3 flex-shrink-0 cursor-pointer items-center justify-center rounded-xs bg-surface-2 text-secondary transition-colors group-hover:flex hover:text-primary">
                <GripVertical className="h-3 w-3" />
              </div>

              <>
                <Tooltip tooltipContent={`${favorite.name}`} position="right" className="ml-8" isMobile={isMobile}>
                  <div className="flex flex-grow truncate">
                    <Disclosure.Button
                      as="button"
                      type="button"
                      className="flex w-full flex-grow items-center gap-1.5 text-left select-none"
                    >
                      <Tooltip
                        isMobile={isMobile}
                        tooltipContent={
                          favorite.sort_order === null ? "Join the project to rearrange" : "Drag to rearrange"
                        }
                        position="top-end"
                        disabled={isDragging}
                      >
                        <DragHandle
                          className={cn(
                            "absolute top-1/2 -left-3 hidden -translate-y-1/2 rounded-sm text-placeholder group-hover/project-item:flex",
                            {
                              "cursor-not-allowed opacity-60": favorite.sort_order === null,
                              "cursor-grabbing": isDragging,
                            },
                            "bg-transparent"
                          )}
                        />
                      </Tooltip>
                      <div className="grid size-5 flex-shrink-0 place-items-center">
                        <FavoriteFolderIcon />
                      </div>
                      <p className="truncate text-13 font-medium text-secondary">{favorite.name}</p>
                    </Disclosure.Button>
                  </div>
                </Tooltip>
                <CustomMenu
                  customButton={
                    <span
                      ref={actionSectionRef}
                      className="grid place-items-center rounded-sm p-0.5 text-placeholder hover:bg-layer-1"
                    >
                      <MoreHorizontal className="size-3" />
                    </span>
                  }
                  menuButtonOnClick={() => setIsMenuActive(!isMenuActive)}
                  className={cn(
                    "pointer-events-none flex-shrink-0 opacity-0 group-hover/project-item:pointer-events-auto group-hover/project-item:opacity-100",
                    {
                      "pointer-events-auto opacity-100": isMenuActive,
                    }
                  )}
                  customButtonClassName="grid place-items-center"
                  placement="bottom-start"
                  ariaLabel={t("aria_labels.projects_sidebar.toggle_quick_actions_menu")}
                >
                  <CustomMenu.MenuItem onClick={() => handleRemoveFromFavorites(favorite)}>
                    <span className="flex items-center justify-start gap-2">
                      <Star className="fill-yellow-500 stroke-yellow-500 h-3.5 w-3.5" />
                      <span>Remove from favorites</span>
                    </span>
                  </CustomMenu.MenuItem>
                  <CustomMenu.MenuItem onClick={() => setFolderToRename(favorite.id)}>
                    <div className="flex items-center justify-start gap-2">
                      <DraftIcon className="h-3.5 w-3.5 stroke-[1.5] text-tertiary" />
                      <span>Rename Folder</span>
                    </div>
                  </CustomMenu.MenuItem>
                </CustomMenu>
                <Disclosure.Button
                  as="button"
                  type="button"
                  className={cn("hidden rounded-sm p-0.5 group-hover/project-item:inline-block hover:bg-layer-1", {
                    "inline-block": isMenuActive,
                  })}
                  aria-label={t(
                    open ? "aria_labels.projects_sidebar.close_folder" : "aria_labels.projects_sidebar.open_folder"
                  )}
                >
                  <ChevronRightIcon
                    className={cn("size-3 flex-shrink-0 text-placeholder transition-transform", {
                      "rotate-90": open,
                    })}
                  />
                </Disclosure.Button>
              </>
            </div>
              {hasChildren && (
                <Transition
                  enter="transition duration-100 ease-out"
                  enterFrom="transform scale-95 opacity-0"
                  enterTo="transform scale-100 opacity-100"
                  leave="transition duration-75 ease-out"
                  leaveFrom="transform scale-100 opacity-100"
                  leaveTo="transform scale-95 opacity-0"
                >
                  <Disclosure.Panel as="div">
                    <FavoriteFolderPanel
                      favorite={favorite}
                      isOpen={open}
                      workspaceSlug={workspaceSlug.toString()}
                      handleRemoveFromFavorites={handleRemoveFromFavorites}
                      handleDrop={handleDrop}
                    />
                  </Disclosure.Panel>
                </Transition>
              )}
              {/* draggable drop bottom indicator */}
              {isLastChild && (
                <DropIndicator
                  classNames="pointer-events-none absolute right-0 bottom-0 left-0 z-10"
                  isVisible={instruction === "reorder-below"}
                />
              )}
            </div>
          );
        }}
      </Disclosure>
    </>
  );
}
