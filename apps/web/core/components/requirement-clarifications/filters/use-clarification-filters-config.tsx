import type { ReactNode } from "react";
import { useMemo } from "react";
import { CircleDot, MessageSquareReply, Tag, UserRound } from "lucide-react";
import { MembersPropertyIcon } from "@plane/propel/icons";
import type { IUserLite, TDataDictionary, TFilterConfig, TSupportedOperators } from "@plane/types";
import {
  COLLECTION_OPERATOR,
  EQUALITY_OPERATOR,
  EXTENDED_COLLECTION_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import {
  createFilterConfig,
  createOperatorConfigEntry,
  getFileURL,
  getMultiSelectConfig,
  type TEmptySelectOptionConfig,
} from "@plane/utils";
import { DictionaryColorDot, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { useMember } from "@/hooks/store/use-member";
import { useFiltersOperatorConfigs } from "@/plane-web/hooks/rich-filters/use-filters-operator-configs";
import { CLARIFICATION_FIELD_LABELS, CLARIFICATION_STATUSES, CLARIFICATION_STATUS_LABEL } from "../constants";
import type { TClarificationFilterProperty } from "./types";
import { CLARIFICATION_FILTER_ME, CLARIFICATION_FILTER_NONE } from "./types";

type TOption = { id: string; label: string; value: string; icon?: ReactNode };

type TOperatorParams = {
  isEnabled: boolean;
  allowedOperators: Set<TSupportedOperators>;
  allowNegative: boolean;
  isOperatorEnabled?: boolean;
};

const multiSelect = (options: TOption[], params: TOperatorParams, emptyOption?: TEmptySelectOptionConfig) =>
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
          emptyOption,
        },
        { getOptionIcon: (option) => option.icon }
      )
    ),
    createOperatorConfigEntry(EXTENDED_COLLECTION_OPERATOR.NOT_IN, params, (updated) =>
      getMultiSelectConfig<TOption, string, TOption>(
        {
          items: options,
          getId: (option) => option.id,
          getLabel: (option) => option.label,
          getValue: (option) => option.value,
          getIconData: (option) => option,
        },
        {
          singleValueOperator: EXTENDED_EQUALITY_OPERATOR.NOT_EXACT,
          isOperatorEnabled: Boolean(updated.isOperatorEnabled),
          emptyOption,
        },
        { getOptionIcon: (option) => option.icon }
      )
    ),
  ]);

const avatar = (user: Pick<IUserLite, "display_name" | "avatar_url">) => (
  <Avatar name={user.display_name} src={getFileURL(user.avatar_url ?? "")} showTooltip={false} size="sm" />
);

const NONE_EMPTY_OPTION: TEmptySelectOptionConfig = { value: CLARIFICATION_FILTER_NONE, label: "未设置" };
const UNASSIGNED_EMPTY_OPTION: TEmptySelectOptionConfig = { value: CLARIFICATION_FILTER_NONE, label: "未分配" };

export const useClarificationFiltersConfig = ({
  workspaceSlug,
  projectId,
  currentUser,
  productCategoryDictionary,
}: {
  workspaceSlug: string;
  projectId?: string;
  currentUser?: IUserLite;
  productCategoryDictionary: TDataDictionary | null;
}): TFilterConfig<TClarificationFilterProperty>[] => {
  const {
    getUserDetails,
    project: { getProjectMemberIds },
    workspace: { workspaceMemberIds },
  } = useMember();
  const operatorConfigs = useFiltersOperatorConfigs({ workspaceSlug });

  const memberIds = projectId ? (getProjectMemberIds(projectId, false) ?? []) : (workspaceMemberIds ?? []);
  const memberKey = memberIds.map((id) => `${id}:${getUserDetails(id)?.display_name ?? ""}`).join("|");

  return useMemo(() => {
    const memberOptions: TOption[] = [];
    if (currentUser) {
      memberOptions.push({
        id: CLARIFICATION_FILTER_ME,
        value: CLARIFICATION_FILTER_ME,
        label: "我",
        icon: avatar(currentUser),
      });
    }
    const sortedMembers = memberIds
      .map((id) => getUserDetails(id))
      .filter((user): user is IUserLite => Boolean(user))
      .sort((a, b) => a.display_name.localeCompare(b.display_name));
    for (const detail of sortedMembers) {
      memberOptions.push({
        id: detail.id,
        value: detail.id,
        label: detail.display_name,
        icon: avatar(detail),
      });
    }

    const categoryOptions: TOption[] = (productCategoryDictionary?.items ?? []).map((item) => {
      const color = resolveDictionaryItemColor(item, productCategoryDictionary);
      return {
        id: item.id,
        value: item.id,
        label: item.label,
        icon: color ? <DictionaryColorDot color={color} size="sm" /> : undefined,
      };
    });

    const statusOptions: TOption[] = CLARIFICATION_STATUSES.map((status) => ({
      id: status,
      value: status,
      label: CLARIFICATION_STATUS_LABEL[status],
    }));

    const answerOptions: TOption[] = [
      { id: "answered", value: "answered", label: "已回复" },
      { id: "unanswered", value: "unanswered", label: "未回复" },
    ];

    const params: TOperatorParams = {
      isEnabled: true,
      allowedOperators: operatorConfigs.allowedOperators,
      allowNegative: operatorConfigs.allowNegative,
    };

    return [
      createFilterConfig<TClarificationFilterProperty>({
        id: "status",
        label: CLARIFICATION_FIELD_LABELS.status,
        icon: CircleDot,
        isEnabled: true,
        supportedOperatorConfigsMap: multiSelect(statusOptions, params),
      }),
      createFilterConfig<TClarificationFilterProperty>({
        id: "assignee_id",
        label: CLARIFICATION_FIELD_LABELS.assignee,
        icon: MembersPropertyIcon,
        isEnabled: true,
        supportedOperatorConfigsMap: multiSelect(memberOptions, params, UNASSIGNED_EMPTY_OPTION),
      }),
      createFilterConfig<TClarificationFilterProperty>({
        id: "proposer_id",
        label: CLARIFICATION_FIELD_LABELS.proposer,
        icon: UserRound,
        isEnabled: true,
        supportedOperatorConfigsMap: multiSelect(memberOptions, params, NONE_EMPTY_OPTION),
      }),
      createFilterConfig<TClarificationFilterProperty>({
        id: "product_category_id",
        label: CLARIFICATION_FIELD_LABELS.product_categories,
        icon: Tag,
        isEnabled: true,
        supportedOperatorConfigsMap: multiSelect(categoryOptions, params, NONE_EMPTY_OPTION),
      }),
      createFilterConfig<TClarificationFilterProperty>({
        id: "answer_state",
        label: "Reply 回复状态",
        icon: MessageSquareReply,
        isEnabled: true,
        supportedOperatorConfigsMap: multiSelect(answerOptions, params),
      }),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    memberKey,
    currentUser,
    productCategoryDictionary,
    operatorConfigs.allowedOperators,
    operatorConfigs.allowNegative,
  ]);
};
