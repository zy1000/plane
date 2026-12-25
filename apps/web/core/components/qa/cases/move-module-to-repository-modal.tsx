"use client";

import React, { useEffect, useState } from "react";
import { Form, Input, Select, message } from "antd";
import { AppModal as Modal } from "@/components/common/app-modal";
import { useTranslation } from "@plane/i18n";
import { CaseModuleService } from "@/services/qa";
import { RepositoryService } from "@/services/qa/repository.service";
import { qaCaseSetToastError } from "@/utils/qa-case-error";

const repositoryService = new RepositoryService();
const caseModuleService = new CaseModuleService();

type TSiblingRepoOption = {
  id: string;
  name: string;
  caseCount: number;
};

type TProps = {
  isOpen: boolean;
  handleClose: () => void;
  workspaceSlug: string;
  productId: string;
  currentRepositoryId: string;
  moduleId: string;
  moduleName: string;
  onSuccess: () => void | Promise<void>;
};

/**
 * 将当前用例库下的某个用例模块（含子模块及用例）整体移动到同产品下的其他自有用例库。
 */
export const MoveModuleToRepositoryModal: React.FC<TProps> = ({
  isOpen,
  handleClose,
  workspaceSlug,
  productId,
  currentRepositoryId,
  moduleId,
  moduleName,
  onSuccess,
}) => {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ targetRepositoryId: string }>();
  const [options, setOptions] = useState<TSiblingRepoOption[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || !workspaceSlug || !productId) return;
    form.resetFields();
    let cancelled = false;
    setLoadingRepos(true);
    repositoryService
      .getRepositories(workspaceSlug, { product_id: productId, page: 1, page_size: 200 })
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res?.data) ? res.data : [];
        const siblings: TSiblingRepoOption[] = list
          .filter((item: any) => String(item?.id) !== String(currentRepositoryId) && !item?.is_reference)
          .map((item: any) => ({
            id: String(item.id),
            name: String(item.name ?? ""),
            caseCount: typeof item.case_count === "number" ? item.case_count : 0,
          }));
        setOptions(siblings);
        if (siblings.length > 0) {
          form.setFieldsValue({ targetRepositoryId: siblings[0].id });
        }
      })
      .catch(() => {
        if (!cancelled) message.error("获取同产品用例库列表失败");
      })
      .finally(() => {
        if (!cancelled) setLoadingRepos(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceSlug, productId, currentRepositoryId, form]);

  const handleOk = async () => {
    try {
      const values = await form.validateFields();
      if (!values.targetRepositoryId) return;
      setSubmitting(true);
      await caseModuleService.moveModule(workspaceSlug, {
        module_id: moduleId,
        target_parent_id: null,
        target_repository_id: values.targetRepositoryId,
      });
      message.success("已移动模块至目标用例库");
      await onSuccess();
      handleClose();
    } catch (e: any) {
      if (e?.errorFields) return;
      qaCaseSetToastError(e, t, "移动模块失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={isOpen}
      title="移动到其他用例库"
      okText="确定"
      cancelText="取消"
      confirmLoading={submitting}
      okButtonProps={{ disabled: !loadingRepos && options.length === 0 }}
      onCancel={handleClose}
      onOk={handleOk}
      destroyOnHidden
    >
      <Form form={form} layout="vertical">
        <Form.Item label="待移动模块">
          <Input value={moduleName} disabled />
        </Form.Item>
        <Form.Item
          name="targetRepositoryId"
          label="目标用例库"
          rules={[{ required: true, message: "请选择目标用例库" }]}
        >
          <Select
            showSearch
            loading={loadingRepos}
            optionFilterProp="label"
            placeholder={
              loadingRepos
                ? "加载中…"
                : options.length === 0
                  ? "当前产品下暂无其他自有用例库"
                  : "请选择目标用例库"
            }
            disabled={!loadingRepos && options.length === 0}
            options={options.map((item) => ({
              value: item.id,
              label: `${item.name}（${item.caseCount.toLocaleString()} 条用例）`,
            }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
};
