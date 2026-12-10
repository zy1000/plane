import type { ReactNode } from "react";
import type { TProductSet, TProductSetListMember } from "@plane/types";
import { Avatar } from "@plane/ui";
import { getFileURL, renderFormattedDateTime } from "@plane/utils";

const I18N = "workspace_product_sets";

const UserCell = ({ user }: { user: TProductSet["owner_detail"] | null | undefined }) => (
  <div className="flex min-w-0 items-center gap-2">
    <Avatar size="sm" name={user?.display_name} src={getFileURL(user?.avatar_url ?? "")} showTooltip={false} />
    <span className="truncate text-13 text-primary">{user?.display_name ?? "-"}</span>
  </div>
);

const TEXT_CELL = "truncate text-13 text-secondary";
const COUNT_CELL = "text-right text-13 text-primary tabular-nums";
const DATE_CELL = "truncate text-13 text-secondary tabular-nums";

export type TProductSetColumnKey =
  | "short_name"
  | "code"
  | "identifier"
  | "product_template"
  | "requirements"
  | "cases"
  | "open_defects"
  | "owner"
  | "created_by"
  | "created_at"
  | "updated_by"
  | "updated_at";

type TProductSetColumn = {
  key: TProductSetColumnKey;
  label: string;
  /** 默认列宽 px，可在表头拖宽 / 拖窄 */
  width: number;
  align?: "right";
  cellClassName: string;
  /** 产品集行与集内产品行共用（产品集行的字段是集内产品行的超集） */
  render: (row: TProductSetListMember) => ReactNode;
};

/**
 * 名称列与操作列常驻，不进「显示属性」。
 * 名称列与中间各列都能拖宽；操作列吃剩余宽度（在最右边，拖哪一列都是它让出 / 补上空间，拖动边缘才跟手）。
 */
export const PRODUCT_SET_NAME_KEY = "name";
export const PRODUCT_SET_NAME_WIDTH = 320;
/** 箭头 + 图标 + 「N 个产品」徽标放得下 */
export const PRODUCT_SET_NAME_MIN_WIDTH = 200;
export const PRODUCT_SET_COLUMN_MIN_WIDTH = 60;
export const PRODUCT_SET_ACTIONS_MIN_WIDTH = 176;

/** 产品集列表中间可开关的列，顺序即表格列序 */
export const PRODUCT_SET_COLUMNS: TProductSetColumn[] = [
  {
    key: "short_name",
    label: "workspace_products.fields.short_name",
    width: 140,
    cellClassName: TEXT_CELL,
    render: (row) => <span title={row.short_name ?? undefined}>{row.short_name || "-"}</span>,
  },
  {
    key: "code",
    label: `${I18N}.fields.code`,
    width: 144,
    cellClassName: TEXT_CELL,
    render: (row) => <span title={row.code}>{row.code || "-"}</span>,
  },
  {
    key: "identifier",
    label: `${I18N}.fields.identifier`,
    width: 128,
    cellClassName: "truncate text-13 text-secondary tabular-nums",
    render: (row) => row.identifier,
  },
  {
    key: "product_template",
    label: "workspace_products.product_template.label",
    width: 112,
    cellClassName: TEXT_CELL,
    render: (row) => row.product_template_detail?.name || "-",
  },
  {
    key: "requirements",
    label: `${I18N}.fields.requirements`,
    width: 80,
    align: "right",
    cellClassName: COUNT_CELL,
    render: (row) => row.requirement_count,
  },
  {
    key: "cases",
    label: `${I18N}.fields.cases`,
    width: 80,
    align: "right",
    cellClassName: COUNT_CELL,
    render: (row) => row.case_count,
  },
  {
    key: "open_defects",
    label: `${I18N}.fields.open_defects`,
    width: 112,
    align: "right",
    cellClassName: COUNT_CELL,
    render: (row) => row.open_defect_count,
  },
  {
    key: "owner",
    label: `${I18N}.fields.owner`,
    width: 144,
    cellClassName: "",
    render: (row) => <UserCell user={row.owner_detail} />,
  },
  {
    key: "created_by",
    label: `${I18N}.fields.created_by`,
    width: 128,
    cellClassName: "",
    render: (row) => <UserCell user={row.created_by_detail} />,
  },
  {
    key: "created_at",
    label: `${I18N}.fields.created_at`,
    width: 160,
    cellClassName: DATE_CELL,
    render: (row) => renderFormattedDateTime(row.created_at) || "-",
  },
  {
    key: "updated_by",
    label: `${I18N}.fields.updated_by`,
    width: 128,
    cellClassName: "",
    // 新建后没改过时 updated_by 为空，最后修改人就是创建人
    render: (row) => <UserCell user={row.updated_by_detail ?? row.created_by_detail} />,
  },
  {
    key: "updated_at",
    label: `${I18N}.fields.updated_at`,
    width: 160,
    cellClassName: DATE_CELL,
    render: (row) => renderFormattedDateTime(row.updated_at) || "-",
  },
];

export type TProductSetDisplayProperties = Record<TProductSetColumnKey, boolean>;

/** 默认不显示编号、最后修改人、修改时间 */
export const DEFAULT_PRODUCT_SET_DISPLAY_PROPERTIES: TProductSetDisplayProperties = {
  short_name: true,
  code: true,
  identifier: false,
  product_template: true,
  requirements: true,
  cases: true,
  open_defects: true,
  owner: true,
  created_by: true,
  created_at: true,
  updated_by: false,
  updated_at: false,
};

export const PRODUCT_SET_DEFAULT_WIDTHS: Record<string, number> = {
  [PRODUCT_SET_NAME_KEY]: PRODUCT_SET_NAME_WIDTH,
  ...Object.fromEntries(PRODUCT_SET_COLUMNS.map((column) => [column.key, column.width])),
};
