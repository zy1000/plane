/**
 * 项目需求表格行尾的「操作」列：「全部」表格和按类型表格共用。
 *
 * 右侧固定、常显，不依赖悬停；行底色（悬停 / 选中）铺在内层 div 上，
 * 固定列自身的底色必须不透明，横滚时才不会透出底下的列。
 */
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";

export const PROJECT_REQUIREMENT_ACTION_COLUMN_WIDTH = 152;
export const PROJECT_REQUIREMENT_ACTION_COLUMN_LABEL = "操作";

/** 表头格额外的 class，叠在各表格自己的表头格 class 上；边框颜色沿用表头格自己的 */
export const PROJECT_REQUIREMENT_ACTION_HEADER_CLASS = "right-0 z-[15] border-l md:sticky";

type TCellProps = {
  /** 各表格自己的单元格 class（边框、行高） */
  cellClassName: string;
  /** 行底色：与左侧固定列同一份 */
  rowClassName?: string;
  rowSpan?: number;
  disabled?: boolean;
  /** 发起澄清（转为 Q&A）；未关闭且有创建权限时传 */
  onClarify?: () => void;
  /** 解除关联；有项目需求管理权限时传 */
  onUnlink?: () => void;
};

export const ProjectRequirementActionCell = ({
  cellClassName,
  rowClassName,
  rowSpan,
  disabled,
  onClarify,
  onUnlink,
}: TCellProps) => {
  const { t } = useTranslation();
  return (
    <td
      rowSpan={rowSpan}
      data-row-click-ignore="true"
      onClick={(event) => event.stopPropagation()}
      className={cn(cellClassName, "right-0 z-10 cursor-default border-l bg-surface-1 md:sticky")}
      style={{ width: PROJECT_REQUIREMENT_ACTION_COLUMN_WIDTH }}
    >
      <div
        className={cn(
          "flex h-full w-full items-center gap-3 px-page-x transition-colors duration-150 motion-reduce:transition-none",
          rowClassName
        )}
      >
        {onClarify && (
          <button
            type="button"
            disabled={disabled}
            onClick={onClarify}
            className="text-13 whitespace-nowrap text-accent-primary transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
          >
            发起澄清
          </button>
        )}
        {onUnlink && (
          <button
            type="button"
            disabled={disabled}
            onClick={onUnlink}
            className="text-13 whitespace-nowrap text-danger-primary transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("project_requirements.unlink")}
          </button>
        )}
      </div>
    </td>
  );
};
