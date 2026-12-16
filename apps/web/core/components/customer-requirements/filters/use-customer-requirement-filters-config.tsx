import type { ReactNode } from "react";
import { useMemo } from "react";
import { CircleDot, Flag, Inbox, ShieldCheck, Tag, UserRoundCheck } from "lucide-react";
import { MembersPropertyIcon } from "@plane/propel/icons";
import type {
  IUserLite,
  TDataDictionary,
  TFilterConfig,
  TRequirementField,
  TSupportedOperators,
} from "@plane/types";
import { COLLECTION_OPERATOR, EQUALITY_OPERATOR } from "@plane/types";
import { Avatar } from "@plane/ui";
import { createFilterConfig, createOperatorConfigEntry, getFileURL, getMultiSelectConfig } from "@plane/utils";
import { DictionaryColorDot, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { FIELD_ICONS, isRuleFieldType } from "@/components/requirements/requirement-builder-items";
import { getRequirementSelectOptions } from "@/components/requirements/requirement-select";
import { useMember } from "@/hooks/store/use-member";
import { useFiltersOperatorConfigs } from "@/plane-web/hooks/rich-filters/use-filters-operator-configs";
import type { TCustomerRequirementOptions } from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_REVIEW_STATUSES, CUSTOMER_REQUIREMENT_STATUSES } from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_REVIEW_LABEL, CUSTOMER_REQUIREMENT_STATUS_LABEL } from "../constants";
import type { TCustomerRequirementFilterProperty } from "./types";
import {
  CUSTOMER_REQUIREMENT_FILTER_ME,
  CUSTOMER_REQUIREMENT_FILTER_NONE,
  CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY,
} from "./types";

type TOption = { id: string; label: string; value: string; icon?: ReactNode };

/**
 * `createOperatorConfigEntry` 运行时会把 `isOperatorEnabled` 注入回调参数，但它的类型签名只是传入的
 * 参数类型本身，所以这里把它声明成可选项，读的时候再按 boolean 收口。
 */
type TOperatorParams = {
  isEnabled: boolean;
  allowedOperators: Set<TSupportedOperators>;
  allowNegative: boolean;
  isOperatorEnabled?: boolean;
};

const OPERATOR_LABEL = "是";

const multiSelect = (options: TOption[], params: TOperatorParams) =>
  new Map([
    createOperatorConfigEntry(COLLECTION_OPERATOR.IN, params, (updated) =>
      getMultiSelectConfig<TOption, string, TOption>(
        {
          items: options,
          getId: (option) => option.id,
          getLabel: (option) => option.label,
          getValue: (option) => option.value,
          getIconData: (option) => option,
        },
        {
          singleValueOperator: EQUALITY_OPERATOR.EXACT,
          isOperatorEnabled: Boolean(updated.isOperatorEnabled),
          operatorLabel: OPERATOR_LABEL,
        },
        { getOptionIcon: (option) => option.icon }
      )
    ),
  ]);

const avatar = (user: Pick<IUserLite, "display_name" | "avatar_url">) => (
  <Avatar name={user.display_name} src={getFileURL(user.avatar_url ?? "")} showTooltip={false} size="sm" />
);

const NONE_OPTION: TOption = { id: CUSTOMER_REQUIREMENT_FILTER_NONE, value: CUSTOMER_REQUIREMENT_FILTER_NONE, label: "未设置" };

/** 字典值做选项：开了彩色的带色点；最后一项是「未设置」 */
const dictionaryOptions = (dictionary: TDataDictionary | null): TOption[] => [
  ...(dictionary?.items ?? []).map((item) => {
    const color = resolveDictionaryItemColor(item, dictionary);
    return {
      id: item.id,
      value: item.id,
      label: item.label,
      icon: color ? <DictionaryColorDot color={color} size="sm" /> : undefined,
    };
  }),
  NONE_OPTION,
];

/**
 * 筛选行可加的属性，7 个：状态 / 评审 / 来源 / 需求类型 / 优先级 / 负责人 / 评审人。
 * 状态与评审的选项固定，三个字典项从选项接口取，人员选项从项目成员表取（第一项是「我」，最后一项是「未设置」）。
 *
 * 成员表是异步进 store 的 observable，调用方本身是 observer，成员到了会重算一次。
 */
export const useCustomerRequirementFiltersConfig = ({
  workspaceSlug,
  projectId,
  currentUser,
  options,
}: {
  workspaceSlug: string;
  projectId: string;
  currentUser: IUserLite | undefined;
  options: TCustomerRequirementOptions;
}) => {
  const { getUserDetails, project: projectMemberStore } = useMember();
  const operatorConfigs = useFiltersOperatorConfigs({ workspaceSlug });
  const memberIds = projectMemberStore.getProjectMemberIds(projectId, false) ?? [];
  // 成员详情是 observable，拼成一个稳定的 key 让 useMemo 能感知到人员变化
  const memberKey = memberIds.map((id) => `${id}:${getUserDetails(id)?.display_name ?? ""}`).join("|");

  return useMemo<TFilterConfig<TCustomerRequirementFilterProperty>[]>(() => {
    const params: TOperatorParams = {
      isEnabled: true,
      allowedOperators: operatorConfigs.allowedOperators,
      allowNegative: operatorConfigs.allowNegative,
    };

    const people: TOption[] = [
      ...(currentUser
        ? [
            {
              id: CUSTOMER_REQUIREMENT_FILTER_ME,
              value: CUSTOMER_REQUIREMENT_FILTER_ME,
              label: "我",
              icon: avatar(currentUser),
            },
          ]
        : []),
      ...memberIds
        .map((id) => getUserDetails(id))
        .filter((user): user is IUserLite => Boolean(user))
        .map((user) => ({ id: user.id, value: user.id, label: user.display_name, icon: avatar(user) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      NONE_OPTION,
    ];

    const property = (
      id: TCustomerRequirementFilterProperty,
      label: string,
      icon: TFilterConfig<TCustomerRequirementFilterProperty>["icon"],
      choices: TOption[]
    ) =>
      createFilterConfig<TCustomerRequirementFilterProperty>({
        id,
        label,
        icon,
        isEnabled: true,
        supportedOperatorConfigsMap: multiSelect(choices, params),
      });

    const buildCustomFieldFilter = (
      propId: TCustomerRequirementFilterProperty,
      label: string,
      field: TRequirementField
    ): TFilterConfig<TCustomerRequirementFilterProperty> | null => {
      if (!field.is_active || field.field_type === "form" || isRuleFieldType(field.field_type)) return null;
      const Icon = FIELD_ICONS[field.field_type];
      if (field.field_type === "select") {
        const opts: TOption[] = [
          ...getRequirementSelectOptions(field).map((opt) => ({
            id: opt.id,
            value: opt.id,
            label: opt.label,
          })),
          NONE_OPTION,
        ];
        return property(propId, label, Icon, opts);
      }
      if (field.field_type === "member") {
        return property(propId, label, Icon, people);
      }
      if (field.field_type === "boolean") {
        return property(propId, label, Icon, [
          { id: "true", value: "true", label: "是" },
          { id: "false", value: "false", label: "否" },
          NONE_OPTION,
        ]);
      }
      return property(propId, label, Icon, [
        { id: CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY, value: CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY, label: "已填写" },
        NONE_OPTION,
      ]);
    };

    const customConfigs: TFilterConfig<TCustomerRequirementFilterProperty>[] = [];
    for (const root of options.fields ?? []) {
      if (!root.is_active) continue;
      if (root.field_type === "form") {
        for (const child of root.children ?? []) {
          const cfg = buildCustomFieldFilter(`cf:${root.id}:${child.id}`, `${root.name} / ${child.name}`, child);
          if (cfg) customConfigs.push(cfg);
        }
      } else {
        const cfg = buildCustomFieldFilter(`cf:${root.id}`, root.name, root);
        if (cfg) customConfigs.push(cfg);
      }
    }

    return [
      property(
        "status",
        "状态",
        CircleDot,
        CUSTOMER_REQUIREMENT_STATUSES.map((status) => ({
          id: status,
          value: status,
          label: CUSTOMER_REQUIREMENT_STATUS_LABEL[status],
        }))
      ),
      property(
        "review_status",
        "评审",
        ShieldCheck,
        CUSTOMER_REQUIREMENT_REVIEW_STATUSES.map((status) => ({
          id: status,
          value: status,
          label: CUSTOMER_REQUIREMENT_REVIEW_LABEL[status],
        }))
      ),
      property("source_id", "来源", Inbox, dictionaryOptions(options.source)),
      property("requirement_type_id", "需求类型", Tag, dictionaryOptions(options.requirement_type)),
      property("priority_id", "优先级", Flag, dictionaryOptions(options.priority)),
      property("owner_id", "负责人", MembersPropertyIcon, people),
      property("reviewer_id", "评审人", UserRoundCheck, people),
      ...customConfigs,
    ];
    // getUserDetails / memberIds 的变化已折进 memberKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberKey, currentUser, options, operatorConfigs.allowedOperators, operatorConfigs.allowNegative]);
};
