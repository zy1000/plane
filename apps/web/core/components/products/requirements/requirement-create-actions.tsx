import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button, getButtonStyling } from "@plane/propel/button";
import { CustomMenu } from "@plane/ui";
import type { TRequirementExcelImportResponse, TRequirementFilter, TRequirementTypeSchema } from "@plane/types";
import { cn } from "@plane/utils";
import { RequirementExcelImportModal, useRequirementExcelActions } from "@/components/requirements/excel";
import { REQUIREMENT_TOOLBAR_BUTTON_CLASS } from "@/components/requirements/requirement-data-toolbar";
import { prefetchRequirementFillCandidates } from "@/hooks/store/use-requirement-fill";
import type { TRequirementFillApplyResponse } from "@/services/requirement-fill.service";
import { RequirementFillFromProductModal } from "./fill-from-product";

type TRequirementCreateActionsProps = {
  onManualEntry: () => void;
  onImport: () => void;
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
  onImportPrefetch?: () => void;
  /** Excel 出入口。给了才渲染导入菜单里的 Excel 项，以及导出按钮 */
  excel?: {
    workspaceSlug: string;
    productId: string;
    search?: string;
    filters?: TRequirementFilter[];
    /** 类型视图下的那一个需求类型；默认视图不传，导出按类型分 Sheet 导全部 */
    requirementTypeIds?: string[];
    onImported?: (response: TRequirementExcelImportResponse) => void | Promise<void>;
  };
};

/**
 * 「导入」「导出」「添加需求」三个一级按钮，主按钮放最右。
 * 导入有标准库 / Excel / 从其他产品填充 三条路，收进同一个「导入」按钮，避免多个按钮并排。
 */
export function RequirementCreateActions({
  onManualEntry,
  onImport,
  fill,
  canCreate = true,
  canExport = true,
  canImportFromLibrary = true,
  onImportPrefetch,
  excel,
}: TRequirementCreateActionsProps) {
  const { t } = useTranslation();
  const [isFillOpen, setIsFillOpen] = useState(false);

  const excelActions = useRequirementExcelActions({
    workspaceSlug: excel?.workspaceSlug ?? "",
    scope: "product",
    entityId: excel?.productId ?? "",
    search: excel?.search,
    filters: excel?.filters,
    requirementTypeIds: excel?.requirementTypeIds,
    onImported: excel?.onImported,
  });

  const handlePrefetch = () => {
    onImportPrefetch?.();
    if (fill) {
      prefetchRequirementFillCandidates(fill.workspaceSlug, fill.productId);
    }
  };

  const showLibraryImport = canCreate && canImportFromLibrary;
  const showExcelImport = canCreate && Boolean(excel);
  const showFillFromProduct = Boolean(fill);
  const importEntryCount = Number(showLibraryImport) + Number(showExcelImport) + Number(showFillFromProduct);

  if (!canCreate && !showFillFromProduct && !(canExport && excel)) return null;

  return (
    <div className="flex items-center gap-2" onMouseEnter={handlePrefetch} onFocus={handlePrefetch}>
      {importEntryCount > 1 ? (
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
          {showLibraryImport && (
            <CustomMenu.MenuItem onClick={onImport}>
              {t("workspace_products.requirements.data.import_from_library_full")}
            </CustomMenu.MenuItem>
          )}
          {showExcelImport && (
            <CustomMenu.MenuItem onClick={excelActions.openImport}>
              {t("requirement_excel.menu.import")}
            </CustomMenu.MenuItem>
          )}
          {showFillFromProduct && (showLibraryImport || showExcelImport) && (
            <div className="my-1 border-t border-subtle" />
          )}
          {showFillFromProduct && (
            <CustomMenu.MenuItem onClick={() => setIsFillOpen(true)}>
              {t("requirement_fill.menu_item")}
            </CustomMenu.MenuItem>
          )}
        </CustomMenu>
      ) : showLibraryImport ? (
        <Button variant="secondary" size="xl" className={REQUIREMENT_TOOLBAR_BUTTON_CLASS} onClick={onImport}>
          {t("common.import")}
        </Button>
      ) : showFillFromProduct ? (
        <Button
          variant="secondary"
          size="xl"
          className={REQUIREMENT_TOOLBAR_BUTTON_CLASS}
          onClick={() => setIsFillOpen(true)}
        >
          {t("requirement_fill.menu_item")}
        </Button>
      ) : null}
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
      {canCreate && excel && (
        <RequirementExcelImportModal
          isOpen={excelActions.isImportOpen}
          onClose={excelActions.closeImport}
          workspaceSlug={excel.workspaceSlug}
          scope="product"
          entityId={excel.productId}
          requirementTypeIds={excel.requirementTypeIds}
          onImported={excel.onImported}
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
          {t("requirement_grid.data.add")}
        </Button>
      )}
    </div>
  );
}
