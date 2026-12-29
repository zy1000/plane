/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { extractInstruction } from "@atlaskit/pragmatic-drag-and-drop-hitbox/tree-item";
import type { IFavorite, InstructionType, IPragmaticPayloadLocation, TDropTarget } from "@plane/types";

export const FAVORITE_DRAG_TYPE = "FAVORITE";

const FOLDER_EDGE_THRESHOLD_PX = 5;

export type TargetData = {
  id: string;
  parentId: string | null;
  isGroup: boolean;
  isChild: boolean;
  dragType?: string;
  customInstruction?: InstructionType;
};

/**
 * 基于文件夹标题行（固定单行高度）计算落点指令：
 * - 拖拽普通收藏项时，中间绝大部分区域均为 make-child（拖入目录），仅最边缘数像素触发上下排序；
 * - 拖拽文件夹时，文件夹不允许嵌套，仅触发上下排序。
 */
export const getFolderHeaderInstruction = ({
  element,
  clientY,
  isLastChild,
  isExpanded,
  isSourceGroup,
}: {
  element: Element;
  clientY: number;
  isLastChild: boolean;
  isExpanded: boolean;
  isSourceGroup: boolean;
}): InstructionType => {
  const rect = element.getBoundingClientRect();
  const canReorderBelow = isLastChild && !isExpanded;

  if (isSourceGroup) {
    if (canReorderBelow && clientY >= rect.top + rect.height / 2) {
      return "reorder-below";
    }
    return "reorder-above";
  }

  const edge = Math.min(FOLDER_EDGE_THRESHOLD_PX, rect.height * 0.18);
  if (clientY <= rect.top + edge) {
    return "reorder-above";
  }
  if (canReorderBelow && clientY >= rect.bottom - edge) {
    return "reorder-below";
  }
  return "make-child";
};

/**
 * extracts the Payload and translates the instruction for the current dropTarget based on drag and drop payload
 * @param dropTarget dropTarget for which the instruction is required
 * @param source the dragging favorite data that is being dragged on the dropTarget
 * @param location location includes the data of all the dropTargets the source is being dragged on
 * @returns Instruction for dropTarget
 */
export const getInstructionFromPayload = (
  dropTarget: TDropTarget,
  source: TDropTarget,
  location: IPragmaticPayloadLocation
): InstructionType | undefined => {
  const dropTargetData = dropTarget?.data as TargetData;
  const sourceData = source?.data as TargetData;
  const allDropTargets = location?.current?.dropTargets;

  if (!dropTargetData || !sourceData) return undefined;

  if (dropTargetData.customInstruction) {
    if (dropTargetData.customInstruction === "make-child" && sourceData.isGroup) {
      return "reorder-above";
    }
    return dropTargetData.customInstruction;
  }

  // if all the dropTargets are greater than 1 meaning the source is being dragged on a group and its child at the same time
  // and also if the dropTarget in question is also a group then, it should be a child of the current Droptarget
  if (allDropTargets?.length > 1 && dropTargetData?.isGroup) return "make-child";

  let instruction = extractInstruction(dropTargetData)?.type;

  // If the instruction is blocked then set an instruction based on if dropTarget is a folder or not
  if (instruction === "instruction-blocked") {
    instruction = dropTargetData.isGroup ? "make-child" : "reorder-above";
  }

  // 非文件夹不能作为父级接收子项；文件夹也不能放进其他文件夹
  if (instruction === "make-child" && (!dropTargetData.isGroup || sourceData.isGroup)) {
    instruction = "reorder-above";
  }

  return instruction;
};

/**
 * This provides a boolean to indicate if the favorite can be dropped onto the droptarget
 * @param source
 * @param favorite
 * @param isCurrentChild if the dropTarget is a child
 * @returns
 */
export const getCanDrop = (source: TDropTarget, favorite: IFavorite | undefined, isCurrentChild: boolean) => {
  const sourceData = source?.data as TargetData | undefined;

  if (!sourceData || sourceData.dragType !== FAVORITE_DRAG_TYPE) return false;

  // a favorite cannot be dropped on to itself
  if (sourceData.id === favorite?.id) return false;

  // if current dropTarget is a child and the favorite being dropped is a group then don't enable drop
  if (isCurrentChild && sourceData.isGroup) return false;

  return true;
};
