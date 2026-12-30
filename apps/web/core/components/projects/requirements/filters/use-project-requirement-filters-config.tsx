import { useMemo } from "react";
import {
  AlignLeft,
  FileImage,
  FileSpreadsheet,
  ListChecks,
  Paperclip,
  ShieldCheck,
  ToggleLeft,
  Type,
  UserRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { FILTER_EMPTY_OPTION_LABEL, FILTER_EMPTY_VALUE } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import {
  DueDatePropertyIcon,
  LayersIcon,
  MembersPropertyIcon,
  PriorityPropertyIcon,
  SearchIcon,
  StartDatePropertyIcon,
  StatePropertyIcon,
} from "@plane/propel/icons";
import type {
  IUserLite,
  TFilterConfig,
  TRequirementField,
  TRequirementFieldType,
  TSupportedOperators,
} from "@plane/types";
import {
  COLLECTION_OPERATOR,
  EQUALITY_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
  NULL_OPERATOR,
  REQUIREMENT_APPROVAL_STATES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import {
  createFilterConfig,
  createOperatorConfigEntry,
  getAssigneeFilterConfig,
  getFileURL,
  getMultiSelectConfig,
  getNoValueConfig,
  getSupportedDateOperators,
  getTextInputConfig,
} from "@plane/utils";
import { collectRequirementGridFilterFields } from "@/components/requirements/filters";
import { getRequirementSelectOptions } from "@/components/requirements/requirement-select";
import { useMember } from "@/hooks/store/use-member";
import { useFiltersOperatorConfigs } from "@/plane-web/hooks/rich-filters/use-filters-operator-configs";
import { PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX, type TProjectRequirementFilterProperty } from "./types";

type TSelectOption = {
  id: string;
  label: string;
  value: string;
};

type TRequirementTypeOption = {
  id: string;
  name: string;
};

type TOperatorParams = {
  isEnabled: boolean;
  allowedOperators: Set<TSupportedOperators>;
  allowNegative: boolean;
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
  rule: Type,
  rule_value: Type,
};

const getMultiSelectOperatorConfigs = (
  options: TSelectOption[],
  params: TOperatorParams,
  allowEmpty?: boolean
) => {
  const emptyOption = allowEmpty ? { value: FILTER_EMPTY_VALUE, label: FILTER_EMPTY_OPTION_LABEL } : undefined;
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

const getTextOperatorConfigs = (params: TOperatorParams, placeholder: string) =>
  new Map([
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.CONTAINS, params, (updatedParams) =>
      getTextInputConfig({ ...updatedParams, placeholder })
    ),
    createOperatorConfigEntry(EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS, params, (updatedParams) =>
      getTextInputConfig({ ...updatedParams, placeholder })
    ),
    createOperatorConfigEntry(NULL_OPERATOR.IS_EMPTY, params, (updatedParams) => getNoValueConfig(updatedParams)),
    createOperatorConfigEntry(NULL_OPERATOR.IS_NOT_EMPTY, params, (updatedParams) => getNoValueConfig(updatedParams)),
  ]);

export const useProjectRequirementFiltersConfig = ({
  workspaceSlug,
  projectId,
  requirementTypes,
  activeTypeFields,
}: {
  workspaceSlug: string;
  projectId: string;
  requirementTypes: TRequirementTypeOption[];
  /** 类型视图激活时传入该类型的字段定义，自动纳入自定义字段与子表列筛选 */
  activeTypeFields?: TRequirementField[];
}) => {
  const { t } = useTranslation();
  const {
    getUserDetails,
    project: { getProjectMemberIds },
    workspace: { workspaceMemberIds },
  } = useMember();
  const operatorConfigs = useFiltersOperatorConfigs({ workspaceSlug });

  const memberIds = getProjectMemberIds(projectId, false) ?? [];
  const members = useMemo(
    () => memberIds.map((memberId) => getUserDetails(memberId)).filter((member) => member) as IUserLite[],
    [getUserDetails, memberIds]
  );
  const workspaceMembers = useMemo(
    () =>
      (workspaceMemberIds ?? [])
        .map((memberId) => getUserDetails(memberId))
        .filter((member): member is IUserLite => Boolean(member)),
    [getUserDetails, workspaceMemberIds]
  );

  const statusOptions = useMemo<TSelectOption[]>(
    () =>
      REQUIREMENT_STATUSES.map((status) => ({
        id: status,
        value: status,
        label: t(`requirement_fields.statuses.${status}`),
      })),
    [t]
  );

  const approvalOptions = useMemo<TSelectOption[]>(
    () =>
      REQUIREMENT_APPROVAL_STATES.map((state) => ({
        id: state,
        value: state,
        label: t(`requirement_approval.state.${state}`),
      })),
    [t]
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

  const typeOptions = useMemo<TSelectOption[]>(
    () =>
      requirementTypes.map((requirementType) => ({
        id: requirementType.id,
        value: requirementType.id,
        label: requirementType.name,
      })),
    [requirementTypes]
  );

  const baseParams: TOperatorParams = useMemo(
    () => ({
      isEnabled: true,
      allowedOperators: operatorConfigs.allowedOperators,
      allowNegative: operatorConfigs.allowNegative,
    }),
    [operatorConfigs.allowNegative, operatorConfigs.allowedOperators]
  );

  const titleFilterConfig = useMemo<TFilterConfig<TProjectRequirementFilterProperty>>(
    () =>
      createFilterConfig<TProjectRequirementFilterProperty>({
        id: "title",
        label: t("requirement_fields.builtin.title"),
        icon: SearchIcon,
        isEnabled: true,
        supportedOperatorConfigsMap: getTextOperatorConfigs(baseParams, t("search")),
      }),
    [baseParams, t]
  );

  const statusFilterConfig = useMemo<TFilterConfig<TProjectRequirementFilterProperty>>(
    () =>
      createFilterConfig<TProjectRequirementFilterProperty>({
        id: "status",
        label: t("requirement_fields.builtin.status"),
        icon: StatePropertyIcon,
        isEnabled: true,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(statusOptions, baseParams, false),
      }),
    [baseParams, statusOptions, t]
  );

  const approvalFilterConfig = useMemo<TFilterConfig<TProjectRequirementFilterProperty>>(
    () =>
      createFilterConfig<TProjectRequirementFilterProperty>({
        id: "approval",
        label: t("requirement_approval.column"),
        icon: ShieldCheck,
        isEnabled: true,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(approvalOptions, baseParams, false),
      }),
    [approvalOptions, baseParams, t]
  );

  const priorityFilterConfig = useMemo<TFilterConfig<TProjectRequirementFilterProperty>>(
    () =>
      createFilterConfig<TProjectRequirementFilterProperty>({
        id: "priority",
        label: t("requirement_fields.builtin.priority"),
        icon: PriorityPropertyIcon,
        isEnabled: true,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(priorityOptions, baseParams, false),
      }),
    [baseParams, priorityOptions, t]
  );

  const assigneeFilterConfig = useMemo<TFilterConfig<TProjectRequirementFilterProperty>>(
    () =>
      getAssigneeFilterConfig<TProjectRequirementFilterProperty>("assignee")({
        isEnabled: true,
        filterIcon: MembersPropertyIcon,
        members,
        getOptionIcon: (memberDetails) => (
          <Avatar
            name={memberDetails.display_name}
            src={getFileURL(memberDetails.avatar_url)}
            showTooltip={false}
            size="sm"
          />
        ),
        ...operatorConfigs,
      }),
    [members, operatorConfigs]
  );

  const startDateFilterConfig = useMemo<TFilterConfig<TProjectRequirementFilterProperty>>(
    () =>
      createFilterConfig<TProjectRequirementFilterProperty>({
        id: "start_date",
        label: t("requirement_fields.builtin.start_date"),
        icon: StartDatePropertyIcon,
        isEnabled: true,
        allowMultipleFilters: true,
        supportedOperatorConfigsMap: getSupportedDateOperators(
          {
            isEnabled: true,
            filterIcon: StartDatePropertyIcon,
            ...operatorConfigs,
          },
          { allowEmpty: true }
        ),
      }),
    [operatorConfigs, t]
  );

  const targetDateFilterConfig = useMemo<TFilterConfig<TProjectRequirementFilterProperty>>(
    () =>
      createFilterConfig<TProjectRequirementFilterProperty>({
        id: "target_date",
        label: t("requirement_fields.builtin.target_date"),
        icon: DueDatePropertyIcon,
        isEnabled: true,
        allowMultipleFilters: true,
        supportedOperatorConfigsMap: getSupportedDateOperators(
          {
            isEnabled: true,
            filterIcon: DueDatePropertyIcon,
            ...operatorConfigs,
          },
          { allowEmpty: true }
        ),
      }),
    [operatorConfigs, t]
  );

  const typeFilterConfig = useMemo<TFilterConfig<TProjectRequirementFilterProperty>>(
    () =>
      createFilterConfig<TProjectRequirementFilterProperty>({
        id: "requirement_type",
        label: t("requirement_detail.requirement_type"),
        icon: LayersIcon,
        isEnabled: typeOptions.length > 0,
        supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(typeOptions, baseParams, false),
      }),
    [baseParams, t, typeOptions]
  );

  const customFieldConfigs = useMemo<TFilterConfig<TProjectRequirementFilterProperty>[]>(() => {
    if (!activeTypeFields?.length) return [];
    const leaves = collectRequirementGridFilterFields(activeTypeFields);
    const placeholder = t("search");
    const list: TFilterConfig<TProjectRequirementFilterProperty>[] = [];
    for (const field of leaves) {
      const id = `${PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX}${field.id}` as TProjectRequirementFilterProperty;
      const icon = CUSTOM_FIELD_ICONS[field.field_type] ?? Type;
      const rightContent = field.parentFormName ? (
        <span className="rounded bg-layer-2 px-1.5 py-0.5 text-10 font-medium text-tertiary">
          {field.parentFormName}
        </span>
      ) : undefined;
      const tooltipContent = field.parentFormName ? `${field.parentFormName} / ${field.name}` : undefined;

      if (field.field_type === "text" || field.field_type === "rich_text") {
        list.push(
          createFilterConfig<TProjectRequirementFilterProperty>({
            id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getTextOperatorConfigs(baseParams, placeholder),
          })
        );
      } else if (field.field_type === "select") {
        const options = getRequirementSelectOptions(field).map((opt) => ({
          id: opt.id,
          label: opt.label,
          value: opt.id,
        }));
        list.push(
          createFilterConfig<TProjectRequirementFilterProperty>({
            id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(options, baseParams, true),
          })
        );
      } else if (field.field_type === "boolean") {
        list.push(
          createFilterConfig<TProjectRequirementFilterProperty>({
            id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(booleanOptions, baseParams, true),
          })
        );
      } else if (field.field_type === "member") {
        const memberOpts = workspaceMembers.map((m) => ({
          id: m.id,
          label: m.display_name,
          value: m.id,
        }));
        list.push(
          createFilterConfig<TProjectRequirementFilterProperty>({
            id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: getMultiSelectOperatorConfigs(memberOpts, baseParams, true),
          })
        );
      } else if (
        field.field_type === "attachment" ||
        field.field_type === "parsed_attachment" ||
        field.field_type === "image"
      ) {
        list.push(
          createFilterConfig<TProjectRequirementFilterProperty>({
            id,
            label: field.name,
            icon,
            rightContent,
            tooltipContent,
            isEnabled: true,
            supportedOperatorConfigsMap: new Map([
              createOperatorConfigEntry(NULL_OPERATOR.IS_EMPTY, baseParams, (p) => getNoValueConfig(p)),
              createOperatorConfigEntry(NULL_OPERATOR.IS_NOT_EMPTY, baseParams, (p) => getNoValueConfig(p)),
            ]),
          })
        );
      }
    }
    return list;
  }, [activeTypeFields, baseParams, booleanOptions, t, workspaceMembers]);

  return {
    areAllConfigsInitialized: true,
    configs: [
      titleFilterConfig,
      statusFilterConfig,
      approvalFilterConfig,
      priorityFilterConfig,
      assigneeFilterConfig,
      startDateFilterConfig,
      targetDateFilterConfig,
      typeFilterConfig,
      ...customFieldConfigs,
    ],
  };
};
