/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";

const I18N = "work_item_picker";

/** 左侧放可选提示，右侧「其中 N 项将从原迭代移到本迭代」+ 取消 / 添加 N 项 */
export const WorkItemPickerFooter = (props: {
  left?: ReactNode;
  moveHint?: string;
  selectedCount: number;
  isSubmitting: boolean;
  /** 「选择全部 N 条」还在拉：先别让提交 */
  isBusy?: boolean;
  /** 主按钮文案，默认「添加 / 添加 N 项」；关联类弹窗传「关联 / 关联 N 项」 */
  submitLabel?: (count: number) => string;
  onCancel: () => void;
  onSubmit: () => void;
}) => {
  const { left, moveHint, selectedCount, isSubmitting, isBusy = false, submitLabel, onCancel, onSubmit } = props;
  const { t } = useTranslation();

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-subtle px-5 py-3.5 sm:px-7">
      <div className="mr-auto min-w-0">{left}</div>
      {moveHint && (
        <span className="flex items-center gap-1.5 text-13 text-warning-primary">
          <Info className="size-3.5 shrink-0" />
          {moveHint}
        </span>
      )}
      <Button variant="secondary" size="lg" onClick={onCancel}>
        {t("common.cancel")}
      </Button>
      <Button
        variant="primary"
        size="lg"
        onClick={onSubmit}
        loading={isSubmitting}
        disabled={isSubmitting || isBusy || selectedCount === 0}
      >
        {isSubmitting
          ? t(`${I18N}.adding`)
          : submitLabel
            ? submitLabel(selectedCount)
            : selectedCount > 0
              ? t(`${I18N}.add_count`, { count: selectedCount })
              : t(`${I18N}.add`)}
      </Button>
    </div>
  );
};
