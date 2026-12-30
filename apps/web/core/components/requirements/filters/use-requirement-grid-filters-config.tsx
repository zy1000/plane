import { useMemo } from "react";
import {
  AlignLeft,
  FileImage,
  FileSpreadsheet,
  Folder,
  ListChecks,
  Paperclip,
  ToggleLeft,
  Type,
  UserRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  FILTER_EMPTY_OPTION_LABEL,
  FILTER_EMPTY_VALUE,
  FILTER_UNASSIGNED_OPTION_LABEL,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { MembersPropertyIcon } from "@plane/propel/icons";
import type {
  IUserLite,
  TFilterConfig,
  TRequirementField,
  TRequirementFieldType,
  TRequirementModule,
  TSupportedOperators,
} from "@plane/types";
import {
  COLLECTION_OPERATOR,
  EQUALITY_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
  NULL_OPERATOR,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import {
  createFilterConfig,
  createOperatorConfigEntry,
  getFileURL,
  getMultiSelectConfig,
  getNoValueConfig,
  getTextInputConfig,
} from "@plane/utils";
import { ModuleFolderIcon, UNASSIGNED_MODULE_KEY, UnassignedModuleIcon } from "@/components/qa/module-tree";
import {
  REQUIREMENT_BUILTIN_TITLE_COLUMN,
  resolveBuiltinColumns,
  type TResolvedBuiltinEntry,
} from "@/components/requirements/requirement-builtin-layout";
import { CUSTOMER_REQUIREMENT_STATUSES } from "@/components/requirements/requirement-status-cell";
import { getRequirementSelectOptions } from "@/components/requirements/requirement-select";
import { useMember } from "@/hooks/store/use-member";
import { useFiltersOperatorConfigs } from "@/plane-web/hooks/rich-filters/use-filters-operator-configs";
import { REQUIREMENT_MODULE_FILTER_FIELD } from "./expression-to-requirement-filters";
import type { TRequirementGridFilterProperty } from "./types";

type TSelectOption = {
  id: string;
  label: string;
  value: string;
};

type TOperatorParams = {
  isEnabled: boolean;
  allowedOperators: Set<TSupportedOperators>;
  allowNegative: boolean;
};

export type TRequirementFilterFieldItem = TRequirementField & {
  /** 子表单归属名称（供筛选下拉右侧区分来源子表） */
  parentFormName?: string;
};

const CUSTOM_FIELD_ICONS: Record<TRequirementFieldType, LucideIcon> = {
  text: Type,
  rich_text: AlignLeft,
  select: ListChecks,
  member: UserRound,
  boolean: ToggleLeft,
  attachment: Paperclip,
  parsed_attachment: FileSpreadsheet,
  image: FileImage,
  form: ListChecks,
  // 取值规则 / 动态取值暂不支持筛选，下面不会为它们生成筛选项；这里只为凑齐类型
  rule: Type,
  rule_value: Type,
};

/** 表单本身不能筛，只收启用中的叶子字段（含子表单 child，并附带所属子表单名称） */
export const collectRequirementGridFilterFields = (fields: TRequirementField[]): TRequirementFilterFieldItem[] =>
  fields.flatMap((field) => {
    if (!field.is_active) return [];
    if (field.field_type === "form")
      return field.children
        .filter((child) => child.is_active)
        .map((child) => ({ ...child, parentFormName: field.name }));
    return [field];
  });

const getTextOperatorConfigs = (params: TOperatorParams, placeholder: string) =>
  new Map([
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.CONTAINS, params, (updatedParams) =>
      getTextInputConfig({
        ...updatedParams,
        placeholder,
      })
    ),
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS, params, (updatedParams) =>
      getTextInputConfig({
        ...updatedParams,
        placeholder,
      })
    ),
    createOperatorConfigEntry(NULL_OPERATOR.IS_EMPTY, params, (updatedParams) => getNoValueConfig(updatedParams)),
    createOperatorConfigEntry(NULL_OPERATOR.IS_NOT_EMPTY, params, (updatedParams) => getNoValueConfig(updatedParams)),
  ]);

const getMultiSelectOperatorConfigs = (
  options: TSelectOption[],
  params: TOperatorParams,
  emptyLabel?: string | false
) => {
  const emptyOption =
    emptyLabel === false
      ? undefined
      : { value: FILTER_EMPTY_VALUE, label: emptyLabel ?? FILTER_EMPTY_OPTION_LABEL };
  return new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, params, (updatedParams) =>
      getMultiSelectConfig<TSelectOption, string, undefined>(
        {
          items: options,
          getId: (option) => option.id,
          getLabel: (option) => option.label,
          getValue: (option) => option.value,
        },
        {
          singleValueOperator: EQUALITY_OPERATOR.EXACT,
          emptyOption,
          isOperatorEnabled: updatedParams.isOperatorEnabled,
        }
      )
    ),
    createOperatorConfigEntry(COLLECTION_OPERATOR.NOT_IN, params, (updatedParams) =>
      getMultiSelectConfig<TSelectOption, string, undefined>(
        {
          items: options,
          getId: (option) => option.id,
          getLabel: (option) => option.label,
          getValue: (option) => option.value,
        },
        {
          singleValueOperator: EXTENDED_EQUALITY_OPERATOR.NOT_EXACT,
          emptyOption,
          isOperatorEnabled: updatedParams.isOperatorEnabled,
        }
      )
    ),
  ]);
};

/** 模块树按树序拍平；子模块用「父 / 子」路径作名称，选项里能看出层级、搜子模块名也能命中 */
const flattenModuleOptions = (modules: TRequirementModule[], parentPath = ""): TSelectOption[] =>
  modules.flatMap((module) => {
    const path = parentPath ? `${parentPath} / ${module.name}` : module.name;
    return [{ id: module.id, label: path, value: module.id }, ...flattenModuleOptions(module.children ?? [], path)];
  });

/** 模块筛选多选：选父模块含子模块、「未归类」= 未挂靠，支持正向（是/属于）与反向（不是/不属于） */
const getModuleOperatorConfigs = (options: TSelectOption[], params: TOperatorParams) => {
  const makeConfig = (singleValueOperator: TSupportedOperators, isOperatorEnabled: boolean | undefined) =>
    getMultiSelectConfig<TSelectOption, string, string>(
      {
        items: options,
        getId: (option) => option.id,
        getLabel: (option) => option.label,
        getValue: (option) => option.value,
        getIconData: (option) => option.id,
      },
      {
        singleValueOperator,
        emptyOption: { value: UNASSIGNED_MODULE_KEY },
        isOperatorEnabled,
      },
      {
        getOptionIcon: (optionId) =>
          optionId === UNASSIGNED_MODULE_KEY ? (
            <UnassignedModuleIcon className="size-3.5 text-tertiary" />
          ) : (
            <ModuleFolderIcon />
          ),
      }
    );
  return new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, params, (updatedParams) =>
      makeConfig(EQUALITY_OPERATOR.EXACT, updatedParams.isOperatorEnabled)
    ),
    createOperatorConfigEntry(COLLECTION_OPERATOR.NOT_IN, params, (updatedParams) =>
      makeConfig(EXTENDED_EQUALITY_OPERATOR.NOT_EXACT, updatedParams.isOperatorEnabled)
    ),
  ]);
};

const getValuelessEmptyOperatorConfigs = (params: TOperatorParams) =>
  new Map([
    createOperatorConfigEntry(NULL_OPERATOR.IS_EMPTY, params, (updatedParams) => getNoValueConfig(updatedParams)),
    createOperatorConfigEntry(NULL_OPERATOR.IS_NOT_EMPTY, params, (updatedParams) => getNoValueConfig(updatedParams)),
  ]);

const getMemberOperatorConfigs = (members: IUserLite[], params: TOperatorParams, emptyLabel: string) => {
  const makeConfig = (singleValueOperator: TSupportedOperators, isOperatorEnabled: boolean | undefined) =>
    getMultiSelectConfig<IUserLite, string, IUserLite>(
      {
        items: members,
        getId: (member) => member.id,
        getLabel: (member) => member.display_name,
        getValue: (member) => member.id,
        getIconData: (member) => member,
      },
      {
        singleValueOperator,
        emptyOption: { value: FILTER_EMPTY_VALUE, label: emptyLabel },
        isOperatorEnabled,
      },
      {
        getOptionIcon: (memberDetails) =>
          memberDetails ? (
            <Avatar
              name={memberDetails.display_name}
              src={getFileURL(memberDetails.avatar_url)}
              showTooltip={false}
              size="sm"
            />
          ) : null,
      }
    );
  return new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, params, (updatedParams) =>
      makeConfig(EQUALITY_OPERATOR.EXACT, updatedParams.isOperatorEnabled)
    ),
    createOperatorConfigEntry(COLLECTION_OPERATOR.NOT_IN, params, (updatedParams) =>
      makeConfig(EXTENDED_EQUALITY_OPERATOR.NOT_EXACT, updatedParams.isOperatorEnabled)
    ),
  ]);
};

export const useRequirementGridFiltersConfig = ({
  workspaceSlug,
  entityKind,
  builtinColumns,
  customFields,
  modules,
}: {
  workspaceSlug: string;
  entityKind: "product" | "project_customer" | "library";
  /** 已按类型布局解析并按 entityKind 过滤的内置属性列（不含 title）。缺省回退现状顺序 */
  builtinColumns?: TResolvedBuiltinEntry[];
  customFields: TRequirementFilterFieldItem[];
  /** 库 / 产品的模块树：传了才提供「模块」筛选（首项「未归类」）；基线快照等不走后端模块过滤的场景不传 */
  modules?: TRequirementModule[];
}) => {
  const { t } = useTranslation();
  const {
    getUserDetails,
    workspace: { workspaceMemberIds },
  } = useMember();
  const operatorConfigs = useFiltersOperatorConfigs({ workspaceSlug });

  const members = useMemo(
    () =>
      (workspaceMemberIds ?? [])
        .map((memberId) => getUserDetails(memberId))
        .filter((member): member is IUserLite => Boolean(member)),
    [getUserDetails, workspaceMemberIds]
  );

  const statusOptions = useMemo<TSelectOption[]>(
    () =>
      (entityKind === "project_customer" ? CUSTOMER_REQUIREMENT_STATUSES : REQUIREMENT_STATUSES).map((status) => ({
        id: status,
        value: status,
        label: t(`requirement_fields.statuses.${status}`),
      })),
    [entityKind, t]
  );

  const priorityOptions = useMemo<TSelectOption[]>(
    () =>
      REQUIREMENT_PRIORITIES.map((priority) => ({
        id: priority,
        value: priority,
        label: t(priority),
      })),
    [t]
  );

  const booleanOptions = useMemo<TSelectOption[]>(
    () => [
      { id: "true", label: t("requirement_grid.data.yes"), value: "true" },
      { id: "false", label: t("requirement_grid.data.no"), value: "false" },
    ],
    [t]
  );

  const moduleOptions = useMemo<TSelectOption[] | null>(
    () =>
      modules
        ? [
            { id: UNASSIGNED_MODULE_KEY, label: t("requirement_modules.unassigned"), value: UNASSIGNED_MODULE_KEY },
            ...flattenModuleOptions(modules),
          ]
        : null,
    [modules, t]
  );

  const searchPlaceholder = t("search");
  const operatorParams: TOperatorParams = {
    isEnabled: true,
    allowedOperators: operatorConfigs.allowedOperators,
    allowNegative: operatorConfigs.allowNegative,
  };

  const configs = useMemo(() => {
    const nextConfigs: TFilterConfig<TRequirementGridFilterProperty>[] = [];
    // 标题恒在最前，其余内置列按类型布局顺序（与网格列序一致）
    const orderedBuiltinColumns = [
      REQUIREMENT_BUILTIN_TITLE_COLUMN,
      ...(builtinColumns ?? resolveBuiltinColumns(entityKind, null)).map((entry) => entry.column),
    ];

    for (const column of orderedBuiltinColumns) {
      const icon = column.icon;
      const label = t(column.labelKey);

      if (column.key === "status") {
        nextConfigs.push(
          createFilterConfig<TRequirementGridFilterProperty>({
            id: column.key,
            label,
            icon,
            isEnabled: true,
            supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(statusOptions, operatorParams, false),
          })
        );
        continue;
      }

      if (column.key === "priority") {
        nextConfigs.push(
          createFilterConfig<TRequirementGridFilterProperty>({
            id: column.key,
            label,
            icon,
            isEnabled: true,
            supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(priorityOptions, operatorParams, false),
          })
        );
        continue;
      }

      if (column.key === "assignee_id") {
        nextConfigs.push(
          createFilterConfig<TRequirementGridFilterProperty>({
            id: column.key,
            label,
            icon: MembersPropertyIcon,
            isEnabled: true,
            supportedOperatorConfigsMap: getMemberOperatorConfigs(
              members,
              operatorParams,
              FILTER_UNASSIGNED_OPTION_LABEL
            ),
          })
        );
        continue;
      }

      nextConfigs.push(
        createFilterConfig<TRequirementGridFilterProperty>({
          id: column.key,
          label,
          icon,
          isEnabled: true,
          supportedOperatorConfigsMap: getTextOperatorConfigs(operatorParams, searchPlaceholder),
        })
      );
    }

    // 模块是内置维度：排在内置列之后、自定义字段之前
    if (moduleOptions) {
      nextConfigs.push(
        createFilterConfig<TRequirementGridFilterProperty>({
          id: REQUIREMENT_MODULE_FILTER_FIELD,
          label: t("requirement_modules.column"),
          icon: Folder,
          isEnabled: true,
          supportedOperatorConfigsMap: getModuleOperatorConfigs(moduleOptions, operatorParams),
        })
      );
    }

    for (const field of customFields) {
      const icon = CUSTOM_FIELD_ICONS[field.field_type] ?? Type;
      const rightContent = field.parentFormName ? (
        <span className="rounded bg-layer-2 px-1.5 py-0.5 text-10 font-medium text-tertiary">
          {field.parentFormName}
        </span>
      ) : undefined;
      const tooltipContent = field.parentFormName ? `${field.parentFormName} / ${field.name}` : undefined;

      if (field.field_type === "text" || field.field_type === "rich_text") {
        nextConfigs.push(
          createFilterConfig<TRequirementGridFilterProperty>({
            id: field.id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getTextOperatorConfigs(operatorParams, searchPlaceholder),
          })
        );
        continue;
      }

      if (field.field_type === "select") {
        const options = getRequirementSelectOptions(field).map((option) => ({
          id: option.id,
          label: option.label,
          value: option.id,
        }));
        nextConfigs.push(
          createFilterConfig<TRequirementGridFilterProperty>({
            id: field.id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(options, operatorParams),
          })
        );
        continue;
      }

      if (field.field_type === "member") {
        nextConfigs.push(
          createFilterConfig<TRequirementGridFilterProperty>({
            id: field.id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getMemberOperatorConfigs(members, operatorParams, FILTER_EMPTY_OPTION_LABEL),
          })
        );
        continue;
      }

      if (field.field_type === "boolean") {
        nextConfigs.push(
          createFilterConfig<TRequirementGridFilterProperty>({
            id: field.id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(booleanOptions, operatorParams),
          })
        );
        continue;
      }

      if (
        field.field_type === "attachment" ||
        field.field_type === "parsed_attachment" ||
        field.field_type === "image"
      ) {
        nextConfigs.push(
          createFilterConfig<TRequirementGridFilterProperty>({
            id: field.id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getValuelessEmptyOperatorConfigs(operatorParams),
          })
        );
      }
    }

    return nextConfigs;
  }, [
    booleanOptions,
    builtinColumns,
    customFields,
    entityKind,
    members,
    moduleOptions,
    operatorParams.allowNegative,
    operatorParams.allowedOperators,
    operatorParams.isEnabled,
    priorityOptions,
    searchPlaceholder,
    statusOptions,
    t,
  ]);

  return {
    areAllConfigsInitialized: true,
    configs,
  };
};
