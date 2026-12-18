import type { ReactNode } from "react";
import { FolderLock } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
import type { TProductTemplatePreview, TProductTemplateRootPreview } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";

const I18N = "workspace_products.product_template.confirm";
/** 「保持不变」只列前几个名称，其余用「等原有一级模块」收住 */
const KEEP_NAME_LIMIT = 5;

type Props = {
  isOpen: boolean;
  templateName: string;
  preview: TProductTemplatePreview | null;
  onCancel: () => void;
  onConfirm: () => void;
};

const ModuleChip = ({ name, locked }: { name: string; locked?: boolean }) => (
  <span className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-13 text-primary">
    {locked && <FolderLock className="size-3.5 shrink-0 text-tertiary" strokeWidth={1.9} />}
    <span className="truncate">{name}</span>
  </span>
);

const PreviewRow = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid min-h-12 grid-cols-[88px_minmax(0,1fr)] items-center gap-3 border-t border-subtle px-4 py-2">
    <span className="text-13 text-secondary">{label}</span>
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>
  </div>
);

const PreviewSection = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="overflow-hidden rounded-[10px] border border-subtle">
    <div className="flex h-10 items-center gap-2 bg-surface-2 px-4 text-13 font-semibold text-primary">
      {title}
    </div>
    {children}
  </section>
);

const RootPreviewSection = ({
  title,
  group,
  adoptNote,
}: {
  title: string;
  group: TProductTemplateRootPreview | undefined;
  adoptNote: string;
}) => {
  const { t } = useTranslation();
  const keepNames = group?.keep ?? [];
  if (!group || (!group.create.length && !group.adopt.length && !keepNames.length)) return null;
  const keepText =
    keepNames.length > KEEP_NAME_LIMIT
      ? t(`${I18N}.keep_truncated`, { names: keepNames.slice(0, KEEP_NAME_LIMIT).join("、") })
      : keepNames.join("、");

  return (
    <PreviewSection title={title}>
      {group.create.length > 0 && (
        <PreviewRow label={t(`${I18N}.create`, { count: group.create.length })}>
          {group.create.map((name) => (
            <ModuleChip key={name} name={name} locked />
          ))}
        </PreviewRow>
      )}
      {group.adopt.length > 0 && (
        <PreviewRow label={t(`${I18N}.adopt`, { count: group.adopt.length })}>
          {group.adopt.map((name) => (
            <ModuleChip key={name} name={name} locked />
          ))}
          <span className="ml-1 text-13 text-tertiary">{adoptNote}</span>
        </PreviewRow>
      )}
      {keepNames.length > 0 && (
        <PreviewRow label={t(`${I18N}.keep`, { count: keepNames.length })}>
          <span className="text-13 text-primary">{keepText}</span>
        </PreviewRow>
      )}
    </PreviewSection>
  );
};

/**
 * 存量产品补选产品模板的保存前确认：列出需求一级模块（产品需求模块树）与用例一级模块（产品用例库模块树）
 * 的新建 / 转为受控 / 保持不变。空的行、空的分组不显示。
 */
export function ProductTemplateConfirmModal({ isOpen, templateName, preview, onCancel, onConfirm }: Props) {
  const { t } = useTranslation();

  return (
    <ModalCore isOpen={isOpen} handleClose={onCancel} position={EModalPosition.CENTER} width={EModalWidth.XL}>
      <div className="px-7 pt-6 pb-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-16 font-semibold text-primary">{t(`${I18N}.title`)}</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t("close")}
            className="grid size-7 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
        <p className="mt-2.5 text-14 leading-6 text-secondary">{t(`${I18N}.description`, { name: templateName })}</p>

        <div className="mt-5 flex flex-col gap-3">
          <RootPreviewSection
            title={t(`${I18N}.requirement_title`)}
            group={preview?.requirement}
            adoptNote={t(`${I18N}.adopt_note`)}
          />
          <RootPreviewSection
            title={t(`${I18N}.case_title`)}
            group={preview?.case}
            adoptNote={t(`${I18N}.adopt_case_note`)}
          />
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="secondary" size="lg" onClick={onCancel}>
            {t("cancel")}
          </Button>
          <Button variant="primary" size="lg" onClick={onConfirm}>
            {t(`${I18N}.submit`)}
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
