import { Link } from "react-router";
import { AlertCircle, ChevronRight, FlaskConical } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TProductCategoryLibrary, TProductCategoryLibraryKind } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { TypeIcon } from "@/components/common/type-icon-picker";
import { ProductKindIcon } from "@/components/products/sets/product-set-tree";
import { getProductCategoryLibraryPath } from "./helpers";

export type TDeleteBlockedProduct = {
  /** 同一产品可能因为需求和多个用例库各出现一行，key 要区分开 */
  key: string;
  name: string;
  shortName?: string | null;
  isSet: boolean;
  /** 行内的类型标记，如「产品」「需求」「用例库 整机测试」 */
  tag: string;
  summary?: string;
  to: string;
};

export type TDeleteBlocked = {
  name: string;
  description: string;
  products: TDeleteBlockedProduct[];
  /** 还有多少个相关产品当前用户看不到（不列名称） */
  hiddenProductCount?: number;
  libraries: { id: string; name: string; kind: TProductCategoryLibraryKind; summary?: string }[];
};

type Props = {
  workspaceSlug: string;
  /** null = 关着 */
  blocked: TDeleteBlocked | null;
  /** 模板上带的库，用来给标准需求库补上需求类型图标 */
  categoryLibraries: TProductCategoryLibrary[];
  onClose: () => void;
};

const ROW_CLASS =
  "flex h-[46px] items-center gap-2.5 border-b border-subtle px-3.5 transition-colors last:border-b-0 hover:bg-layer-1-hover";

/** 删除被拦（模板在用 / 一级模块下还有内容）：列出相关产品与库，点名称直接去处理 */
export function DeleteBlockedModal({ workspaceSlug, blocked, categoryLibraries, onClose }: Props) {
  const { t } = useTranslation();
  const logoById = new Map(categoryLibraries.map((library) => [library.id, library.requirement_type_detail?.logo_props]));

  return (
    <ModalCore isOpen={blocked !== null} handleClose={onClose} position={EModalPosition.CENTER} width={EModalWidth.LG}>
      <div className="flex gap-3.5 px-6 pt-6 pb-[18px]">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-danger-subtle text-danger-primary">
          <AlertCircle className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1.5 pt-0.5">
          <h3 className="text-16 font-semibold text-primary">
            {t("product_categories.blocked.title", { name: blocked?.name ?? "" })}
          </h3>
          <p className="text-13 leading-5 text-secondary">{blocked?.description}</p>
        </div>
      </div>
      {/* 相关产品全都看不到时没有行可列，只在底部报个数 */}
      <div
        className={
          blocked && blocked.products.length + blocked.libraries.length > 0
            ? "vertical-scrollbar scrollbar-sm mx-6 max-h-[420px] overflow-y-auto rounded-[10px] border border-subtle"
            : "hidden"
        }
      >
        {blocked?.products.map((product) => (
          <Link key={product.key} to={product.to} onClick={onClose} className={ROW_CLASS}>
            <ProductKindIcon isSet={product.isSet} />
            <span className="max-w-40 shrink-0 truncate text-12 text-tertiary">{product.tag}</span>
            <span className="min-w-0 flex-1 truncate text-14 text-primary" title={product.name}>
              {product.name}
            </span>
            {product.shortName && (
              <span className="max-w-36 shrink-0 truncate text-12 text-secondary" title={product.shortName}>
                {product.shortName}
              </span>
            )}
            {product.summary && <span className="shrink-0 text-12 text-secondary">{product.summary}</span>}
            <ChevronRight className="size-3.5 shrink-0 text-tertiary" />
          </Link>
        ))}
        {blocked?.libraries.map((library) => (
          <Link
            key={`${library.kind}-${library.id}`}
            to={getProductCategoryLibraryPath(workspaceSlug, library)}
            onClick={onClose}
            className={ROW_CLASS}
          >
            {library.kind === "case" ? (
              <span className="grid size-[26px] shrink-0 place-items-center rounded-[7px] bg-layer-1">
                <FlaskConical className="size-3.5 text-secondary" strokeWidth={1.75} />
              </span>
            ) : (
              <TypeIcon
                iconProps={logoById.get(library.id)?.icon}
                className="size-[26px] rounded-[7px] bg-layer-1"
                iconClassName="size-3.5"
              />
            )}
            <span className="shrink-0 text-12 text-tertiary">{t(`product_categories.library_kind.${library.kind}`)}</span>
            <span className="min-w-0 flex-1 truncate text-14 text-primary">{library.name}</span>
            {library.summary && <span className="shrink-0 text-12 text-secondary">{library.summary}</span>}
            <ChevronRight className="size-3.5 shrink-0 text-tertiary" />
          </Link>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 px-6 pt-[18px] pb-5">
        <span className="min-w-0 truncate text-12 text-tertiary">
          {blocked?.hiddenProductCount
            ? t(
                blocked.products.length + blocked.libraries.length > 0
                  ? "product_categories.hidden_products"
                  : "product_categories.hidden_products_only",
                { count: blocked.hiddenProductCount }
              )
            : null}
        </span>
        <Button variant="secondary" size="xl" className="px-3" onClick={onClose}>
          {t("product_categories.blocked.ok")}
        </Button>
      </div>
    </ModalCore>
  );
}
