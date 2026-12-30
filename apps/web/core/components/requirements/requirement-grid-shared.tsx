/**
 * 需求明细网格的可复用件。
 *
 * 编辑态网格（requirement-grid.tsx）、变更 diff 网格和版本只读快照共用同一套
 * 二级表头结构、值渲染和行内子表单排布逻辑，所以这些纯 helper 与展示组件抽在这里。
 */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { observer } from "mobx-react";
import { Check, Download, File, Paperclip } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Modal, Typography } from "antd";
import { useTranslation } from "@plane/i18n";
import type {
  ICustomSearchSelectOption,
  TRequirementAssetRef,
  TRequirementData,
  TRequirementValue,
  TRequirementField,
  TRequirementFormRow,
} from "@plane/types";
import { Avatar, Checkbox, CustomSearchSelect, MultiSelectDropdown, ToggleSwitch } from "@plane/ui";
import type { TDropdownOption } from "@plane/ui";
import { cn, getEditorAssetDownloadSrc, getEditorAssetSrc, getFileURL, stripAndTruncateHTML } from "@plane/utils";
import { buildAttachmentDownloadUrl } from "@/components/common/custom-attachment";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { canDownloadFile } from "@/helpers/network-zone.helper";
import { useMember } from "@/hooks/store/use-member";
import {
  RequirementColumnHeaderMenu,
  isRequirementFieldSortable,
  type TRequirementSort,
} from "./requirement-column-header-menu";
import {
  RequirementCustomAttachmentEditor,
  RequirementCustomAttachmentView,
} from "./requirement-custom-attachment";
import {
  ObservedRequirementParsedAttachmentEditor,
  RequirementParsedAttachmentValue,
} from "./requirement-parsed-attachment-cells";
import {
  RequirementRichTextCell,
  RequirementRichTextEditor,
  RequirementRichTextValue,
} from "./requirement-rich-text";
import type { TColumnPinState, TRequirementColumnPinning } from "./use-requirement-column-pinning";
import { getRequirementSelectLabel, getRequirementSelectMode, getRequirementSelectOptions } from "./requirement-select";
import { RequirementTextCell } from "./requirement-text-cell";
import { asRuleValue, isRuleValue, resolveRule, ruleValueAssets } from "./rule/requirement-rule";
import type { TResolvedRule } from "./rule/requirement-rule";
import { RequirementRuleDisplay, RequirementRuleEditor } from "./rule/requirement-rule-editor";
import { RequirementRuleValueDisplay, RequirementRuleValueEditor } from "./rule/requirement-rule-value-editor";

export const getFormRows = (data: TRequirementData, fieldId: string): TRequirementFormRow[] => {
  const value = data[fieldId];
  return Array.isArray(value) ? (value as TRequirementFormRow[]) : [];
};

export const getMaxFormRows = (data: TRequirementData, formFields: TRequirementField[]) =>
  formFields.reduce((max, field) => Math.max(max, getFormRows(data, field.id).length), 0);

/**
 * Number of table columns a repeatable form occupies: one per visible child, plus a leading row
 * number column and a trailing action gutter.
 */
export const getFormColumnCount = (form: TRequirementField, withGutter: boolean, withRowNumber = false) =>
  form.children.length ? form.children.length + (withGutter ? 1 : 0) + (withRowNumber ? 1 : 0) : 1;

export const getRequirementRowKey = (
  rowKey: string,
  data: TRequirementData,
  formFields: TRequirementField[],
  rowPosition: number
) =>
  `${rowKey}-${
    formFields
      .map((form) => getFormRows(data, form.id)[rowPosition]?.id)
      .filter(Boolean)
      .join("-") || "root"
  }`;

export const isEmptyRequirementValue = (value: TRequirementValue | undefined) =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0) ||
  // 取值规则的值是对象：规则原文为空就算没填
  (isRuleValue(value) && !asRuleValue(value));

/**
 * 「动态取值」字段要照同级「取值规则」字段的值来渲染。siblings 是与它同级的那份值：
 * 根字段传整行的 data，子字段传所在表单行的 values。没传（diff、历史快照里有的地方
 * 拿不到同级值）就按「规则未知」处理，只显示原值。
 */
const resolveSiblingRule = (field: TRequirementField, siblings: TRequirementData | undefined): TResolvedRule | null => {
  if (field.field_type !== "rule_value") return null;
  const ruleFieldId = typeof field.config.rule_field_id === "string" ? field.config.rule_field_id : "";
  return resolveRule(ruleFieldId ? siblings?.[ruleFieldId] : undefined);
};

/** 动态取值当前是不是富文本形态：详情页、建行弹窗据此让它像富文本字段一样通栏 */
export const isRichRuleValueField = (field: TRequirementField, siblings: TRequirementData | undefined) => {
  const rule = resolveSiblingRule(field, siblings);
  return rule?.state === "ready" && rule.rule.rich;
};

/** 规则写成「富文本」的动态取值，展示与编辑都复用富文本字段那一套 */
const isRichTextLeaf = (field: TRequirementField, rule: TResolvedRule | null, value: TRequirementValue | undefined) => {
  if (field.field_type === "rich_text") return true;
  if (field.field_type !== "rule_value") return false;
  if (rule?.state === "ready") return rule.rule.rich;
  // 拿不到规则时凭值本身判断：富文本存的是 HTML，别把标签原样印出来
  return typeof value === "string" && /^\s*<[a-z][^>]*>/i.test(value);
};

/** 子表一行是否全空：没填，或富文本只剩空标签。详情页展示时把这种行藏掉，避免预置空格子。 */
export const isBlankFormRow = (row: TRequirementFormRow): boolean => {
  const values = Object.values(row.values ?? {});
  if (!values.length) return true;
  return values.every((value) => {
    if (isEmptyRequirementValue(value)) return true;
    if (typeof value === "string") return stripAndTruncateHTML(value, 2000).trim() === "";
    return false;
  });
};

export const getCursorPageOffset = (cursor?: string) => {
  if (!cursor) return null;
  const offset = Number(cursor.split(":")[1]);
  return Number.isFinite(offset) ? offset : null;
};

export const getCurrentPageOffset = (
  prevCursor: string | undefined,
  nextCursor: string | undefined,
  prevPageResults?: boolean,
  nextPageResults?: boolean
) => {
  const prevOffset = prevPageResults ? getCursorPageOffset(prevCursor) : null;
  if (prevOffset !== null) return prevOffset + 1;
  const nextOffset = getCursorPageOffset(nextCursor);
  if (nextOffset !== null && (nextPageResults || nextOffset > 0)) return Math.max(0, nextOffset - 1);
  return 0;
};

/** 行操作菜单里的一行：图标 + 文案，危险动作转红。编辑态网格与默认视图共用。 */
export const MenuRowLabel = ({
  icon: Icon,
  label,
  tone = "default",
}: {
  icon: LucideIcon;
  label: string;
  tone?: "default" | "danger";
}) => (
  <span className={cn("flex items-center gap-2", tone === "danger" && "text-danger-primary")}>
    <Icon className="size-3.5 shrink-0" />
    <span className="truncate">{label}</span>
  </span>
);

export const ChangedFieldCorner = () => (
  <span
    aria-hidden
    className="pointer-events-none absolute top-0 right-0 block h-0 w-0 border-t-[8px] border-l-[8px] border-t-accent-strong border-l-transparent"
  />
);

/** 成员 ID -> 头像 + 昵称。自定义的 member 字段与内置的负责人列共用 */
export const RequirementMemberValue = observer(function RequirementMemberValue({ value }: { value: unknown }) {
  const { getUserDetails } = useMember();
  if (typeof value !== "string") return null;
  const member = getUserDetails(value);
  return (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <Avatar
        size="sm"
        name={member?.display_name ?? value}
        src={getFileURL(member?.avatar_url ?? "")}
        showTooltip={false}
      />
      <span className="max-w-28 truncate text-primary">{member?.display_name ?? value}</span>
    </span>
  );
});

/**
 * 附件的只读展示：一叠可点击下载的文件片。附件字段值、需求级附件的 diff / 版本快照共用，
 * 三处的视觉才不会各长各的。
 */
export const RequirementAttachmentChips = ({
  assets,
  workspaceSlug,
  className,
}: {
  assets: TRequirementAssetRef[];
  workspaceSlug: string;
  className?: string;
}) => {
  const { t } = useTranslation();
  const chipClassName = "inline-flex max-w-44 items-center gap-1 rounded-md bg-layer-2 px-1.5 py-1";
  return (
    <span className="flex max-w-48 flex-wrap gap-1">
      {assets.map((asset) =>
        // 大网 / 小网隔离：下载地址是直接开新标签页的，被拒只会露出 JSON，所以不可下载的不给 href
        canDownloadFile(asset) ? (
          <a
            key={asset.asset_id}
            href={buildAttachmentDownloadUrl({
              assetId: asset.asset_id,
              workspaceSlug,
              filename: asset.name,
            })}
            title={asset.description ? `${asset.name} — ${asset.description}` : asset.name}
            target="_blank"
            rel="noreferrer noopener"
            className={cn(chipClassName, "text-primary hover:text-accent-primary", className)}
          >
            <File className="size-3" />
            <span className="truncate">{asset.name}</span>
          </a>
        ) : (
          <span
            key={asset.asset_id}
            title={t("network_zone.download_denied")}
            className={cn(chipClassName, "cursor-not-allowed text-placeholder", className)}
          >
            <File className="size-3" />
            <span className="truncate">{asset.name}</span>
          </span>
        )
      )}
    </span>
  );
};

/** downloadSrc 为 null = 大网 / 小网隔离下不可下载：看图照常，弹窗里两个下载入口不出现 */
type TImagePreview = { src: string; downloadSrc: string | null; name: string };

const imagePreviewOf = (asset: TRequirementAssetRef, workspaceSlug: string): TImagePreview | null => {
  const src = getEditorAssetSrc({ assetId: asset.asset_id, workspaceSlug });
  if (!src) return null;
  const downloadSrc = canDownloadFile(asset)
    ? getEditorAssetDownloadSrc({ assetId: asset.asset_id, workspaceSlug })
    : null;
  return { src, downloadSrc: downloadSrc ?? null, name: asset.name };
};

/** 看大图的弹窗。只读缩略图与编辑态缩略图共用 */
const RequirementImagePreviewModal = ({
  preview,
  onClose,
}: {
  preview: TImagePreview | null;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  return (
    <Modal
      open={Boolean(preview)}
      onCancel={onClose}
      afterOpenChange={(visible) => {
        if (!visible) onClose();
      }}
      footer={null}
      modalRender={(modal) => <div data-prevent-outside-click>{modal}</div>}
      width="100vw"
      style={{ top: 0, paddingBottom: 0 }}
      styles={{ body: { padding: 0 } }}
      destroyOnHidden
      title={
        <div className="flex items-center justify-between gap-3 pr-8" style={{ marginTop: -16, marginBottom: -16 }}>
          <Typography.Text strong className="min-w-0 truncate">
            {preview?.name ?? t("requirement_fields.field_types.image")}
          </Typography.Text>
          {preview?.downloadSrc && (
            <a
              href={preview.downloadSrc}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex shrink-0 items-center gap-1 text-13 font-medium text-accent-primary hover:text-accent-primary"
            >
              <Download className="size-3.5" />
              {t("page_navigation_pane.tabs.assets.download_button")}
            </a>
          )}
        </div>
      }
    >
      <div
        className="flex items-center justify-center overflow-auto bg-surface-2 p-4"
        style={{ height: "calc(100vh - 56px)" }}
      >
        {preview?.src &&
          (preview.downloadSrc ? (
            <a
              href={preview.downloadSrc}
              target="_blank"
              rel="noreferrer noopener"
              title={t("page_navigation_pane.tabs.assets.download_button")}
              className="inline-flex max-h-full max-w-full"
            >
              <img
                src={preview.src}
                alt={preview.name}
                className="max-h-full max-w-full object-contain"
              />
            </a>
          ) : (
            <img src={preview.src} alt={preview.name} className="max-h-full max-w-full object-contain" />
          ))}
      </div>
    </Modal>
  );
};

const RequirementImageValue = ({
  assets,
  workspaceSlug,
  className,
}: {
  assets: TRequirementAssetRef[];
  workspaceSlug: string;
  className?: string;
}) => {
  const [preview, setPreview] = useState<TImagePreview | null>(null);

  return (
    <>
      <span className="flex max-w-64 flex-wrap gap-1.5">
        {assets.map((asset) => (
          <button
            key={asset.asset_id}
            type="button"
            title={asset.name}
            onClick={() => setPreview(imagePreviewOf(asset, workspaceSlug))}
            className={cn(
              "block size-12 shrink-0 overflow-hidden rounded-md border border-subtle bg-layer-2 transition-opacity hover:opacity-90",
              className
            )}
          >
            <img
              src={getEditorAssetSrc({ assetId: asset.asset_id, workspaceSlug })}
              alt={asset.name}
              className="size-full object-cover"
              loading="lazy"
            />
          </button>
        ))}
      </span>
      <RequirementImagePreviewModal preview={preview} onClose={() => setPreview(null)} />
    </>
  );
};

/** 编辑态的图片缩略图：点图看大图，右上角 × 移除。图片字段与规则写成「图片」的动态取值共用 */
const RequirementEditableImages = ({
  assets,
  workspaceSlug,
  onRemove,
}: {
  assets: TRequirementAssetRef[];
  workspaceSlug: string;
  onRemove: (assetId: string) => void;
}) => {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<TImagePreview | null>(null);

  return (
    <>
      <div className="flex flex-wrap gap-1">
        {assets.map((asset) => (
          <span
            key={asset.asset_id}
            title={asset.name}
            className="relative size-9 shrink-0 overflow-hidden rounded-md border border-subtle bg-layer-2"
          >
            <button
              type="button"
              onClick={() => setPreview(imagePreviewOf(asset, workspaceSlug))}
              className="block size-full cursor-pointer transition-opacity hover:opacity-90"
            >
              <img
                src={getEditorAssetSrc({ assetId: asset.asset_id, workspaceSlug })}
                alt={asset.name}
                className="size-full object-cover"
                loading="lazy"
              />
            </button>
            <button
              type="button"
              className="absolute top-0.5 right-0.5 grid size-3.5 place-items-center rounded-full bg-surface-1/90 text-10 leading-none text-secondary shadow-sm hover:bg-danger-subtle hover:text-danger-primary"
              onClick={() => onRemove(asset.asset_id)}
              aria-label={t("delete")}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <RequirementImagePreviewModal preview={preview} onClose={() => setPreview(null)} />
    </>
  );
};

export const LeafValue = ({
  field,
  value,
  workspaceSlug,
  className,
  variant = "grid",
  siblings,
}: {
  field: TRequirementField;
  value: TRequirementValue | undefined;
  workspaceSlug: string;
  /** 与本字段同级的值，动态取值字段据此找到它的取值规则（见 resolveSiblingRule） */
  siblings?: TRequirementData;
  /** diff 网格用它给旧值套删除线、给新值套绿色 */
  className?: string;
  /**
   * detail 才把富文本渲染成真实排版：网格、diff、基线快照要的是密度与着色，
   * 富文本容器会同时毁掉这两样。
   */
  variant?: "grid" | "detail" | "modal";
}) => {
  const { t } = useTranslation();
  const isDetail = variant === "detail";
  const shortValueClass = isDetail ? "text-body-xs-medium" : "text-13";
  const longValueClass = isDetail ? "text-body-sm-regular leading-6" : "text-13 leading-5";
  const rule = resolveSiblingRule(field, siblings);
  const isRichText = isRichTextLeaf(field, rule, value);
  if (isEmptyRequirementValue(value)) {
    // 详情抽屉没有格子线，空值直接不画等于这一行只有标签；网格里空格子保持干净
    return isDetail ? <span className={cn("text-body-xs-medium text-placeholder", className)}>—</span> : null;
  }
  if (field.field_type === "boolean") {
    return (
      <span
        className={cn(
          "inline-flex rounded-md px-2 py-0.5",
          shortValueClass,
          value ? "bg-success-subtle text-success-primary" : "bg-layer-2 text-secondary",
          className
        )}
      >
        {t(value ? "requirement_grid.data.yes" : "requirement_grid.data.no")}
      </span>
    );
  }
  if (field.field_type === "select") {
    const selectedIds = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [value];
    const selectedOptions = selectedIds
      .map((optionId) => ({
        id: String(optionId),
        label: getRequirementSelectLabel(field, String(optionId)),
      }))
      .filter((option): option is { id: string; label: string } => Boolean(option.label));
    if (!selectedOptions.length) return null;
    return (
      <span className="flex max-w-64 flex-wrap gap-1">
        {selectedOptions.map((option) => (
          <span
            key={option.id}
            className={cn(
              "inline-flex max-w-44 items-center truncate rounded-md border border-subtle bg-layer-2 px-2 py-0.5 text-primary",
              shortValueClass,
              className
            )}
          >
            {option.label}
          </span>
        ))}
      </span>
    );
  }
  if (field.field_type === "member") {
    return (
      <span className={shortValueClass}>
        <RequirementMemberValue value={value} />
      </span>
    );
  }
  if (field.field_type === "parsed_attachment") {
    return (
      <RequirementParsedAttachmentValue
        field={field}
        value={value}
        workspaceSlug={workspaceSlug}
        variant={variant}
        className={className}
      />
    );
  }
  // 动态取值存着图片（规则写的是「图片」）就照图片字段展示。凭值本身认，不看当前规则：
  // 规则后来改了、或 diff / 历史里拿不到同级值时，已经传上去的图不能变成一格空白
  const ruleImages = field.field_type === "rule_value" ? ruleValueAssets(value) : [];
  if (field.field_type === "attachment" || field.field_type === "image" || ruleImages.length > 0) {
    const assets = ruleImages.length > 0 ? ruleImages : Array.isArray(value) ? (value as TRequirementAssetRef[]) : [];
    if (!assets.length) {
      return field.field_type === "attachment" && variant === "detail" ? (
        <RequirementCustomAttachmentView
          fieldName={field.name}
          assets={[]}
          workspaceSlug={workspaceSlug}
          variant={variant}
        />
      ) : null;
    }
    if (field.field_type !== "attachment") {
      return <RequirementImageValue assets={assets} workspaceSlug={workspaceSlug} className={className} />;
    }
    return (
      <RequirementCustomAttachmentView
        fieldName={field.name}
        assets={assets}
        workspaceSlug={workspaceSlug}
        variant={variant}
      />
    );
  }
  if (field.field_type === "rule") {
    return <RequirementRuleDisplay value={value} variant={variant} className={className} />;
  }
  if (rule && !isRichText) {
    return <RequirementRuleValueDisplay value={value} rule={rule} variant={variant} className={className} />;
  }
  if (isRichText && variant === "detail") {
    return (
      <RequirementRichTextValue
        workspaceSlug={workspaceSlug}
        editorId={`requirement-field-${field.id}`}
        value={String(value)}
        containerClassName={cn("!pl-0 border-none", className)}
      />
    );
  }
  const text = isRichText ? stripAndTruncateHTML(String(value), 180) : String(value);
  // 网格列宽只有 144px：必须截断。detail 才允许折行看全。
  return (
    <span
      title={variant === "detail" ? undefined : text}
      className={cn(
        "block text-primary",
        longValueClass,
        variant === "detail" ? "max-w-full whitespace-pre-wrap" : "w-full min-w-0 truncate",
        className
      )}
    >
      {text}
    </span>
  );
};

/* ---------------------------------------------------------------------------
 * 表格外壳：与工作项电子表格（issues/issue-layouts/spreadsheet）同一套量化。
 *
 * 三个需求网格（默认视图 / 类型视图 / 变更 diff）此前各写一套表头与单元格样式，
 * 攒出来的问题是：每格都画竖线（Excel 观感）、表头与正文同色只靠边框分隔、行高被
 * 审批列的两行布局单独撑高，以及列宽写死后总和超出容器，最右边的列开箱就在屏幕外。
 *
 * 这里照抄工作项那套的量化，三处共用：
 * - 属性列一律 144px，标题列吃掉剩余宽度 —— 表格恒好铺满容器，右侧不留死白
 * - 标题列 sticky 左固定，横滚时始终知道自己在看哪一行
 * - 行高 44px（h-11），表头等高
 * - 只留竖线；横线由单元格自己的 border-b 给
 * - 表头 = 图标 + 列名，text-12 text-tertiary（与项目里其他列表的表头同一档，正文 text-13 拉开层级）
 * --------------------------------------------------------------------------- */

/** 属性列宽。与 spreadsheet-table.tsx 的 PROPERTY_COLUMN_WIDTH 对齐 */
export const REQUIREMENT_GRID_COLUMN_WIDTH = 144;

/**
 * 勾选叠在首列上，不占独立格子。和工作项电子表格同一套路：
 * absolute left-1，默认隐身，行/表头 hover 或已选中才显形。
 * 宿主列用 REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS，避免文字贴上复选框。
 */
export const REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS = "pr-page-x pl-10";

export const RequirementGridHoverSelect = ({
  checked,
  onChange,
  ariaLabel,
  hoverGroup,
  indeterminate,
  disabled,
  forceVisible = false,
}: {
  checked: boolean;
  onChange: () => void;
  ariaLabel: string;
  hoverGroup: "header" | "requirement";
  indeterminate?: boolean;
  disabled?: boolean;
  forceVisible?: boolean;
}) => (
  <div
    className="absolute inset-y-0 left-1 z-[1] grid w-3.5 place-items-center"
    onClick={(event) => event.stopPropagation()}
  >
    <Checkbox
      className="size-3.5 !outline-none"
      iconClassName="size-3"
      checked={checked}
      indeterminate={indeterminate}
      disabled={disabled}
      onChange={onChange}
      aria-label={ariaLabel}
      containerClassName={cn(
        "pointer-events-none opacity-0 transition-opacity",
        hoverGroup === "header" && "group-hover/header:pointer-events-auto group-hover/header:opacity-100",
        hoverGroup === "requirement" && "group-hover/requirement:pointer-events-auto group-hover/requirement:opacity-100",
        (forceVisible || checked) && "pointer-events-auto opacity-100"
      )}
    />
  </div>
);

/**
 * 描述列例外地宽一档。它装的是富文本摘要，144px 下基本只能看到前几个字；
 * 工作项表格没有这一列，所以这里没有可抄的量。
 */
export const REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH = 216;

/** 标题列的下限。窄容器下宁可整表横滚，也不要把标题压到读不出来 */
export const REQUIREMENT_GRID_TITLE_MIN_WIDTH = 280;

/**
 * 编号 / 模块 / 标题三列全被隐藏时的左固定兜底操作槽宽度：
 * 容纳勾选框占位 + 详情入口 + 行菜单，确保不因隐藏左固定字段而丢失整行操作。
 */
export const REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH = 96;

/**
 * 子表单每组末尾那道操作/标记沟槽（目前由变更 diff 网格使用，放增删改标记）。
 */
export const FORM_GUTTER_COLUMN_WIDTH = 56;

/**
 * 子表单每组开头那列行号。照着测试用例详情的「测试步骤」表：编号本身就是拖拽把手，
 * 并在同格右侧合并单行「…」操作菜单，悬停/勾选时序号原地切换为复选框。
 */
export const FORM_ROW_NUMBER_COLUMN_WIDTH = 62;

export const getRequirementColumnWidth = (columnKey: string) =>
  columnKey === "description_html" ? REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH : REQUIREMENT_GRID_COLUMN_WIDTH;

/**
 * 标题列宽 = max(下限, 容器宽 - 其余列宽之和)。
 *
 * 这是工作项表格「不留右侧空白」的全部机关：其余列都是定宽，唯独第一列弹性，
 * 于是表格总宽恒 >= 容器宽，既不会短一截露出背景，也不会因为定宽相加超出而
 * 把每列压扁。
 */
export const resolveRequirementTitleColumnWidth = (containerWidth: number, otherColumnsWidth: number) =>
  Math.max(REQUIREMENT_GRID_TITLE_MIN_WIDTH, Math.floor(containerWidth - otherColumnsWidth));

/** 用户拖窄标题列的下限。自动撑开时仍走 REQUIREMENT_GRID_TITLE_MIN_WIDTH */
export const REQUIREMENT_GRID_RESIZE_TITLE_MIN_WIDTH = 160;
/** 其它数据列拖窄下限 */
export const REQUIREMENT_GRID_RESIZE_COLUMN_MIN_WIDTH = 80;

export type TRequirementGridColumnWidths = Record<string, number>;

export const getRequirementResizeMinWidth = (key: string) =>
  key === "title" ? REQUIREMENT_GRID_RESIZE_TITLE_MIN_WIDTH : REQUIREMENT_GRID_RESIZE_COLUMN_MIN_WIDTH;

/**
 * 列宽拖拽。默认用调用方算好的宽度；第一次拖任何列时把当时的 snapshot 钉死，
 * 之后只改被拖的那一列。不写 localStorage，组件卸载即回默认。
 */
export const useRequirementGridColumnResize = (resetKey?: string | null) => {
  const [state, setState] = useState<{
    key: string | null | undefined;
    overrides: TRequirementGridColumnWidths | null;
  }>(() => ({ key: resetKey, overrides: null }));
  const overrides = state.key === resetKey ? state.overrides : null;
  if (state.key !== resetKey) {
    setState({ key: resetKey, overrides: null });
  }
  const overridesRef = useRef(overrides);
  overridesRef.current = overrides;

  const getWidth = useCallback(
    (key: string, defaultWidth: number) => overrides?.[key] ?? defaultWidth,
    [overrides]
  );

  const startResize = useCallback(
    (key: string, snapshot: TRequirementGridColumnWidths, event: ReactMouseEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const base = { ...(overridesRef.current ?? snapshot) };
      const startWidth = base[key] ?? snapshot[key];
      if (startWidth === undefined) return;

      const minWidth = getRequirementResizeMinWidth(key);
      const originalCursor = document.body.style.cursor;
      const originalUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const handleMouseMove = (moveEvent: MouseEvent) => {
        setState({
          key: resetKey,
          overrides: {
            ...base,
            [key]: Math.max(minWidth, Math.round(startWidth + (moveEvent.clientX - startX))),
          },
        });
      };

      const handleMouseUp = () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
        document.body.style.cursor = originalCursor;
        document.body.style.userSelect = originalUserSelect;
      };

      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
    },
    [resetKey]
  );

  return { getWidth, startResize };
};

export const RequirementGridColumnResizer = ({
  onMouseDown,
}: {
  onMouseDown: (event: ReactMouseEvent<HTMLDivElement>) => void;
}) => (
  <div
    className="absolute top-0 right-0 z-[1] h-full w-2 cursor-col-resize"
    onMouseDown={onMouseDown}
    role="presentation"
  >
    <div className="absolute top-0 right-0 h-full w-px bg-transparent transition-colors group-hover/header:bg-accent-primary/50" />
  </div>
);

/**
 * 表头单元格。底线画在格子自己身上，不画在 thead 上 —— 见 REQUIREMENT_GRID_TABLE_CLASS：
 * 表格走 border-separate，行组（thead / tbody）上的 border 在这个模型下根本不渲染。
 * FLUSH 版不带内边距，留给自己要铺满整格底色的单元格（左固定的标题列就是）。
 *
 * 单列表头钉 44px，和正文行高对齐。表单子字段叶子行另盖成 28px（与分组条同高）。分组表头另走
 * REQUIREMENT_GRID_HEADER_GROUP_CELL_CLASS，不能套 h-11，否则两行叠成 88px，
 * 单列 rowSpan=2 会被一起拉高，列名漂在一格空白中间。
 */
const HEADER_CELL_BASE =
  "group/header relative h-11 border-r border-b border-strong bg-layer-1 text-left align-middle text-12 font-medium";
export const REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS = HEADER_CELL_BASE;
export const REQUIREMENT_GRID_HEADER_CELL_CLASS = `${HEADER_CELL_BASE} px-page-x`;
/** 表单分组名那一行：略高于细条，字号与叶子列对齐，行高仍靠 leading-none 压住。 */
export const REQUIREMENT_GRID_HEADER_GROUP_CELL_CLASS =
  "group/header relative h-7 border-r border-b border-strong bg-layer-1 text-center align-middle text-12 font-medium";
/**
 * 二级表头的叶子行：与分组条同高（h-7），有二级表头时盖掉叶子格的 h-11。
 * rowSpan 格高度改由两行相加，列名落在这条带里。
 */
const HEADER_FORM_LEAF_ROW_CLASS = "h-7";
const HEADER_CELL_SPANNED_CLASS = "!h-auto align-bottom";

/**
 * 正文单元格。横线走 border-b，竖线走 border-r，与工作项一致。
 *
 * 三档：
 * - BORDER：只有边框与字号，不定高也不带内边距。diff 网格用它 —— 那里的单元格是
 *   新旧值上下并排，钉死 44px 会把下半截切掉，且它自己有疏密切换。
 * - FLUSH：定高不带内边距，留给要自己铺满整格底色的单元格（左固定的标题列）。
 * - 默认：定高 + 内边距，绝大多数格子用这个。
 */
// overflow-hidden：定宽列（table-fixed + 144px）里长串文本不能溢出盖到下一列
const CELL_BORDER_BASE = "overflow-hidden border-r border-b border-subtle align-middle text-13 text-primary";
export const REQUIREMENT_GRID_CELL_BORDER_CLASS = CELL_BORDER_BASE;
export const REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS = `${CELL_BORDER_BASE} h-11`;
export const REQUIREMENT_GRID_BODY_CELL_CLASS = `${CELL_BORDER_BASE} h-11 px-page-x`;

/**
 * FLUSH 格子里「不该铺满」的内容自己补回内边距：只读值、开关、附件上传这类不是输入框的
 * 东西贴着格线反而难看。可编辑的输入控件走 FIELD_INPUT_CLASS.grid 那套铺满配方。
 *
 * 保持块级、不定高：垂直居中交给 td 的 align-middle，跟没拆内层 div 之前一个样；换成
 * flex + h-full 反而会让内层 truncate 的 span 变成不肯收缩的 flex item，长文本溢出去。
 *
 * 注意不能靠 cn() 往 REQUIREMENT_GRID_BODY_CELL_CLASS 后面补 px 来退回内边距 ——
 * twMerge 认不出 px-page-x 属于 px 组，盖不住（同 requirement-grid 里编号格那处注释）。
 */
export const REQUIREMENT_GRID_CELL_PAD_CLASS = "min-w-0 px-page-x";

/**
 * 可编辑格子的整格反馈：hover 底色与焦点描边画在格子（td）上，不画在控件上。
 *
 * 控件是 44px 定高，而带子表单行的需求会让内置列与根字段列 rowSpan 横跨好几行，格子
 * 高出好几倍 —— 状态画在控件上时就只占中间一截，上下够不着格线，露出两条空白。格子
 * 本身永远就是那个矩形，画在它身上天然铺满，控件多高都不用管。
 * 焦点靠 focus-within 冒上来：真正接收焦点的是里面的 input 或下拉按钮。
 *
 * 主信号是底色（hover 上灰、聚焦转白），描边只把「就是这一格」点出来，所以压到 1px
 * 并降透明度 —— 一屏十来列的密集表格里，2px 实心品牌蓝太抢。
 *
 * 用 accent-strong/60 而不是 accent-subtle：描边色只有 accent-strong 与 accent-subtle
 * 两档，而 accent-subtle 是 brand-300（浅色主题下 oklch 亮度 0.94，近乎白），1px 画在
 * 聚焦转白的底色上等于没画。降透明度才能同时做到「淡」和「看得见」。
 *
 * 描边用 outline 而不是 ring：横滚时左固定列会写 inline box-shadow 打投影，ring 也是
 * box-shadow，一滚就被盖掉，蓝框消失。outline 是另一条绘制通道，互不影响。
 * --outline-color-accent-strong 在 design token 里有定义，可以带透明度。
 */
export const REQUIREMENT_GRID_CELL_EDITABLE_CLASS =
  "hover:bg-layer-1 focus-within:bg-surface-1 focus-within:outline focus-within:outline-1 focus-within:-outline-offset-1 focus-within:outline-accent-strong/60";

/**
 * 表格本体。border-separate + border-spacing-0 是硬要求，不能换回 border-collapse。
 *
 * collapse 模型下格线归表格画、不归单元格画：左固定列一横滚就被 sticky 挪到别处，
 * 格线却留在原处（随即被右边的列盖住），冻结的编号 / 标题列于是一滚就整片没了线。
 * separate 模型下每个格子画自己的 border-r / border-b，跟着 sticky 一起走。
 * 每格只画右 + 下两条边、spacing 归零，线宽与 collapse 时一致，不会叠成双线。
 */
export const REQUIREMENT_GRID_TABLE_CLASS =
  "table-fixed border-separate border-spacing-0 bg-surface-1 text-left text-13";

/** 左固定列。z 值要压过普通单元格，否则横滚时被盖住 */
export const REQUIREMENT_GRID_STICKY_HEADER_CLASS = "left-0 z-[15] md:sticky";
export const REQUIREMENT_GRID_STICKY_BODY_CLASS = "left-0 z-10 bg-surface-1 md:sticky";

/** 动态固定列样式：仅在用户固定某列时按列施加，默认不固定 */
export const REQUIREMENT_GRID_PINNED_HEADER_CLASS = "bg-layer-1 md:sticky md:z-[15]";
export const REQUIREMENT_GRID_PINNED_BODY_CLASS = "bg-surface-1 md:sticky md:z-10";
export const REQUIREMENT_GRID_PINNED_EDGE_CLASS =
  "border-r border-r-strong [[data-grid-scrolled='true']_&]:md:shadow-[6px_0_12px_-4px_rgba(15,23,42,0.12)]";

/**
 * 固定列的行态叠层：外层 td 恒为实心 bg-surface-1 防止横滚透底，
 * 行悬停/选中/锁定着色通过 background-image 叠在实底上，与未固定列透出 tr 背景的合成色 100% 一致。
 */
export type TPinnedBodyTone = "default" | "selected" | "warning" | "danger";

const PINNED_TONE_OVERLAY_CLASS: Record<TPinnedBodyTone, string> = {
  default:
    "group-hover/requirement:bg-[image:linear-gradient(var(--bg-layer-transparent-hover),var(--bg-layer-transparent-hover))]",
  selected:
    "bg-[image:linear-gradient(color-mix(in_oklab,var(--bg-accent-primary)_5%,transparent),color-mix(in_oklab,var(--bg-accent-primary)_5%,transparent))] group-hover/requirement:bg-[image:linear-gradient(color-mix(in_oklab,var(--bg-accent-primary)_10%,transparent),color-mix(in_oklab,var(--bg-accent-primary)_10%,transparent))]",
  warning:
    "bg-[image:linear-gradient(color-mix(in_oklab,var(--bg-warning-subtle)_20%,transparent),color-mix(in_oklab,var(--bg-warning-subtle)_20%,transparent))]",
  danger:
    "bg-[image:linear-gradient(color-mix(in_oklab,var(--bg-danger-subtle)_25%,transparent),color-mix(in_oklab,var(--bg-danger-subtle)_25%,transparent))]",
};

export const getPinnedHeaderClass = (pin: TColumnPinState | undefined) =>
  pin?.isPinned ? cn(REQUIREMENT_GRID_PINNED_HEADER_CLASS, pin.isPinnedEdge && REQUIREMENT_GRID_PINNED_EDGE_CLASS) : "";

export const getPinnedBodyClass = (
  pin: TColumnPinState | undefined,
  options?: { tone?: TPinnedBodyTone; editable?: boolean }
) => {
  if (!pin?.isPinned) return "";
  const tone = options?.tone ?? "default";
  return cn(
    REQUIREMENT_GRID_PINNED_BODY_CLASS,
    PINNED_TONE_OVERLAY_CLASS[tone],
    // 可编辑单元格直接 hover / focus 时自身切 bg-layer-1 / bg-surface-1，清掉行级叠层避免叠重
    options?.editable && "hover:bg-[image:none] focus-within:bg-[image:none]",
    pin.isPinnedEdge && REQUIREMENT_GRID_PINNED_EDGE_CLASS
  );
};

export const getPinnedCellStyle = (
  pin: TColumnPinState | undefined,
  baseStyle?: React.CSSProperties
): React.CSSProperties | undefined => {
  if (!pin?.isPinned) {
    if (!baseStyle || baseStyle.left === undefined) return baseStyle;
    const { left: _unused, ...rest } = baseStyle;
    return rest;
  }
  return { ...baseStyle, left: pin.left };
};

/** 行底色。选中 / 悬停都不能撞上表头的 bg-layer-1，否则 sticky 表头会和行糊在一起 */
export const REQUIREMENT_GRID_ROW_CLASS =
  "bg-surface-1 transition-colors duration-150 hover:bg-layer-transparent-hover motion-reduce:transition-none";
export const REQUIREMENT_GRID_ROW_SELECTED_CLASS = "bg-accent-primary/5 hover:bg-accent-primary/10";

/**
 * 只读列表样式（项目需求页「全部」表格）：只画横线、不画竖线，与产品需求总览表
 * （products/requirements/requirement-default-view-grid.tsx 里的本地常量）同一套数值。
 * 带子表单 rowSpan 的类型字段表格仍走上面的 REQUIREMENT_GRID_* 网格线版本。
 */
export const REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS =
  "group/header relative h-10 border-b border-subtle bg-layer-1 text-left align-middle font-medium";
export const REQUIREMENT_LIST_HEADER_CELL_CLASS = `${REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS} px-page-x`;
export const REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS =
  "h-12 overflow-hidden border-b border-subtle align-middle text-14 text-primary";
export const REQUIREMENT_LIST_BODY_CELL_CLASS = `${REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS} px-page-x`;

/**
 * 表头里的「图标 + 列名」。
 *
 * 内置列的图标本来就定义在 REQUIREMENT_BUILTIN_COLUMNS 上（Type / AlignLeft /
 * CircleDot …），只是一直没被表头用上；自定义字段没有图标，留空即可。
 */
export const RequirementGridHeaderLabel = ({
  icon: Icon,
  label,
  isRequired,
}: {
  icon?: LucideIcon;
  label: string;
  isRequired?: boolean;
}) => (
  <span className="flex w-full min-w-0 items-center gap-1.5 text-12 font-medium text-tertiary">
    {Icon && <Icon className="size-3.5 shrink-0 text-placeholder" />}
    <span className="truncate">{label}</span>
    {isRequired && <span className="shrink-0 text-danger-primary">*</span>}
  </span>
);

/**
 * 表格滚动容器的挂钩：给出一个 ref 回调，外加容器宽度与左固定列的滚动投影。
 *
 * 用「回调 ref 存进 state」而不是 useRef —— 三个网格都会在加载态提前 return，
 * 滚动容器要等数据回来才挂载。ref 对象在那之前一直是 null，而依赖它的 effect
 * 又不会因为 ref.current 变了重跑，监听器就永远接不上。state 才会触发重跑。
 */
export const useRequirementGridScrollContainer = () => {
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const isScrolled = useRef(false);

  // 容器宽度：标题列要吃掉剩余宽度，就得知道容器有多宽。
  // 与 spreadsheet-table.tsx 同款 ResizeObserver + resize 兜底。
  useEffect(() => {
    if (!scrollContainer) return;

    const updateWidth = () => setContainerWidth(scrollContainer.clientWidth);
    updateWidth();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateWidth);
      return () => window.removeEventListener("resize", updateWidth);
    }
    const observer = new ResizeObserver(updateWidth);
    observer.observe(scrollContainer);
    return () => observer.disconnect();
  }, [scrollContainer]);

  /**
   * 横滚时给左固定列打一道投影，暗示右边还有内容被压在下面。
   *
   * 直接改 DOM style 而不是走 state —— 与工作项同理：滚动一像素就重渲染整张表
   * 的代价太大，而这里要改的只是若干个单元格的 box-shadow。
   *
   * 只要 4px 模糊、不给 y 偏移也不给扩散：冻结列的竖线本来就在（见
   * REQUIREMENT_GRID_TABLE_CLASS），边界靠线读，投影只补一点「下面还压着东西」的
   * 纵深，重了就成了浮在表格上的一层。扩散一旦大于 0，影子会从表头顶上和末行底下
   * 漏到表格外面糊成一片，也就是工作项那套要拿 ±22px 的 y 偏移去躲的东西。
   */
  useEffect(() => {
    if (!scrollContainer) return;

    const syncScrolled = () => {
      const hasScrolled = scrollContainer.scrollLeft > 0;
      if (hasScrolled === isScrolled.current && scrollContainer.dataset.gridScrolled !== undefined) return;
      isScrolled.current = hasScrolled;
      scrollContainer.dataset.gridScrolled = hasScrolled ? "true" : "false";

      scrollContainer.querySelectorAll<HTMLElement>("[data-requirement-sticky-cell]").forEach((cell) => {
        cell.style.boxShadow = hasScrolled ? "4px 0 4px 0 rgba(0, 0, 0, 0.05)" : "none";
      });
    };

    syncScrolled();
    scrollContainer.addEventListener("scroll", syncScrolled);
    return () => scrollContainer.removeEventListener("scroll", syncScrolled);
  }, [scrollContainer]);

  return { scrollContainer, setScrollContainer, containerWidth };
};

/**
 * 二级表头：非表单根字段 rowSpan=2，表单字段作分组表头、子字段排在第二行。
 * 分组行 28px、叶子行 40px；单列标题底对齐到叶子行，避免两行同高把一列表头撑成一块空高。
 * 首列与末列由调用方给（编辑态给编号等左固定列与「操作」，diff 模式给「变更」且没有末列）。
 */
type TRequirementGridBuiltinHeader = {
  key: string;
  /** 用于匹配 useRequirementColumnPinning 的叶子列 ID；省略时回退使用 key */
  pinId?: string;
  /** 排序字段 key；传 false 显式禁用排序，省略时默认取 pinId ?? key */
  sortKey?: string | false;
  className?: string;
  content: React.ReactNode;
  onResize?: (event: ReactMouseEvent<HTMLDivElement>) => void;
};

/** 统一列流里的一列：内置属性列或自定义根字段，顺序由调用方按类型布局归并好 */
export type TRequirementGridOrderedColumn =
  | { kind: "builtin"; header: TRequirementGridBuiltinHeader }
  | { kind: "field"; field: TRequirementField };

export const RequirementGridHeader = ({
  rootFields,
  showActionGutter,
  showFormRowNumber = false,
  renderFormRowNumberHeader,
  leadingHeader,
  leadingHeaders,
  builtinHeaders,
  orderedColumns,
  extraHeaders,
  trailingHeader,
  onFieldResize,
  pinning,
  sort,
  onSortChange,
}: {
  rootFields: TRequirementField[];
  showActionGutter: boolean;
  /**
   * 子表单每组开头是否留一列行号（它同时是拖拽把手）。
   * 刻意与 showActionGutter 分开：变更 diff 网格也开着沟槽（借那道格子放增删改标记），
   * 但它的表体没有行号格，跟着长一列就会整片错位。
   */
  showFormRowNumber?: boolean;
  renderFormRowNumberHeader?: (formField: TRequirementField) => React.ReactNode;
  /** 首列。stickyCell 让它参与左固定列的滚动投影（见 useRequirementGridScrollContainer） */
  leadingHeader?: {
    className: string;
    content: React.ReactNode;
    overlay?: React.ReactNode;
    triggerClassName?: string;
    flush?: boolean;
    style?: React.CSSProperties;
    stickyCell?: boolean;
    pinId?: string;
    sortKey?: string | false;
    onResize?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  };
  /** 多列左首簇（编号 / 模块 / 标题等）。有它时优先于 leadingHeader */
  leadingHeaders?: {
    key: string;
    pinId?: string;
    sortKey?: string | false;
    className: string;
    content: React.ReactNode;
    overlay?: React.ReactNode;
    triggerClassName?: string;
    flush?: boolean;
    style?: React.CSSProperties;
    stickyCell?: boolean;
    onResize?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  }[];
  /**
   * 结构性单列表头（来源编号、审批态这类不参与布局排序的列），恒排在统一列流之前。
   * 内置列永远是单列，不参与表单字段的二级表头跨列逻辑，所以只跟着 spanRows 走。
   */
  builtinHeaders?: TRequirementGridBuiltinHeader[];
  /**
   * 统一列流：内置属性列与自定义字段列按类型布局交叉排序。提供时替代 rootFields
   * 的第一行渲染，二级表头的表单对位也按它的顺序取。不提供则保持旧行为
   * （builtinHeaders 全在前、rootFields 在后）。
   */
  orderedColumns?: TRequirementGridOrderedColumn[];
  /** 字段列之后、操作列之前的附加列（产品需求的「变更 / 最后变更于」） */
  extraHeaders?: {
    key: string;
    pinId?: string;
    sortKey?: string | false;
    className: string;
    content: React.ReactNode;
    onResize?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  }[];
  trailingHeader?: { className: string; content: React.ReactNode };
  /** 自定义字段 / 表单子字段的列宽拖拽。分组表头和操作沟槽不走这里 */
  onFieldResize?: (fieldId: string, event: ReactMouseEvent<HTMLDivElement>) => void;
  /** 用户自定义左侧固定列引擎；传入后所有可固定表头自动支持菜单内冻结与动态 sticky */
  pinning?: TRequirementColumnPinning;
  /** 当前表头排序状态 */
  sort?: TRequirementSort;
  /** 表头排序变更回调；未传时仅展示冻结菜单（如有 pinning） */
  onSortChange?: (next: TRequirementSort) => void;
}) => {
  const { t } = useTranslation();
  const orderedRootFields = orderedColumns
    ? orderedColumns.flatMap((column) => (column.kind === "field" ? [column.field] : []))
    : rootFields;
  const formFields = orderedRootFields.filter((field) => field.field_type === "form");
  const hasFormFields = formFields.length > 0;
  const spanRows = hasFormFields ? 2 : 1;
  const spannedHeaderClass = spanRows > 1 ? HEADER_CELL_SPANNED_CLASS : undefined;
  const resolvedLeadingHeaders =
    leadingHeaders ??
    (leadingHeader ? [{ key: "leading", ...leadingHeader }] : []);

  const renderSpannedContent = (content: React.ReactNode) =>
    spanRows > 1 ? (
      <div className={cn("relative flex w-full min-w-0 items-center", HEADER_FORM_LEAF_ROW_CLASS)}>{content}</div>
    ) : (
      content
    );

  const renderBuiltinHeader = (header: TRequirementGridBuiltinHeader) => {
    const pinId = header.pinId ?? header.key;
    const pin = pinning?.getColumnPinState(pinId);
    const resolvedSortKey = header.sortKey === false ? undefined : (header.sortKey ?? pinId);
    const useFlush = Boolean(pin?.isPinnable || (resolvedSortKey && onSortChange));
    return (
      <th
        key={header.key}
        rowSpan={spanRows}
        className={cn(
          useFlush ? REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS : REQUIREMENT_GRID_HEADER_CELL_CLASS,
          header.className,
          spannedHeaderClass,
          getPinnedHeaderClass(pin)
        )}
        style={getPinnedCellStyle(pin)}
      >
        <RequirementColumnHeaderMenu
          sortable={Boolean(resolvedSortKey)}
          sortKey={resolvedSortKey}
          sort={sort}
          onSortChange={onSortChange}
          pin={pin}
          onTogglePin={pinning ? () => pinning.togglePinColumn(pinId) : undefined}
          spanned={spanRows > 1}
          flush={!useFlush}
        >
          {header.content}
        </RequirementColumnHeaderMenu>
        {header.onResize && <RequirementGridColumnResizer onMouseDown={header.onResize} />}
      </th>
    );
  };

  const renderFieldHeader = (field: TRequirementField) => {
    if (field.field_type === "form") {
      const leafIds = field.children.length
        ? [
            ...(showFormRowNumber ? [`${field.id}::row-number`] : []),
            ...field.children.map((child) => child.id),
            ...(showActionGutter ? [`${field.id}::gutter`] : []),
          ]
        : [field.id];
      if (pinning) {
        const segments = pinning.getGroupPinSegments(leafIds);
        return (
          <Fragment key={field.id}>
            {segments.map((seg, segIndex) => (
              <th
                key={`${field.id}-seg-${segIndex}`}
                colSpan={seg.colSpan}
                className={cn(
                  REQUIREMENT_GRID_HEADER_GROUP_CELL_CLASS,
                  "px-page-x",
                  seg.isPinned && REQUIREMENT_GRID_PINNED_HEADER_CLASS,
                  seg.isPinned && seg.isEdge && REQUIREMENT_GRID_PINNED_EDGE_CLASS
                )}
                style={seg.isPinned ? { left: seg.left } : undefined}
              >
                {seg.showLabel && (
                  <span
                    className={cn(
                      "truncate text-12 font-medium leading-none",
                      seg.isPinned || segments.length === 1 ? "text-tertiary" : "text-placeholder"
                    )}
                  >
                    {field.name}
                  </span>
                )}
              </th>
            ))}
          </Fragment>
        );
      }
      return (
        <th
          key={field.id}
          colSpan={getFormColumnCount(field, showActionGutter, showFormRowNumber)}
          className={cn(REQUIREMENT_GRID_HEADER_GROUP_CELL_CLASS, "px-page-x")}
        >
          <span className="truncate text-12 font-medium leading-none text-tertiary">{field.name}</span>
        </th>
      );
    }
    const pin = pinning?.getColumnPinState(field.id);
    const fieldSortable = isRequirementFieldSortable(field.field_type);
    const useFlush = Boolean(pin?.isPinnable || (fieldSortable && onSortChange));
    return (
      <th
        key={field.id}
        rowSpan={spanRows}
        className={cn(
          useFlush ? REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS : REQUIREMENT_GRID_HEADER_CELL_CLASS,
          spannedHeaderClass,
          getPinnedHeaderClass(pin)
        )}
        style={getPinnedCellStyle(pin)}
      >
        <RequirementColumnHeaderMenu
          sortable={fieldSortable}
          sortKey={field.id}
          sort={sort}
          onSortChange={onSortChange}
          pin={pin}
          onTogglePin={pinning ? () => pinning.togglePinColumn(field.id) : undefined}
          spanned={spanRows > 1}
          flush={!useFlush}
        >
          <RequirementGridHeaderLabel label={field.name} isRequired={field.is_required} />
        </RequirementColumnHeaderMenu>
        {onFieldResize && (
          <RequirementGridColumnResizer onMouseDown={(event) => onFieldResize(field.id, event)} />
        )}
      </th>
    );
  };

  return (
    <thead className="sticky top-0 z-[12] text-12 font-medium">
      <tr>
        {resolvedLeadingHeaders.map((header) => {
          const pinId = header.pinId ?? header.key;
          const pin = pinning?.getColumnPinState(pinId);
          const resolvedSortKey =
            header.sortKey === false ? undefined : (header.sortKey ?? (pin?.isPinnable ? pinId : undefined));
          const isInteractive = Boolean(pin?.isPinnable || (resolvedSortKey && onSortChange));
          return (
            <th
              key={header.key}
              rowSpan={spanRows}
              className={cn(header.className, spannedHeaderClass, getPinnedHeaderClass(pin))}
              style={pinning ? getPinnedCellStyle(pin, header.style) : header.style}
              data-requirement-sticky-cell={!pinning && header.stickyCell ? "" : undefined}
            >
              {isInteractive ? (
                <RequirementColumnHeaderMenu
                  sortable={Boolean(resolvedSortKey)}
                  sortKey={resolvedSortKey}
                  sort={sort}
                  onSortChange={onSortChange}
                  pin={pin}
                  onTogglePin={pinning ? () => pinning.togglePinColumn(pinId) : undefined}
                  spanned={spanRows > 1}
                  overlay={header.overlay}
                  triggerClassName={header.triggerClassName}
                  flush={header.flush}
                >
                  {header.content}
                </RequirementColumnHeaderMenu>
              ) : (
                renderSpannedContent(
                  <>
                    {header.content}
                    {header.overlay}
                  </>
                )
              )}
              {header.onResize && <RequirementGridColumnResizer onMouseDown={header.onResize} />}
            </th>
          );
        })}
        {builtinHeaders?.map(renderBuiltinHeader)}
        {orderedColumns
          ? orderedColumns.map((column) =>
              column.kind === "builtin" ? renderBuiltinHeader(column.header) : renderFieldHeader(column.field)
            )
          : rootFields.map(renderFieldHeader)}
        {extraHeaders?.map((header) => {
          const pinId = header.pinId ?? header.key;
          const pin = pinning?.getColumnPinState(pinId);
          const resolvedSortKey = header.sortKey === false ? undefined : (header.sortKey ?? (pin?.isPinnable ? pinId : undefined));
          const isInteractive = Boolean(pin?.isPinnable || (resolvedSortKey && onSortChange));
          return (
            <th
              key={header.key}
              rowSpan={spanRows}
              className={cn(
                isInteractive ? REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS : header.className,
                isInteractive && header.className,
                spannedHeaderClass,
                getPinnedHeaderClass(pin)
              )}
              style={getPinnedCellStyle(pin)}
            >
              {isInteractive ? (
                <RequirementColumnHeaderMenu
                  sortable={Boolean(resolvedSortKey)}
                  sortKey={resolvedSortKey}
                  sort={sort}
                  onSortChange={onSortChange}
                  pin={pin}
                  onTogglePin={pinning ? () => pinning.togglePinColumn(pinId) : undefined}
                  spanned={spanRows > 1}
                  flush={header.className.includes("px-")}
                >
                  {header.content}
                </RequirementColumnHeaderMenu>
              ) : (
                renderSpannedContent(header.content)
              )}
              {header.onResize && <RequirementGridColumnResizer onMouseDown={header.onResize} />}
            </th>
          );
        })}
        {trailingHeader && (
          <th rowSpan={spanRows} className={cn(trailingHeader.className, spannedHeaderClass)}>
            {renderSpannedContent(trailingHeader.content)}
          </th>
        )}
      </tr>
      {hasFormFields && (
        <tr>
          {formFields.map((field) =>
            field.children.length ? (
              <Fragment key={field.id}>
                {showFormRowNumber &&
                  (() => {
                    const rowNumPin = pinning?.getColumnPinState(`${field.id}::row-number`);
                    return (
                      <th
                        className={cn(
                          "group/subnum-header",
                          REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS,
                          HEADER_FORM_LEAF_ROW_CLASS,
                          "px-1 text-center font-medium text-tertiary",
                          getPinnedHeaderClass(rowNumPin)
                        )}
                        style={getPinnedCellStyle(rowNumPin)}
                      >
                        {renderFormRowNumberHeader
                          ? renderFormRowNumberHeader(field)
                          : t("requirement_grid.data.row_number")}
                      </th>
                    );
                  })()}
                {field.children.map((child) => {
                  const childPin = pinning?.getColumnPinState(child.id);
                  const useFlush = Boolean(childPin?.isPinnable);
                  return (
                    <th
                      key={child.id}
                      className={cn(
                        useFlush ? REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS : REQUIREMENT_GRID_HEADER_CELL_CLASS,
                        HEADER_FORM_LEAF_ROW_CLASS,
                        "font-normal",
                        getPinnedHeaderClass(childPin)
                      )}
                      style={getPinnedCellStyle(childPin)}
                    >
                      <RequirementColumnHeaderMenu
                        sortable={false}
                        pin={childPin}
                        onTogglePin={pinning ? () => pinning.togglePinColumn(child.id) : undefined}
                        flush={!useFlush}
                      >
                        <RequirementGridHeaderLabel label={child.name} isRequired={child.is_required} />
                      </RequirementColumnHeaderMenu>
                      {onFieldResize && (
                        <RequirementGridColumnResizer onMouseDown={(event) => onFieldResize(child.id, event)} />
                      )}
                    </th>
                  );
                })}
                {showActionGutter &&
                  (() => {
                    const gutterPin = pinning?.getColumnPinState(`${field.id}::gutter`);
                    return (
                      <th
                        aria-hidden
                        className={cn(
                          REQUIREMENT_GRID_HEADER_CELL_CLASS,
                          HEADER_FORM_LEAF_ROW_CLASS,
                          "px-0.5",
                          getPinnedHeaderClass(gutterPin)
                        )}
                        style={getPinnedCellStyle(gutterPin)}
                      />
                    );
                  })()}
              </Fragment>
            ) : (
              (() => {
                const emptyPin = pinning?.getColumnPinState(field.id);
                const useFlush = Boolean(emptyPin?.isPinnable);
                return (
                  <th
                    key={`${field.id}-empty`}
                    className={cn(
                      useFlush ? REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS : REQUIREMENT_GRID_HEADER_CELL_CLASS,
                      HEADER_FORM_LEAF_ROW_CLASS,
                      "font-normal text-placeholder",
                      getPinnedHeaderClass(emptyPin)
                    )}
                    style={getPinnedCellStyle(emptyPin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable={false}
                      pin={emptyPin}
                      onTogglePin={pinning ? () => pinning.togglePinColumn(field.id) : undefined}
                      flush={!useFlush}
                    >
                      {t("requirement_fields.fields.no_children")}
                    </RequirementColumnHeaderMenu>
                  </th>
                );
              })()
            )
          )}
        </tr>
      )}
    </thead>
  );
};

/**
 * 字段控件的两套底色配方。内置字段（BuiltinCellEditor）也从这里取，免得两边漂移。
 *
 * 两套现在都是静息无底色，只在 hover / focus 时显形。
 *
 * grid 铺满整格：控件自己吃掉 44px 行高和 px-page-x 的左右内边距，格子（td）改用
 * REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS 不带内边距。这样文字贴着格线排，不再是一个
 * 浮在格子中间、四周围一圈空白的圆角小方框 —— 那既浪费了 160px 列宽里 43px 的横向
 * 空间，格线与方框两套矩形也互相打架。与工作项电子表格同一套（见 issue-layouts/
 * spreadsheet 的 issue-column.tsx：td 不带 padding，列组件自己铺满 + px-page-x）。
 * 注意 grid 这套只管排版，hover 底色与焦点描边归格子管（见
 * REQUIREMENT_GRID_CELL_EDITABLE_CLASS）—— 控件定高，rowSpan 撑高的格子里画不满。
 * detail：标签已经把可编辑性说清楚了，再铺一层底色就是噪音 —— 与工作项详情侧栏
 * 对齐（见 issues/issue-detail/sidebar.tsx，全部 transparent-with-text，静息无底色）。
 * 左右用 -mx-2 抵掉控件内边距，值和字段名齐左；hover / 焦点框仍留着 px-2。
 */
export const FIELD_INPUT_CLASS = {
  grid: "h-11 w-full min-w-0 rounded-none border-0 bg-transparent px-page-x text-14 text-primary outline-none placeholder:text-placeholder",
  detail:
    "h-8 w-full min-w-0 -mx-2 rounded-md border border-transparent bg-transparent px-2 text-body-xs-medium text-primary transition-colors duration-150 outline-none placeholder:text-placeholder hover:bg-layer-transparent-hover focus:border-accent-primary focus:bg-surface-1 motion-reduce:transition-none",
  // 建行弹窗：与工作项 ExtraFieldControl（compact=false）同皮 —— Input/下拉都是
  // border-subtle-1 + bg-layer-2，不要再铺一层更硬的 border-subtle / surface-1。
  modal:
    "h-[38px] w-full min-w-0 rounded-md border-[0.5px] border-subtle-1 bg-layer-2 px-3 py-2 text-13 text-primary outline-none placeholder:text-tertiary focus:border-accent-primary motion-reduce:transition-none",
} as const;

/**
 * 建行弹窗曾用过的无边框大标题样式。标题已改用 @plane/ui Input（与工作项一致），
 * 仍导出以免其它入口误用旧常量时报找不到。
 */
export const FIELD_HEADLINE_INPUT_CLASS =
  "h-auto w-full min-w-0 border-none bg-transparent p-0 text-18 leading-7 font-medium text-primary outline-none placeholder:font-normal placeholder:text-placeholder";

/** 下拉按钮版：要用 ! 盖掉 @plane/ui 自带的边框 */
export const FIELD_DROPDOWN_CLASS = {
  grid: "h-11 w-full min-w-0 rounded-none !border-0 bg-transparent px-page-x",
  compact:
    "h-7 w-full min-w-0 border !border-subtle-1 bg-layer-2 px-2 transition-colors duration-150 hover:!border-strong focus:!border-accent-strong focus:bg-surface-1 motion-reduce:transition-none",
  detail:
    "h-8 w-full min-w-0 -mx-2 border !border-transparent bg-transparent px-2 text-body-xs-medium transition-colors duration-150 hover:bg-layer-transparent-hover focus:!border-accent-primary focus:bg-surface-1 motion-reduce:transition-none",
  modal:
    "h-[38px] w-full min-w-0 border-[0.5px] !border-subtle-1 bg-layer-2 px-3 transition-colors duration-150 hover:!border-strong focus:!border-accent-primary motion-reduce:transition-none",
} as const;

/** MultiSelectDropdown 走 buttonContainerClassName，没有 ! 之争。原生 button 默认居中，必须显式 text-left。 */
const MULTI_SELECT_CLASS = {
  grid: "flex h-11 w-full min-w-0 items-center rounded-none border-0 bg-transparent px-page-x text-left",
  compact:
    "flex h-7 w-full min-w-0 items-center rounded-md border border-subtle-1 bg-layer-2 px-2 text-left transition-colors duration-150 hover:border-strong focus:border-accent-strong focus:bg-surface-1 motion-reduce:transition-none",
  detail:
    "flex h-8 w-full min-w-0 -mx-2 items-center rounded-md border border-transparent bg-transparent px-2 text-left text-body-xs-medium transition-colors duration-150 hover:bg-layer-transparent-hover focus:border-accent-primary focus:bg-surface-1 motion-reduce:transition-none",
  modal:
    "flex h-[38px] w-full min-w-0 items-center rounded-md border-[0.5px] border-subtle-1 bg-layer-2 px-3 text-left transition-colors duration-150 hover:border-strong focus:border-accent-primary motion-reduce:transition-none",
} as const;

/**
 * 单个自定义字段的编辑器。与内置列的 BuiltinCellEditor 并列，调用方按列来源二选一。
 *
 * 网格与需求详情共用同一份控件，改一次两处同时生效 —— 两边对同一个字段类型给出
 * 不同的输入方式，是这类表单最容易积累的不一致。
 */
export const LeafEditor = ({
  field,
  value,
  workspaceSlug,
  entityId,
  onChange,
  onUpload,
  onRemoveAsset,
  onAssetUpload,
  variant = "grid",
  deferTextCommit,
  siblings,
}: {
  field: TRequirementField;
  value: TRequirementValue | undefined;
  workspaceSlug: string;
  /** 与本字段同级的值，动态取值字段据此找到它的取值规则（见 resolveSiblingRule） */
  siblings?: TRequirementData;
  /** 富文本内联资源的归属实体：产品或标准库 id（后端只认这两种，详情页也不能传需求 id） */
  entityId: string;
  onChange: (value: TRequirementValue) => void;
  onUpload: (file: globalThis.File, imageOnly: boolean) => Promise<TRequirementAssetRef>;
  onRemoveAsset?: (assetId: string) => void;
  /** 网格草稿把富文本里上传的资源登记为待提交，取消编辑时统一清理 */
  onAssetUpload?: (assetId: string) => void;
  /**
   * detail 直接内联完整编辑器；grid 只有 160px 列宽，简单内容内联改、复杂内容走弹窗。
   * compact 与 grid 同为表格单元格（同样有列头、同样走弹窗改长文本），只是宿主格子自带
   * 内边距、行更矮 —— 详情页里那张子表单小表就是它，控件在那儿不铺满。
   */
  variant?: "grid" | "compact" | "detail" | "modal";
  /**
   * 文本字段是否延后到失焦再提交。默认跟随 variant，但两者不是一回事：
   * 网格的 onChange 只写 draftRows（逐字符是对的，isDirty 要靠它），详情页与
   * 详情页里的子表单则是 onChange 即一次整行 PATCH，必须先落草稿。
   */
  deferTextCommit?: boolean;
}) => {
  const { t } = useTranslation();
  // 表格形态（grid / compact）头上就有列名，空值不必再写「请选择」这类占位提示
  const isTableCell = variant === "grid" || variant === "compact";
  const valueTextClass =
    variant === "detail" ? "text-body-xs-medium" : variant === "compact" ? "text-12" : "text-13";
  const rule = resolveSiblingRule(field, siblings);
  // 编辑态不靠值去猜：控件形态只跟当前规则走，不能因为旧值是 HTML 就放出富文本编辑器
  const isRichText = field.field_type === "rich_text" || (rule?.state === "ready" && rule.rule.rich);
  // 规则写成「图片」的动态取值，上传与缩略图复用图片字段那一套
  const isImageRule = rule?.state === "ready" && rule.rule.image;
  const isImage = field.field_type === "image" || isImageRule;
  if (field.field_type === "rule") {
    return <RequirementRuleEditor value={value} onChange={onChange} variant={variant} />;
  }
  if (rule && !isRichText && !isImageRule) {
    return (
      <RequirementRuleValueEditor
        field={field}
        value={value}
        rule={rule}
        onChange={onChange}
        variant={variant}
        deferCommit={deferTextCommit ?? variant === "detail"}
      />
    );
  }
  if (field.field_type === "boolean") {
    // 撑到和其它编辑器一样的行高：裸开关只有 16px 高，夹在一排控件里会矮一截。
    // 开关不是输入框，铺满整格没有意义，grid 下自己补回格子的 px-page-x
    return (
      <div className={cn("flex min-w-0 items-center", variant === "grid" ? "h-11 px-page-x" : "h-8")}>
        <ToggleSwitch value={Boolean(value)} onChange={() => onChange(!value)} size="sm" />
      </div>
    );
  }
  if (field.field_type === "select") {
    const options = getRequirementSelectOptions(field);
    const placeholder = field.config.placeholder ?? t("requirement_grid.data.select_option");
    // 建行弹窗跟工作项 ExtraFieldControl（compact=false）走同一套下拉皮
    const isModal = variant === "modal";
    // 网格有列头，空值不必再写「请选择」；详情抽屉和弹窗没有格子线，空着要看得见
    const emptyLabel = isTableCell ? "" : placeholder;
    if (getRequirementSelectMode(field) === "multiple") {
      const currentValue = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
      const dropdownOptions: TDropdownOption[] = options.map((option) => ({
        value: option.id,
        data: option,
      }));
      return (
        <MultiSelectDropdown
          containerClassName="w-full min-w-0"
          value={currentValue}
          onChange={(nextValue) => onChange(nextValue)}
          options={dropdownOptions}
          keyExtractor={(option) => option.value}
          renderItem={({ value: optionId, selected }) => (
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="truncate text-13">
                {options.find((option) => option.id === optionId)?.label ?? optionId}
              </span>
              {selected && <Check className="size-3.5 shrink-0 text-accent-primary" />}
            </div>
          )}
          buttonContent={(_isOpen, selectedValue) => {
            const selectedIds = (selectedValue as string[] | undefined) ?? [];
            const labels = selectedIds
              .map((optionId) => options.find((option) => option.id === optionId)?.label)
              .filter(Boolean);
            const empty = labels.length === 0;
            return (
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  valueTextClass,
                  empty ? (isModal ? "text-tertiary" : "text-placeholder") : "text-primary"
                )}
              >
                {empty ? emptyLabel : labels.join(", ")}
              </span>
            );
          }}
          buttonContainerClassName={
            isModal
              ? "w-full rounded border-[0.5px] border-strong px-3 py-2 text-left"
              : MULTI_SELECT_CLASS[variant]
          }
          optionsContainerClassName="w-60"
          disableSearch={options.length <= 8}
          disableSorting
        />
      );
    }

    const selectedId = typeof value === "string" ? value : null;
    const selectedOption = options.find((option) => option.id === selectedId);
    const clearLabel = t("requirement_grid.data.clear_selection");
    const searchOptions: ICustomSearchSelectOption[] = [
      ...(!field.is_required
        ? [
            {
              value: null,
              query: clearLabel,
              content: <span className="text-13 text-secondary">{clearLabel}</span>,
            },
          ]
        : []),
      ...options.map((option) => ({
        value: option.id,
        query: option.label,
        content: <span className="truncate text-13">{option.label}</span>,
      })),
    ];
    return (
      <CustomSearchSelect
        value={selectedId}
        onChange={(nextValue: string | null) => onChange(nextValue)}
        options={searchOptions}
        label={
          <span
            className={cn(
              "min-w-0 truncate",
              valueTextClass,
              selectedOption ? "text-primary" : isModal ? "text-tertiary" : "text-placeholder"
            )}
          >
            {selectedOption?.label ?? emptyLabel}
          </span>
        }
        className="w-full min-w-0"
        // modal 不盖自定义边框，沿用 CustomSearchSelect input 默认皮（与 ExtraFieldControl 一致）
        buttonClassName={isModal ? "w-full" : FIELD_DROPDOWN_CLASS[variant]}
        optionsClassName="z-50 w-60"
        maxHeight="lg"
        noChevron={isTableCell && !selectedOption}
        searchPlaceholder={t("requirement_fields.builder.search_options_placeholder")}
        noResultsMessage={t("requirement_fields.builder.no_matching_options")}
        input
      />
    );
  }
  if (field.field_type === "member") {
    return (
      <MemberDropdown
        multiple={false}
        value={typeof value === "string" ? value : null}
        onChange={(memberId) => onChange(memberId)}
        // 网格铺满整格后可编辑性交给 hover 底色，再画一圈按钮边框就又变回浮在格子里的小方框；
        // compact 的格子没铺满，仍靠边框告诉人这里能点
        buttonVariant={variant === "grid" || variant === "detail" ? "transparent-with-text" : "border-with-text"}
        // modal 高度/内边距与 ExtraFieldControl（compact=false）的 user 字段一致
        buttonClassName={
          variant === "modal"
            ? "!h-[38px] !w-full !rounded !px-3 !py-2 !text-13"
            : cn(
                FIELD_DROPDOWN_CLASS[variant],
                variant === "detail"
                  ? "text-body-xs-medium"
                  : variant === "compact"
                    ? "text-12"
                    : "text-14"
              )
        }
        buttonContainerClassName="w-full min-w-0"
        // 网格有列头，空值不必再写「选择成员」；与上面选择器的 emptyLabel 同一口径
        placeholder={isTableCell ? "" : (field.config.placeholder ?? t("requirement_grid.data.select_member"))}
        showUserDetails
      />
    );
  }
  if (field.field_type === "parsed_attachment") {
    return (
      <ObservedRequirementParsedAttachmentEditor
        field={field}
        value={value}
        workspaceSlug={workspaceSlug}
        variant={variant}
        deferCommit={deferTextCommit ?? variant === "detail"}
        onChange={onChange}
      />
    );
  }
  if (field.field_type === "attachment") {
    const assets = ruleValueAssets(value);
    return (
      <RequirementCustomAttachmentEditor
        fieldName={field.name}
        assets={assets}
        workspaceSlug={workspaceSlug}
        entityId={entityId}
        variant={variant}
        onChange={onChange}
        onUpload={onUpload}
        onRemoveAsset={onRemoveAsset}
        onAssetUpload={onAssetUpload}
      />
    );
  }
  if (isImage) {
    // 规则改成「图片」之前填的文字不是资产，逐项认（附件 / 图片字段的值本来就全是资产）
    const assets = ruleValueAssets(value);
    const removeAsset = (assetId: string) => {
      onRemoveAsset?.(assetId);
      onChange(assets.filter((item) => item.asset_id !== assetId));
    };
    return (
      <div className={cn("flex w-full min-w-0 flex-col gap-1", variant === "grid" && "px-page-x py-1.5")}>
        <RequirementEditableImages assets={assets} workspaceSlug={workspaceSlug} onRemove={removeAsset} />
        <label
          className={cn(
            "inline-flex h-8 w-full min-w-0 cursor-pointer items-center justify-center gap-1 truncate rounded-md border border-dashed border-subtle bg-transparent px-1.5 text-secondary transition-colors duration-150 hover:border-accent-subtle hover:bg-layer-1 hover:text-primary motion-reduce:transition-none",
            variant === "detail" ? "text-body-xs-medium" : "text-12"
          )}
        >
          <Paperclip className="size-3 shrink-0" />
          <span className="truncate">{t("requirement_grid.data.upload_image")}</span>
          <input
            type="file"
            className="sr-only"
            accept="image/*"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void onUpload(file, true).then((asset) => onChange([...assets, asset]));
              event.target.value = "";
            }}
          />
        </label>
      </div>
    );
  }
  if (isRichText) {
    const ruleHint = rule?.state === "ready" ? rule.rule.hint : "";
    const richTextProps = {
      workspaceSlug,
      entityId,
      editorId: `requirement-field-${field.id}`,
      value: typeof value === "string" ? value : "",
      onChange,
      placeholder: ruleHint || field.config.placeholder,
      onAssetUpload,
    };
    return variant === "detail" ? (
      <RequirementRichTextEditor
        key={richTextProps.placeholder ?? ""}
        {...richTextProps}
        containerClassName="-ml-3 min-h-8 border-none pt-1"
      />
    ) : (
      <RequirementRichTextCell {...richTextProps} label={field.name} variant={variant} deferCommit={deferTextCommit} />
    );
  }
  // 单行文本也带展开按钮：160px 列宽下一句稍长的话就看不全，与富文本单元格同一套外壳
  return (
    <RequirementTextCell
      value={typeof value === "string" ? value : ""}
      onChange={onChange}
      label={field.name}
      placeholder={variant === "detail" ? (field.config.placeholder ?? field.name) : undefined}
      variant={variant}
      deferCommit={deferTextCommit ?? variant === "detail"}
    />
  );
};
