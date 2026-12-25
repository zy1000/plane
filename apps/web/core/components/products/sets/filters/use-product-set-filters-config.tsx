import type { ReactNode } from "react";
import { useMemo } from "react";
import { Calendar, History, Shapes, Tag, UserCheck, UserPen, UserPlus } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type {
  IUserLite,
  TFilterConfig,
  TProductSet,
  TSupportedFilterFieldConfigs,
  TSupportedOperators,
} from "@plane/types";
import {
  COLLECTION_OPERATOR,
  COMPARISON_OPERATOR,
  EQUALITY_OPERATOR,
  EXTENDED_COLLECTION_OPERATOR,
  EXTENDED_COMPARISON_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
  EXTENDED_NULL_OPERATOR,
  FILTER_FIELD_TYPE,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import {
  createFilterConfig,
  createOperatorConfigEntry,
  getDatePickerConfig,
  getDateRangePickerConfig,
  getFileURL,
} from "@plane/utils";
import { useProductCategories } from "@/hooks/store/use-product-categories";
import { useFiltersOperatorConfigs } from "@/plane-web/hooks/rich-filters/use-filters-operator-configs";
import type { TProductSetFilterProperty } from "./types";
import { PRODUCT_SET_FILTER_ME, PRODUCT_SET_FILTER_NONE } from "./types";

const PRODUCT_I18N = "workspace_products";
const SET_I18N = "workspace_product_sets";
const ZH_COLLATOR = new Intl.Collator("zh-CN");

type TOption = {
  id: string;
  label: string;
  value: string;
  icon?: ReactNode;
  isEmptyOption?: boolean;
  dividerAfter?: boolean;
};

type TOperatorParams = {
  isEnabled: boolean;
  allowedOperators: Set<TSupportedOperators>;
  allowNegative: boolean;
  isOperatorEnabled?: boolean;
};

const DATE_OPERATORS = new Set<TSupportedOperators>([
  EQUALITY_OPERATOR.EXACT,
  COMPARISON_OPERATOR.RANGE,
  EXTENDED_COMPARISON_OPERATOR.LT,
  EXTENDED_COMPARISON_OPERATOR.GT,
  EXTENDED_NULL_OPERATOR.IS_EMPTY,
  EXTENDED_NULL_OPERATOR.IS_NOT_EMPTY,
]);

const lazyMultiSelect = (buildOptions: () => TOption[], params: TOperatorParams) => {
  let cached: TOption[] | null = null;
  const getOptions = () => {
    if (!cached) cached = buildOptions();
    return cached;
  };
  return new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, params, (updated) => {
      const fieldConfig: TSupportedFilterFieldConfigs<string> = {
        type: FILTER_FIELD_TYPE.MULTI_SELECT,
        singleValueOperator: EQUALITY_OPERATOR.EXACT,
        isOperatorEnabled: updated.isOperatorEnabled,
        getOptions,
      };
      return fieldConfig;
    }),
    createOperatorConfigEntry(EXTENDED_COLLECTION_OPERATOR.NOT_IN, params, (updated) => {
      const fieldConfig: TSupportedFilterFieldConfigs<string> = {
        type: FILTER_FIELD_TYPE.MULTI_SELECT,
        singleValueOperator: EXTENDED_EQUALITY_OPERATOR.NOT_EXACT,
        isOperatorEnabled: updated.isOperatorEnabled,
        getOptions,
      };
      return fieldConfig;
    }),
  ]);
};

const dateOperators = (
  params: TOperatorParams,
  labels: { is: string; between: string; before: string; after: string }
) => {
  const dateParams: TOperatorParams = { ...params, allowedOperators: DATE_OPERATORS };
  return new Map([
    createOperatorConfigEntry(EQUALITY_OPERATOR.EXACT, dateParams, (updated) =>
      getDatePickerConfig({ isOperatorEnabled: updated.isOperatorEnabled, operatorLabel: labels.is })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.LT, dateParams, (updated) =>
      getDatePickerConfig({ isOperatorEnabled: updated.isOperatorEnabled, operatorLabel: labels.before })
    ),
    createOperatorConfigEntry(EXTENDED_COMPARISON_OPERATOR.GT, dateParams, (updated) =>
      getDatePickerConfig({ isOperatorEnabled: updated.isOperatorEnabled, operatorLabel: labels.after })
    ),
    createOperatorConfigEntry(COMPARISON_OPERATOR.RANGE, dateParams, (updated) =>
      getDateRangePickerConfig({ isOperatorEnabled: updated.isOperatorEnabled, operatorLabel: labels.between })
    ),
  ]);
};

const avatar = (user: Pick<IUserLite, "display_name" | "avatar_url">) => (
  <Avatar name={user.display_name} src={getFileURL(user.avatar_url ?? "")} showTooltip={false} size="sm" />
);

const byLabel = (a: TOption, b: TOption) => ZH_COLLATOR.compare(a.label, b.label);

/**
 * 产品集列表筛选行属性配置：产品大类、项目代号、负责人、创建人、最后修改人、创建时间、修改时间。
 */
export const useProductSetFiltersConfig = ({
  workspaceSlug,
  productSets,
  currentUser,
  shouldLoadCategories = false,
}: {
  workspaceSlug: string;
  productSets: TProductSet[];
  currentUser: Pick<IUserLite, "id" | "display_name" | "avatar_url"> | undefined;
  shouldLoadCategories?: boolean;
}) => {
  const { t } = useTranslation();
  const operatorConfigs = useFiltersOperatorConfigs({ workspaceSlug });
  const { categories } = useProductCategories(shouldLoadCategories ? workspaceSlug : undefined, { optionsOnly: true });

  return useMemo<TFilterConfig<TProductSetFilterProperty>[]>(() => {
    const params: TOperatorParams = {
      isEnabled: true,
      allowedOperators: operatorConfigs.allowedOperators,
      allowNegative: operatorConfigs.allowNegative,
    };
    const dateLabels = {
      is: t(`${PRODUCT_I18N}.filters.operator_is`),
      between: t(`${PRODUCT_I18N}.filters.operator_between`),
      before: t(`${PRODUCT_I18N}.filters.operator_before`),
      after: t(`${PRODUCT_I18N}.filters.operator_after`),
    };
    const noneOption: TOption = {
      id: PRODUCT_SET_FILTER_NONE,
      value: PRODUCT_SET_FILTER_NONE,
      label: t(`${PRODUCT_I18N}.fields.not_set`),
      isEmptyOption: true,
      dividerAfter: true,
    };

    const buildMeOption = (): TOption[] =>
      currentUser
        ? [
            {
              id: PRODUCT_SET_FILTER_ME,
              value: PRODUCT_SET_FILTER_ME,
              label: t(`${PRODUCT_I18N}.filters.me`),
              icon: avatar(currentUser),
            },
          ]
        : [];

    const buildTemplateOptions = (): TOption[] => {
      const seen = new Map<string, string>();
      for (const category of categories) {
        if (!seen.has(category.id)) seen.set(category.id, category.name);
      }
      for (const productSet of productSets) {
        const detail = productSet.product_template_detail;
        if (detail && !seen.has(detail.id)) seen.set(detail.id, detail.name);
      }
      const options = [...seen.entries()]
        .map(([id, name]) => ({ id, value: id, label: name }))
        .sort(byLabel);
      return [noneOption, ...options];
    };

    const buildCodeOptions = (): TOption[] => {
      const values = new Set<string>();
      for (const productSet of productSets) {
        const code = productSet.code?.trim();
        if (code) values.add(code);
      }
      const options = [...values].map((value) => ({ id: value, value, label: value })).sort(byLabel);
      return [noneOption, ...options];
    };

    const buildPeopleOptions = (
      pick: (productSet: TProductSet) => IUserLite | null | undefined,
      withNone: boolean
    ): TOption[] => {
      const users = new Map<string, IUserLite>();
      for (const productSet of productSets) {
        const user = pick(productSet);
        if (user && !users.has(user.id)) users.set(user.id, user);
      }
      const options = [...users.values()]
        .map((user) => ({ id: user.id, value: user.id, label: user.display_name, icon: avatar(user) }))
        .sort(byLabel);
      const meOption = buildMeOption();
      return withNone ? [noneOption, ...meOption, ...options] : [...meOption, ...options];
    };

    return [
      createFilterConfig<TProductSetFilterProperty>({
        id: "product_template",
        label: t(`${PRODUCT_I18N}.product_template.label`),
        icon: Shapes,
        isEnabled: true,
        supportedOperatorConfigsMap: lazyMultiSelect(buildTemplateOptions, params),
      }),
      createFilterConfig<TProductSetFilterProperty>({
        id: "code",
        label: t(`${SET_I18N}.fields.code`),
        icon: Tag,
        isEnabled: true,
        supportedOperatorConfigsMap: lazyMultiSelect(buildCodeOptions, params),
      }),
      createFilterConfig<TProductSetFilterProperty>({
        id: "owner",
        label: t(`${SET_I18N}.fields.owner`),
        icon: UserCheck,
        isEnabled: true,
        supportedOperatorConfigsMap: lazyMultiSelect(
          () => buildPeopleOptions((productSet) => productSet.owner_detail, true),
          params
        ),
      }),
      createFilterConfig<TProductSetFilterProperty>({
        id: "created_by",
        label: t(`${SET_I18N}.fields.created_by`),
        icon: UserPlus,
        isEnabled: true,
        supportedOperatorConfigsMap: lazyMultiSelect(
          () => buildPeopleOptions((productSet) => productSet.created_by_detail, true),
          params
        ),
      }),
      createFilterConfig<TProductSetFilterProperty>({
        id: "updated_by",
        label: t(`${SET_I18N}.fields.updated_by`),
        icon: UserPen,
        isEnabled: true,
        supportedOperatorConfigsMap: lazyMultiSelect(
          () => buildPeopleOptions((productSet) => productSet.updated_by_detail ?? productSet.created_by_detail, true),
          params
        ),
      }),
      createFilterConfig<TProductSetFilterProperty>({
        id: "created_at",
        label: t(`${SET_I18N}.fields.created_at`),
        icon: Calendar,
        isEnabled: true,
        supportedOperatorConfigsMap: dateOperators(params, dateLabels),
      }),
      createFilterConfig<TProductSetFilterProperty>({
        id: "updated_at",
        label: t(`${SET_I18N}.fields.updated_at`),
        icon: History,
        isEnabled: true,
        supportedOperatorConfigsMap: dateOperators(params, dateLabels),
      }),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productSets, categories, currentUser, operatorConfigs.allowedOperators, operatorConfigs.allowNegative]);
};
