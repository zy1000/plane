/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { CalendarDays, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { ModalFullscreenButton } from "@plane/ui";

/** 表格选择弹窗的头部：标题 + 「加到哪儿 / 关联到哪条」的对象行 + 关闭（添加工作项、关联研发需求 / 客户需求共用） */
export const PickerModalHeader = (props: {
  title: string;
  icon?: ReactNode;
  name?: string;
  /** 对象行末尾的日期等附加信息 */
  meta?: string;
  onClose: () => void;
}) => {
  const { title, icon, name, meta, onClose } = props;
  const { t } = useTranslation();

  return (
    <div className="flex shrink-0 items-start gap-4 px-5 pt-5 pb-3 sm:px-7">
      <div className="min-w-0 flex-1">
        <h2 className="text-18 leading-7 font-semibold text-primary">{title}</h2>
        {name && (
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-13 whitespace-nowrap text-tertiary">
            {icon}
            <span className="min-w-0 truncate font-medium text-secondary">{name}</span>
            {meta && (
              <>
                <span className="mx-1.5 h-3 w-px shrink-0 bg-layer-3" />
                <CalendarDays className="size-3.5 shrink-0 text-placeholder" />
                <span className="shrink-0 tabular-nums">{meta}</span>
              </>
            )}
          </div>
        )}
      </div>
      <div className="-mr-2 flex shrink-0 items-center gap-1">
        <ModalFullscreenButton />
        <button
          type="button"
          aria-label={t("close")}
          className="grid size-8 shrink-0 place-items-center rounded-md text-placeholder hover:bg-layer-1 hover:text-secondary"
          onClick={onClose}
        >
          <X className="size-4.5" />
        </button>
      </div>
    </div>
  );
};
