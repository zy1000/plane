import React, { useMemo, useRef, useState } from "react";
import { differenceInCalendarDays } from "date-fns";
import { ArrowRight, ChevronDown, ChevronUp, ClipboardCheck } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { ChevronDownIcon, CloseIcon } from "@plane/propel/icons";
import { CustomSearchSelect, EModalPosition, EModalWidth, ModalCore, TextArea } from "@plane/ui";
import { cn, renderFormattedPayloadDate } from "@plane/utils";
import { FORM_VARIANT_STYLES, FormFieldGroup, FormFieldShell, getFormGridClassName } from "@/components/common/form-section";
import { DateDropdown } from "@/components/dropdowns/date";
import {
  ProductCompactName,
  ProductIdentifierBadge,
  ProductInfoTooltip,
  ProductInlineIcon,
  ProductOptionRow,
} from "@/components/products/product-display";
import { buildProductSetTree, flattenProductSetTree } from "@/components/products/sets/product-set-tree";
import { PlanReviewRuleFields } from "./plan-review-rule-fields";
import { usePlanReviewRule } from "./use-plan-review-rule";
import type { TPlanReviewApprovalType } from "@/services/qa/plan.service";
import { useUser } from "@/hooks/store/user";
import { useProjectProducts } from "@/hooks/store/use-project-products";
import { qaCaseSetToastError, qaCaseSetToastSuccess } from "@/utils/qa-case-error";
// services
import { PlanService } from "@/services/qa/plan.service";
import { CycleService } from "@/services/cycle.service";

type TMode = "create" | "edit";

type Props = {
  isOpen: boolean;
  handleClose: () => void;
  workspaceSlug: string;
  projectId: string;
  // 只读展示字段
  repositoryId: string;
  repositoryName: string;
  // 预留编辑模式
  mode?: TMode;
  autoSelectDefaultModule?: boolean;
  planId?: string;
  initialData?: {
    name?: string;
    description?: string;
    product?: string | null;
    module?: string | null;
    cycle?: string | null;
    begin_time?: string | Date | null;
    end_time?: string | Date | null;
    threshold?: number | null;
    reviewers?: string[] | null;
    review_approval_type?: TPlanReviewApprovalType | null;
    review_required_count?: number | null;
  } | null;
  // 创建成功/编辑成功回调（用于刷新列表或其它联动）
  onSuccess?: () => void | Promise<void>;
};

type TSelectOption = { value: string; query: string; content: React.ReactNode };

const planService = new PlanService();
const cycleService = new CycleService();

const styles = { ...FORM_VARIANT_STYLES["grouped-modal"], requiredMarker: true, optionalBadge: "" };
const grid = getFormGridClassName("grouped-modal");

/** 与字段标签等高的占位，让排期行的箭头、天数和日期框对齐 */
const LABEL_SPACER = (
  <span aria-hidden="true" className={cn(styles.label, "invisible")}>
    占位
  </span>
);

const clampThreshold = (value: number) => Math.max(0, Math.min(100, value));

/** 分组弹窗里的可搜索下拉按钮：与 input / DateDropdown 同高同圆角 */
const SelectButton = ({
  label,
  placeholder,
  onClear,
}: {
  label?: React.ReactNode;
  placeholder: string;
  /** 传了就在有值时显示清空按钮 */
  onClear?: () => void;
}) => (
  <div className={cn(styles.select, "justify-between gap-2")}>
    <span className="flex min-w-0 flex-1 items-center overflow-hidden">
      {label ?? <span className="truncate text-placeholder">{placeholder}</span>}
    </span>
    {label && onClear ? (
      // 外层 CustomSearchSelect 本身是 button，这里不能再嵌 button
      <span
        role="button"
        tabIndex={0}
        aria-label="清空"
        className="grid size-4 shrink-0 place-items-center rounded text-tertiary hover:text-primary"
        onClick={(e) => {
          e.stopPropagation();
          onClear();
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          onClear();
        }}
      >
        <CloseIcon className="size-3" />
      </span>
    ) : null}
    <ChevronDownIcon className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
  </div>
);

/**
 * 新建 / 编辑测试计划弹窗。与创建项目、产品弹窗同一套「身份区 + 分组字段」结构：
 * 顶部大字名称，下面 归属 / 复核 / 排期 / 通过阈值 / 描述 五组，组名靠左、字段靠右。
 */
export const CreateUpdatePlanModal: React.FC<Props> = (props) => {
  const {
    isOpen,
    handleClose,
    workspaceSlug,
    projectId,
    repositoryId,
    mode = "create",
    autoSelectDefaultModule = true,
    planId,
    initialData,
    onSuccess,
  } = props;

  const { t } = useTranslation();
  const { data: currentUser } = useUser();
  const creatorId = currentUser?.id ? String(currentUser.id) : undefined;
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const creatorReviewerApplied = useRef(false);

  // 新建时没指定复核人，就默认是创建人；编辑沿用原值
  const resolveReviewers = (reviewers?: string[] | null) => {
    const ids = (reviewers ?? []).map(String).filter(Boolean);
    if (ids.length > 0) return ids;
    if (mode === "create" && creatorId) return [creatorId];
    return [];
  };

  // 表单状态
  const [name, setName] = useState<string>(initialData?.name ?? "");
  const [description, setDescription] = useState<string>(initialData?.description ?? "");
  const [productId, setProductId] = useState<string | null>(initialData?.product ?? null);
  const [moduleId, setModuleId] = useState<string | null>(initialData?.module ?? null);
  const [cycleId, setCycleId] = useState<string | null>(initialData?.cycle ?? null);
  const reviewRule = usePlanReviewRule({
    reviewers: resolveReviewers(initialData?.reviewers),
    review_approval_type: initialData?.review_approval_type,
    review_required_count: initialData?.review_required_count,
  });

  const [beginTime, setBeginTime] = useState<Date | null>(
    initialData?.begin_time ? new Date(initialData?.begin_time as any) : null
  );
  const [endTime, setEndTime] = useState<Date | null>(
    initialData?.end_time ? new Date(initialData?.end_time as any) : null
  );
  const [threshold, setThreshold] = useState<number>(initialData?.threshold ?? 100);
  const [moduleOptions, setModuleOptions] = useState<TSelectOption[]>([]);
  const [cycleOptions, setCycleOptions] = useState<TSelectOption[]>([]);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errors, setErrors] = useState<{
    name?: string;
    product?: string;
    beginTime?: string;
    endTime?: string;
    threshold?: string;
  }>({});

  // 产品候选 = 项目已关联的产品
  const { links: productLinks, isLoading: productsLoading } = useProjectProducts({
    workspaceSlug: isOpen ? workspaceSlug : undefined,
    projectId: isOpen ? projectId : undefined,
  });
  // 集内产品挂在本项目也关联了的产品集下面（宽幅浮层完整折行全名 + 简称标签 + 右侧固定编号）
  const productOptions = useMemo<TSelectOption[]>(
    () =>
      flattenProductSetTree(
        buildProductSetTree(productLinks, {
          getId: (link) => link.product,
          isSet: (link) => link.product_is_set,
          getSetId: (link) => link.product_set_id,
        })
      ).map(({ item: link, kind }) => ({
        value: String(link.product),
        query: `${link.product_name} ${link.product_short_name ?? ""} ${link.product_identifier ?? ""} ${link.product_code ?? ""}`,
        content: (
          <ProductOptionRow
            name={link.product_name}
            shortName={link.product_short_name}
            identifier={link.product_identifier}
            isSet={link.product_is_set}
            kind={kind}
            logoProps={link.product_logo_props}
          />
        ),
      })),
    [productLinks]
  );
  const selectedProductLink = productLinks.find((link) => String(link.product) === productId);
  // 新建时项目只关联了一个产品就直接选上
  React.useEffect(() => {
    if (!isOpen || mode !== "create" || productId || productLinks.length !== 1) return;
    setProductId(String(productLinks[0].product));
  }, [isOpen, mode, productId, productLinks]);

  // 关闭时重置所有字段
  const resetForm = () => {
    setName(initialData?.name ?? "");
    setDescription(initialData?.description ?? "");
    setProductId(initialData?.product ?? null);
    setModuleId(initialData?.module ?? null);
    setCycleId(initialData?.cycle ?? null);
    reviewRule.reset({
      reviewers: resolveReviewers(initialData?.reviewers),
      review_approval_type: initialData?.review_approval_type,
      review_required_count: initialData?.review_required_count,
    });
    if (mode === "create") {
      setBeginTime(null);
      setEndTime(null);
    } else {
      setBeginTime(initialData?.begin_time ? new Date(initialData?.begin_time as any) : null);
      setEndTime(initialData?.end_time ? new Date(initialData?.end_time as any) : null);
    }
    setThreshold(initialData?.threshold ?? 100);
    setErrors({});
    setSubmitting(false);
  };

  const onCloseWithReset = () => {
    resetForm();
    handleClose();
  };

  // 当弹窗打开或依赖变更时，同步最新 props 到内部表单状态
  React.useEffect(() => {
    if (!isOpen) return;
    setName(initialData?.name ?? "");
    setDescription(initialData?.description ?? "");
    setProductId(initialData?.product ?? null);
    setModuleId(initialData?.module ?? null);
    setCycleId(initialData?.cycle ?? null);
    reviewRule.reset({
      reviewers: resolveReviewers(initialData?.reviewers),
      review_approval_type: initialData?.review_approval_type,
      review_required_count: initialData?.review_required_count,
    });
    if (mode === "edit") {
      setBeginTime(initialData?.begin_time ? new Date(initialData?.begin_time as any) : null);
      setEndTime(initialData?.end_time ? new Date(initialData?.end_time as any) : null);
    } else {
      setBeginTime(null);
      setEndTime(null);
    }
    setErrors({});
    setSubmitting(false);
  }, [isOpen, mode, planId, initialData]);

  // 当前用户可能比弹窗晚到。只补一次创建人，避免用户清空复核人后又被填回去。
  const setReviewerIds = reviewRule.setReviewerIds;
  const reviewerIds = reviewRule.reviewerIds;
  React.useEffect(() => {
    if (!isOpen) {
      creatorReviewerApplied.current = false;
      return;
    }
    if (mode !== "create" || !creatorId || creatorReviewerApplied.current) return;
    creatorReviewerApplied.current = true;
    if ((initialData?.reviewers ?? []).some(Boolean)) return;
    if (reviewerIds.includes(creatorId)) return;
    setReviewerIds([creatorId]);
  }, [isOpen, mode, creatorId, initialData, reviewerIds, setReviewerIds]);

  React.useEffect(() => {
    if (!isOpen) return;
    if (workspaceSlug && projectId) {
      planService
        .getPlanModules(String(workspaceSlug), String(projectId))
        .then((data: any[]) => {
          const flatten = (nodes: any[]): any[] =>
            (nodes || []).flatMap((n) => [n, ...(Array.isArray(n?.children) ? flatten(n.children) : [])]);
          const list = flatten(Array.isArray(data) ? data : []);
          const opts = list.map((m: any) => ({
            value: String(m.id),
            query: String(m.name),
            content: <span className="flex-grow truncate">{String(m.name)}</span>,
          }));
          setModuleOptions(opts);
          if (mode === "create" && autoSelectDefaultModule && !moduleId) {
            const def = list.find((m: any) => m?.is_default);
            if (def) setModuleId(String(def.id));
          }
        })
        .catch(() => setModuleOptions([]));

      cycleService
        .getCyclesWithStatus(workspaceSlug, projectId, ["进行中", "未开始", "测试中"])
        .then((data) => {
          const list = Array.isArray(data) ? data : [];
          const opts = list.map((c: any) => ({
            value: String(c.id),
            query: String(c.name),
            content: <span className="flex-grow truncate">{String(c.name)}</span>,
          }));
          setCycleOptions(opts);
        })
        .catch(() => setCycleOptions([]));
    } else {
      setModuleOptions([]);
    }
  }, [isOpen, workspaceSlug, repositoryId, projectId, autoSelectDefaultModule]);

  const title = useMemo(() => (mode === "edit" ? "编辑测试计划" : "新建测试计划"), [mode]);

  // 起止都填了且没颠倒才算天数，首尾两天都算在内
  const durationDays =
    beginTime && endTime && endTime >= beginTime ? differenceInCalendarDays(endTime, beginTime) + 1 : null;

  // 名称、起止日期必填；结束日期不能早于开始日期
  const validate = (): boolean => {
    const nextErrors: {
      name?: string;
      product?: string;
      beginTime?: string;
      endTime?: string;
      threshold?: string;
    } = {};
    if (!name || !name.trim()) {
      nextErrors.name = "请输入计划名称";
    }
    if (!productId) {
      nextErrors.product = "请选择产品";
    }
    if (!beginTime) {
      nextErrors.beginTime = "请选择开始日期";
    }
    if (!endTime) {
      nextErrors.endTime = "请选择结束日期";
    }
    if (beginTime && endTime && endTime.getTime() < beginTime.getTime()) {
      nextErrors.endTime = "结束时间不能早于开始时间";
    }

    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
      nextErrors.threshold = "阈值范围为 0 - 100";
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (!validate()) return;
    try {
      setSubmitting(true);

      const payload: any = {
        name: name.trim(),
        project: projectId,
        description: description || "",
        begin_time: beginTime ? renderFormattedPayloadDate(beginTime) : null,
        end_time: endTime ? renderFormattedPayloadDate(endTime) : null,
        threshold,
        product: productId,
        module: moduleId,
        cycle: cycleId,
        ...reviewRule.buildPayload(),
      };

      if (mode === "create") {
        await planService.createPlan(workspaceSlug, projectId, payload);
      } else if (mode === "edit" && planId) {
        await planService.updatePlan(workspaceSlug, projectId, {
          id: planId,
          name: payload.name,
          description: payload.description,
          threshold: payload.threshold,
          begin_time: payload.begin_time,
          end_time: payload.end_time,
          product: payload.product,
          module: payload.module,
          cycle: payload.cycle,
          reviewers: payload.reviewers,
          review_approval_type: payload.review_approval_type,
          review_required_count: payload.review_required_count,
        });
      }

      qaCaseSetToastSuccess(mode === "edit" ? "测试计划更新成功" : "测试计划创建成功");

      await onSuccess?.();

      // 关闭并重置
      onCloseWithReset();
    } catch (e: unknown) {
      qaCaseSetToastError(e, t, "操作失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  };

  const selectButtonClassName = "w-full hover:bg-transparent focus:bg-transparent active:bg-transparent";

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onCloseWithReset}
      position={EModalPosition.TOP}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[50rem]"
      initialFocus={nameInputRef}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
        className="flex max-h-[min(88vh,52rem)] min-h-0 flex-col"
      >
        {/* 身份区：图标块 + 弹窗标题小字 + 大字计划名 */}
        <div className="grid shrink-0 grid-cols-[64px_minmax(0,1fr)_auto] items-start gap-x-4 px-8 pt-7 pb-5">
          <div className="grid size-16 place-items-center rounded-2xl bg-accent-subtle text-accent-primary">
            <ClipboardCheck className="size-7" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="mb-1 text-12 font-medium text-tertiary">{title}</p>
            <input
              id="plan-name"
              name="name"
              type="text"
              autoComplete="off"
              ref={nameInputRef}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
              }}
              maxLength={255}
              placeholder="输入计划名称"
              className={cn(
                "block w-full border-0 border-b-2 border-transparent bg-transparent px-0 py-1 text-[22px] leading-tight font-semibold tracking-tight text-primary outline-none placeholder:font-medium placeholder:text-placeholder focus:border-accent-strong",
                Boolean(errors.name) && "border-danger-strong"
              )}
            />
            {errors.name ? <p className={styles.error}>{errors.name}</p> : null}
          </div>
          <button
            type="button"
            onClick={onCloseWithReset}
            className="grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            aria-label={t("close")}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div data-modal-wheel-scroll className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto px-8">
          <FormFieldGroup title="归属">
            <div className={grid}>
              <FormFieldShell label="产品" required editable error={errors.product} styles={styles}>
                <CustomSearchSelect
                  value={productId ?? undefined}
                  onChange={(val: string | null) => {
                    setProductId(val ?? null);
                    if (errors.product) setErrors((prev) => ({ ...prev, product: undefined }));
                  }}
                  options={productOptions}
                  multiple={false}
                  wrapOptions
                  maxHeight="lg"
                  optionsClassName="w-[min(35rem,calc(100vw-2rem))]"
                  searchPlaceholder="搜索产品名称、产品简称或开发编号"
                  noResultsMessage="无匹配产品"
                  customButtonClassName={selectButtonClassName}
                  customButton={
                    <ProductInfoTooltip
                      disabled={!selectedProductLink}
                      products={
                        selectedProductLink
                          ? {
                              id: selectedProductLink.product,
                              name: selectedProductLink.product_name,
                              shortName: selectedProductLink.product_short_name,
                              identifier: selectedProductLink.product_identifier,
                              isSet: selectedProductLink.product_is_set,
                              logoProps: selectedProductLink.product_logo_props,
                            }
                          : []
                      }
                    >
                      <div className="w-full min-w-0">
                        <SelectButton
                          // 半列单行框回显：图标 + 固定开发编号 + 简称优先/首尾保留名称
                          label={
                            selectedProductLink ? (
                              <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                                <ProductInlineIcon
                                  isSet={selectedProductLink.product_is_set}
                                  logoProps={selectedProductLink.product_logo_props}
                                  size={14}
                                />
                                <ProductIdentifierBadge
                                  identifier={selectedProductLink.product_identifier}
                                  tone="accent"
                                  size="xs"
                                />
                                <span className="flex min-w-0 flex-1 overflow-hidden">
                                  <ProductCompactName
                                    name={selectedProductLink.product_name}
                                    shortName={selectedProductLink.product_short_name}
                                    tailChars={8}
                                  />
                                </span>
                              </span>
                            ) : undefined
                          }
                          placeholder={
                            !productsLoading && productOptions.length === 0 ? "本项目还没有关联产品" : "请选择产品"
                          }
                        />
                      </div>
                    </ProductInfoTooltip>
                  }
                />
              </FormFieldShell>
              <FormFieldShell label="所属模块" required={false} editable styles={styles}>
                <CustomSearchSelect
                  value={moduleId ?? undefined}
                  onChange={(val: string | null) => setModuleId(val ?? null)}
                  options={moduleOptions}
                  multiple={false}
                  customButtonClassName={selectButtonClassName}
                  customButton={
                    <SelectButton
                      label={moduleOptions.find((o) => o.value === moduleId)?.content}
                      placeholder="请选择所属模块"
                      onClear={() => setModuleId(null)}
                    />
                  }
                />
              </FormFieldShell>
              <FormFieldShell label="关联迭代" required={false} editable styles={styles}>
                <CustomSearchSelect
                  value={cycleId ?? undefined}
                  onChange={(val: string | null) => setCycleId(val ?? null)}
                  options={cycleOptions}
                  multiple={false}
                  customButtonClassName={selectButtonClassName}
                  customButton={
                    <SelectButton
                      label={cycleOptions.find((o) => o.value === cycleId)?.content}
                      placeholder="请选择关联迭代"
                    />
                  }
                />
              </FormFieldShell>
            </div>
          </FormFieldGroup>

          {/* 复核人（可多人）+ 通过规则：只有复核人能复核该计划下用例的执行结果 */}
          <FormFieldGroup title="复核">
            <div className={grid}>
              <PlanReviewRuleFields
                projectId={projectId ? String(projectId) : undefined}
                reviewerIds={reviewRule.reviewerIds}
                approvalType={reviewRule.approvalType}
                requiredCount={reviewRule.requiredCount}
                onReviewerIdsChange={reviewRule.setReviewerIds}
                onApprovalTypeChange={reviewRule.setApprovalType}
                onRequiredCountChange={reviewRule.setRequiredCount}
              />
            </div>
          </FormFieldGroup>

          <FormFieldGroup title="排期">
            <div className="flex items-start gap-2.5">
              <FormFieldShell
                label="开始日期"
                required
                editable
                styles={styles}
                className="flex-1"
                error={errors.beginTime}
              >
                <div className={styles.control}>
                  <DateDropdown
                    value={beginTime}
                    onChange={(val) => {
                      setBeginTime(val);
                      if (errors.beginTime) setErrors((prev) => ({ ...prev, beginTime: undefined }));
                    }}
                    placeholder="开始日期"
                    buttonVariant="border-with-text"
                    className="h-full w-full"
                    buttonContainerClassName="h-full w-full"
                    buttonClassName={cn(styles.dropdownButton, errors.beginTime && "border-danger-strong")}
                    labelClassName={styles.dropdownLabel}
                    optionsClassName="z-[50]"
                    maxDate={endTime ?? undefined}
                    formatToken="yyyy-MM-dd"
                    isClearable={false}
                  />
                </div>
              </FormFieldShell>
              <div className="shrink-0">
                {LABEL_SPACER}
                <div className="flex h-[38px] items-center">
                  <ArrowRight className="size-4 text-tertiary" aria-hidden="true" />
                </div>
              </div>
              <FormFieldShell
                label="结束日期"
                required
                editable
                styles={styles}
                className="flex-1"
                error={errors.endTime}
              >
                <div className={styles.control}>
                  <DateDropdown
                    value={endTime}
                    onChange={(val) => {
                      setEndTime(val);
                      if (errors.endTime) setErrors((prev) => ({ ...prev, endTime: undefined }));
                    }}
                    placeholder="结束日期"
                    buttonVariant="border-with-text"
                    className="h-full w-full"
                    buttonContainerClassName="h-full w-full"
                    buttonClassName={cn(styles.dropdownButton, errors.endTime && "border-danger-strong")}
                    labelClassName={styles.dropdownLabel}
                    optionsClassName="z-[50]"
                    minDate={beginTime ?? undefined}
                    formatToken="yyyy-MM-dd"
                    isClearable={false}
                  />
                </div>
              </FormFieldShell>
              {durationDays !== null ? (
                <div className="shrink-0">
                  {LABEL_SPACER}
                  <span className="flex h-[38px] items-center rounded-lg bg-accent-subtle px-3 text-13 font-medium text-accent-primary tabular-nums">
                    共 {durationDays} 天
                  </span>
                </div>
              ) : null}
            </div>
          </FormFieldGroup>

          <FormFieldGroup title="通过阈值">
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  "flex h-[38px] w-[150px] items-stretch overflow-hidden rounded-lg border border-subtle-1 focus-within:border-accent-strong",
                  errors.threshold && "border-danger-strong"
                )}
              >
                <input
                  id="plan-threshold"
                  type="number"
                  min={0}
                  max={100}
                  value={String(threshold)}
                  onChange={(e) => {
                    const v = e.target.value;
                    const num = v === "" ? 0 : Number(v);
                    if (Number.isFinite(num)) setThreshold(clampThreshold(num));
                  }}
                  className="min-w-0 flex-1 bg-transparent pl-3 text-15 font-medium text-primary tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span className="flex items-center pr-2 text-13 text-tertiary">%</span>
                <div className="flex w-7 flex-col border-l border-subtle-1">
                  <button
                    type="button"
                    aria-label="增加"
                    onClick={() => setThreshold((prev) => clampThreshold((Number(prev) || 0) + 1))}
                    className="grid flex-1 place-items-center border-b border-subtle-1 text-tertiary hover:bg-layer-1 hover:text-primary"
                  >
                    <ChevronUp className="size-3" strokeWidth={2.5} />
                  </button>
                  <button
                    type="button"
                    aria-label="减少"
                    onClick={() => setThreshold((prev) => clampThreshold((Number(prev) || 0) - 1))}
                    className="grid flex-1 place-items-center text-tertiary hover:bg-layer-1 hover:text-primary"
                  >
                    <ChevronDown className="size-3" strokeWidth={2.5} />
                  </button>
                </div>
              </div>
              <span className="text-12 text-tertiary">成功用例占比达到阈值即判定通过</span>
            </div>
            {errors.threshold ? <p className={styles.error}>{errors.threshold}</p> : null}
          </FormFieldGroup>

          <FormFieldGroup title="描述">
            <TextArea
              id="plan-description"
              name="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="!h-24 rounded-lg border !border-subtle-1 text-14"
            />
          </FormFieldGroup>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-subtle px-8 py-4">
          <Button variant="secondary" size="lg" type="button" onClick={onCloseWithReset} disabled={submitting}>
            取消
          </Button>
          <Button
            variant="primary"
            size="lg"
            type="submit"
            loading={submitting}
            disabled={submitting}
            data-testid="qa-plan-submit"
          >
            {mode === "edit" ? "保存" : "创建"}
          </Button>
        </div>
      </form>
    </ModalCore>
  );
};
