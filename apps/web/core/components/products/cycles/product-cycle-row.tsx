import { Link } from "react-router";
import { CYCLE_STATUS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Logo } from "@plane/propel/emoji-icon-picker";
import { CheckIcon } from "@plane/propel/icons";
import type { TProductCycle } from "@plane/types";
import { Avatar, CircularProgressIndicator } from "@plane/ui";
import { calculateCycleProgress, cn, getFileURL, renderFormattedDate } from "@plane/utils";
import { getProductCycleStatus } from "./use-product-cycle-filters";

type Props = {
  cycle: TProductCycle;
  workspaceSlug: string;
};

export function ProductCycleRow(props: Props) {
  const { cycle, workspaceSlug } = props;
  const { t } = useTranslation();
  const statusDetails = CYCLE_STATUS.find((status) => status.value === getProductCycleStatus(cycle));
  const project = cycle.project_detail;
  // 与项目侧迭代列表同一个函数：转移过未完成工作项的迭代按冻结的快照算，不会虚高
  const progress = calculateCycleProgress(cycle);
  const overviewPath = `/${workspaceSlug}/projects/${cycle.project_id}/cycles/${cycle.id}/overview`;
  const startDate = renderFormattedDate(cycle.start_date, "yyyy-MM-dd");
  const endDate = renderFormattedDate(cycle.end_date, "yyyy-MM-dd");

  return (
    <tr className="group border-b border-subtle hover:bg-layer-transparent-hover">
      <td className="px-5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <CircularProgressIndicator size={32} percentage={progress} strokeWidth={4}>
            {progress === 100 ? (
              <CheckIcon className="h-3 w-3 stroke-[2] text-accent-primary" />
            ) : (
              <span className="text-10 font-medium tabular-nums leading-none text-primary">{`${progress}%`}</span>
            )}
          </CircularProgressIndicator>
          <Link
            to={overviewPath}
            className="min-w-0 break-words text-13 font-medium text-primary group-hover:text-accent-primary"
          >
            {cycle.name}
          </Link>
        </div>
      </td>
      <td className="px-4 py-3">
        <Link to={`/${workspaceSlug}/projects/${cycle.project_id}/overview`} className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 grid size-4 shrink-0 place-items-center">
            <Logo logo={project?.logo_props} size={14} />
          </span>
          <span className="line-clamp-2 text-12 leading-[1.35] text-primary group-hover:text-accent-primary">
            {project?.name ?? cycle.project_id}
          </span>
        </Link>
      </td>
      <td className="px-4 py-3">
        {statusDetails ? (
          <span
            className={cn(
              "inline-flex items-center rounded-md px-2 py-0.5 text-11 font-medium",
              statusDetails.bgColor,
              statusDetails.textColor
            )}
          >
            {t(statusDetails.i18n_title)}
          </span>
        ) : (
          <span className="text-12 text-secondary">—</span>
        )}
      </td>
      <td className="px-4 py-3">
        {cycle.owned_by_detail ? (
          <span className="flex min-w-0 items-center gap-1.5 text-12 text-secondary">
            <Avatar
              name={cycle.owned_by_detail.display_name}
              src={getFileURL(cycle.owned_by_detail.avatar_url ?? "")}
              size="sm"
              className="shrink-0"
              showTooltip={false}
            />
            <span className="truncate">{cycle.owned_by_detail.display_name}</span>
          </span>
        ) : (
          <span className="text-12 text-secondary">—</span>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-11 text-secondary tabular-nums">
        {startDate || endDate ? `${startDate ?? "—"} ~ ${endDate ?? "—"}` : "—"}
      </td>
      <td className="px-4 py-3 text-11 text-secondary tabular-nums">
        {renderFormattedDate(cycle.test_handoff_date, "yyyy-MM-dd") ?? "—"}
      </td>
    </tr>
  );
}
