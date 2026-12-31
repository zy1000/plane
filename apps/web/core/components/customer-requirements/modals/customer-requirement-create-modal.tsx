import { useEffect, useMemo, useState } from "react";
import { Paperclip, Trash2, X } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  IUserLite,
  TDataDictionaryItemLite,
  TRequirement,
  TRequirementAssetRef,
  TRequirementPriority,
} from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { RequirementModuleDropdown } from "@/components/requirements/module-tree/requirement-module-dropdown";
import type { TCustomerRequirementCreateFormPayload } from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_PRIORITY_LABEL } from "../constants";
import { DetailMultiSelect } from "../detail/detail-select";

const INPUT_CLASS =
  "h-[33px] w-full rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-2.5 text-[12.5px] text-[#0f172a] outline-none transition-colors placeholder:text-[#94a3b8] focus:border-[#0062a8] focus:shadow-[0_0_0_3px_rgba(0,98,168,0.16)] dark:border-subtle dark:text-primary";

const SELECT_CLASS =
  "h-[33px] w-full rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-2.5 text-[12.5px] text-[#0f172a] outline-none transition-colors focus:border-[#0062a8] focus:shadow-[0_0_0_3px_rgba(0,98,168,0.16)] dark:border-subtle dark:text-primary";

const TEXTAREA_CLASS =
  "min-h-[76px] w-full rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-2.5 py-2 text-[12.5px] leading-[1.55] text-[#0f172a] outline-none transition-colors placeholder:text-[#94a3b8] focus:border-[#0062a8] focus:shadow-[0_0_0_3px_rgba(0,98,168,0.16)] dark:border-subtle dark:text-primary";

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const plainTextToHtml = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed
    .split(/\n+/)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
};

function FieldLabel({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <label className="mb-1 flex items-center text-[11.5px] font-semibold text-[#334155] dark:text-secondary">
      <span>{children}</span>
      {required && <span className="ml-0.5 text-[#dc2626]">*</span>}
    </label>
  );
}

type TProps = {
  isOpen: boolean;
  workspaceSlug: string;
  projectId: string;
  categories: TDataDictionaryItemLite[];
  sources: TDataDictionaryItemLite[];
  stakeholders: TDataDictionaryItemLite[];
  members: IUserLite[];
  defaultModuleId?: string | null;
  defaultModuleName?: string | null;
  defaultCategoryId?: string | null;
  onUploadAsset?: (file: globalThis.File, imageOnly: boolean) => Promise<TRequirementAssetRef>;
  onClose: () => void;
  onCreate: (
    payload: TCustomerRequirementCreateFormPayload & { attachments?: TRequirementAssetRef[] }
  ) => Promise<TRequirement>;
  onCreatedAndOpen?: (created: TRequirement) => void;
};

export function CustomerRequirementCreateModal({
  isOpen,
  workspaceSlug,
  projectId,
  categories,
  sources,
  stakeholders,
  members,
  defaultModuleId = null,
  defaultModuleName = null,
  defaultCategoryId = null,
  onUploadAsset,
  onClose,
  onCreate,
  onCreatedAndOpen,
}: TProps) {
  const [title, setTitle] = useState("");
  const [descriptionText, setDescriptionText] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [sourceId, setSourceId] = useState<string>("");
  const [stakeholderIds, setStakeholderIds] = useState<string[]>([]);
  const [moduleId, setModuleId] = useState<string | null>(defaultModuleId);
  const [moduleName, setModuleName] = useState<string | null>(defaultModuleName);
  const [priority, setPriority] = useState<TRequirementPriority>("high");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [originDoc, setOriginDoc] = useState("");
  const [originSection, setOriginSection] = useState("");
  const [originLinkUrl, setOriginLinkUrl] = useState("");
  const [firstAc, setFirstAc] = useState("");
  const [attachments, setAttachments] = useState<TRequirementAssetRef[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [submittingMode, setSubmittingMode] = useState<"create" | "open" | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTitle("");
    setDescriptionText("");
    const validCat =
      defaultCategoryId && defaultCategoryId !== "all" && defaultCategoryId !== "__unassigned__"
        ? defaultCategoryId
        : (categories[0]?.id ?? "");
    setCategoryId(validCat);
    setSourceId(sources[0]?.id ?? "");
    setStakeholderIds([]);
    setModuleId(defaultModuleId ?? null);
    setModuleName(defaultModuleName ?? null);
    setPriority("high");
    setAssigneeIds([]);
    setStartDate("");
    setTargetDate("");
    setOriginDoc("");
    setOriginSection("");
    setOriginLinkUrl("");
    setFirstAc("");
    setAttachments([]);
    setIsUploading(false);
    setSubmittingMode(null);
  }, [categories, defaultCategoryId, defaultModuleId, defaultModuleName, isOpen, sources]);

  const stakeholderOptions = useMemo(
    () => stakeholders.map((s) => ({ value: s.id, label: s.label })),
    [stakeholders]
  );

  const canSubmit = Boolean(title.trim() && descriptionText.trim()) && !isUploading && !submittingMode;

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || !onUploadAsset) return;
    setIsUploading(true);
    try {
      const uploaded: TRequirementAssetRef[] = [];
      for (const file of files) {
        const asset = await onUploadAsset(file, false);
        uploaded.push(asset);
      }
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch {
      setToast({ type: TOAST_TYPE.ERROR, title: "附件上传失败", message: "请稍后重试。" });
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = async (openDetailAfter: boolean) => {
    if (!title.trim()) {
      setToast({ type: TOAST_TYPE.WARNING, title: "请填写需求标题" });
      return;
    }
    if (!descriptionText.trim()) {
      setToast({ type: TOAST_TYPE.WARNING, title: "请填写需求描述" });
      return;
    }
    setSubmittingMode(openDetailAfter ? "open" : "create");
    try {
      const created = await onCreate({
        title: title.trim(),
        description_html: plainTextToHtml(descriptionText),
        customer_category_id: categoryId || null,
        customer_source_id: sourceId || null,
        customer_stakeholder_ids: stakeholderIds,
        module_id: moduleId,
        priority,
        assignee_id: assigneeIds[0] ?? null,
        assignee_ids: assigneeIds,
        start_date: startDate || null,
        target_date: targetDate || null,
        origin_ref: {
          doc: originDoc.trim(),
          section: originSection.trim(),
          link_url: originLinkUrl.trim(),
        },
        first_acceptance_criterion: firstAc.trim() || undefined,
        attachments,
      });
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: "已创建客户需求",
        message: created.display_id ? `${created.display_id} · ${created.title}` : created.title,
      });
      onClose();
      if (openDetailAfter) {
        onCreatedAndOpen?.(created);
      }
    } catch (err) {
      const msg = (err as { error?: string; detail?: string } | null)?.error ?? "创建客户需求失败，请稍后重试。";
      setToast({ type: TOAST_TYPE.ERROR, title: "创建失败", message: msg });
    } finally {
      setSubmittingMode(null);
    }
  };

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXL}
      className="sm:max-w-[680px]"
    >
      <div className="flex max-h-[88vh] min-h-0 flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-[rgba(15,23,42,0.065)] px-[18px] py-[14px]">
          <h3 className="text-[14.5px] font-bold text-[#0f172a] dark:text-primary">新建客户需求</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="grid size-7 place-items-center rounded-[6px] text-[#64748b] transition-colors hover:bg-layer-1 hover:text-primary"
          >
            <X className="size-4" />
          </button>
        </div>

        <div
          data-modal-wheel-scroll
          className="vertical-scrollbar scrollbar-sm flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[18px] py-4"
        >
          <div>
            <FieldLabel required>需求标题</FieldLabel>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：支持 Modbus-RTU 与 DLMS 双协议自适应识别"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <FieldLabel required>需求描述</FieldLabel>
            <textarea
              rows={3}
              value={descriptionText}
              onChange={(e) => setDescriptionText(e.target.value)}
              placeholder="说明客户业务场景、功能诉求与关键约束..."
              className={TEXTAREA_CLASS}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel>需求分类</FieldLabel>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">未分类</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <FieldLabel>需求来源</FieldLabel>
              <select
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">未指定</option>
                {sources.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <FieldLabel>需求相关方</FieldLabel>
              <DetailMultiSelect
                variant="control"
                values={stakeholderIds}
                options={stakeholderOptions}
                placeholder="未指定"
                emptyMessage="暂无选项，请在「模板 › 数据字典」中维护「客户需求相关方」"
                ariaLabel="需求相关方"
                onChange={setStakeholderIds}
              />
            </div>

            <div>
              <FieldLabel>所属模块</FieldLabel>
              <RequirementModuleDropdown
                workspaceSlug={workspaceSlug}
                projectCustomerId={projectId}
                value={moduleId}
                valueName={moduleName}
                placeholder="未归类"
                onChange={(nextId, nextName) => {
                  setModuleId(nextId);
                  setModuleName(nextName);
                }}
                buttonClassName="h-[33px] w-full justify-between rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-2.5 text-[12.5px] hover:border-[rgba(15,23,42,0.19)]"
              />
            </div>

            <div>
              <FieldLabel>优先级</FieldLabel>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TRequirementPriority)}
                className={SELECT_CLASS}
              >
                {(["urgent", "high", "medium", "low", "none"] as TRequirementPriority[]).map((p) => (
                  <option key={p} value={p}>
                    {CUSTOMER_REQUIREMENT_PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <FieldLabel>需求负责人</FieldLabel>
              <MemberDropdown
                multiple
                value={assigneeIds}
                onChange={(val) => setAssigneeIds(val)}
                memberIds={members.map((m) => m.id)}
                placeholder="未分配"
                buttonVariant="border-with-text"
                className="h-[33px] w-full"
                buttonClassName="h-[33px] w-full justify-start rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-2.5 text-[12.5px]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <FieldLabel>计划开始日期</FieldLabel>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <FieldLabel>期望完成日期</FieldLabel>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <FieldLabel>原始需求出处 · 文件名称</FieldLabel>
              <input
                type="text"
                value={originDoc}
                onChange={(e) => setOriginDoc(e.target.value)}
                placeholder="例如：客户标书_v2.4.pdf"
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <FieldLabel>原始需求出处 · 文件章节 / 位置</FieldLabel>
              <input
                type="text"
                value={originSection}
                onChange={(e) => setOriginSection(e.target.value)}
                placeholder="例如：§5.2.1 通信协议要求"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div>
            <FieldLabel>原始需求出处 · 动态链接地址</FieldLabel>
            <input
              type="url"
              value={originLinkUrl}
              onChange={(e) => setOriginLinkUrl(e.target.value)}
              placeholder="https://... 外部文档定位链接"
              className={INPUT_CLASS + " font-code"}
            />
          </div>

          <div>
            <FieldLabel>首条验收标准</FieldLabel>
            <input
              type="text"
              value={firstAc}
              onChange={(e) => setFirstAc(e.target.value)}
              placeholder="可在此直接录入第一条可量化验收标准"
              className={INPUT_CLASS}
            />
          </div>

          {onUploadAsset && (
            <div>
              <FieldLabel>需求附件</FieldLabel>
              <div className="flex flex-col gap-2">
                {attachments.length > 0 && (
                  <ul className="divide-y divide-subtle rounded-[7px] border border-subtle bg-[#f8fafc]">
                    {attachments.map((att) => (
                      <li
                        key={att.asset_id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-12"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-primary">
                          <Paperclip className="size-3.5 shrink-0 text-tertiary" />
                          <span className="truncate">{att.name}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((x) => x.asset_id !== att.asset_id))
                          }
                          aria-label="移除附件"
                          className="grid size-6 shrink-0 place-items-center rounded text-tertiary hover:bg-layer-2 hover:text-danger-primary"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <label className="inline-flex h-[28px] w-fit cursor-pointer items-center rounded-[6px] border border-dashed border-[rgba(15,23,42,0.19)] bg-[#f8fafc] px-3 text-12 font-medium text-[#334155] transition-colors hover:border-[#0062a8] hover:text-[#0062a8]">
                  <span>{isUploading ? "上传中..." : "上传附件"}</span>
                  <input
                    type="file"
                    multiple
                    disabled={isUploading}
                    onChange={(e) => void handleFileChange(e)}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[rgba(15,23,42,0.065)] bg-[#f8fafc] px-[18px] py-[11px] dark:border-subtle dark:bg-layer-1">
          <button
            type="button"
            disabled={Boolean(submittingMode)}
            onClick={onClose}
            className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-[11px] text-12 font-medium text-[#334155] hover:bg-[#f3f7fc]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleSubmit(false)}
            className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-[11px] text-12 font-medium text-[#334155] hover:bg-[#f3f7fc] disabled:opacity-45"
          >
            {submittingMode === "create" ? "创建中..." : "仅创建"}
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleSubmit(true)}
            className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[#0062a8] bg-[#0062a8] px-[12px] text-12 font-medium text-white hover:bg-[#004f88] disabled:opacity-45"
          >
            {submittingMode === "open" ? "创建中..." : "创建并打开详情"}
          </button>
        </div>
      </div>
    </ModalCore>
  );
}
