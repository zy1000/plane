"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Layers } from "lucide-react";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { CustomSelect, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { CaseProductScopeService } from "@/services/qa/case-product-scope.service";
import { RepositoryService } from "@/services/qa/repository.service";

const scopeService = new CaseProductScopeService();
const repositoryService = new RepositoryService();

export type TConvertCaseTarget = { id: string; code?: string; name: string };

type TProps = {
  workspaceSlug: string;
  productId: string;
  /** 本产品的开发编号，写在三条规则里 */
  productIdentifier: string;
  productSetName: string;
  /** 要转的引用用例（行内点的一条，或批量勾选的多条）；空数组 = 关着 */
  cases: TConvertCaseTarget[];
  handleClose: () => void;
  /** 转完（至少成功一条）后刷新列表 */
  onConverted: () => void;
};

const lastTargetKey = (productId: string) => `case_convert_target_${productId}`;

/**
 * 引用用例「转为自有」确认框：编号对照（MP01-TC-4 → MP01-TC-4-1）+ 目标用例库（本产品自己的库，必选）+ 三条后果。
 * 多条时列出要转的用例，转换后编号各自按来源用例流水生成。目标库默认上次选的。
 */
export function ConvertCasesModal(props: TProps) {
  const { workspaceSlug, productId, productIdentifier, productSetName, cases, handleClose, onConverted } = props;
  const isOpen = cases.length > 0;
  const isSingle = cases.length === 1;
  const caseKey = cases.map((item) => item.id).join(",");
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [repositories, setRepositories] = useState<{ id: string; name: string }[] | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 副编号是来源用例下的流水号，要问服务端才知道下一个是几
  useEffect(() => {
    if (!caseKey) return;
    let cancelled = false;
    setCodes({});
    scopeService
      .previewConvertReferencedCases(workspaceSlug, productId, caseKey.split(","))
      .then((response) => {
        if (!cancelled) setCodes(response.codes ?? {});
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [caseKey, productId, workspaceSlug]);

  // 目标只能是本产品自己的用例库
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setRepositories(null);
    repositoryService
      .getRepositories(workspaceSlug, { product_id: productId, page_size: 100 })
      .then((response: any) => {
        if (cancelled) return;
        const list = ((response?.data ?? []) as any[]).map((row) => ({ id: String(row.id), name: String(row.name) }));
        setRepositories(list);
        let last: string | null = null;
        try {
          last = localStorage.getItem(lastTargetKey(productId));
        } catch {}
        setTargetId(list.some((item) => item.id === last) ? last : (list[0]?.id ?? null));
      })
      .catch(() => {
        if (!cancelled) setRepositories([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, productId, workspaceSlug]);

  const target = useMemo(() => repositories?.find((item) => item.id === targetId) ?? null, [repositories, targetId]);

  const handleSubmit = async () => {
    if (!targetId || !isOpen) return;
    setIsSubmitting(true);
    try {
      const { converted, failed } = await scopeService.convertReferencedCases(workspaceSlug, productId, {
        case_ids: cases.map((item) => item.id),
        repository_id: targetId,
      });
      try {
        localStorage.setItem(lastTargetKey(productId), targetId);
      } catch {}
      if (failed.length === 0) {
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: "已转为自有",
          message: isSingle
            ? `已转为自有：${converted[0]?.code ?? ""}，在「${target?.name ?? ""}」里。`
            : `已将 ${converted.length} 条用例转为自有，放在「${target?.name ?? ""}」里。`,
        });
      } else {
        const reason = failed[0].error ?? "转为自有失败，请重试。";
        setToast({
          type: converted.length > 0 ? TOAST_TYPE.WARNING : TOAST_TYPE.ERROR,
          title: converted.length > 0 ? "部分完成" : "转为自有失败",
          message: isSingle ? reason : `成功 ${converted.length} 条，失败 ${failed.length} 条：${reason}`,
        });
      }
      if (converted.length > 0) onConverted();
      handleClose();
    } catch (requestError) {
      const error = requestError as { error?: string } | null;
      setToast({ type: TOAST_TYPE.ERROR, title: "转为自有失败", message: error?.error ?? "请稍后重试" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const rules = [
    `用例内容由 ${productIdentifier} 维护，不再跟随产品集变更`,
    `${productIdentifier} 从该用例的使用范围中移除`,
    "转换后不可恢复为引用",
  ];
  const single = isSingle ? cases[0] : null;

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={() => !isSubmitting && handleClose()}
      position={EModalPosition.TOP}
      width={EModalWidth.XL}
    >
      <div className="flex h-14 items-center justify-between border-b border-subtle px-6">
        <h2 className="text-16 font-semibold text-primary">
          {isSingle ? "转为自有" : `批量转为自有（${cases.length} 条）`}
        </h2>
        <button
          type="button"
          onClick={handleClose}
          className="grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
          aria-label="关闭"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-col gap-5 px-6 py-5">
        {single ? (
          <>
            <div className="flex flex-col gap-2 rounded-lg border border-subtle bg-layer-1 px-4 py-3">
              <div className="flex items-center gap-2 text-13">
                <span className="text-tertiary tabular-nums">{single.code}</span>
                <span className="inline-flex h-[22px] items-center gap-1 rounded-md bg-accent-subtle px-2 text-12 font-medium text-accent-primary">
                  <Layers className="size-3" />
                  {productSetName}
                </span>
              </div>
              <p className="text-14 font-medium break-words text-primary">{single.name}</p>
            </div>
            <div className="flex items-center gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-12 text-tertiary">当前编号</span>
                <span className="text-16 font-semibold text-primary tabular-nums">{single.code}</span>
              </div>
              <ArrowRight className="size-4 shrink-0 text-tertiary" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-12 text-tertiary">转换后编号</span>
                <span className="text-16 font-semibold text-primary tabular-nums">{codes[single.id] ?? "…"}</span>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="text-13 text-secondary">
              以下 {cases.length} 条来自产品集「{productSetName}」，转换后在原编号后追加副编号（如 MP01-TC-4 →
              MP01-TC-4-1）。
            </p>
            <ul className="vertical-scrollbar scrollbar-sm max-h-[240px] divide-y divide-subtle overflow-y-auto rounded-lg border border-subtle">
              {cases.map((item) => (
                <li key={item.id} className="flex items-center gap-3 px-4 py-2 text-13">
                  <span className="w-28 shrink-0 truncate text-tertiary tabular-nums">{item.code}</span>
                  <span className="min-w-0 flex-1 truncate text-primary" title={item.name}>
                    {item.name}
                  </span>
                  <span className="shrink-0 text-12 text-tertiary tabular-nums">{codes[item.id] ?? ""}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-13 font-medium text-secondary">
            目标用例库<span className="ml-0.5 text-danger-primary">*</span>
          </span>
          {repositories !== null && repositories.length === 0 ? (
            <p className="rounded-md border border-subtle bg-layer-1 px-3 py-2 text-13 text-tertiary">
              本产品还没有自己的用例库，请先新建一个用例库。
            </p>
          ) : (
            <CustomSelect
              value={targetId}
              onChange={(value: string) => setTargetId(value)}
              disabled={repositories === null}
              className="w-full"
              customButtonClassName="h-9 w-full !justify-start rounded-md border border-subtle px-3 text-13 hover:bg-layer-1"
              optionsClassName="z-[40] min-w-80"
              customButton={
                <span className="flex w-full min-w-0 items-center gap-2">
                  <span className={target ? "truncate text-primary" : "truncate text-placeholder"}>
                    {target?.name ?? (repositories === null ? "加载中…" : "选择用例库")}
                  </span>
                </span>
              }
            >
              {(repositories ?? []).map((item) => (
                <CustomSelect.Option key={item.id} value={item.id} className="text-13">
                  <span className="truncate">{item.name}</span>
                </CustomSelect.Option>
              ))}
            </CustomSelect>
          )}
          <p className="text-12 text-tertiary">模块按原路径在目标库里取用或新建，标签按名称同步。</p>
        </div>
        <ul className="flex flex-col gap-2 text-13 text-secondary">
          {rules.map((rule) => (
            <li key={rule} className="flex items-start gap-2">
              <span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full bg-layer-3" />
              <span>{rule}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-subtle px-6 py-4">
        <Button variant="secondary" size="lg" type="button" onClick={handleClose} disabled={isSubmitting}>
          取消
        </Button>
        <Button
          variant="primary"
          size="lg"
          type="button"
          loading={isSubmitting}
          disabled={!targetId}
          onClick={() => void handleSubmit()}
        >
          {isSingle ? "转为自有" : `转为自有（${cases.length}）`}
        </Button>
      </div>
    </ModalCore>
  );
}
