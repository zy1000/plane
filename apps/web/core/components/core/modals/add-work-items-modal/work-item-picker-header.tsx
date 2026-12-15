/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
import { FileText, Layers, Rocket, UserRound } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { CycleIcon, ModuleIcon } from "@plane/propel/icons";
import { renderFormattedDate } from "@plane/utils";
import { useCycle } from "@/hooks/store/use-cycle";
import { useModule } from "@/hooks/store/use-module";
import { useProjectStage } from "@/hooks/store/use-project-stage";
import { useRelease } from "@/hooks/store/use-release";
import { PickerModalHeader } from "./picker-modal-header";
import type { TWorkItemPickerKind } from "./use-work-item-picker";

const I18N = "work_item_picker";

const dateRange = (start?: string | null, end?: string | null) => {
  const from = renderFormattedDate(start, "MM/dd");
  const to = renderFormattedDate(end, "MM/dd");
  if (!from && !to) return undefined;
  return `${from ?? "—"} – ${to ?? "—"}`;
};

/**
 * 标题 + 「加到哪儿」：迭代 / 模块 / 阶段显示起止日期，发布显示计划发布日；
 * 关联类（研发需求 / 客户需求）由调用方给标题和对象名（编号 + 标题）。
 */
export const WorkItemPickerHeader = observer(function WorkItemPickerHeader(props: {
  kind: TWorkItemPickerKind;
  targetId: string;
  title?: string;
  targetLabel?: string;
  onClose: () => void;
}) {
  const { kind, targetId, title, targetLabel, onClose } = props;
  const { t } = useTranslation();
  const { getCycleById } = useCycle();
  const { getReleaseById } = useRelease();
  const { getModuleById } = useModule();
  const { getStageById } = useProjectStage();

  let icon: ReactNode = null;
  let name: string | undefined;
  let meta: string | undefined;
  if (kind === "cycle") {
    const cycle = getCycleById(targetId);
    icon = <CycleIcon className="size-3.5 shrink-0 text-placeholder" />;
    name = cycle?.name;
    meta = dateRange(cycle?.start_date, cycle?.end_date);
  } else if (kind === "release") {
    const release = getReleaseById(targetId);
    const date = renderFormattedDate(release?.target_date, "MM/dd");
    icon = <Rocket className="size-3.5 shrink-0 text-placeholder" />;
    name = release?.name;
    meta = date ? t(`${I18N}.release_target_date`, { date }) : undefined;
  } else if (kind === "stage") {
    const stage = getStageById(targetId);
    icon = <Layers className="size-3.5 shrink-0 text-placeholder" />;
    name = stage?.name;
    meta = dateRange(stage?.start_date, stage?.end_date);
  } else if (kind === "requirement" || kind === "customer_requirement" || kind === "page") {
    const Icon = kind === "customer_requirement" ? UserRound : FileText;
    icon = <Icon className="size-3.5 shrink-0 text-placeholder" />;
    name = targetLabel;
  } else {
    const module = getModuleById(targetId);
    icon = <ModuleIcon className="size-3.5 shrink-0 text-placeholder" />;
    name = module?.name;
    meta = dateRange(module?.start_date, module?.target_date);
  }

  return (
    <PickerModalHeader
      title={title ?? t(`${I18N}.title.${kind}`)}
      icon={icon}
      name={name}
      meta={meta}
      onClose={onClose}
    />
  );
});
