import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowUpDown, FlaskConical, Pencil, Tags } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TProductCategory,
  TProductCategoryInUseError,
  TProductCategoryLibraryKind,
  TProductCategoryModule,
  TProductCategoryModuleInUseError,
} from "@plane/types";
import { PRODUCT_CATEGORY_MODULE_NAME_MAX_LENGTH } from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { TypeIcon } from "@/components/common/type-icon-picker";
import { ProductKindIcon } from "@/components/products/sets/product-set-tree";
import type { TProductCategoriesStore } from "@/hooks/store/use-product-categories";
import { TemplatePageTabs } from "../template-page-header";
import { DeleteBlockedModal, type TDeleteBlocked } from "./delete-blocked-modal";
import {
  getProductCategoryErrorMessage,
  getProductCategoryLibraryPath,
  getProductCategoryModules,
  getProductPath,
} from "./helpers";
import { InUseProductsModal } from "./in-use-products-modal";
import { ModuleBulkAddModal } from "./module-bulk-add-modal";
import { NameFormModal } from "./name-form-modal";
import { ProductCategoryModuleTable } from "./product-category-module-table";

const MODULE_KINDS: TProductCategoryLibraryKind[] = ["requirement", "case"];
/** 「在用产品」行直接展示的个数，其余进「查看全部」 */
const VISIBLE_PRODUCT_COUNT = 3;

type Props = {
  workspaceSlug: string;
  category: TProductCategory;
  store: TProductCategoriesStore;
  canManage: boolean;
  /** 当前页签：需求一级模块 / 用例一级模块。由页面持有，换分类时停在同一个页签 */
  kind: TProductCategoryLibraryKind;
  onKindChange: (kind: TProductCategoryLibraryKind) => void;
  /** 进 / 出「调整顺序」时通知页面，页面据此锁住左栏和创建按钮 */
  onSortingChange: (sorting: boolean) => void;
};

/**
 * 产品模板页右侧：模板名 + 编辑 / 删除；在用产品与在用库；「需求一级模块 | 用例一级模块」两个页签，
 * 各有自己的模块表（添加、调整顺序、行内编辑 / 删除）。
 * 需求清单的增删改排由后端同步到用该模板的产品（需求模块树），用例清单同步到这些产品下的各用例库；
 * 库打上模板只用于导入配对，不跟随。调用方按模板 id 给 key。
 */
export function ProductCategoryDetail({
  workspaceSlug,
  category,
  store,
  canManage,
  kind,
  onKindChange,
  onSortingChange,
}: Props) {
  const { t } = useTranslation();
  const [isEditingCategory, setIsEditingCategory] = useState(false);
  const [isDeletingCategory, setIsDeletingCategory] = useState(false);
  const [isAddingModules, setIsAddingModules] = useState(false);
  const [moduleToEdit, setModuleToEdit] = useState<TProductCategoryModule | null>(null);
  const [moduleToDelete, setModuleToDelete] = useState<TProductCategoryModule | null>(null);
  const [isSubmittingDelete, setIsSubmittingDelete] = useState(false);
  const [blocked, setBlocked] = useState<TDeleteBlocked | null>(null);
  const [isViewingProducts, setIsViewingProducts] = useState(false);
  const [sortDraft, setSortDraft] = useState<TProductCategoryModule[] | null>(null);
  const [isSavingSort, setIsSavingSort] = useState(false);

  const modules = getProductCategoryModules(category, kind);
  // 一级模块的增删改排同步到用该模板的全部产品；列出来的只有当前用户看得到的
  const productCount = category.product_total;
  const hiddenProductCount = Math.max(productCount - category.products.length, 0);
  const visibleProducts = category.products.slice(0, VISIBLE_PRODUCT_COUNT);
  const sorting = sortDraft !== null;
  const usageMeta = [
    productCount > 0 ? t("product_categories.product_count", { count: productCount }) : null,
    category.libraries.length > 0 ? t("product_categories.library_count", { count: category.libraries.length }) : null,
  ]
    .filter(Boolean)
    .join("、");

  // 卸载（换分类、分类被删）时别把页面留在「排序中」
  useEffect(() => () => onSortingChange(false), [onSortingChange]);

  const startSort = () => {
    setSortDraft(modules);
    onSortingChange(true);
  };
  const endSort = () => {
    setSortDraft(null);
    onSortingChange(false);
  };

  const saveSort = async () => {
    if (!sortDraft) return;
    setIsSavingSort(true);
    try {
      await store.reorderModules(
        category.id,
        sortDraft.map((module) => module.id),
        kind
      );
      setToast({ type: TOAST_TYPE.SUCCESS, title: t("product_categories.toast.order_saved") });
      endSort();
    } catch {
      setToast({ type: TOAST_TYPE.ERROR, title: t("product_categories.toast.reorder_failed") });
    } finally {
      setIsSavingSort(false);
    }
  };

  const handleDeleteCategory = async () => {
    setIsSubmittingDelete(true);
    try {
      await store.deleteCategory(category.id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: t("product_categories.toast.deleted") });
    } catch (error) {
      const payload = error as Partial<TProductCategoryInUseError> | undefined;
      if (payload?.code === "PRODUCT_CATEGORY_IN_USE") {
        setBlocked({
          name: category.name,
          description: t("product_categories.blocked.category_description"),
          products: (payload.products ?? []).map((product) => ({
            key: product.id,
            name: product.name,
            shortName: product.short_name ?? null,
            isSet: product.is_set,
            tag: t(product.is_set ? "product_categories.product_kind.product_set" : "product_categories.product_kind.product"),
            to: getProductPath(workspaceSlug, product.id),
          })),
          hiddenProductCount: payload.hidden_product_count ?? 0,
          libraries: payload.libraries ?? [],
        });
      } else {
        setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: getProductCategoryErrorMessage(error, t) });
      }
    } finally {
      setIsSubmittingDelete(false);
      setIsDeletingCategory(false);
    }
  };

  const handleDeleteModule = async () => {
    if (!moduleToDelete) return;
    setIsSubmittingDelete(true);
    try {
      await store.deleteModule(category.id, moduleToDelete.id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: t("product_categories.toast.deleted") });
    } catch (error) {
      const payload = error as Partial<TProductCategoryModuleInUseError> | undefined;
      if (payload?.code === "PRODUCT_CATEGORY_MODULE_IN_USE") {
        const isSetById = new Map(category.products.map((product) => [product.id, product.is_set]));
        setBlocked({
          name: moduleToDelete.name,
          description: t("product_categories.blocked.module_description"),
          products: (payload.products ?? []).map((product) => ({
            key: `${product.kind}-${product.id}-${product.repository_name ?? ""}`,
            name: product.name,
            shortName: product.short_name ?? null,
            isSet: isSetById.get(product.id) ?? false,
            tag:
              product.kind === "case"
                ? t("product_categories.blocked.case_repository", { name: product.repository_name ?? "" })
                : t("product_categories.library_kind.requirement"),
            to: getProductPath(workspaceSlug, product.id, product.kind === "case" ? "testhub" : "requirements"),
            summary: [
              product.child_count > 0
                ? t("product_categories.blocked.child_count", { count: product.child_count })
                : null,
              product.item_count > 0
                ? t(product.kind === "case" ? "product_categories.blocked.case_count" : "product_categories.blocked.item_count", {
                    count: product.item_count,
                  })
                : null,
            ]
              .filter(Boolean)
              .join(" · "),
          })),
          hiddenProductCount: payload.hidden_product_count ?? 0,
          libraries: [],
        });
      } else {
        setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: getProductCategoryErrorMessage(error, t) });
      }
    } finally {
      setIsSubmittingDelete(false);
      setModuleToDelete(null);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-4 px-7 pt-6">
        <div className="flex min-w-0 items-baseline gap-3">
          <h2 className="truncate text-20 leading-7 font-semibold text-primary">{category.name}</h2>
          <span className="shrink-0 text-13 text-tertiary">
            {usageMeta ? t("product_categories.meta_in_use", { items: usageMeta }) : t("product_categories.meta_unused")}
          </span>
        </div>
        {canManage && (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="secondary"
              size="xl"
              className="px-3"
              onClick={() => setIsEditingCategory(true)}
              disabled={sorting}
            >
              {t("product_categories.edit")}
            </Button>
            <Button
              variant="secondary"
              size="xl"
              className="px-3 text-danger-primary"
              onClick={() => setIsDeletingCategory(true)}
              disabled={sorting}
            >
              {t("product_categories.delete")}
            </Button>
          </div>
        )}
      </div>

      {(productCount > 0 || category.libraries.length > 0) && (
        <dl className="mx-7 mt-4 grid shrink-0 grid-cols-[72px_minmax(0,1fr)] items-center gap-x-2 gap-y-3">
          {productCount > 0 && (
            <>
              <dt className="text-13 text-tertiary">{t("product_categories.in_use_products")}</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-2">
                {visibleProducts.map((product) => (
                  <Link
                    key={product.id}
                    to={getProductPath(workspaceSlug, product.id)}
                    title={product.short_name ? `${product.name}（${product.short_name}）` : product.name}
                    className="inline-flex h-7 max-w-72 items-center gap-1.5 rounded-md border border-subtle-1 bg-surface-1 pr-2.5 pl-1 text-13 text-primary transition-colors hover:bg-layer-transparent-hover"
                  >
                    <ProductKindIcon isSet={product.is_set} size="sm" />
                    <span className="truncate">{product.name}</span>
                    {product.short_name && (
                      <span className="max-w-24 shrink-0 truncate text-12 text-tertiary">{product.short_name}</span>
                    )}
                  </Link>
                ))}
                {category.products.length > VISIBLE_PRODUCT_COUNT && (
                  <button
                    type="button"
                    onClick={() => setIsViewingProducts(true)}
                    className="text-13 text-accent-primary hover:underline"
                  >
                    {t("product_categories.view_all_products", { count: category.products.length })}
                  </button>
                )}
                {hiddenProductCount > 0 && (
                  <span className="text-13 text-tertiary">
                    {t(
                      category.products.length > 0
                        ? "product_categories.hidden_products"
                        : "product_categories.hidden_products_only",
                      { count: hiddenProductCount }
                    )}
                  </span>
                )}
              </dd>
            </>
          )}
          {category.libraries.length > 0 && (
            <>
              <dt className="text-13 text-tertiary">{t("product_categories.in_use_libraries")}</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-2">
                {category.libraries.map((library) => (
                  <Link
                    key={`${library.kind}-${library.id}`}
                    to={getProductCategoryLibraryPath(workspaceSlug, library)}
                    className="inline-flex h-7 max-w-60 items-center gap-1.5 rounded-md border border-subtle-1 bg-surface-1 pr-2.5 pl-2 text-13 text-primary transition-colors hover:bg-layer-transparent-hover"
                  >
                    {library.kind === "case" ? (
                      <FlaskConical className="size-3.5 shrink-0 text-tertiary" strokeWidth={1.75} />
                    ) : (
                      <TypeIcon
                        iconProps={library.requirement_type_detail?.logo_props?.icon}
                        className="size-3.5 rounded-none"
                        iconClassName="size-3.5"
                      />
                    )}
                    <span className="truncate">{library.name}</span>
                  </Link>
                ))}
              </dd>
            </>
          )}
        </dl>
      )}

      {/* 页签行：左边两份清单，右边是当前清单的操作；调整顺序期间不能切页签 */}
      <TemplatePageTabs
        className="mx-7 mt-4 px-0"
        ariaLabel={t("product_categories.modules_title")}
        tabs={MODULE_KINDS.map((key) => ({
          key,
          label: t(`product_categories.module_kind.${key}`),
          count: getProductCategoryModules(category, key).length,
        }))}
        activeKey={kind}
        onChange={onKindChange}
        disabled={sorting}
      >
        {canManage && !sorting && (
          <>
            {modules.length > 1 && (
              <Button variant="secondary" size="xl" className="px-3" onClick={startSort}>
                {t("product_categories.adjust_order")}
              </Button>
            )}
            <Button variant="secondary" size="xl" className="px-3" onClick={() => setIsAddingModules(true)}>
              {t("product_categories.add_module")}
            </Button>
          </>
        )}
      </TemplatePageTabs>

      {sorting ? (
        <div className="mx-7 mt-4 mb-3 flex shrink-0 items-center gap-3 rounded-lg bg-accent-subtle px-4 py-2.5">
          <ArrowUpDown className="size-4 shrink-0 text-accent-primary" />
          <span className="min-w-0 flex-1 text-13 text-primary">
            {productCount > 0
              ? t("product_categories.sort_hint_sync", { count: productCount })
              : t("product_categories.sort_hint")}
          </span>
          <Button variant="secondary" size="xl" className="px-3" onClick={endSort} disabled={isSavingSort}>
            {t("cancel")}
          </Button>
          <Button variant="primary" size="xl" className="px-3" onClick={() => void saveSort()} loading={isSavingSort}>
            {t("product_categories.save_order")}
          </Button>
        </div>
      ) : (
        <div className="h-4 shrink-0" />
      )}

      <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto px-7 pb-6">
        <div className="overflow-hidden rounded-lg border border-subtle">
          <ProductCategoryModuleTable
            modules={sortDraft ?? modules}
            kind={kind}
            canManage={canManage}
            sorting={sorting}
            onSortChange={setSortDraft}
            onEdit={setModuleToEdit}
            onDelete={setModuleToDelete}
          />
        </div>
      </div>

      <NameFormModal
        isOpen={isEditingCategory}
        title={t("product_categories.form.edit_category")}
        icon={<Tags className="size-4" />}
        label={t("product_categories.form.category_name")}
        initialValue={category.name}
        maxLength={255}
        submitLabel={t("product_categories.form.submit_save")}
        onSubmit={async (name) => {
          await store.renameCategory(category.id, name);
          setToast({ type: TOAST_TYPE.SUCCESS, title: t("product_categories.toast.saved") });
        }}
        onClose={() => setIsEditingCategory(false)}
      />
      <NameFormModal
        isOpen={moduleToEdit !== null}
        title={t("product_categories.form.edit_module")}
        icon={<Pencil className="size-4" />}
        label={t("product_categories.form.module_name")}
        initialValue={moduleToEdit?.name ?? ""}
        maxLength={PRODUCT_CATEGORY_MODULE_NAME_MAX_LENGTH}
        showCounter
        contextTag={category.name}
        footerNote={productCount > 0 ? t("product_categories.form.sync_rename", { count: productCount }) : undefined}
        submitLabel={t("product_categories.form.submit_save")}
        onSubmit={async (name) => {
          if (!moduleToEdit) return;
          await store.renameModule(category.id, moduleToEdit.id, name);
          setToast({ type: TOAST_TYPE.SUCCESS, title: t("product_categories.toast.saved") });
        }}
        onClose={() => setModuleToEdit(null)}
      />
      <ModuleBulkAddModal
        isOpen={isAddingModules}
        category={category}
        kind={kind}
        onSubmit={async (names) => {
          const response = await store.bulkCreateModules(category.id, names, kind);
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title:
              response.skipped.length > 0
                ? t("product_categories.toast.modules_partially_added", {
                    added: response.created.length,
                    skipped: response.skipped.length,
                  })
                : t("product_categories.toast.modules_added", { count: response.created.length }),
          });
          return response;
        }}
        onClose={() => setIsAddingModules(false)}
      />
      <AlertModalCore
        isOpen={isDeletingCategory}
        handleClose={() => setIsDeletingCategory(false)}
        handleSubmit={() => void handleDeleteCategory()}
        isSubmitting={isSubmittingDelete}
        title={t("product_categories.delete_category.title", { name: category.name })}
        content={t("product_categories.delete_category.content")}
        primaryButtonText={{ default: t("delete"), loading: t("deleting") }}
        secondaryButtonText={t("cancel")}
      />
      <AlertModalCore
        isOpen={moduleToDelete !== null}
        handleClose={() => setModuleToDelete(null)}
        handleSubmit={() => void handleDeleteModule()}
        isSubmitting={isSubmittingDelete}
        title={t("product_categories.delete_module.title", { name: moduleToDelete?.name ?? "" })}
        content={
          productCount > 0
            ? t("product_categories.delete_module.content", { count: productCount })
            : t("product_categories.delete_module.content_unused")
        }
        primaryButtonText={{ default: t("delete"), loading: t("deleting") }}
        secondaryButtonText={t("cancel")}
      />
      <InUseProductsModal
        workspaceSlug={workspaceSlug}
        isOpen={isViewingProducts}
        templateName={category.name}
        products={category.products}
        hiddenCount={hiddenProductCount}
        onClose={() => setIsViewingProducts(false)}
      />
      <DeleteBlockedModal
        workspaceSlug={workspaceSlug}
        blocked={blocked}
        categoryLibraries={category.libraries}
        onClose={() => setBlocked(null)}
      />
    </div>
  );
}
