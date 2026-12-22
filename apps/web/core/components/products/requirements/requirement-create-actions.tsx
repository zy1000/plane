import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button, getButtonStyling } from "@plane/propel/button";
import { CustomMenu } from "@plane/ui";
import type {
  TRequirementExcelImportResponse,
  TRequirementExcelScope,
  TRequirementFilter,
  TRequirementModule,
  TRequirementTypeSchema,
} from "@plane/types";
import { cn } from "@plane/utils";
import { RequirementExcelImportModal, useRequirementExcelActions } from "@/components/requirements/excel";
import { REQUIREMENT_TOOLBAR_BUTTON_CLASS } from "@/components/requirements/requirement-data-toolbar";
import { prefetchRequirementCopyCandidates } from "@/hooks/store/use-requirement-copy";
import { prefetchRequirementFillCandidates } from "@/hooks/store/use-requirement-fill";
import type { TRequirementCopyResponse } from "@/services/requirement-copy.service";
import type { TRequirementFillApplyResponse } from "@/services/requirement-fill.service";
import { RequirementCopyFromProductModal } from "./copy-from-product";
import { RequirementFillFromProductModal } from "./fill-from-product";

type TRequirementCreateActionsProps = {
  onManualEntry: () => void;
  onImport?: () => void;
  /** 从其他产品导入/复制整条需求（在内部管理弹窗开关，避免点开时整页需求网格重渲染） */
  copyFromProduct?: {
    workspaceSlug: string;
    productId: string;
    productTemplateId?: string | null;
    isTargetRootLocked: boolean;
    targetModules: TRequirementModule[];
    defaultTargetModuleId: string | null;
    onCopied?: (response: TRequirementCopyResponse) => void | Promise<void>;
  };
  /** 从其他产品填充需求值（在内部管理弹窗开关，避免点开时整页需求网格重渲染） */
  fill?: {
    workspaceSlug: string;
    productId: string;
    targetRequirementTypes: TRequirementTypeSchema[];
    defaultTargetTypeId?: string;
    onApplied?: (response: TRequirementFillApplyResponse) => void | Promise<void>;
  };
  /** 是否允许新建（导入与新建需求均走 create 权限） */
  canCreate?: boolean;
  /** 是否允许导出 Excel（独立于新建权限） */
  canExport?: boolean;
  /** 没有「查看需求标准库」时不给「从标准库导入」入口（后端同样 403） */
  canImportFromLibrary?: boolean;
  /** 添加主按钮文案；默认「添加需求」 */
  createButtonLabel?: string;
  onImportPrefetch?: () => void;
  /** Excel 出入口。给了才渲染导入菜单里的 Excel 项，以及导出按钮 */
  excel?: {
    workspaceSlug: string;
    /** 默认 product；项目客户需求传 project_customer */
    scope?: TRequirementExcelScope;
    productId?: string;
    entityId?: string;
    search?: string;
    filters?: TRequirementFilter[];
    /** 类型视图下的那一个需求类型；默认视图不传，导出按类型分 Sheet 导全部 */
    requirementTypeIds?: string[];
    onImported?: (response: TRequirementExcelImportResponse) => void | Promise<void>;
  };
};

/**
 * 「导入」「导出」「填充」「添加需求」四个一级按钮，主按钮放最右。
 * 导入有标准库 / Excel 两条路，收进同一个「导入」按钮。
 */
export function RequirementCreateActions({
  onManualEntry,
  onImport,
  copyFromProduct,
  fill,
  canCreate = true,
  canExport = true,
  canImportFromLibrary = true,
  createButtonLabel,
  onImportPrefetch,
  excel,
}: TRequirementCreateActionsProps) {
  const { t } = useTranslation();
  const [isFillOpen, setIsFillOpen] = useState(false);
  const [isCopyFromProductOpen, setIsCopyFromProductOpen] = useState(false);
  const excelScope: TRequirementExcelScope = excel?.scope ?? "product";
  const excelEntityId = excel?.entityId ?? excel?.productId ?? "";

  const excelActions = useRequirementExcelActions({
    workspaceSlug: excel?.workspaceSlug ?? "",
    scope: excelScope,
    entityId: excelEntityId,
    search: excel?.search,
    filters: excel?.filters,
    requirementTypeIds: excel?.requirementTypeIds,
    onImported: excel?.onImported,
  });

  const handleFillPrefetch = () => {
    if (fill) {
      prefetchRequirementFillCandidates(fill.workspaceSlug, fill.productId);
    }
  };

  const handleImportAreaPrefetch = () => {
    onImportPrefetch?.();
    if (copyFromProduct) {
      prefetchRequirementCopyCandidates(copyFromProduct.workspaceSlug, copyFromProduct.productId);
    }
  };

  const showFillFromProduct = Boolean(fill);
  const importItemCount =
    (canImportFromLibrary ? 1 : 0) + (copyFromProduct ? 1 : 0) + (excel ? 1 : 0);

  if (!canCreate && !showFillFromProduct && !(canExport && excel)) return null;

  return (
    <div
      className="flex items-center gap-2"
      onMouseEnter={handleImportAreaPrefetch}
      onFocus={handleImportAreaPrefetch}
    >
      {canCreate &&
        (importItemCount > 1 ? (
          <CustomMenu
            placement="bottom-end"
            closeOnSelect
            maxHeight="lg"
            customButtonClassName={cn(getButtonStyling("secondary", "xl"), REQUIREMENT_TOOLBAR_BUTTON_CLASS)}
            customButton={
              <>
                {t("common.import")}
                <ChevronDown className="size-3.5 shrink-0 text-placeholder" />
              </>
            }
            ariaLabel={t("common.import")}
          >
            {canImportFromLibrary && (
              <CustomMenu.MenuItem onClick={onImport}>
                {t("workspace_products.requirements.data.import_from_library_full")}
              </CustomMenu.MenuItem>
            )}
            {copyFromProduct && (
              <CustomMenu.MenuItem onClick={() => setIsCopyFromProductOpen(true)}>
                {t("workspace_products.requirements.data.import_from_product")}
              </CustomMenu.MenuItem>
            )}
            {excel && (
              <CustomMenu.MenuItem onClick={excelActions.openImport}>
                {t("requirement_excel.menu.import")}
              </CustomMenu.MenuItem>
            )}
          </CustomMenu>
        ) : canImportFromLibrary && onImport ? (
          <Button variant="secondary" size="xl" className={REQUIREMENT_TOOLBAR_BUTTON_CLASS} onClick={onImport}>
            {t("common.import")}
          </Button>
        ) : copyFromProduct ? (
          <Button
            variant="secondary"
            size="xl"
            className={REQUIREMENT_TOOLBAR_BUTTON_CLASS}
            onClick={() => setIsCopyFromProductOpen(true)}
          >
            {t("common.import")}
          </Button>
        ) : excel ? (
          <Button
            variant="secondary"
            size="xl"
            className={REQUIREMENT_TOOLBAR_BUTTON_CLASS}
            onClick={excelActions.openImport}
          >
            {t("common.import")}
          </Button>
        ) : null)}
      {canExport && excel && (
        <Button
          variant="secondary"
          size="xl"
          className={REQUIREMENT_TOOLBAR_BUTTON_CLASS}
          disabled={excelActions.isExporting}
          onClick={() => void excelActions.handleExport()}
        >
          {t("export")}
        </Button>
      )}
      {showFillFromProduct && (
        <Button
          variant="secondary"
          size="xl"
          className={REQUIREMENT_TOOLBAR_BUTTON_CLASS}
          onMouseEnter={handleFillPrefetch}
          onFocus={handleFillPrefetch}
          onClick={() => setIsFillOpen(true)}
        >
          {t("requirement_fill.button")}
        </Button>
      )}
      {canCreate && excel && (
        <RequirementExcelImportModal
          isOpen={excelActions.isImportOpen}
          onClose={excelActions.closeImport}
          workspaceSlug={excel.workspaceSlug}
          scope={excelScope}
          entityId={excelEntityId}
          requirementTypeIds={excel.requirementTypeIds}
          onImported={excel.onImported}
        />
      )}
      {canCreate && copyFromProduct && (
        <RequirementCopyFromProductModal
          isOpen={isCopyFromProductOpen}
          onClose={() => setIsCopyFromProductOpen(false)}
          workspaceSlug={copyFromProduct.workspaceSlug}
          productId={copyFromProduct.productId}
          productTemplateId={copyFromProduct.productTemplateId}
          isTargetRootLocked={copyFromProduct.isTargetRootLocked}
          targetModules={copyFromProduct.targetModules}
          defaultTargetModuleId={copyFromProduct.defaultTargetModuleId}
          onCopied={copyFromProduct.onCopied}
        />
      )}
      {fill && (
        <RequirementFillFromProductModal
          isOpen={isFillOpen}
          onClose={() => setIsFillOpen(false)}
          workspaceSlug={fill.workspaceSlug}
          productId={fill.productId}
          targetRequirementTypes={fill.targetRequirementTypes}
          defaultTargetTypeId={fill.defaultTargetTypeId}
          onApplied={fill.onApplied}
        />
      )}
      {canCreate && (
        <Button variant="primary" size="xl" className={REQUIREMENT_TOOLBAR_BUTTON_CLASS} onClick={onManualEntry}>
          {createButtonLabel ?? t("requirement_grid.data.add")}
        </Button>
      )}
    </div>
  );
}
