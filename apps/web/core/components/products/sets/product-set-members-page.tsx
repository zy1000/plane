import { useMemo, useState } from "react";
import { observer } from "mobx-react";
import { PackageOpen } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { handleTableRowClick } from "@/helpers/table-interaction";
import { PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TProductSetMember } from "@plane/types";
import { AlertModalCore, Breadcrumbs, Header, Loader } from "@plane/ui";
import { cn, renderFormattedDate } from "@plane/utils";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { useProductSetMembers } from "@/hooks/store/use-product-set-members";
import type { TProductSetRequestError } from "@/hooks/store/use-product-sets";
import { useProductsContext } from "../context";
import { hasProductPermission } from "../permissions";
import { AddProductsModal } from "./add-products-modal";

const I18N = "workspace_product_sets.members";
const TH = "px-4 py-2.5";

/** 产品集「产品」页签：集内产品的列表、添加、移出。 */
export const ProductSetMembersPage = observer(function ProductSetMembersPage() {
  const { t } = useTranslation();
  const { workspaceSlug, productId } = useParams();
  const navigate = useNavigate();
  const slug = workspaceSlug?.toString() ?? "";
  const { products, sets, fetchProducts } = useProductsContext();
  const productSet = products.find((item) => item.id === productId);
  const canManage = hasProductPermission(productSet, PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY);
  const { members, isLoading, hasError, isMutating, fetchMembers, addMembers, removeMember } = useProductSetMembers(
    slug || undefined,
    productId?.toString()
  );
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<TProductSetMember | null>(null);
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    {
      product: 260,
      short_name: 160,
      identifier: 160,
      code: 224,
      status: 144,
      ref_req: 96,
      conv_req: 96,
      ref_case: 96,
      joined_at: 160,
      actions: 96,
    },
    slug ? `product-set-members-widths:v1:${slug}` : undefined
  );
  const productLocked = hasWidth("product");
  const tableMinWidth =
    widthOf("product") +
    widthOf("short_name") +
    widthOf("identifier") +
    widthOf("code") +
    widthOf("status") +
    widthOf("ref_req") +
    widthOf("conv_req") +
    widthOf("ref_case") +
    widthOf("joined_at") +
    (canManage ? widthOf("actions") : 0);
  const featureTitle = t("workspace_product_sets.navigation.products");
  const candidates = useMemo(() => products.filter((product) => !product.is_set), [products]);

  /** 加入 / 移出后：产品上的「所属产品集」和产品集列表的汇总都变了，各重拉一次 */
  const refreshRelated = () => {
    void fetchProducts().catch(() => undefined);
    void sets.fetchProductSets().catch(() => undefined);
  };

  const handleAdd = (productIds: string[]) => {
    void (async () => {
      try {
        await addMembers(productIds);
        setIsAddOpen(false);
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t(`${I18N}.toast_added`) });
      } catch (requestError) {
        const code = (requestError as TProductSetRequestError | undefined)?.code;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t(
            code === "PRODUCT_ALREADY_IN_SET"
              ? "workspace_product_sets.errors.product_already_in_set"
              : "workspace_product_sets.toast.failed"
          ),
        });
      } finally {
        refreshRelated();
      }
    })();
  };

  const handleRemoveConfirm = () => {
    if (!pendingRemove) return;
    void (async () => {
      try {
        await removeMember(pendingRemove.id);
        setPendingRemove(null);
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t(`${I18N}.toast_removed`) });
        refreshRelated();
      } catch {
        setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t("workspace_product_sets.toast.failed") });
      }
    })();
  };

  return (
    <>
      <PageHead title={productSet ? `${featureTitle} - ${productSet.name}` : featureTitle} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink label={featureTitle} icon={<PackageOpen className="size-4 text-tertiary" />} isLast />
                  }
                  isLast
                />
              </Breadcrumbs>
            </Header.LeftItem>
            {canManage && (
              <Header.RightItem>
                <Button variant="primary" size="lg" onClick={() => setIsAddOpen(true)}>
                  {t(`${I18N}.add_title`)}
                </Button>
              </Header.RightItem>
            )}
          </Header>
        }
      />
      <ContentWrapper>
        <div className="h-full overflow-auto bg-surface-1">
          {isLoading ? (
            <div className="p-4">
              <Loader className="space-y-2">
                {Array.from({ length: 5 }, (_, index) => (
                  <Loader.Item key={index} height="44px" />
                ))}
              </Loader>
            </div>
          ) : hasError ? (
            <div className="grid h-full min-h-80 place-items-center px-6 py-16 text-center">
              <div>
                <p className="text-13 font-medium text-primary">{t(`${I18N}.error_title`)}</p>
                <Button className="mt-3" variant="secondary" onClick={() => void fetchMembers()}>
                  {t("retry")}
                </Button>
              </div>
            </div>
          ) : members.length === 0 ? (
            <div className="grid h-full min-h-80 place-items-center px-6 py-10 text-center">
              <div>
                <span className="mx-auto grid size-11 place-items-center rounded-lg border border-subtle bg-layer-1 text-secondary">
                  <PackageOpen className="size-5" />
                </span>
                <h1 className="mt-3 text-14 font-medium text-primary">{t(`${I18N}.empty_title`)}</h1>
                {canManage && (
                  <Button variant="primary" size="lg" className="mt-4" onClick={() => setIsAddOpen(true)}>
                    {t(`${I18N}.add_title`)}
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <table
              className="w-full table-fixed border-collapse text-left"
              style={{ minWidth: Math.max(1180, tableMinWidth) }}
            >
              <colgroup>
                <col style={productLocked ? { width: widthOf("product") } : undefined} />
                <col style={{ width: widthOf("short_name") }} />
                <col style={{ width: widthOf("identifier") }} />
                <col style={{ width: widthOf("code") }} />
                <col style={{ width: widthOf("status") }} />
                <col style={{ width: widthOf("ref_req") }} />
                <col style={{ width: widthOf("conv_req") }} />
                <col style={{ width: widthOf("ref_case") }} />
                <col style={!canManage && productLocked ? undefined : { width: widthOf("joined_at") }} />
                {canManage && <col style={productLocked ? undefined : { width: widthOf("actions") }} />}
              </colgroup>
              <thead className="sticky top-0 z-[1] bg-layer-1">
                <tr className="border-b border-subtle text-12 font-medium text-secondary">
                  <th data-col-key="product" className="group/header relative px-5 py-2.5">
                    {t(`${I18N}.product`)}
                    <ColumnResizeHandle minWidth={160} onResize={(w) => setWidth("product", w)} />
                  </th>
                  <th data-col-key="short_name" className={`group/header relative ${TH}`}>
                    {t("workspace_products.fields.short_name")}
                    <ColumnResizeHandle
                      minWidth={96}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("short_name", w)}
                    />
                  </th>
                  <th data-col-key="identifier" className={`group/header relative ${TH}`}>
                    {t(`${I18N}.identifier`)}
                    <ColumnResizeHandle
                      minWidth={96}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("identifier", w)}
                    />
                  </th>
                  <th data-col-key="code" className={`group/header relative ${TH}`}>
                    {t(`${I18N}.code`)}
                    <ColumnResizeHandle
                      minWidth={110}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("code", w)}
                    />
                  </th>
                  <th data-col-key="status" className={`group/header relative ${TH}`}>
                    {t(`${I18N}.status`)}
                    <ColumnResizeHandle
                      minWidth={84}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("status", w)}
                    />
                  </th>
                  <th data-col-key="ref_req" className={`group/header relative ${TH} text-right`}>
                    {t(`${I18N}.referenced_requirements`)}
                    <ColumnResizeHandle
                      minWidth={72}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("ref_req", w)}
                    />
                  </th>
                  <th data-col-key="conv_req" className={`group/header relative ${TH} text-right`}>
                    {t(`${I18N}.converted_requirements`)}
                    <ColumnResizeHandle
                      minWidth={72}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("conv_req", w)}
                    />
                  </th>
                  <th data-col-key="ref_case" className={`group/header relative ${TH} text-right`}>
                    {t(`${I18N}.referenced_cases`)}
                    <ColumnResizeHandle
                      minWidth={72}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("ref_case", w)}
                    />
                  </th>
                  <th
                    data-col-key="joined_at"
                    className={cn(TH, canManage && "group/header relative")}
                  >
                    {t(`${I18N}.joined_at`)}
                    {canManage && (
                      <ColumnResizeHandle
                        minWidth={100}
                        onResizeStart={lockPrecedingColumns}
                        onResize={(w) => setWidth("joined_at", w)}
                      />
                    )}
                  </th>
                  {canManage && <th className={TH}>{t("workspace_product_sets.fields.actions")}</th>}
                </tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const memberHref = `/${slug}/products/${member.id}/overview`;
                  return (
                  <tr
                    key={member.id}
                    onClick={(event) => handleTableRowClick(event, () => navigate(memberHref), { href: memberHref })}
                    className="cursor-pointer border-b border-subtle text-13 text-primary hover:bg-layer-1-hover"
                  >
                    <td className="px-5 py-3">
                      <span className="block truncate font-medium text-primary" title={member.name}>
                        {member.name}
                      </span>
                    </td>
                    <td className={TH}>
                      <span className="block truncate text-secondary" title={member.short_name ?? undefined}>
                        {member.short_name || "-"}
                      </span>
                    </td>
                    <td className={`${TH} tabular-nums`}>{member.identifier}</td>
                    <td className={TH}>
                      <span className="block truncate text-secondary">{member.code || "-"}</span>
                    </td>
                    <td className={TH}>
                      {member.status_detail ? (
                        <DictionaryValueTag
                          label={member.status_detail.label}
                          color={resolveDictionaryItemColor(member.status_detail)}
                        />
                      ) : (
                        <span className="text-tertiary">-</span>
                      )}
                    </td>
                    <td className={`${TH} text-right tabular-nums`}>{member.referenced_requirement_count}</td>
                    <td className={`${TH} text-right tabular-nums`}>{member.converted_requirement_count}</td>
                    <td className={`${TH} text-right tabular-nums`}>{member.referenced_case_count ?? 0}</td>
                    <td className={`${TH} whitespace-nowrap text-secondary`}>
                      {member.joined_at ? renderFormattedDate(member.joined_at) : "-"}
                    </td>
                    {canManage && (
                      <td
                        data-row-click-ignore="true"
                        onClick={(event) => event.stopPropagation()}
                        className={`${TH} cursor-default`}
                      >
                        <button
                          type="button"
                          className="text-13 font-medium text-accent-primary hover:underline"
                          onClick={() => setPendingRemove(member)}
                        >
                          {t(`${I18N}.remove`)}
                        </button>
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </ContentWrapper>
      <AddProductsModal
        isOpen={isAddOpen}
        productSetId={productId?.toString() ?? ""}
        productSetCode={productSet?.code ?? ""}
        products={candidates}
        isSubmitting={isMutating}
        handleClose={() => setIsAddOpen(false)}
        onSubmit={handleAdd}
      />
      <AlertModalCore
        isOpen={Boolean(pendingRemove)}
        handleClose={() => !isMutating && setPendingRemove(null)}
        handleSubmit={handleRemoveConfirm}
        isSubmitting={isMutating}
        title={t(`${I18N}.remove_title`)}
        content={t(`${I18N}.remove_description`, { name: pendingRemove?.name ?? "" })}
        primaryButtonText={{ default: t(`${I18N}.remove`), loading: t(`${I18N}.removing`) }}
        secondaryButtonText={t("cancel")}
      />
    </>
  );
});
