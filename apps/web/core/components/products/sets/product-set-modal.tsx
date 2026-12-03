import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "@plane/i18n";
import { EProjectDictionaryKey } from "@plane/types";
import type { TProductSet, TProductSetPayload } from "@plane/types";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { EModalPosition, EModalWidth, Input, ModalCore } from "@plane/ui";
import { FORM_VARIANT_STYLES, FormFieldShell } from "@/components/common/form-section";
import { DictionaryLabelSelect } from "@/components/dropdowns/dictionary-label-select";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { CurrentProjectTag } from "@/components/projects/products/project-products-code-filter";
import { useDataDictionaries } from "@/hooks/store/use-data-dictionaries";
import type { TProductSetRequestError } from "@/hooks/store/use-product-sets";
import { useUser } from "@/hooks/store/user";
import { useProductsContext } from "../context";

const I18N = "workspace_product_sets";
const styles = FORM_VARIANT_STYLES.modal;

type TFieldErrors = { name?: string; identifier?: string; code?: string };

/** 序列化器把错误码放在字段名下（{ name: ["PRODUCT_NAME_ALREADY_EXISTS"] }），取第一条 */
const fieldErrorCode = (error: TProductSetRequestError | undefined, field: string) => {
  const value = error?.[field];
  return Array.isArray(value) && typeof value[0] === "string" ? value[0] : undefined;
};

export type TProductSetModalCoreProps = {
  workspaceSlug: string;
  isOpen: boolean;
  /** 为空是创建 */
  productSet: TProductSet | null;
  createProductSet: (payload: TProductSetPayload) => Promise<{ id: string }>;
  /** 编辑态才用到；只开创建态的调用方可以不传 */
  updateProductSet?: (productSetId: string, payload: Partial<TProductSetPayload>) => Promise<void>;
  onClose: () => void;
  /** 建成之后、关弹窗之前调用。回调要自己兜错：产品集已经落库，抛出去会被当成创建失败提示 */
  onCreated?: (productSetId: string) => Promise<void> | void;
  onUpdated?: (productSetId: string) => void;
  /** 从项目页打开时传本项目代号：创建时默认选中，下拉里标「本项目」并可清除 */
  projectCode?: string;
  /** 标题旁的上下文标记（如从项目页打开时显示项目名） */
  headerContext?: ReactNode;
  /** 页脚左侧的一行说明 */
  footerNote?: ReactNode;
};

/**
 * 产品集的创建 / 编辑弹窗：名称、编号、项目代号、负责人。不依赖 ProductsProvider：
 * 产品管理页经 ProductSetModal 接上下文，项目「产品」页只开创建态，直接传 props。
 * 项目代号必填、取自 project_code 字典（添加产品、关联项目时默认按它筛选，不强制相同）。
 * 存量产品集的代号是名称的副本、不在字典里，编辑时显示为空、要求补选。
 */
export function ProductSetModalCore(props: TProductSetModalCoreProps) {
  const {
    workspaceSlug,
    isOpen,
    productSet,
    createProductSet,
    updateProductSet,
    onClose,
    onCreated,
    onUpdated,
    projectCode,
    headerContext,
    footerNote,
  } = props;
  const { t } = useTranslation();
  const { data: currentUser } = useUser();
  const { isLoading: isDictionaryLoading, getDictionaryByKey } = useDataDictionaries(workspaceSlug || undefined, {
    autoFetch: isOpen,
  });
  const codeDictionary = getDictionaryByKey(EProjectDictionaryKey.CODE);
  const isInDictionary = (label: string) =>
    Boolean(label) && Boolean(codeDictionary?.items.some((item) => item.label === label));
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [errors, setErrors] = useState<TFieldErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(productSet?.name ?? "");
    setIdentifier(productSet?.identifier ?? "");
    setCode(productSet ? (productSet.code?.trim() ?? "") : (projectCode ?? ""));
    setOwnerId(productSet?.owner ?? currentUser?.id ?? null);
    setErrors({});
  }, [currentUser?.id, isOpen, productSet, projectCode]);

  const errorText = (code: string | undefined) => {
    if (!code) return undefined;
    const key = `${I18N}.errors.${code.toLowerCase()}`;
    const text = t(key);
    return text === key ? t(`${I18N}.toast.failed`) : text;
  };

  // 存量代号（不在字典里）当作没填：下拉显示为空，提交时要求补选
  const codeValue = isInDictionary(code) ? code : "";

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload = {
      name: name.trim(),
      identifier: identifier.trim().toUpperCase(),
      code: codeValue,
      owner: ownerId ?? undefined,
    };
    const nextErrors: TFieldErrors = {
      name: payload.name ? undefined : t(`${I18N}.form.name_required`),
      identifier: payload.identifier ? undefined : t(`${I18N}.form.identifier_required`),
      code: payload.code ? undefined : t(`${I18N}.form.code_required`),
    };
    setErrors(nextErrors);
    if (nextErrors.name || nextErrors.identifier || nextErrors.code) return;

    setIsSubmitting(true);
    try {
      if (productSet) {
        if (!updateProductSet) return;
        await updateProductSet(productSet.id, payload);
        onUpdated?.(productSet.id);
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t(`${I18N}.toast.updated`) });
      } else {
        const created = await createProductSet(payload);
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t(`${I18N}.toast.created`) });
        await onCreated?.(created.id);
      }
      onClose();
    } catch (requestError) {
      const error = requestError as TProductSetRequestError | undefined;
      const fieldErrors: TFieldErrors = {
        name: errorText(fieldErrorCode(error, "name")),
        identifier: errorText(fieldErrorCode(error, "identifier")),
        code: errorText(fieldErrorCode(error, "code")),
      };
      setErrors(fieldErrors);
      if (!fieldErrors.name && !fieldErrors.identifier && !fieldErrors.code) {
        setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t(`${I18N}.toast.failed`) });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={() => !isSubmitting && onClose()}
      position={EModalPosition.TOP}
      width={EModalWidth.XL}
      initialFocus={nameRef}
    >
      <form onSubmit={(event) => void handleSubmit(event)}>
        <div className="flex h-14 items-center justify-between gap-3 border-b border-subtle px-6">
          <div className="flex min-w-0 items-center gap-3">
            <h2 className="shrink-0 text-16 font-semibold text-primary">
              {t(productSet ? `${I18N}.edit` : `${I18N}.create`)}
            </h2>
            {headerContext}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            aria-label={t("close")}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col gap-4 px-6 py-5">
          <FormFieldShell label={t(`${I18N}.fields.name`)} required editable styles={styles} error={errors.name}>
            <Input
              ref={nameRef}
              value={name}
              maxLength={255}
              autoComplete="off"
              placeholder={t(`${I18N}.form.name_placeholder`)}
              onChange={(event) => setName(event.target.value)}
              hasError={Boolean(errors.name)}
              className={styles.input}
            />
          </FormFieldShell>
          <FormFieldShell
            label={t(`${I18N}.fields.identifier`)}
            required
            editable
            styles={styles}
            error={errors.identifier}
            hint={errors.identifier ? undefined : t(`${I18N}.form.identifier_hint`)}
          >
            <Input
              value={identifier}
              maxLength={12}
              autoComplete="off"
              placeholder={t(`${I18N}.form.identifier_placeholder`)}
              onChange={(event) => setIdentifier(event.target.value.toUpperCase())}
              hasError={Boolean(errors.identifier)}
              className={styles.input}
            />
          </FormFieldShell>
          <FormFieldShell
            label={t(`${I18N}.fields.code`)}
            required
            editable
            styles={styles}
            error={errors.code}
            hint={errors.code ? undefined : t(`${I18N}.form.code_hint`)}
          >
            <div className={styles.control}>
              <DictionaryLabelSelect
                dictionary={codeDictionary}
                value={codeValue}
                onChange={setCode}
                placeholder={t(`${I18N}.form.code_placeholder`)}
                hasError={Boolean(errors.code)}
                isLoading={isDictionaryLoading}
                buttonClassName={styles.dropdownButton}
                valueSuffix={projectCode && codeValue === projectCode ? <CurrentProjectTag /> : undefined}
                onClear={projectCode ? () => setCode("") : undefined}
                clearLabel={t("common.clear")}
              />
            </div>
          </FormFieldShell>
          <FormFieldShell label={t(`${I18N}.fields.owner`)} required={false} editable styles={styles}>
            <div className={styles.control}>
              <MemberDropdown
                multiple={false}
                value={ownerId}
                onChange={(next) => setOwnerId(next ?? null)}
                buttonVariant="border-with-text"
                className="h-full w-full"
                buttonContainerClassName="h-full w-full"
                buttonClassName={styles.dropdownButton}
                placeholder={t(`${I18N}.form.owner_placeholder`)}
                showUserDetails
                optionsClassName="z-[50]"
              />
            </div>
          </FormFieldShell>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-subtle px-6 py-4">
          {footerNote && <div className="mr-auto min-w-0">{footerNote}</div>}
          <Button variant="secondary" size="lg" type="button" onClick={onClose} disabled={isSubmitting}>
            {t("cancel")}
          </Button>
          <Button variant="primary" size="lg" type="submit" loading={isSubmitting}>
            {t(productSet ? "save" : `${I18N}.actions.create`)}
          </Button>
        </div>
      </form>
    </ModalCore>
  );
}

/** 产品管理页用：打开状态放在 ProductsContext（列表页表头按钮、行内「编辑」、详情页签行的设置入口共用一个） */
export function ProductSetModal({ onCreated }: { onCreated?: (productSetId: string) => void } = {}) {
  const { workspaceSlug, sets, productSetModal, closeProductSetModal, fetchProduct } = useProductsContext();
  return (
    <ProductSetModalCore
      workspaceSlug={workspaceSlug}
      isOpen={productSetModal.isOpen}
      productSet={productSetModal.productSet}
      createProductSet={sets.createProductSet}
      updateProductSet={sets.updateProductSet}
      onClose={closeProductSetModal}
      onCreated={onCreated}
      // 详情页签行、概览页头读的是产品对象，改名后把那一条换掉
      onUpdated={(productSetId) => void fetchProduct(productSetId).catch(() => undefined)}
    />
  );
}
