/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import type {
  DragLocationHistory,
  DropTargetRecord,
  ElementDragPayload,
} from "@atlaskit/pragmatic-drag-and-drop/dist/types/internal-types";
import { dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { orderBy } from "lodash-es";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { FolderPlus, Star } from "lucide-react";
import { Disclosure, Transition } from "@headlessui/react";
import { IS_FAVORITE_MENU_OPEN } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { ChevronRightIcon } from "@plane/propel/icons";
// ui
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type { IFavorite } from "@plane/types";
// helpers
import { cn } from "@plane/utils";
// hooks
import { useFavorite } from "@/hooks/store/use-favorite";
import useLocalStorage from "@/hooks/use-local-storage";
// plane web components
import { FavoriteFolder } from "./favorite-folder";
import { FavoriteRoot } from "./favorite-items";
import type { TargetData } from "./favorites.helpers";
import { FAVORITE_DRAG_TYPE, getInstructionFromPayload } from "./favorites.helpers";
import { NewFavoriteFolder } from "./new-fav-folder";
import { IconButton } from "@plane/propel/icon-button";

export const SidebarFavoritesMenu = observer(function SidebarFavoritesMenu() {
  // states
  const [createNewFolder, setCreateNewFolder] = useState<boolean | string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  // navigation
  const { workspaceSlug } = useParams();
  // store hooks
  const { groupedFavorites, deleteFavorite, removeFromFavoriteFolder, reOrderFavorite, moveFavoriteToFolder } =
    useFavorite();
  // translation
  const { t } = useTranslation();
  // local storage
  const { setValue: toggleFavoriteMenu, storedValue } = useLocalStorage<boolean>(IS_FAVORITE_MENU_OPEN, false);
  // derived values
  const isFavoriteMenuOpen = !!storedValue;
  // refs
  const containerRef = useRef<HTMLDivElement>(null);
  const elementRef = useRef<HTMLDivElement>(null);

  const handleMoveToFolder = useCallback(
    (sourceId: string, destinationId: string) =>
      moveFavoriteToFolder(workspaceSlug.toString(), sourceId, {
        parent: destinationId,
      })
        .then(() => true)
        .catch(() => {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("error"),
            message: t("failed_to_move_favorite"),
          });
          return false;
        }),
    [workspaceSlug, moveFavoriteToFolder, t]
  );

  const handleRemoveFromFavoritesFolder = useCallback(
    (favoriteId: string) =>
      removeFromFavoriteFolder(workspaceSlug.toString(), favoriteId)
        .then(() => true)
        .catch(() => {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("error"),
            message: t("failed_to_move_favorite"),
          });
          return false;
        }),
    [workspaceSlug, removeFromFavoriteFolder, t]
  );

  const handleReorder = useCallback(
    (favoriteId: string, droppedFavId: string, edge: string | undefined) => {
      reOrderFavorite(workspaceSlug.toString(), favoriteId, droppedFavId, edge).catch(() => {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t("failed_to_reorder_favorite"),
        });
      });
    },
    [workspaceSlug, reOrderFavorite, t]
  );

  const handleDrop = useCallback(
    (self: DropTargetRecord, source: ElementDragPayload, location: DragLocationHistory) => {
      const dropTargets = location?.current?.dropTargets ?? [];
      if (dropTargets.length === 0) return;

      // 嵌套 dropTarget（如子项位于展开面板内）时，仅由最内层目标处理一次，避免重复发请求
      if (dropTargets[0]?.element !== self.element) return;

      const dropTargetData = self.data as TargetData | undefined;
      const sourceData = source.data as TargetData | undefined;
      if (!dropTargetData || !sourceData?.id || sourceData.dragType !== FAVORITE_DRAG_TYPE) return;

      const instruction = getInstructionFromPayload(self, source, location);
      if (!instruction) return;

      const targetParentId =
        instruction === "make-child" && dropTargetData.isGroup ? dropTargetData.id : (dropTargetData.parentId ?? null);
      const sourceParentId = sourceData.parentId ?? null;
      const droppedFavId = instruction !== "make-child" ? dropTargetData.id : undefined;

      const runReorder = () => {
        if (droppedFavId && instruction !== "make-child") {
          handleReorder(sourceData.id, droppedFavId, instruction);
        }
      };

      // 目录归属变更与排序同时发生时串行更新，避免并发 PATCH 在后端互相覆盖 parent/sequence
      if (!sourceData.isGroup && targetParentId !== sourceParentId) {
        const movePromise = targetParentId
          ? handleMoveToFolder(sourceData.id, targetParentId)
          : handleRemoveFromFavoritesFolder(sourceData.id);
        movePromise.then((moved) => {
          if (moved) runReorder();
        });
        return;
      }

      runReorder();
    },
    [handleMoveToFolder, handleRemoveFromFavoritesFolder, handleReorder]
  );

  const handleRemoveFromFavorites = (favorite: IFavorite) => {
    deleteFavorite(workspaceSlug.toString(), favorite.id)
      .then(() => {
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: t("success"),
          message: t("favorite_removed_successfully"),
        });
        return;
      })
      .catch(() => {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t("something_went_wrong"),
        });
      });
  };

  useEffect(() => {
    const element = elementRef.current;

    if (!element) return;

    return combine(
      dropTargetForElements({
        element,
        canDrop: ({ source }) => {
          const sourceData = source?.data as TargetData | undefined;
          return sourceData?.dragType === FAVORITE_DRAG_TYPE && !sourceData.isGroup && !!sourceData.isChild;
        },
        onDragEnter: () => {
          setIsDragging(true);
        },
        onDragLeave: () => {
          setIsDragging(false);
        },
        onDrop: ({ source }) => {
          setIsDragging(false);
          const sourceData = source?.data as TargetData | undefined;
          if (!sourceData?.id || !sourceData.isChild) return;
          handleRemoveFromFavoritesFolder(sourceData.id);
        },
      })
    );
  }, [handleRemoveFromFavoritesFolder]);

  return (
    <>
      <Disclosure as="div" defaultOpen ref={containerRef}>
        <div
          ref={elementRef}
          className={cn(
            "group/favorites-button flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-primary hover:bg-layer-transparent-hover"
          )}
        >
          <Disclosure.Button
            as="button"
            type="button"
            className={cn(
              "flex w-full items-center gap-1.5 text-left text-13 leading-5 font-medium whitespace-nowrap text-primary",
              {
                "bg-layer-1 opacity-60": isDragging,
              }
            )}
            onClick={() => toggleFavoriteMenu(!isFavoriteMenuOpen)}
            aria-label={t(
              isFavoriteMenuOpen
                ? "aria_labels.projects_sidebar.close_favorites_menu"
                : "aria_labels.projects_sidebar.open_favorites_menu"
            )}
          >
            <Star className="size-4 flex-shrink-0" />
            <span className="text-13 leading-5 font-medium text-primary">{t("favorites")}</span>
          </Disclosure.Button>
          <div className="flex items-center">
            <Tooltip tooltipHeading={t("create_folder")} tooltipContent="">
              <IconButton
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCreateNewFolder(true);
                  if (!isFavoriteMenuOpen) toggleFavoriteMenu(!isFavoriteMenuOpen);
                }}
                aria-label={t("aria_labels.projects_sidebar.create_favorites_folder")}
                icon={FolderPlus}
              />
            </Tooltip>
            <Disclosure.Button
              as="button"
              type="button"
              className="grid flex-shrink-0 place-items-center rounded-sm p-0.5 hover:bg-layer-transparent-hover"
              onClick={() => toggleFavoriteMenu(!isFavoriteMenuOpen)}
              aria-label={t(
                isFavoriteMenuOpen
                  ? "aria_labels.projects_sidebar.close_favorites_menu"
                  : "aria_labels.projects_sidebar.open_favorites_menu"
              )}
            >
              <ChevronRightIcon
                className={cn("size-3 flex-shrink-0 transition-all", {
                  "rotate-90": isFavoriteMenuOpen,
                })}
              />
            </Disclosure.Button>
          </div>
        </div>
        <Transition
          show={isFavoriteMenuOpen}
          enter="transition duration-100 ease-out"
          enterFrom="transform scale-95 opacity-0"
          enterTo="transform scale-100 opacity-100"
          leave="transition duration-75 ease-out"
          leaveFrom="transform scale-100 opacity-100"
          leaveTo="transform scale-95 opacity-0"
        >
          {isFavoriteMenuOpen && (
            <Disclosure.Panel as="div" className="mt-0.5 flex flex-col gap-0.5" static>
              {createNewFolder && <NewFavoriteFolder setCreateNewFolder={setCreateNewFolder} actionType="create" />}
              {Object.keys(groupedFavorites).length === 0 ? (
                <>
                  <span className="px-8 py-1.5 text-11 font-medium text-placeholder">{t("no_favorites_yet")}</span>
                </>
              ) : (
                orderBy(Object.values(groupedFavorites), "sequence", "desc")
                  .filter((fav) => !fav.parent)
                  .map((fav, index, { length }) => (
                    <Fragment key={fav.id}>
                      {fav?.is_folder ? (
                        <FavoriteFolder
                          favorite={fav}
                          isLastChild={index === length - 1}
                          handleRemoveFromFavorites={handleRemoveFromFavorites}
                          handleRemoveFromFavoritesFolder={handleRemoveFromFavoritesFolder}
                          handleDrop={handleDrop}
                        />
                      ) : (
                        <FavoriteRoot
                          workspaceSlug={workspaceSlug.toString()}
                          favorite={fav}
                          isLastChild={index === length - 1}
                          parentId={undefined}
                          handleRemoveFromFavorites={handleRemoveFromFavorites}
                          handleDrop={handleDrop}
                        />
                      )}
                    </Fragment>
                  ))
              )}
            </Disclosure.Panel>
          )}
        </Transition>
      </Disclosure>
    </>
  );
});
