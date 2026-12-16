import { observer } from "mobx-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementAssetRef, TRequirementModule } from "@plane/types";
import { CustomMenu } from "@plane/ui";
import { cn } from "@plane/utils";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { DictionaryItemSelect } from "@/components/dropdowns/dictionary-item-select";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { DraftInput } from "@/components/requirements/draft-input";
import {
  FIELD_DROPDOWN_CLASS,
  FIELD_INPUT_CLASS,
  REQUIREMENT_GRID_CELL_PAD_CLASS,
  RequirementMemberValue,
} from "@/components/requirements/requirement-grid-shared";
import { RequirementRichTextCell, RequirementRichTextValue } from "@/components/requirements/requirement-rich-text";
import { useMember } from "@/hooks/store/use-member";
import type {
  TCustomerRequirement,
  TCustomerRequirementBuiltinKey,
  TCustomerRequirementOptions,
  TCustomerRequirementStatus,
  TCustomerRequirementWritePayload,
} from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_STATUSES } from "@/types/customer-requirement";
import {
  CUSTOMER_REQUIREMENT_STATUS_LABEL,
  CustomerRequirementReviewBadge,
  CustomerRequirementStatusBadge,
  formatCustomerRequirementTime,
} from "./constants";
import { isCustomerRequirementHtmlEmpty } from "./customer-requirement-rich-text";
import { CustomerRequirementModuleSelect } from "./module-select";

const EMPTY_CELL = <span className="text-placeholder">—</span>;

/** 评审人一格：名字用顿号连起来，放不下省略 */
export const CustomerRequirementReviewerNames = observer(function CustomerRequirementReviewerNames({
  userIds,
}: {
  userIds: string[];
}) {
  const { getUserDetails } = useMember();
  if (userIds.length === 0) return EMPTY_CELL;
  const names = userIds.map((id) => getUserDetails(id)?.display_name).filter(Boolean);
  const text = names.join("、");
  return (
    <span className="block truncate text-13 text-secondary" title={text}>
      {text || "—"}
    </span>
  );
});

/** 列表网格里的状态单元格：支持直接点击下拉切换状态（选已关闭由上层弹关闭原因窗） */
export const CustomerRequirementStatusGridCell = ({
  status,
  canEdit,
  onChange,
}: {
  status: TCustomerRequirementStatus;
  canEdit: boolean;
  onChange: (next: TCustomerRequirementStatus) => void;
}) => {
  if (!canEdit) {
    return (
      <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
        <CustomerRequirementStatusBadge status={status} />
      </div>
    );
  }
  return (
    <CustomMenu
      className="h-full w-full"
      customButtonClassName="flex h-11 w-full items-center px-page-x text-left hover:bg-layer-transparent-hover"
      placement="bottom-start"
      closeOnSelect
      customButton={<CustomerRequirementStatusBadge status={status} />}
    >
      {CUSTOMER_REQUIREMENT_STATUSES.map((candidate) => (
        <CustomMenu.MenuItem
          key={candidate}
          onClick={() => {
            if (candidate !== status) onChange(candidate);
          }}
        >
          <CustomerRequirementStatusBadge status={candidate} className="text-primary" />
          <span className="sr-only">{CUSTOMER_REQUIREMENT_STATUS_LABEL[candidate]}</span>
        </CustomMenu.MenuItem>
      ))}
    </CustomMenu>
  );
};

/** 列表网格里的标题单元格：可编辑态下失焦提交（禁止清空），右侧提供打开抽屉或只读点击打开 */
export const CustomerRequirementTitleGridCell = ({
  row,
  editable,
  onCommitTitle,
  onOpenDetail,
}: {
  row: TCustomerRequirement;
  editable: boolean;
  onCommitTitle: (nextTitle: string) => void;
  onOpenDetail: () => void;
}) => {
  if (!editable) {
    return (
      <button
        type="button"
        onClick={onOpenDetail}
        className={cn(
          "block w-full truncate text-left font-medium hover:text-accent-primary",
          row.status === "closed" && "text-tertiary"
        )}
      >
        {row.title}
      </button>
    );
  }
  return (
    <DraftInput
      value={row.title}
      maxLength={255}
      className={FIELD_INPUT_CLASS.grid}
      onCommit={(next) => {
        const trimmed = next.trim();
        if (!trimmed) {
          setToast({ type: TOAST_TYPE.ERROR, title: "标题不能为空" });
          return;
        }
        if (trimmed !== row.title) onCommitTitle(trimmed);
      }}
    />
  );
};

/** 列表网格里的模块单元格：与研发需求类型网格对齐，未归类展示「—」 */
export const CustomerRequirementModuleGridCell = ({
  row,
  modules,
  modulePathMap,
  editable,
  onChangeModule,
}: {
  row: TCustomerRequirement;
  modules: TRequirementModule[];
  modulePathMap: Map<string, string>;
  editable: boolean;
  onChangeModule: (moduleId: string | null) => void;
}) => {
  const moduleName = row.module_id ? (modulePathMap.get(row.module_id) ?? null) : null;
  if (!editable) {
    return (
      <div className="flex h-full w-full min-w-0 items-center px-page-x">
        {moduleName ? (
          <span className="min-w-0 truncate text-secondary" title={moduleName}>
            {moduleName}
          </span>
        ) : (
          EMPTY_CELL
        )}
      </div>
    );
  }
  return (
    <div className="flex h-11 w-full items-center">
      <CustomerRequirementModuleSelect
        modules={modules}
        value={row.module_id}
        emptyLabel="—"
        onChange={(nextId) => {
          if (nextId !== row.module_id) onChangeModule(nextId);
        }}
        buttonClassName="flex h-11 w-full min-w-0 items-center px-page-x text-left text-13 text-secondary hover:text-primary"
      />
    </div>
  );
};

/** 列表网格里参与混排的 8 个客户需求内置列单元格渲染 */
export const CustomerRequirementBuiltinGridCell = ({
  columnKey,
  row,
  workspaceSlug,
  projectId,
  options,
  canEditContent,
  canEditMeta,
  canChangeStatus,
  onPatchBuiltin,
  onChangeStatus,
  onUploadAsset,
}: {
  columnKey: TCustomerRequirementBuiltinKey;
  row: TCustomerRequirement;
  workspaceSlug: string;
  projectId: string;
  options: TCustomerRequirementOptions;
  canEditContent: boolean;
  canEditMeta: boolean;
  canChangeStatus: boolean;
  onPatchBuiltin: (patch: Partial<TCustomerRequirementWritePayload>) => void;
  onChangeStatus: (next: TCustomerRequirementStatus) => void;
  onUploadAsset: (file: File, imageOnly: boolean) => Promise<TRequirementAssetRef>;
}) => {
  if (columnKey === "status") {
    return (
      <CustomerRequirementStatusGridCell
        status={row.status}
        canEdit={canChangeStatus}
        onChange={onChangeStatus}
      />
    );
  }

  if (columnKey === "review") {
    return (
      <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
        <CustomerRequirementReviewBadge status={row.review_status} />
      </div>
    );
  }

  if (columnKey === "description_html" || columnKey === "acceptance_criteria_html") {
    const isDesc = columnKey === "description_html";
    const htmlVal = (isDesc ? row.description_html : row.acceptance_criteria_html) ?? "";
    if (!canEditContent) {
      return (
        <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
          <RequirementRichTextValue value={htmlVal} variant="grid" />
        </div>
      );
    }
    return (
      <RequirementRichTextCell
        workspaceSlug={workspaceSlug}
        entityId={projectId}
        editorId={`cr-${columnKey}-${row.id}`}
        label={isDesc ? "描述" : "验收标准"}
        value={htmlVal}
        onChange={(nextHtml) => {
          if (isDesc && isCustomerRequirementHtmlEmpty(nextHtml)) {
            setToast({ type: TOAST_TYPE.ERROR, title: "描述不能为空" });
            return;
          }
          if (nextHtml !== htmlVal) {
            onPatchBuiltin(isDesc ? { description_html: nextHtml } : { acceptance_criteria_html: nextHtml });
          }
        }}
        onAssetUpload={onUploadAsset}
        variant="grid"
        deferCommit
      />
    );
  }

  if (columnKey === "owner") {
    if (!canEditMeta) {
      return (
        <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
          {row.owner_id ? <RequirementMemberValue value={row.owner_id} /> : EMPTY_CELL}
        </div>
      );
    }
    return (
      <MemberDropdown
        projectId={projectId}
        multiple={false}
        value={row.owner_id}
        onChange={(memberId) => {
          const next = (memberId as string | null) ?? null;
          if (next !== row.owner_id) onPatchBuiltin({ owner_id: next });
        }}
        hideIcon={!row.owner_id}
        buttonVariant="transparent-with-text"
        buttonClassName={cn(FIELD_DROPDOWN_CLASS.grid, "text-13")}
        buttonContainerClassName="w-full min-w-0 text-left"
        placeholder=""
        showUserDetails
      />
    );
  }

  // source / requirement_type / priority 三本系统字典
  const dictMap = {
    source: { dict: options.source, id: row.source_id, detail: row.source_detail, payloadKey: "source_id" as const },
    requirement_type: {
      dict: options.requirement_type,
      id: row.requirement_type_id,
      detail: row.requirement_type_detail,
      payloadKey: "requirement_type_id" as const,
    },
    priority: {
      dict: options.priority,
      id: row.priority_id,
      detail: row.priority_detail,
      payloadKey: "priority_id" as const,
    },
  }[columnKey];

  if (!canEditMeta) {
    return (
      <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
        {dictMap.detail ? (
          <DictionaryValueTag
            label={dictMap.detail.label}
            color={resolveDictionaryItemColor(dictMap.detail)}
            className="text-13"
          />
        ) : (
          EMPTY_CELL
        )}
      </div>
    );
  }

  return (
    <div className="h-11 w-full">
      <DictionaryItemSelect
        dictionary={dictMap.dict ?? undefined}
        value={dictMap.id}
        fallbackItem={dictMap.detail}
        onChange={(itemId) => {
          if (itemId !== dictMap.id) onPatchBuiltin({ [dictMap.payloadKey]: itemId });
        }}
        onClear={
          dictMap.id
            ? () => {
                onPatchBuiltin({ [dictMap.payloadKey]: null });
              }
            : undefined
        }
        placeholder=""
        hideChevron
        triggerClassName="h-11 w-full rounded-none hover:bg-transparent"
        buttonClassName="flex h-11 w-full items-center rounded-none !border-0 !border-transparent bg-transparent !px-page-x text-13"
      />
    </div>
  );
};

/** 尾部 4 个只读元数据列 */
export const CustomerRequirementExtraGridCell = ({
  columnKey,
  row,
}: {
  columnKey: string;
  row: TCustomerRequirement;
}) => {
  switch (columnKey) {
    case "reviewers":
      return <CustomerRequirementReviewerNames userIds={row.reviewer_ids} />;
    case "reviewed_at":
      return row.reviewed_at ? (
        <span className="text-13 text-secondary tabular-nums">{formatCustomerRequirementTime(row.reviewed_at)}</span>
      ) : (
        EMPTY_CELL
      );
    case "created_by":
      return row.created_by ? <RequirementMemberValue value={row.created_by} /> : EMPTY_CELL;
    case "created_at":
      return (
        <span className="text-13 text-secondary tabular-nums">{formatCustomerRequirementTime(row.created_at)}</span>
      );
    default:
      return EMPTY_CELL;
  }
};
