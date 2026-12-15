/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
// constants
import { CORE_EXTENSIONS } from "@/constants/extension";
// plugins
import { AIHandlePlugin } from "@/plugins/ai-handle";
import { DragHandlePlugin, nodeDOMAtCoords } from "@/plugins/drag-handle";

const plusBlockIcon =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';

const createAddBlockHandleElement = (): HTMLButtonElement => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "add-block-handle";
  btn.title = "点击添加块（或输入 /）";
  btn.classList.value =
    "hidden sm:flex items-center justify-center size-5 mr-0.5 aspect-square rounded text-[#3370FF] dark:text-[#5B8CFF] outline-none hover:bg-[#3370FF]/10 transition-colors cursor-pointer";
  btn.innerHTML = plusBlockIcon;
  return btn;
};

type Props = {
  aiEnabled: boolean;
  dragDropEnabled: boolean;
  addBlockEnabled?: boolean;
};

export type SideMenuPluginProps = {
  dragHandleWidth: number;
  handlesConfig: {
    ai: boolean;
    dragDrop: boolean;
    addBlock: boolean;
  };
  scrollThreshold: {
    up: number;
    down: number;
  };
};

export type SideMenuHandleOptions = {
  view: (view: EditorView, sideMenu: HTMLDivElement | null) => { destroy?: () => void } | void;
  domEvents?: {
    [key: string]: (...args: any) => void;
  };
};

export const SideMenuExtension = (props: Props) => {
  const { aiEnabled, dragDropEnabled, addBlockEnabled = false } = props;
  const showAddBlock = Boolean(dragDropEnabled && addBlockEnabled);

  return Extension.create({
    name: CORE_EXTENSIONS.SIDE_MENU,
    addProseMirrorPlugins() {
      return [
        SideMenu({
          dragHandleWidth: showAddBlock ? 46 : 24,
          handlesConfig: {
            ai: aiEnabled,
            dragDrop: dragDropEnabled,
            addBlock: showAddBlock,
          },
          scrollThreshold: { up: 200, down: 150 },
        }),
      ];
    },
  });
};

const absoluteRect = (node: Element) => {
  const data = node.getBoundingClientRect();

  return {
    top: data.top,
    left: data.left,
    width: data.width,
  };
};

const SideMenu = (options: SideMenuPluginProps) => {
  const { handlesConfig } = options;
  const editorSideMenu: HTMLDivElement | null = document.createElement("div");
  editorSideMenu.id = "editor-side-menu";
  // side menu view actions
  const hideSideMenu = () => {
    if (!editorSideMenu?.classList.contains("side-menu-hidden")) editorSideMenu?.classList.add("side-menu-hidden");
  };
  const showSideMenu = () => editorSideMenu?.classList.remove("side-menu-hidden");
  // side menu elements
  const { view: dragHandleView, domEvents: dragHandleDOMEvents } = DragHandlePlugin(options);
  const { view: aiHandleView, domEvents: aiHandleDOMEvents } = AIHandlePlugin(options);
  let hoveredNodeDOM: Element | null = null;

  return new Plugin({
    key: new PluginKey("sideMenu"),
    view: (view) => {
      hideSideMenu();
      view?.dom.parentElement?.appendChild(editorSideMenu);
      // 飞书风格左侧「+」快速插入块手柄（点击在下方新建行并唤起 / 斜杠块菜单）
      let addBlockBtn = editorSideMenu.querySelector<HTMLButtonElement>("#add-block-handle");
      const handleAddBlockClick = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (!view.editable) return;

        let insertPos = view.state.doc.content.size;
        let isEmptyParagraph = false;

        if (hoveredNodeDOM) {
          try {
            const rawPos = view.posAtDOM(hoveredNodeDOM, 0);
            const safeRawPos = Math.max(0, Math.min(rawPos, view.state.doc.content.size));
            const $pos = view.state.doc.resolve(safeRawPos);
            const topDepth = Math.min(1, $pos.depth);
            if (topDepth === 0) {
              // 悬停在顶层 atom 块（如图片、分割线、附件卡片）时，插入到该块紧后方
              const atomNode = view.state.doc.nodeAt(safeRawPos);
              insertPos = atomNode ? safeRawPos + atomNode.nodeSize : view.state.doc.content.size;
            } else {
              const blockNode = $pos.node(topDepth);
              if (blockNode && blockNode.type.name === "paragraph" && blockNode.content.size === 0) {
                isEmptyParagraph = true;
                insertPos = $pos.start(topDepth);
              } else {
                insertPos = $pos.after(topDepth);
              }
            }
          } catch {
            insertPos = view.state.doc.content.size;
          }
        }

        const paragraphType = view.state.schema.nodes.paragraph;
        if (isEmptyParagraph) {
          const tr = view.state.tr.insertText("/", insertPos);
          tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
          view.dispatch(tr);
        } else if (paragraphType) {
          const newPara = paragraphType.create(null, view.state.schema.text("/"));
          const tr = view.state.tr.insert(insertPos, newPara);
          tr.setSelection(TextSelection.create(tr.doc, insertPos + 2));
          view.dispatch(tr);
        }
        view.focus();
      };

      if (handlesConfig.addBlock && !addBlockBtn) {
        addBlockBtn = createAddBlockHandleElement();
        addBlockBtn.addEventListener("mousedown", handleAddBlockClick);
        editorSideMenu.appendChild(addBlockBtn);
      }

      // side menu elements' initialization
      if (handlesConfig.ai && !editorSideMenu.querySelector("#ai-handle")) {
        aiHandleView(view, editorSideMenu);
      }

      let dragHandlePluginView: { destroy?: () => void } | void;
      if (handlesConfig.dragDrop && !editorSideMenu.querySelector("#drag-handle")) {
        dragHandlePluginView = dragHandleView(view, editorSideMenu);
      }

      // the side menu is fixed positioned using viewport coordinates, so any scroll invalidates them.
      // the mousewheel handler below only covers wheeling over the editor itself, scrollbar drags,
      // keyboard paging and programmatic scrolls never reach it, hence the capture phase listener.
      const scrollHandler = () => hideSideMenu();
      document.addEventListener("scroll", scrollHandler, true);

      return {
        destroy: () => {
          dragHandlePluginView?.destroy?.();
          document.removeEventListener("scroll", scrollHandler, true);
          addBlockBtn?.removeEventListener("mousedown", handleAddBlockClick);
          hideSideMenu();
          editorSideMenu.remove();
        },
      };
    },
    props: {
      handleDOMEvents: {
        mousemove: (view, event) => {
          if (!view.editable) {
            hideSideMenu();
            return;
          }

          const node = nodeDOMAtCoords({
            x: event.clientX + 50 + options.dragHandleWidth,
            y: event.clientY,
          });

          if (!(node instanceof Element) || node.matches("ul, ol")) {
            hoveredNodeDOM = null;
            hideSideMenu();
            return;
          }

          hoveredNodeDOM = node;

          const compStyle = window.getComputedStyle(node);
          const lineHeight = parseInt(compStyle.lineHeight, 10);
          const paddingTop = parseInt(compStyle.paddingTop, 10);

          const rect = absoluteRect(node);

          rect.top += (lineHeight - 20) / 2;
          rect.top += paddingTop;

          if (handlesConfig.ai) {
            rect.left -= 20;
          }

          if (node.parentElement?.parentElement?.matches("td") || node.parentElement?.parentElement?.matches("th")) {
            if (node.matches("ul:not([data-type=taskList]) li, ol li")) {
              rect.left -= 5;
            }
          } else {
            // Li markers
            if (node.matches("ul:not([data-type=taskList]) li, ol li")) {
              rect.left -= 18;
            }
          }

          if (node.matches("table")) {
            rect.top += 8;
            rect.left -= 8;
          }

          rect.width = options.dragHandleWidth;

          if (!editorSideMenu) return;

          editorSideMenu.style.left = `${rect.left - rect.width}px`;
          editorSideMenu.style.top = `${rect.top}px`;
          showSideMenu();
          if (handlesConfig.dragDrop) {
            dragHandleDOMEvents?.mousemove();
          }
          if (handlesConfig.ai) {
            aiHandleDOMEvents?.mousemove?.();
          }
        },
        // keydown: () => hideSideMenu(),
        mousewheel: () => hideSideMenu(),
        dragenter: (view) => {
          if (handlesConfig.dragDrop) {
            dragHandleDOMEvents?.dragenter?.(view);
          }
        },
        drop: (view, event) => {
          if (handlesConfig.dragDrop) {
            dragHandleDOMEvents?.drop?.(view, event);
          }
        },
        dragend: (view) => {
          if (handlesConfig.dragDrop) {
            dragHandleDOMEvents?.dragend?.(view);
          }
        },
      },
    },
  });
};
