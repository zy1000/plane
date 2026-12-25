"use client";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Form, Input, Select, DatePicker, Button, Space } from "antd";
import { AppModal as Modal } from "@/components/common/app-modal";
import type { RangePickerProps } from "antd/es/date-picker";
import { useTranslation } from "@plane/i18n";
import { CaseService as ReviewService } from "@/services/qa/review.service";
import { qaCaseSetToastError, qaCaseSetToastSuccess } from "@/utils/qa-case-error";

type Props = {
  open: boolean;
  onClose: () => void;
  mode?: "create" | "edit";
  initialValues?: Partial<ReviewFormValues> & { id?: string };
};

type ReviewFormValues = {
  name: string;
  description?: string;
  module_id: string | null;
  started_at?: any;
  ended_at?: any;
};

export default function CreateReviewModal({ open, onClose, mode = "create", initialValues }: Props) {
  const { t } = useTranslation();
  const { workspaceSlug, productId } = useParams() as { workspaceSlug?: string; productId?: string };
  const [submitting, setSubmitting] = useState(false);
  const reviewService = useMemo(() => new ReviewService(), []);
  const [moduleOptions, setModuleOptions] = useState<{ value: string; label: string }[]>([]);

  const [form] = Form.useForm<ReviewFormValues>();

  const disabledDate: RangePickerProps["disabledDate"] = (current) => {
    const start = form.getFieldValue("started_at");
    if (!current || !start) return false;
    return current.isBefore(start, "day");
  };

  useEffect(() => {
    const values = form.getFieldsValue();
    const start = values.started_at;
    const end = values.ended_at;
    void (start && end);
  }, [form]);

  useEffect(() => {
    if (!open || !workspaceSlug || !productId) return;
    reviewService
      .getReviewModules(String(workspaceSlug), String(productId))
      .then((data) => {
        const flatten = (nodes: any[]): any[] =>
          (nodes || []).flatMap((n) => [n, ...(Array.isArray(n?.children) ? flatten(n.children) : [])]);
        const opts = flatten(Array.isArray(data) ? data : []).map((m: any) => ({
          value: String(m.id),
          label: String(m.name),
        }));
        setModuleOptions(opts);
      })
      .catch(() => setModuleOptions([]));
  }, [open, workspaceSlug, productId, reviewService]);

  useEffect(() => {
    if (!open) return;
    const vals = initialValues || {};
    form.setFieldsValue({
      name: vals.name ?? "",
      description: vals.description ?? "",
      module_id: (vals as any)?.module ?? vals.module_id ?? null,
      started_at: vals.started_at ? dayjs(vals.started_at) : undefined,
      ended_at: vals.ended_at ? dayjs(vals.ended_at) : undefined,
    });
  }, [open, initialValues, form]);

  const handleSubmit = async () => {
    if (!workspaceSlug || !productId) return;
    try {
      setSubmitting(true);
      const v = await form.validateFields();
      // 评审人是用例级的，在评审详情页逐条或批量设置，这里不再收集
      const payload: any = {
        name: v.name,
        description: v.description || "",
        module: v.module_id,
      };
      if (mode === "create") {
        payload.started_at = v.started_at ? v.started_at.format("YYYY-MM-DD") : null;
        payload.ended_at = v.ended_at ? v.ended_at.format("YYYY-MM-DD") : null;
        await reviewService.createReview(String(workspaceSlug), String(productId), payload);
        qaCaseSetToastSuccess("评审已创建");
      } else {
        if (v.started_at) payload.started_at = v.started_at.format("YYYY-MM-DD");
        if (v.ended_at) payload.ended_at = v.ended_at.format("YYYY-MM-DD");
        await reviewService.updateReview(String(workspaceSlug), String(productId), { id: initialValues?.id, ...payload });
        qaCaseSetToastSuccess("评审已更新");
      }
      onClose();
      form.resetFields();
    } catch (e: unknown) {
      if ((e as { errorFields?: unknown })?.errorFields) {
      } else {
        qaCaseSetToastError(e, t, mode === "edit" ? "更新评审失败" : "创建评审失败");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={mode === "edit" ? "编辑评审" : "新建评审"}
      width={700}
      destroyOnHidden
      maskClosable={false}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="rounded bg-layer-1 text-secondary hover:bg-layer-1-hover px-3 py-1.5 text-sm transition-colors"
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="rounded bg-accent-primary text-on-color hover:bg-accent-primary-hover px-3 py-1.5 text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            onClick={handleSubmit}
            disabled={submitting}
          >
            {submitting ? "保存中..." : "保存"}
          </button>
        </div>
      }
    >
      <Form form={form} layout="vertical" initialValues={{ name: "", description: "" }}>
        <Form.Item name="name" label="评审名称" rules={[{ required: true, message: "请输入评审名称" }]}>
          <Input placeholder="请输入评审名称" />
        </Form.Item>
        <Form.Item name="description" label="描述">
          <Input.TextArea rows={3} placeholder="请输入描述" />
        </Form.Item>
        <Form.Item name="module_id" label="所属模块">
          <Select placeholder="请选择所属模块" options={moduleOptions} showSearch allowClear />
        </Form.Item>
        <Form.Item label="评审周期">
          <Space>
            <Form.Item name="started_at" noStyle>
              <DatePicker placeholder="开始日期" />
            </Form.Item>
            <span>至</span>
            <Form.Item
              name="ended_at"
              noStyle
              dependencies={["started_at"]}
              rules={[
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    const start = getFieldValue("started_at");
                    if (!start || !value || !value.isBefore(start, "day")) return Promise.resolve();
                    return Promise.reject(new Error("结束日期不能早于开始日期"));
                  },
                }),
              ]}
            >
              <DatePicker placeholder="结束日期" disabledDate={disabledDate} />
            </Form.Item>
          </Space>
        </Form.Item>
      </Form>
    </Modal>
  );
}
