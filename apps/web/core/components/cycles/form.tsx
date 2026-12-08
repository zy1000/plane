/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";
// plane imports
import { ETabIndices } from "@plane/constants";
// types
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { ICycle } from "@plane/types";
// ui
import { Input } from "@plane/ui";
import { getDate, renderFormattedPayloadDate, getTabIndex } from "@plane/utils";
// components
import { RequiredPlaceholder } from "@/components/common/required-placeholder";
import { CycleRichTextEditor } from "@/components/cycles/cycle-rich-text-editor";
import { DateDropdown } from "@/components/dropdowns/date";
import { DateRangeDropdown } from "@/components/dropdowns/date-range";
import { ProductDropdown } from "@/components/dropdowns/product/dropdown";
import { ProjectProductPoolHint } from "@/components/dropdowns/product/pool-hint";
import { ProjectStageDropdown } from "@/components/dropdowns/project-stage/dropdown";

type Props = {
  handleFormSubmit: (values: Partial<ICycle>) => Promise<void>;
  handleClose: () => void;
  status: boolean;
  workspaceSlug: string;
  projectId: string;
  data?: ICycle | null;
  isMobile?: boolean;
  isSubmitDisabled?: boolean;
};

const defaultValues: Partial<ICycle> = {
  name: "",
  description: "",
  suggested_test_scope: "",
  start_date: null,
  end_date: null,
  test_handoff_date: null,
  stage_id: null,
  product_ids: [],
};

/* 编辑器正文字号取自 --font-size-regular（由 .editor-container.large-font 以更高优先级设为 1rem），
   这里用 !important 覆盖该变量，使描述字号与标题输入框的 text-14（0.875rem）一致 */
const cycleFormEditorFontSizeOverrideClassName = "[--font-size-regular:0.875rem]!";
const cycleFormDescriptionEditorContainerClassName = `min-h-44 rounded-md border-[0.5px] border-subtle-1 bg-layer-2 text-14 ${cycleFormEditorFontSizeOverrideClassName}`;
const cycleFormSuggestedTestScopeEditorContainerClassName =
  `min-h-56 rounded-md border-[0.5px] border-subtle-1 bg-layer-2 text-14 ${cycleFormEditorFontSizeOverrideClassName}`;

export function CycleForm(props: Props) {
  const {
    handleFormSubmit,
    handleClose,
    status,
    workspaceSlug,
    projectId,
    data,
    isMobile = false,
    isSubmitDisabled = false,
  } = props;
  // plane hooks
  const { t } = useTranslation();
  // form data
  const {
    formState: { errors, isSubmitting },
    handleSubmit,
    control,
    reset,
    watch,
  } = useForm<ICycle>({
    defaultValues: {
      project_id: projectId,
      name: data?.name || "",
      description: data?.description || "",
      suggested_test_scope: data?.suggested_test_scope || "",
      start_date: data?.start_date || null,
      end_date: data?.end_date || null,
      test_handoff_date: data?.test_handoff_date || null,
      stage_id: data?.stage_id ?? null,
      product_ids: data?.product_ids ?? [],
    },
  });

  const { getIndex } = getTabIndex(ETabIndices.PROJECT_CYCLE, isMobile);

  useEffect(() => {
    reset({
      ...defaultValues,
      ...data,
    });
  }, [data, reset]);

  const selectedProjectId = String(watch("project_id") ?? projectId ?? "");
  const cycleFormEditorId = data?.id ?? "new";
  // 关联产品：新建必填；存量迭代原本没有产品的，编辑时不强制补
  const isProductRequired = !data?.id || (data?.product_ids?.length ?? 0) > 0;

  return (
    <form onSubmit={handleSubmit((formData) => handleFormSubmit(formData))}>
      <div className="space-y-5 p-5">
        <div className="flex items-center gap-x-3">
          <h3 className="text-18 font-medium text-secondary">
            {status ? t("project_cycles.update_cycle") : t("project_cycles.create_cycle")}
          </h3>
        </div>
        <div className="space-y-3">
          <div className="space-y-1">
            <Controller
              name="name"
              control={control}
              rules={{
                required: t("title_is_required"),
                maxLength: {
                  value: 255,
                  message: t("title_should_be_less_than_255_characters"),
                },
              }}
              render={({ field: { value, onChange } }) => (
                <div className="relative">
                  <Input
                    name="name"
                    type="text"
                    aria-label={t("title")}
                    className="w-full text-14"
                    value={value}
                    inputSize="md"
                    onChange={onChange}
                    hasError={Boolean(errors?.name)}
                    tabIndex={getIndex("description")}
                    autoFocus
                  />
                  {!value && <RequiredPlaceholder text={t("title")} className="text-14" />}
                </div>
              )}
            />
            <span className="text-11 text-danger-primary">{errors?.name?.message}</span>
          </div>
          <div>
            <Controller
              name="description"
              control={control}
              render={({ field: { value, onChange } }) => (
                <CycleRichTextEditor
                  workspaceSlug={workspaceSlug}
                  projectId={selectedProjectId}
                  editorId={`cycle-form-description-${cycleFormEditorId}`}
                  initialValue={value}
                  editable
                  dragDropEnabled={false}
                  onChange={onChange}
                  placeholder={t("description")}
                  containerClassName={cycleFormDescriptionEditorContainerClassName}
                />
              )}
            />
          </div>
          {status && (
            <div>
              <Controller
                name="suggested_test_scope"
                control={control}
                render={({ field: { value, onChange } }) => (
                  <CycleRichTextEditor
                    workspaceSlug={workspaceSlug}
                    projectId={selectedProjectId}
                    editorId={`cycle-form-suggested-test-scope-${cycleFormEditorId}`}
                    initialValue={value}
                    editable
                    dragDropEnabled={false}
                    onChange={onChange}
                    placeholder="建议测试范围"
                    containerClassName={cycleFormSuggestedTestScopeEditorContainerClassName}
                  />
                )}
              />
            </div>
          )}
          <div className="flex flex-wrap items-start gap-2">
            <div className="space-y-1">
              <Controller
                control={control}
                name="start_date"
                render={({ field: { value: startDateValue, onChange: onChangeStartDate } }) => (
                  <Controller
                    control={control}
                    name="end_date"
                    rules={{
                      required: t("end_date_is_required"),
                    }}
                    render={({ field: { value: endDateValue, onChange: onChangeEndDate } }) => (
                      <DateRangeDropdown
                        buttonVariant="border-with-text"
                        className="h-7"
                        buttonClassName={errors?.end_date ? "border-danger-strong" : ""}
                        value={{
                          from: getDate(startDateValue),
                          to: getDate(endDateValue),
                        }}
                        onSelect={(val) => {
                          onChangeStartDate(val?.from ? renderFormattedPayloadDate(val.from) : null);
                          onChangeEndDate(val?.to ? renderFormattedPayloadDate(val.to) : null);
                        }}
                        placeholder={{
                          from: t("start_date"),
                          to: t("end_date"),
                        }}
                        hideIcon={{
                          to: true,
                        }}
                        required
                        tabIndex={getIndex("date_range")}
                      />
                    )}
                  />
                )}
              />
              <span className="text-11 text-danger-primary">{errors?.end_date?.message}</span>
            </div>
            <div className="space-y-1">
              <Controller
                control={control}
                name="test_handoff_date"
                rules={{
                  required: t("test_handoff_date_is_required"),
                  validate: (value) => {
                    const testDate = getDate(value);
                    if (!testDate) return undefined;
                    const startDate = getDate(watch("start_date"));
                    const endDate = getDate(watch("end_date"));
                    if ((startDate && testDate < startDate) || (endDate && testDate > endDate))
                      return t("test_handoff_date_out_of_range");
                    return undefined;
                  },
                }}
                render={({ field: { value, onChange } }) => (
                  <div className="h-7">
                    <DateDropdown
                      buttonVariant="border-with-text"
                      buttonClassName={errors?.test_handoff_date ? "border-danger-strong" : ""}
                      value={getDate(value)}
                      onChange={(val) => onChange(val ? renderFormattedPayloadDate(val) : null)}
                      placeholder={t("test_handoff_date")}
                      required
                      minDate={getDate(watch("start_date")) ?? undefined}
                      maxDate={getDate(watch("end_date")) ?? undefined}
                      hideIcon
                      tabIndex={getIndex("test_handoff_date")}
                    />
                  </div>
                )}
              />
              <span className="text-11 text-danger-primary">{errors?.test_handoff_date?.message}</span>
            </div>
            <Controller
              control={control}
              name="stage_id"
              render={({ field: { value, onChange } }) => (
                <div className="h-7">
                  <ProjectStageDropdown
                    projectId={selectedProjectId}
                    value={value ?? null}
                    onChange={onChange}
                    placeholder={t("stage_field.cycle_label")}
                    tooltipHeading={t("stage_field.cycle_label")}
                    buttonVariant="border-with-text"
                    tabIndex={getIndex("stage_id")}
                  />
                </div>
              )}
            />
            <div className="space-y-1">
              <Controller
                control={control}
                name="product_ids"
                rules={{
                  validate: (value) =>
                    !isProductRequired || (value?.length ?? 0) > 0 ? true : t("product_field.required"),
                }}
                render={({ field: { value, onChange } }) => (
                  <div className="h-7">
                    <ProductDropdown
                      multiple
                      excludeSets
                      projectId={selectedProjectId}
                      value={value ?? []}
                      onChange={onChange}
                      placeholder={t("product_field.label")}
                      required={isProductRequired}
                      buttonVariant="border-with-text"
                      buttonClassName={errors?.product_ids ? "border-danger-strong" : ""}
                      showTooltip
                    />
                  </div>
                )}
              />
              <span className="text-11 text-danger-primary">{errors?.product_ids?.message}</span>
            </div>
          </div>
          <ProjectProductPoolHint workspaceSlug={workspaceSlug} projectId={selectedProjectId} onNavigate={handleClose} />
        </div>
      </div>
      <div className="flex items-center justify-end gap-2 border-t-[0.5px] border-subtle px-5 py-4">
        <Button variant="secondary" size="lg" onClick={handleClose} tabIndex={getIndex("cancel")}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="primary"
          size="lg"
          type="submit"
          loading={isSubmitting}
          disabled={isSubmitting || isSubmitDisabled}
          tabIndex={getIndex("submit")}
        >
          {data
            ? isSubmitting
              ? t("common.updating")
              : t("project_cycles.update_cycle")
            : isSubmitting
              ? t("common.creating")
              : t("project_cycles.create_cycle")}
        </Button>
      </div>
    </form>
  );
}
