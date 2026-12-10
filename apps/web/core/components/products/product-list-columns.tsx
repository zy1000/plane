import type { ReactNode } from "react";
import type { TProduct } from "@plane/types";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { DateCell, EmptyCell, TextCell, UserCell } from "@/components/project/table/columns";

const I18N = "workspace_products";

const DictionaryCell = ({ item }: { item: TProduct["stage_detail"] }) =>
  item ? (
    <DictionaryValueTag label={item.label} color={resolveDictionaryItemColor(item)} className="text-xs" />
  ) : (
    <EmptyCell />
  );

export type TProductColumnKey =
  | "short_name"
  | "code"
  | "identifier"
  | "product_template"
  | "product_set"
  | "stage"
  | "category"
  | "status"
  | "hardware_level"
  | "structure_level"
  | "software_level"
  | "owner"
  | "project_lead"
  | "test_lead"
  | "reviewers"
  | "model_number"
  | "external_model"
  | "start_date"
  | "o_phase_close_date"
  | "v_phase_close_date"
  | "created_at"
  | "updated_at";

type TProductColumn = {
  key: TProductColumnKey;
  label: string;
  /** 默认列宽 px，可在表头拖宽 / 拖窄 */
  width: number;
  render: (product: TProduct) => ReactNode;
};

/**
 * 名称列（左固定）与操作列常驻，不进「显示属性」。
 * 名称列与中间各列都能拖宽；操作列吃剩余宽度（在最右边，拖哪一列都是它让出 / 补上空间，拖动边缘才跟手）。
 */
export const PRODUCT_NAME_KEY = "name";
export const PRODUCT_NAME_WIDTH = 320;
export const PRODUCT_NAME_MIN_WIDTH = 200;
export const PRODUCT_COLUMN_MIN_WIDTH = 60;
export const PRODUCT_ACTIONS_MIN_WIDTH = 160;

/** 产品列表中间可开关的列，顺序即表格列序；字段全部来自列表接口 */
export const PRODUCT_COLUMNS: TProductColumn[] = [
  { key: "short_name", label: `${I18N}.fields.short_name`, width: 140, render: (p) => <TextCell value={p.short_name} /> },
  { key: "code", label: `${I18N}.fields.code`, width: 168, render: (p) => <TextCell value={p.code} /> },
  { key: "identifier", label: `${I18N}.fields.identifier`, width: 112, render: (p) => <TextCell value={p.identifier} /> },
  {
    key: "product_template",
    label: `${I18N}.product_template.label`,
    width: 120,
    render: (p) => <TextCell value={p.product_template_detail?.name} />,
  },
  {
    key: "product_set",
    label: "workspace_product_sets.fields.product_set",
    width: 160,
    render: (p) => <TextCell value={p.product_set_detail?.name} />,
  },
  { key: "stage", label: `${I18N}.fields.stage`, width: 112, render: (p) => <DictionaryCell item={p.stage_detail} /> },
  {
    key: "category",
    label: `${I18N}.fields.category`,
    width: 120,
    render: (p) => <DictionaryCell item={p.category_detail} />,
  },
  { key: "status", label: `${I18N}.fields.status`, width: 112, render: (p) => <DictionaryCell item={p.status_detail} /> },
  {
    key: "hardware_level",
    label: `${I18N}.fields.hardware_level`,
    width: 120,
    render: (p) => <DictionaryCell item={p.hardware_level_detail} />,
  },
  {
    key: "structure_level",
    label: `${I18N}.fields.structure_level`,
    width: 120,
    render: (p) => <DictionaryCell item={p.structure_level_detail} />,
  },
  {
    key: "software_level",
    label: `${I18N}.fields.software_level`,
    width: 120,
    render: (p) => <DictionaryCell item={p.software_level_detail} />,
  },
  { key: "owner", label: `${I18N}.fields.owner`, width: 140, render: (p) => <UserCell user={p.owner_detail} /> },
  {
    key: "project_lead",
    label: `${I18N}.fields.project_lead`,
    width: 140,
    render: (p) => <UserCell user={p.project_lead_detail} />,
  },
  { key: "test_lead", label: `${I18N}.fields.test_lead`, width: 140, render: (p) => <UserCell user={p.test_lead_detail} /> },
  {
    key: "reviewers",
    label: `${I18N}.fields.reviewers`,
    width: 180,
    render: (p) => (
      <TextCell
        value={p.reviewer_details
          .filter(Boolean)
          .map((user) => user.display_name)
          .join("、")}
      />
    ),
  },
  { key: "model_number", label: `${I18N}.fields.model_number`, width: 140, render: (p) => <TextCell value={p.model_number} /> },
  {
    key: "external_model",
    label: `${I18N}.fields.external_model`,
    width: 140,
    render: (p) => <TextCell value={p.external_model} />,
  },
  { key: "start_date", label: `${I18N}.fields.start_date`, width: 120, render: (p) => <DateCell value={p.start_date} /> },
  {
    key: "o_phase_close_date",
    label: `${I18N}.fields.o_phase_close_date`,
    width: 136,
    render: (p) => <DateCell value={p.o_phase_close_date} />,
  },
  {
    key: "v_phase_close_date",
    label: `${I18N}.fields.v_phase_close_date`,
    width: 136,
    render: (p) => <DateCell value={p.v_phase_close_date} />,
  },
  { key: "created_at", label: `${I18N}.fields.created_at`, width: 120, render: (p) => <DateCell value={p.created_at} /> },
  { key: "updated_at", label: `${I18N}.fields.updated_at`, width: 112, render: (p) => <DateCell value={p.updated_at} /> },
];

/** 默认显示原来那几列，其余字段按需在「显示」里打开 */
export const DEFAULT_PRODUCT_DISPLAY_PROPERTIES: Record<TProductColumnKey, boolean> = {
  short_name: true,
  code: true,
  identifier: true,
  product_template: true,
  product_set: false,
  stage: true,
  category: false,
  status: true,
  hardware_level: false,
  structure_level: false,
  software_level: false,
  owner: true,
  project_lead: false,
  test_lead: false,
  reviewers: false,
  model_number: false,
  external_model: false,
  start_date: false,
  o_phase_close_date: false,
  v_phase_close_date: false,
  created_at: false,
  updated_at: true,
};

export const PRODUCT_DEFAULT_WIDTHS: Record<string, number> = {
  [PRODUCT_NAME_KEY]: PRODUCT_NAME_WIDTH,
  ...Object.fromEntries(PRODUCT_COLUMNS.map((column) => [column.key, column.width])),
};
