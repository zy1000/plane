"use client";

import React from "react";
import { Form, Input, Select, TreeSelect, message } from "antd";
import { AppModal as Modal } from "@/components/common/app-modal";
import { Button } from "@plane/propel/button";
import { ProductCategorySelect } from "@/components/template-management/libraries/product-category-select";
import { primeRepositoryMetaCache } from "@/hooks/store/use-case-repository-modules";
import { useProductCategories } from "@/hooks/store/use-product-categories";
import { RepositoryService, type TCaseRepositoryModule } from "@/services/qa/repository.service";
import { WorkspaceService } from "@/services/workspace.service";

export type TRepositoryProductOption = {
  id: string;
  name: string;
  identifier?: string;
  isSet?: boolean;
  modules: TCaseRepositoryModule[];
};

type Props = {
  open: boolean;
  workspaceSlug: string;
  initialValues?: {
    id?: string;
    name?: string;
    description?: string;
    /** 所属用例库模块，null = 未归类 */
    module_id?: string | null;
    /** 模板库：所打的产品模板（只用于导入配对，可改） */
    product_category_detail?: { id: string; name: string } | null;
  } | null;
  /** 用例库所属产品（2026-11 起用例库归产品）；模板库模式不传 */
  productId?: string;
  /** 项目入口可选：可选的关联产品列表（传了则显示「所属产品」，切换产品联动所属模块树） */
  productOptions?: TRepositoryProductOption[];
  /** 产品的用例库模块树：传了才显示「所属模块」（模板库不传） */
  modules?: TCaseRepositoryModule[];
  /** 新建时「所属模块」的默认值（通常是左侧树当前选中的模块） */
  defaultModuleId?: string | null;
  /** 模板库模式：创建时固定 is_template=true、product=null */
  templateMode?: boolean;
  onCancel: () => void;
  onSuccess: () => void;
};

type TModuleTreeSelectNode = { title: string; value: string; path: string; children: TModuleTreeSelectNode[] };

/** 下拉里每个节点带完整路径，选中后输入框显示「父 / 子」 */
const toTreeSelectData = (list: TCaseRepositoryModule[], parentPath = ""): TModuleTreeSelectNode[] =>
  list.map((item) => {
    const path = parentPath ? `${parentPath} / ${item.name}` : item.name;
    return { title: item.name, value: item.id, path, children: toTreeSelectData(item.children ?? [], path) };
  });

export const RepositoryModal: React.FC<Props> = ({
  open,
  workspaceSlug,
  initialValues,
  productId,
  productOptions,
  modules,
  defaultModuleId,
  templateMode = false,
  onCancel,
  onSuccess,
}) => {
  const [form] = Form.useForm();
  const showProductField = !templateMode && Array.isArray(productOptions);
  const [selectedProductId, setSelectedProductId] = React.useState<string | undefined>(productId);
  const activeModules = React.useMemo(() => {
    if (showProductField) {
      return productOptions?.find((item) => item.id === selectedProductId)?.modules ?? [];
    }
    return modules;
  }, [showProductField, productOptions, selectedProductId, modules]);
  const showModuleField = !templateMode && Array.isArray(activeModules);
  const moduleTreeData = React.useMemo(() => toTreeSelectData(activeModules ?? []), [activeModules]);
  const [submitting, setSubmitting] = React.useState(false);
  const [workspaceId, setWorkspaceId] = React.useState<string | null>(null);
  const [productCategoryId, setProductCategoryId] = React.useState<string | null>(null);
  const [productCategoryError, setProductCategoryError] = React.useState<string | null>(null);
  // 只在模板库弹窗打开时拉（新建、编辑都能选）；产品用例库传 undefined，不发请求
  const { categories: productCategories, isLoading: isProductCategoriesLoading } = useProductCategories(
    templateMode && open ? workspaceSlug : undefined,
    { optionsOnly: true }
  );

  const repositoryService = React.useMemo(() => new RepositoryService(), []);
  const workspaceService = React.useMemo(() => new WorkspaceService(), []);

  React.useEffect(() => {
    if (!workspaceSlug) return;
    const init = async () => {
      try {
        const ws = await workspaceService.getWorkspace(workspaceSlug);
        setWorkspaceId(ws?.id || null);
      } catch {
        setWorkspaceId(null);
      }
    };
    init();
  }, [workspaceSlug, workspaceService]);

  React.useEffect(() => {
    if (!open) return;
    setProductCategoryId(initialValues?.product_category_detail?.id ?? null);
    setProductCategoryError(null);
    const initialProdId = showProductField
      ? initialValues?.id
        ? productId
        : productId && productOptions?.some((item) => item.id === productId)
          ? productId
          : productOptions?.[0]?.id
      : productId;
    setSelectedProductId(initialProdId);
    if (!initialValues) {
      form.resetFields();
      form.setFieldsValue({
        product_id: initialProdId,
        module_id: !showProductField || initialProdId === productId ? (defaultModuleId ?? undefined) : undefined,
      });
    } else {
      form.setFieldsValue({
        product_id: initialProdId,
        name: initialValues.name ?? "",
        description: initialValues.description ?? "",
        module_id: initialValues.module_id ?? undefined,
      });
    }
  }, [open, initialValues, defaultModuleId, productId, productOptions, showProductField, form]);

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      const payload: any = {
        name: values.name,
        description: values.description || "",
        workspace: workspaceId,
      };
      const resolvedProductId = showProductField ? (values.product_id ?? selectedProductId) : productId;
      // 产品在创建时决定，编辑不改挂
      if (!initialValues?.id) payload.product = templateMode ? null : resolvedProductId || null;
      if (templateMode) payload.is_template = true;
      if (templateMode) payload.product_category_id = productCategoryId;
      if (showModuleField) payload.module_id = values.module_id ?? null;

      const entityLabel = templateMode ? "模板库" : "用例库";
      if (initialValues?.id) {
        const updated = await repositoryService.updateRepository(String(workspaceSlug), {
          id: initialValues.id,
          ...payload,
        });
        if (updated) primeRepositoryMetaCache([updated], { persist: true });
        message.success(`${entityLabel}已更新`);
      } else {
        await repositoryService.createRepository(String(workspaceSlug), payload);
        message.success(`${entityLabel}已创建`);
      }
      onSuccess();
      onCancel();
    } catch (e: any) {
      const fieldError = templateMode ? e?.product_category_id?.[0] : undefined;
      if (fieldError) {
        setProductCategoryError(String(fieldError));
        return;
      }
      const msg = e?.message || e?.detail || e?.error || "提交失败";
      message.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const footer = (
    <div className="flex items-center justify-end gap-2">
      <Button variant="secondary" size="lg" onClick={onCancel}>
        取消
      </Button>
      <Button variant="primary" size="lg" onClick={handleSubmit} loading={submitting}>
        {initialValues?.id ? "更新" : "创建"}
      </Button>
    </div>
  );

  return (
    <Modal
      open={open}
      onCancel={onCancel}
      title={
        templateMode
          ? initialValues?.id
            ? "编辑模板库"
            : "新建模板库"
          : initialValues?.id
            ? "编辑用例库"
            : "新建用例库"
      }
      footer={footer}
      destroyOnHidden
    >
      <Form form={form} layout="vertical">
        {showProductField && (
          <Form.Item
            name="product_id"
            label="所属产品"
            rules={[{ required: true, message: "请选择所属产品" }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              disabled={Boolean(initialValues?.id)}
              placeholder="请选择所属产品"
              options={(productOptions ?? []).map((item) => ({
                value: item.id,
                label: `${item.identifier ? `${item.identifier} — ` : ""}${item.name}${item.isSet ? "（产品集）" : ""}`,
              }))}
              onChange={(nextProdId: string) => {
                setSelectedProductId(nextProdId);
                form.setFieldValue("module_id", undefined);
              }}
            />
          </Form.Item>
        )}
        <Form.Item
          name="name"
          label={templateMode ? "模板库名称" : "用例库名称"}
          rules={[{ required: true, message: templateMode ? "请输入模板库名称" : "请输入用例库名称" }]}
        >
          <Input placeholder="请输入名称" maxLength={255} />
        </Form.Item>
        {showModuleField && (
          <Form.Item name="module_id" label="所属模块">
            <TreeSelect
              treeData={moduleTreeData}
              treeNodeLabelProp="path"
              treeNodeFilterProp="title"
              treeDefaultExpandAll
              showSearch
              allowClear
              placeholder="未归类"
              notFoundContent="暂无模块"
            />
          </Form.Item>
        )}
        {templateMode && (
          <Form.Item
            label="产品模板"
            validateStatus={productCategoryError ? "error" : undefined}
            help={productCategoryError ?? undefined}
          >
            <ProductCategorySelect
              categories={productCategories}
              value={productCategoryId}
              onChange={(next) => {
                setProductCategoryId(next);
                setProductCategoryError(null);
              }}
              disabled={isProductCategoriesLoading}
              hasError={Boolean(productCategoryError)}
              optionsClassName="z-[1100]"
            />
          </Form.Item>
        )}
        <Form.Item name="description" label="描述">
          <Input.TextArea placeholder="可填写简单描述" autoSize={{ minRows: 3, maxRows: 6 }} />
        </Form.Item>
      </Form>
    </Modal>
  );
};

export default RepositoryModal;
