// 顶部 imports（新增 Select）
"use client";

import React, { useEffect, useMemo, useState, useRef, useLayoutEffect } from "react";
import { useParams } from "next/navigation";
import { Modal, Form, Input, Button, message, Select, Dropdown } from "antd";
import { CaseService } from "@/services/qa/case.service";
import { DownOutlined, ExpandAltOutlined, PlusOutlined } from "@ant-design/icons";
import { WorkItemTable } from "./work-item-table";
import { StateDropdown } from "@/components/dropdowns/state/dropdown";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import * as LucideIcons from "lucide-react";
// 新增：文件上传工具与仓库服务
import { FileService } from "@/services/file.service";
import { RepositoryService } from "@/services/qa/repository.service";
// 修正：使用相对路径导入枚举获取函数
import { RichTextEditor } from "@/components/editor/rich-text";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useEditorAsset } from "@/hooks/store/use-editor-asset";
import { useUser } from "@/hooks/store/user";
import { WorkspaceService } from "@/services/workspace.service";
import { EFileAssetType, type TIssue, type TPartialProject } from "@plane/types";
import { Logo } from "@plane/propel/emoji-icon-picker";
import { IssueService } from "@/services/issue/issue.service";
import { ProjectService } from "@/services/project";
import { getEnums } from "@/components/qa/shared/testhub/util";
import { WorkItemSelectModal } from "./work-item-select-modal";
import { WorkItemTypeIcon } from "@/components/issues/work-item-type-icon";
import { readLastRepository, type TScopeProductGroup } from "@/components/qa/shared/testhub/project-case-scope";

// 内联 AutoResizeTextarea
const AutoResizeTextarea = ({
  value,
  onChange,
  placeholder,
  readOnly,
  style,
  autoFocus,
  onFocus,
  onBlur,
  ...props
}: any) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const adjustHeight = () => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }
  };

  useLayoutEffect(() => {
    adjustHeight();
  }, [value]);

  return (
    <textarea
      ref={textareaRef}
      value={value}
      onChange={(e) => {
        onChange?.(e);
        adjustHeight();
      }}
      placeholder={placeholder}
      readOnly={readOnly}
      rows={1}
      autoFocus={autoFocus}
      onFocus={onFocus}
      onBlur={onBlur}
      style={{
          ...style,
          resize: "none",
          overflow: "hidden",
          minHeight: "20px",
          border: "none",
          outline: "none",
          boxShadow: "none",
          width: "100%",
          fontFamily: "inherit",
          fontSize: "14px",
          padding: 0,
          backgroundColor: "transparent",
        }}
      {...props}
    />
  );
};

type Props = {
  isOpen: boolean;
  handleClose: () => void;
  workspaceSlug: string;
  // 产品 ID（可选）：不传时回退到路由参数（用例 2026-11 起归产品）
  productId?: string;
  // 模板库模式：提交走 workspace 级模板用例接口，隐藏工作项等区块
  templateMode?: boolean;
  // 只读展示字段
  repositoryId: string;
  repositoryName: string;
  initialModuleId?: string | null;
  /** 项目入口传关联产品及各自用例库：所属产品 / 测试库可改（默认当前所在的）；不传时只读当前库 */
  scopeGroups?: TScopeProductGroup[];
  // 创建成功回调（用于刷新列表或其它联动）
  /** 回传刚建好的用例（接口原样返回），调用方可据此就地回显 */
  onSuccess?: (createdCase?: any) => void | Promise<void>;
};

const caseService = new CaseService();

type StepRow = { description?: string; result?: string };

const StepsEditor: React.FC<{
  value?: StepRow[];
  onChange?: (v: StepRow[]) => void;
}> = ({ value, onChange }) => {
  const rows = Array.isArray(value) && value.length > 0 ? value : [{ description: "", result: "" }];

  useEffect(() => {
    if (!Array.isArray(value) || value.length === 0) {
      onChange?.([{ description: "", result: "" }]);
    }
  }, [value, onChange]);

  const tableBorder = "1px solid #d9d9d9";
  const thStyle: React.CSSProperties = {
    padding: 8,
    border: tableBorder,
    background: "#fafafa",
    textAlign: "left",
    fontWeight: "bold",
    fontSize: "14px",
  };
  const tdStyle: React.CSSProperties = {
    padding: 5,
    border: tableBorder,
    verticalAlign: "top",
    fontSize: "14px",
  };

  const dragItem = React.useRef<number | null>(null);
  const dragArmedRef = React.useRef(false);
  const dragImageRef = React.useRef<HTMLDivElement | null>(null);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{ index: number; edge: "top" | "bottom" } | null>(null);

  const [expandedEdit, setExpandedEdit] = useState<{
    visible: boolean;
    rowIndex: number;
    field: "description" | "result";
    value: string;
  }>({
    visible: false,
    rowIndex: -1,
    field: "description",
    value: "",
  });

  const update = (next: StepRow[]) => onChange?.(next);

  const handleAdd = () => update([...rows, { description: "", result: "" }]);

  const handleRemove = (idx: number) => {
    if (rows.length <= 1) {
      update([{ description: "", result: "" }]);
    } else {
      update(rows.filter((_, i) => i !== idx));
    }
  };

  const handleCell = (idx: number, key: "description" | "result", val: string) => {
    const next = rows.map((r, i) => (i === idx ? { ...r, [key]: val } : r));
    update(next);
  };

  const handleDropOnRow = (dropIdx: number, edge: "top" | "bottom") => {
    const dragIdx = dragItem.current;
    if (dragIdx === null) {
      dragItem.current = null;
      return;
    }
    if (dragIdx === dropIdx) {
      dragItem.current = null;
      return;
    }
    const next = [...rows];
    const [moved] = next.splice(dragIdx, 1);

    const normalizedDropIdx = dragIdx < dropIdx ? dropIdx - 1 : dropIdx;
    let insertIndex = edge === "top" ? normalizedDropIdx : normalizedDropIdx + 1;
    if (insertIndex < 0) insertIndex = 0;
    if (insertIndex > next.length) insertIndex = next.length;

    next.splice(insertIndex, 0, moved);
    update(next);
    dragItem.current = null;
  };

  const openExpandedEdit = (rowIndex: number, field: "description" | "result") => {
    setExpandedEdit({
      visible: true,
      rowIndex,
      field,
      value: rows[rowIndex]?.[field] || "",
    });
  };

  const saveExpandedEdit = () => {
    if (expandedEdit.rowIndex >= 0) {
      handleCell(expandedEdit.rowIndex, expandedEdit.field, expandedEdit.value);
    }
    setExpandedEdit({
      visible: false,
      rowIndex: -1,
      field: "description",
      value: "",
    });
  };

  const cancelExpandedEdit = () => {
    setExpandedEdit({
      visible: false,
      rowIndex: -1,
      field: "description",
      value: "",
    });
  };

  return (
    <div>
      <Modal
        open={expandedEdit.visible}
        onCancel={cancelExpandedEdit}
        title={expandedEdit.field === "description" ? "编辑步骤描述" : "编辑预期结果"}
        width="60vw"
        footer={[
          <Button key="cancel" onClick={cancelExpandedEdit}>
            取消
          </Button>,
          <Button key="save" type="primary" onClick={saveExpandedEdit}>
            保存
          </Button>,
        ]}
        destroyOnHidden
      >
        <Input.TextArea
          autoSize={{ minRows: 6, maxRows: 20 }}
          placeholder={expandedEdit.field === "description" ? "请输入步骤描述" : "请输入预期结果"}
          value={expandedEdit.value}
          onChange={(e) => setExpandedEdit((prev) => ({ ...prev, value: e.target.value }))}
          style={{ width: "100%" }}
        />
      </Modal>

      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          border: "1px solid #d9d9d9",
          tableLayout: "fixed",
        }}
      >
        <colgroup>
          <col style={{ width: 72 }} />
          <col />
          <col style={{ width: "30%" }} />
          <col style={{ width: 100 }} />
        </colgroup>
        <thead>
          <tr>
            <th style={thStyle}>编号</th>
            <th style={thStyle}>步骤描述</th>
            <th style={thStyle}>预期结果</th>
            <th style={thStyle}>操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr
              key={idx}
              style={{
                cursor: "default",
                background: draggingIndex === idx ? "#fff" : hoveredIndex === idx ? "#f0f5ff" : undefined,
                transition: "background-color 120ms ease",
              }}
              className="transition-colors"
              onMouseEnter={() => setHoveredIndex(idx)}
              onMouseLeave={() => setHoveredIndex(null)}
              onDragOver={(e) => {
                e.preventDefault();
                if (draggingIndex !== null && draggingIndex !== idx) {
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const edge = e.clientY < rect.top + rect.height / 2 ? "top" : "bottom";
                  setDropTarget({ index: idx, edge });
                }
              }}
              onDragLeave={() => {
                if (dropTarget?.index === idx) {
                  setDropTarget(null);
                }
              }}
              draggable
              onDragStart={(e) => {
                if (!dragArmedRef.current) {
                  e.preventDefault();
                  return;
                }
                dragItem.current = idx;
                setDraggingIndex(idx);
                dragArmedRef.current = false;
                e.dataTransfer.effectAllowed = "move";
                const dragEl = document.createElement("div");
                dragEl.style.position = "fixed";
                dragEl.style.top = "0";
                dragEl.style.left = "0";
                // 记录鼠标相对于行左上角的偏移，使拖拽时行位置与鼠标保持相对静止
                const startRect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const offsetX = e.clientX - startRect.left;
                const offsetY = e.clientY - startRect.top;
                dragEl.dataset.offsetX = String(offsetX);
                dragEl.dataset.offsetY = String(offsetY);
                dragEl.style.transform = `translate3d(${e.clientX - offsetX}px, ${e.clientY - offsetY}px, 0)`;
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const width = rect.width;
                dragEl.style.width = `${width}px`;
                dragEl.style.display = "grid";
                // 动态计算列宽比例
                const col1 = (e.currentTarget as HTMLElement).children[0]?.getBoundingClientRect().width || 72;
                const col2 = (e.currentTarget as HTMLElement).children[1]?.getBoundingClientRect().width || 0;
                const col3 = (e.currentTarget as HTMLElement).children[2]?.getBoundingClientRect().width || 0;
                const col4 = (e.currentTarget as HTMLElement).children[3]?.getBoundingClientRect().width || 100;
                dragEl.style.gridTemplateColumns = `${col1}px ${col2}px ${col3}px ${col4}px`;
                dragEl.style.alignItems = "stretch";
                dragEl.style.background = "#fff";
                dragEl.style.boxShadow = "0 6px 16px -8px rgba(0,0,0,0.08), 0 9px 28px 0 rgba(0,0,0,0.05), 0 12px 48px 16px rgba(0,0,0,0.03)";
                dragEl.style.border = "1px solid #d9d9d9";
                dragEl.style.borderRadius = "6px";
                dragEl.style.overflow = "hidden";
                dragEl.style.pointerEvents = "none";
                dragEl.style.fontSize = "14px";
                dragEl.style.color = "rgba(0,0,0,0.88)";
                dragEl.style.zIndex = "9999";
                const mkCell = (text: string, align: "left" | "center" = "left") => {
                  const cell = document.createElement("div");
                  cell.style.padding = "8px";
                  cell.style.borderRight = "1px solid #d9d9d9";
                  cell.style.whiteSpace = "pre-wrap";
                  cell.style.wordBreak = "break-word";
                  cell.style.textAlign = align;
                  cell.textContent = text;
                  return cell;
                };
                dragEl.appendChild(mkCell(String(idx + 1), "center"));
                dragEl.appendChild(mkCell(String(row?.description ?? "")));
                dragEl.appendChild(mkCell(String(row?.result ?? "")));
                const opCell = mkCell("", "center");
                opCell.style.borderRight = "none";
                dragEl.appendChild(opCell);
                document.body.appendChild(dragEl);
                dragImageRef.current = dragEl;
                const transparentPixel = new Image();
                transparentPixel.src =
                  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
                e.dataTransfer.setDragImage(transparentPixel, 0, 0);
                try {
                  e.dataTransfer.setData("text/plain", String(idx));
                } catch {}
              }}
              onDrag={(e) => {
                if (!dragImageRef.current) return;
                if (!e.clientX && !e.clientY) return;
                const offsetX = Number(dragImageRef.current.dataset.offsetX || 0);
                const offsetY = Number(dragImageRef.current.dataset.offsetY || 0);
                dragImageRef.current.style.transform = `translate3d(${e.clientX - offsetX}px, ${e.clientY - offsetY}px, 0)`;
              }}
              onDragEnd={() => {
                setDraggingIndex(null);
                setDropTarget(null);
                dragArmedRef.current = false;
                dragItem.current = null;
                if (dragImageRef.current) {
                  dragImageRef.current.remove();
                  dragImageRef.current = null;
                }
              }}
              onDrop={() => {
                const edge = dropTarget?.index === idx ? dropTarget.edge : "bottom";
                handleDropOnRow(idx, edge);
                setDraggingIndex(null);
                setDropTarget(null);
                dragArmedRef.current = false;
                if (dragImageRef.current) {
                  dragImageRef.current.remove();
                  dragImageRef.current = null;
                }
              }}
            >
              <td
                style={{
                  ...tdStyle,
                  cursor: draggingIndex === idx ? "grabbing" : "grab",
                  boxShadow:
                    dropTarget?.index === idx
                      ? dropTarget.edge === "top"
                        ? "inset 0 1px 0 #3e79f7"
                        : "inset 0 -1px 0 #3e79f7"
                      : undefined,
                }}
                onMouseDown={() => {
                  dragArmedRef.current = true;
                }}
                onMouseUp={() => {
                  dragArmedRef.current = false;
                }}
              >
                <span
                  aria-label="drag-handle"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    cursor: draggingIndex === idx ? "grabbing" : "grab",
                    WebkitUserSelect: "none",
                    userSelect: "none",
                    width: "100%",
                    height: "100%",
                    justifyContent: "center",
                  }}
                >
                  {idx + 1}
                </span>
              </td>
              <td
                style={{
                  ...tdStyle,
                  boxShadow:
                    dropTarget?.index === idx
                      ? dropTarget.edge === "top"
                        ? "inset 0 1px 0 #3e79f7"
                        : "inset 0 -1px 0 #3e79f7"
                      : undefined,
                }}
              >
                <div className="group" style={{ display: "flex", alignItems: "flex-start", gap: 4 }}>
                  <AutoResizeTextarea
                    placeholder="请输入步骤描述"
                    value={row?.description ?? ""}
                    onChange={(e: any) => handleCell(idx, "description", e.target.value)}
                    style={{
                      lineHeight: "20px",
                      flex: 1,
                    }}
                  />
                  <Button
                    type="text"
                    size="small"
                    icon={<ExpandAltOutlined />}
                    onClick={() => openExpandedEdit(idx, "description")}
                    title="放大编辑"
                    className="opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto transition-opacity"
                  />
                </div>
              </td>
              <td
                style={{
                  ...tdStyle,
                  boxShadow:
                    dropTarget?.index === idx
                      ? dropTarget.edge === "top"
                        ? "inset 0 1px 0 #3e79f7"
                        : "inset 0 -1px 0 #3e79f7"
                      : undefined,
                }}
              >
                <div className="group" style={{ display: "flex", alignItems: "flex-start", gap: 4 }}>
                  <AutoResizeTextarea
                    placeholder="请输入预期结果"
                    value={row?.result ?? ""}
                    onChange={(e: any) => handleCell(idx, "result", e.target.value)}
                    style={{
                      lineHeight: "20px",
                      flex: 1,
                    }}
                  />
                  <Button
                    type="text"
                    size="small"
                    icon={<ExpandAltOutlined />}
                    onClick={() => openExpandedEdit(idx, "result")}
                    title="放大编辑"
                    className="opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto transition-opacity"
                  />
                </div>
              </td>
              <td
                style={{
                  ...tdStyle,
                  boxShadow:
                    dropTarget?.index === idx
                      ? dropTarget.edge === "top"
                        ? "inset 0 1px 0 #3e79f7"
                        : "inset 0 -1px 0 #3e79f7"
                      : undefined,
                }}
              >
                <Button danger type="link" onClick={() => handleRemove(idx)}>
                  删除
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-start" }}>
        <Button color="primary" variant="text" icon={<PlusOutlined />} onClick={handleAdd}>
          新增步骤
        </Button>
      </div>
    </div>
  );
};

export const CreateCaseModal: React.FC<Props> = (props) => {
  const {
    isOpen,
    handleClose,
    workspaceSlug,
    productId: propProductId,
    templateMode = false,
    repositoryId,
    repositoryName,
    initialModuleId,
    scopeGroups,
    onSuccess,
  } = props;

  const [form] = Form.useForm();
  const { productId: routeProductId, projectId: routeProjectId } = useParams();
  const productId: string | undefined = templateMode
    ? undefined
    : (propProductId ?? (routeProductId ? String(routeProductId) : undefined));
  // 可改范围时，提交到弹窗里选的产品 / 测试库；否则就是打开时所在的
  const canChangeScope = !templateMode && Boolean(scopeGroups?.length);
  const [scopeProductId, setScopeProductId] = useState<string | undefined>(productId);
  const [scopeRepositoryId, setScopeRepositoryId] = useState<string | undefined>(repositoryId);
  const targetProductId = canChangeScope ? scopeProductId : productId;
  const targetRepositoryId = canChangeScope ? scopeRepositoryId : repositoryId;
  // 新建时的工作项候选按项目取；产品页没有项目语境，建好后在用例详情里关联
  const canLinkWorkItems = !templateMode && Boolean(routeProjectId);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const title = useMemo(() => "新建测试用例", []);
  const [isWorkItemModalOpen, setIsWorkItemModalOpen] = useState<boolean>(false);
  const { data: currentUser } = useUser();
  const currentUserId = currentUser?.id ? String(currentUser.id) : null;
  // 新增：选中工作项状态（用于表格回显）
  const [selectedIssues, setSelectedIssues] = useState<TIssue[]>([]);
  // 新增：枚举数据状态
  const [enumsData, setEnumsData] = useState<{
    case_type?: Record<string, string>;
    case_priority?: Record<string, string>;
    case_test_type?: Record<string, string>;
  }>({});
  const [editorResetKey, setEditorResetKey] = useState(0);
  const [stepMode, setStepMode] = useState<number>(0);

  const { getWorkspaceBySlug } = useWorkspace();
  const workspaceId = workspaceSlug ? getWorkspaceBySlug(workspaceSlug)?.id : undefined;
  const { uploadEditorAsset, duplicateEditorAsset } = useEditorAsset();
  const workspaceService = useMemo(() => new WorkspaceService(), []);

  // 用例没有项目语境（产品库 / 模板库）：CASE_ATTACHMENT + 空 entity_identifier（不绑 case），
  // 不传 projectId → asset.store 自动走 workspace 级上传，读路径同样自动降级
  const handleUploadFile = async (blockId: string | undefined, file: File) => {
    if (!workspaceSlug) throw new Error("Missing context");
    const { asset_id } = await uploadEditorAsset({
      blockId: blockId ?? "",
      data: {
        entity_identifier: "",
        entity_type: EFileAssetType.CASE_ATTACHMENT,
      },
      file,
      workspaceSlug,
    });
    return asset_id;
  };

  const handleDuplicateFile = async (assetId: string) => {
    if (!workspaceSlug) throw new Error("Missing context");
    const { asset_id } = await duplicateEditorAsset({
      assetId,
      entityId: "",
      entityType: EFileAssetType.CASE_ATTACHMENT,
      workspaceSlug,
    });
    return asset_id;
  };

  // 新增：删除单个已选工作项，并同步表单显示文本
  const handleRemoveSelected = (id: string) => {
    const nextSelected = selectedIssues.filter((item) => item.id !== id);
    setSelectedIssues(nextSelected);
    form.setFieldsValue({ issues: nextSelected.map((i) => i.name).join(", ") });
  };
  // 新增：服务实例与状态
  const projectService = useMemo(() => new ProjectService(), []);
  const [projects, setProjects] = useState<TPartialProject[]>([]);
  const [projectsMap, setProjectsMap] = useState<Record<string, TPartialProject>>({});

  // 从弹窗确认回调中接收选中项
  const handleWorkItemConfirm = (selected: TIssue[]) => {
    setSelectedIssues(selected);
    const text = selected.map((i) => i.name).join(", ");
    form.setFieldsValue({ issues: text });
    setIsWorkItemModalOpen(false);
    refreshSelectedIssuesDetails();
  };

  const refreshSelectedIssuesDetails = async () => {
    try {
      const groups: Record<string, string[]> = {};
      selectedIssues.forEach((i) => {
        const pid = String(i.project_id || "");
        if (!pid) return;
        if (!groups[pid]) groups[pid] = [];
        groups[pid].push(String(i.id));
      });
      const issueService = new IssueService();
      const updates: TIssue[] = [];
      for (const pid of Object.keys(groups)) {
        const ids = groups[pid];
        const refreshed = await issueService.retrieveIssues(workspaceSlug, pid, ids);
        updates.push(...(Array.isArray(refreshed) ? refreshed : []));
      }
      if (updates.length > 0) {
        const map = new Map<string, TIssue>();
        updates.forEach((u) => map.set(String(u.id), u));
        setSelectedIssues((prev) => prev.map((i) => map.get(String(i.id)) || i));
      }
    } catch {}
  };

  // 新增：附件选择与管理
  const [attachmentFiles, setAttachmentFiles] = useState<File[]>([]);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const handlePickAttachments = () => fileInputRef.current?.click();

  // 新增：上传服务与仓库服务实例
  const fileService = useMemo(() => new FileService(), []);
  const repositoryService = useMemo(() => new RepositoryService(), []);

  // 新增：获取枚举数据
  useEffect(() => {
    if (!isOpen || !workspaceSlug) return;

    const fetchEnums = async () => {
      try {
        const enums = await getEnums(workspaceSlug);
        setEnumsData({
          case_type: enums.case_type || {},
          case_priority: enums.case_priority || {},
          case_test_type: enums.case_test_type || {},
        });
      } catch (error) {
        console.error("获取枚举数据失败:", error);
        message.error("获取枚举数据失败");
      }
    };

    fetchEnums();
  }, [isOpen, workspaceSlug]);

  // 生成用例类型下拉选项
  const caseTypeOptions = useMemo(() => {
    return Object.entries(enumsData.case_type || {}).map(([value, label]) => ({
      value,
      label,
    }));
  }, [enumsData.case_type]);

  const caseTestTypeOptions = useMemo(() => {
    return Object.entries(enumsData.case_test_type || {}).map(([value, label]) => ({
      value,
      label,
    }));
  }, [enumsData.case_test_type]);

  // 生成优先级下拉选项
  const casePriorityOptions = useMemo(() => {
    return Object.entries(enumsData.case_priority || {}).map(([value, label]) => ({
      value,
      label,
    }));
  }, [enumsData.case_priority]);

  // 新增：标签状态管理
  const [labelInput, setLabelInput] = useState("");
  const [labelList, setLabelList] = useState<any[]>([]);

  // 处理创建标签
  const handleCreateLabel = async () => {
    const name = labelInput.trim();
    if (!name || !workspaceSlug || !targetRepositoryId) return;

    try {
      // 调用创建接口，caseId传空字符串
      const res = await caseService.createlabel(workspaceSlug, name, undefined, targetRepositoryId);
      // 假设返回结果包含新创建的标签对象，或者直接使用返回结果
      // 这里根据 service 实现，res 可能是标签对象或数组
      // 假设 res 是数组，取第一个；或者是对象
      const newLabel = Array.isArray(res) ? res[0] : res;

      if (newLabel && newLabel.id) {
        setLabelList((prev) => [...prev, newLabel]);
        setLabelInput("");
      }
    } catch (error) {
      console.error("创建标签失败:", error);
      message.error("创建标签失败");
    }
  };

  // 处理删除标签
  const handleDeleteLabel = async (labelId: string) => {
    if (!workspaceSlug || !labelId) return;
    try {
      await caseService.deletelabel(workspaceSlug, labelId, undefined);
      setLabelList((prev) => prev.filter((l) => l.id !== labelId));
    } catch (error) {
      console.error("删除标签失败:", error);
      message.error("删除标签失败");
    }
  };

  // 弹窗打开后，根据选项自动设置默认值（不覆盖用户已选择）
  useEffect(() => {
    if (!isOpen) return;

    const updates: Record<string, any> = {};

    if (!form.getFieldValue("type") && caseTypeOptions.length > 0) {
      updates.type = caseTypeOptions[0].value;
    }
    if (!form.getFieldValue("priority") && casePriorityOptions.length > 0) {
      updates.priority = casePriorityOptions[0].value;
    }
    if (!form.getFieldValue("test_type") && caseTestTypeOptions.length > 0) {
      updates.test_type = caseTestTypeOptions[0].value;
    }

    if (Object.keys(updates).length > 0) {
      form.setFieldsValue(updates);
    }
  }, [isOpen, caseTypeOptions, casePriorityOptions, caseTestTypeOptions]);

  // 新增：仓库对应项目ID（用于 ProjectAssetEndpoint）
  const [repoProjectId, setRepoProjectId] = useState<string>("");
  // 新增：上传后的 AssetId 列表与上传中的状态映射
  const [attachmentAssetIds, setAttachmentAssetIds] = useState<string[]>([]);
  const [attachmentUploading, setAttachmentUploading] = useState<Record<string, boolean>>({});
  // 新增：文件键到 assetId 的映射，保证删除时能找到对应资产
  const [attachmentAssetMap, setAttachmentAssetMap] = useState<Record<string, string>>({});

  // workspace 级 presign → S3 → PATCH（先传后绑，创建成功后 bulk 绑定 case）；
  // 用例归产品后没有项目语境，产品库与模板库同口径
  const uploadAttachmentViaProjectAssetEndpoint = async (file: File) => {
    try {
      if (!workspaceSlug) {
        message.error("缺少必要参数，无法上传附件");
        return;
      }
      const key = `${file.name}-${file.size}-${file.lastModified}`;
      setAttachmentUploading((prev) => ({ ...prev, [key]: true }));

      const signed = await fileService.uploadWorkspaceAsset(
        workspaceSlug,
        { entity_type: EFileAssetType.CASE_ATTACHMENT, entity_identifier: "" },
        file
      );
      const assetId = String(signed.asset_id);
      // 记录 assetId，用于提交与删除
      setAttachmentAssetIds((prev) => [...prev, assetId]);
      setAttachmentAssetMap((prev) => ({ ...prev, [key]: assetId }));
      message.success(`附件 ${file.name} 上传完成`);
    } catch (e: any) {
      const msg = e?.message || e?.detail || e?.error || "附件上传失败";
      message.error(msg);
    } finally {
      const key = `${file.name}-${file.size}-${file.lastModified}`;
      setAttachmentUploading((prev) => ({ ...prev, [key]: false }));
    }
  };
  const [moduleOptions, setModuleOptions] = useState<{ label: string; value: string }[]>([]);

  const scopeProductOptions = useMemo(
    () =>
      (scopeGroups ?? []).map((group) => {
        const unavailable = group.failed ? "无权限" : group.repositories.length === 0 ? "暂无用例库" : "";
        return {
          value: group.productId,
          label: unavailable ? `${group.productName}（${unavailable}）` : group.productName,
          disabled: Boolean(unavailable),
        };
      }),
    [scopeGroups]
  );
  const scopeRepositories = useMemo(
    () => scopeGroups?.find((group) => group.productId === targetProductId)?.repositories ?? [],
    [scopeGroups, targetProductId]
  );

  // 换测试库：模块跟着库走要清空；标签也是按库建的，原来加的不再适用
  const handleScopeRepositoryChange = (nextRepositoryId?: string) => {
    setScopeRepositoryId(nextRepositoryId);
    form.setFieldsValue({ module: undefined });
    if (labelList.length > 0) setLabelList([]);
  };
  // 换产品：测试库默认上次在这个产品下看的，没有就第一个
  const handleScopeProductChange = (nextProductId: string) => {
    setScopeProductId(nextProductId);
    const repositories = scopeGroups?.find((group) => group.productId === nextProductId)?.repositories ?? [];
    const last = readLastRepository(nextProductId);
    handleScopeRepositoryChange((repositories.find((repo) => repo.id === last) ?? repositories[0])?.id);
  };

  const flattenModules = (list: any[]): { id: string; name: string }[] => {
    const res: { id: string; name: string }[] = [];
    const dfs = (nodes: any[]) => {
      (nodes || []).forEach((n) => {
        const id = String(n?.id ?? "");
        const name = String(n?.name ?? "-");
        if (id) res.push({ id, name });
        if (Array.isArray(n?.children) && n.children.length > 0) dfs(n.children);
      });
    };
    dfs(list || []);
    return res;
  };

  const handleFilesChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length) {
      setAttachmentFiles((prev) => [...prev, ...files]);
      // 逐个文件进行三段式上传
      files.forEach((file) => uploadAttachmentViaProjectAssetEndpoint(file));
    }
    // 重置 input 值，允许同名文件重复选择
    e.target.value = "";
  };

  const handleRemoveAttachment = async (idx: number) => {
    const file = attachmentFiles[idx];
    if (!file) return;
    const key = `${file.name}-${file.size}-${file.lastModified}`;
    const uploading = !!attachmentUploading[key];
    if (uploading) {
      message.warning("该附件正在上传，无法删除");
      return;
    }
    const assetId = attachmentAssetMap[key];
    try {
      // 如果已存在对应 assetId，先调用接口删除后端资产
      if (assetId) {
        await caseService.deleteWorkspaceAsset(workspaceSlug, assetId);
      }
      // 本地状态同步移除
      setAttachmentFiles((prev) => prev.filter((_, i) => i !== idx));
      if (assetId) {
        setAttachmentAssetIds((prev) => prev.filter((id) => id !== assetId));
      }
      setAttachmentAssetMap((prev) => {
        const { [key]: _, ...rest } = prev;
        return rest;
      });
      message.success("附件已删除");
    } catch (e: any) {
      const msg = e?.message || e?.detail || e?.error || "附件删除失败";
      message.error(msg);
    }
  };

  // 加载项目列表用于“项目”列显示名称与 Logo（模板库模式隐藏工作项区块，无需加载）
  useEffect(() => {
    if (!isOpen || !canLinkWorkItems) return;
    projectService
      .getProjectsLite(workspaceSlug)
      .then((data) => setProjects(data || []))
      .catch(() => void 0);
  }, [isOpen, canLinkWorkItems, workspaceSlug, projectService]);

  useEffect(() => {
    const map = Object.fromEntries((projects || []).map((p) => [String(p.id), p]));
    setProjectsMap(map);
  }, [projects]);

  // 渲染类型图标（优先使用后端返回的 type_name）
  const renderIssueTypeIcon = (record: TIssue) => {
    const typeName = (record as any)?.type_name || (record as any)?.type?.name || "";
    return (
      <WorkItemTypeIcon
        typeName={typeName}
        fallbackIcon={(record as any)?.type?.logo_props?.icon}
        projectId={record.project_id}
        typeId={record.type_id}
      />
    );
  };

  // 新增：工作项表格列，补全“类型”并新增“项目”
  const workItemColumns = useMemo(
    () => [
      {
        title: "名称",
        dataIndex: "name",
        key: "name",
        render: (_: any, record: TIssue) => <span className="truncate">{record.name}</span>,
      },
      {
        title: "状态",
        key: "state",
        render: (_: any, record: TIssue) => (
          <StateDropdown
            value={record?.state_id}
            onChange={() => {}}
            projectId={record?.project_id?.toString() ?? ""}
            issueTypeId={record?.type_id}
            disabled={true}
            buttonVariant="transparent-with-text"
            className="group w-full"
            buttonContainerClassName="w-full text-left"
            buttonClassName="text-xs"
            dropdownArrow
          />
        ),
      },
      {
        title: "类型",
        key: "type_id",
        dataIndex: "type_id",
        render: (_: any, record: TIssue) => {
          const typeName = (record as any)?.type_name || (record as any)?.type?.name;
          return (
            <div className="flex items-center gap-2">
              {renderIssueTypeIcon(record)}
              <span className="truncate">{typeName ?? "-"}</span>
            </div>
          );
        },
      },
      {
        title: "项目",
        key: "project",
        render: (_: any, record: TIssue) => {
          const pid = String(record?.project_id ?? "");
          const p = projectsMap[pid];
          return (
            <div className="flex items-center gap-2">
              {p?.logo_props ? <Logo logo={p.logo_props} size={16} /> : null}
              <span className="truncate">{p?.name ?? pid ?? "-"}</span>
            </div>
          );
        },
      },
      {
        title: "操作",
        key: "actions",
        render: (_: any, record: TIssue) => (
          <Button danger type="link" onClick={() => handleRemoveSelected(record.id)}>
            删除
          </Button>
        ),
      },
    ],
    [projectsMap]
  );

  const resetForm = () => {
    form.resetFields();
    setSelectedIssues([]);
    setSubmitting(false);
    setEditorResetKey((k) => k + 1);
    setStepMode(0);
  };

  const onCloseWithReset = () => {
    resetForm();
    handleClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    // 打开弹窗时同步初始值（仅创建模式）
    form.setFieldsValue({
      code: "",
      name: "",
      precondition: "",
      // 修正 steps 初始类型为数组且默认一行空数据
      steps: [{ description: "", result: "" }],
      mode: 0,
      text_description: "",
      text_result: "",
      remark: "",
      issues: "",
      repository: repositoryName || "",
      module: initialModuleId ? String(initialModuleId) : "",
      type: "",
      priority: "",
      test_type: "",
      assignee: currentUserId,
    });
    // 每次打开都回到当前所在的产品 / 测试库
    setScopeProductId(productId);
    setScopeRepositoryId(repositoryId);
    setStepMode(0);
    setEditorResetKey((k) => k + 1);
  }, [isOpen, form, repositoryName, currentUserId, initialModuleId, productId, repositoryId]);

  useEffect(() => {
    if (!isOpen) return;
    if (!currentUserId) return;
    const currentAssignee = form.getFieldValue("assignee");
    if (currentAssignee === null || currentAssignee === undefined || currentAssignee === "") {
      form.setFieldsValue({ assignee: currentUserId });
    }
  }, [isOpen, currentUserId, form]);

  // 新增：弹窗打开时拉取模块列表（可改范围时跟着所选测试库重取）
  useEffect(() => {
    if (!isOpen || !workspaceSlug) return;
    if (!targetRepositoryId) {
      setModuleOptions([]);
      return;
    }
    let cancelled = false;
    caseService
      .getModules(workspaceSlug, targetRepositoryId)
      .then((list) => {
        if (cancelled) return;
        const flat = flattenModules(list);
        setModuleOptions(flat.map((m) => ({ label: m.name, value: String(m.id) })));
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err?.message || err?.detail || err?.error || "获取模块列表失败";
        message.error(msg);
        setModuleOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceSlug, targetRepositoryId]);

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);

      // 构造 payload：包含所有表单项（附件除外）
      const mode = typeof values?.mode === "number" ? values.mode : 0;
      const payload: any = {
        code: (values?.code || "").trim(),
        name: (values?.name || "").trim(),
        precondition: (values?.precondition || "").trim(),
        repository: targetRepositoryId,
        remark: values?.remark || "",
        mode,
        text_description: values?.text_description || "",
        text_result: values?.text_result || "",
        steps:
          mode === 1
            ? []
            : Array.isArray(values?.steps)
              ? values.steps
                  .map((s: any) => ({
                    description: (s?.description || "").trim(),
                    result: (s?.result || "").trim(),
                  }))
                  .filter((s: any) => Boolean(s.description || s.result))
              : [],
        // 新增：右侧与其它项的值全部带上（附件除外）
        assignee: values?.assignee || null,
        module: values?.module || null,
        type: values?.type || null,
        priority: values?.priority || null,
        test_type: values?.test_type || null,
        // 新增：工作项以 id 列表传递
        issues: Array.isArray(selectedIssues) ? selectedIssues.map((i) => i.id) : [],
        // 新增：标签 id 列表
        labels: labelList.map((l) => l.id),
      };

      if (!payload.name) {
        message.warning("请输入用例名称");
        setSubmitting(false);
        return;
      }
      if (!targetRepositoryId) {
        message.warning("请选择所属测试库");
        setSubmitting(false);
        return;
      }

      // 若有附件仍在上传中，避免未完成上传的绑定
      const isAnyUploading = attachmentFiles.some((f) => attachmentUploading[`${f.name}-${f.size}-${f.lastModified}`]);
      if (isAnyUploading) {
        message.warning("有附件仍在上传中，请稍候再创建");
        setSubmitting(false);
        return;
      }

      // 模板库模式走 workspace 级模板用例接口；项目模式维持原有项目级接口
      let createdCase: any;
      if (templateMode) {
        createdCase = await caseService.createTemplateCase(workspaceSlug, payload);
      } else if (!targetProductId) {
        message.warning("缺少产品上下文");
        setSubmitting(false);
        return;
      } else {
        createdCase = await caseService.createCase(workspaceSlug, targetProductId, payload);
      }
      // 建到了别的测试库：当前列表里看不到，提示建到了哪里
      const targetGroup = scopeGroups?.find((group) => group.productId === targetProductId);
      const targetRepository = targetGroup?.repositories.find((repo) => repo.id === targetRepositoryId);
      message.success(
        canChangeScope && targetRepositoryId !== repositoryId && targetGroup && targetRepository
          ? `测试用例已创建到「${targetGroup.productName} / ${targetRepository.name}」`
          : "测试用例创建成功"
      );

      const caseId: string | undefined = createdCase?.id ?? createdCase?.case?.id;

      // 创建后批量绑定附件到用例（附件不在创建 payload 中）；
      // workspace 级 bulk 端点，项目/模板两种模式通用（后端会把 _temp 资产搬到正式路径）
      if (caseId && attachmentAssetIds.length > 0) {
        await fileService.updateBulkWorkspaceAssetsUploadStatus(workspaceSlug, caseId, {
          asset_ids: attachmentAssetIds,
        });
      }

      await onSuccess?.(createdCase);
      setAttachmentFiles([]);
      setAttachmentAssetIds([]);
      setAttachmentUploading({});
      // 重置标签列表
      setLabelList([]);
      setLabelInput("");
      onCloseWithReset();
    } catch (e: any) {
      const msg = e?.message || e?.detail || e?.error || "操作失败，请稍后重试";
      message.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={isOpen}
      onCancel={onCloseWithReset}
      title={title}
      width="75vw"
      centered
      footer={
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button onClick={onCloseWithReset} disabled={submitting}>
            取消
          </Button>
          <Button
            type="primary"
            onClick={handleSubmit}
            loading={submitting}
            disabled={submitting}
            data-testid="qa-case-submit"
          >
            创建
          </Button>
        </div>
      }
      destroyOnHidden
      maskClosable={false}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          code: "",
          name: "",
      precondition: "",
      steps: [{ description: "", result: "" }],
      remark: "",
      issues: "",
      repository: repositoryName || "",
      module: "",
      type: "",
      priority: "",
      test_type: "manual",
      assignee: null,
    }}
  >
        {/* 其余表单项与自定义组件保持不变 */}
        {/* 包括 RichTextEditor 与 StepsEditor 的用法 */}
        <div style={{ display: "flex", gap: 16, height: "75vh", alignItems: "stretch" }}>
          {/* 左侧区域 */}
          <div style={{ flex: 2, height: "100%", overflowY: "auto" }}>
            <Form.Item label={<span className="font-bold">标题</span>} name="name" rules={[{ required: true, message: "请输入标题" }]}>
              <Input placeholder="请输入标题" />
            </Form.Item>
            {/* 保留工作项回显表格与附件列表等 */}
            <Form.Item label={<span className="font-bold">前置条件</span>}>
              <RichTextEditor
                key={`qa-precondition-editor-${editorResetKey}`}
                id="qa-precondition-editor"
                editable
                initialValue={form.getFieldValue("precondition") ?? ""}
                workspaceSlug={workspaceSlug}
                workspaceId={workspaceId ?? ""}
                projectId=""
                onChange={(_: any, val: string) => form.setFieldsValue({ precondition: val })}
                uploadFile={handleUploadFile}
                duplicateFile={handleDuplicateFile}
                placeholder='请输入前置条件'
                searchMentionCallback={async (payload) =>
                  await workspaceService.searchEntity(workspaceSlug?.toString() ?? "", {
                    ...payload,
                    project_id: "",
                  })
                }
                containerClassName="min-h-[100px] rounded-md"
              />
            </Form.Item>
            <Form.Item name="precondition" hidden>
              <Input />
            </Form.Item>

            <Form.Item name="mode" hidden>
              <Input />
            </Form.Item>

            {stepMode === 1 ? (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: "bold" }}>文本描述</span>
                  <Dropdown
                    trigger={["click"]}
                    menu={{
                      selectable: true,
                      selectedKeys: [stepMode === 1 ? "text" : "step"],
                      items: [
                        { key: "step", label: "步骤描述" },
                        { key: "text", label: "文本描述" },
                      ],
                      onClick: ({ key }) => {
                        const nextMode = key === "text" ? 1 : 0;
                        setStepMode(nextMode);
                        form.setFieldsValue({ mode: nextMode });
                      },
                    }}
                  >
                    <Button
                      type="text"
                      className="px-0 text-sm font-medium text-gray-500 hover:text-gray-700"
                      style={{ fontSize: 14 }}
                    >
                      更改类型 <DownOutlined />
                    </Button>
                  </Dropdown>
                </div>
                <Form.Item>
                  <RichTextEditor
                    key={`qa-text-description-editor-${editorResetKey}`}
                    id="qa-text-description-editor"
                    editable
                    initialValue={form.getFieldValue("text_description") ?? ""}
                    placeholder='请输入文本描述'
                    workspaceSlug={workspaceSlug}
                    workspaceId={workspaceId ?? ""}
                    projectId=""
                    onChange={(_: any, val: string) => form.setFieldsValue({ text_description: val })}
                    uploadFile={handleUploadFile}
                    duplicateFile={handleDuplicateFile}
                    searchMentionCallback={async (payload) =>
                      await workspaceService.searchEntity(workspaceSlug?.toString() ?? "", {
                        ...payload,
                        project_id: "",
                      })
                    }
                    containerClassName="min-h-[100px] rounded-md"
                  />
                </Form.Item>
                <Form.Item name="text_description" hidden>
                  <Input />
                </Form.Item>

                <Form.Item label={<span className="font-bold">预期结果</span>}>
                  <RichTextEditor
                    key={`qa-text-result-editor-${editorResetKey}`}
                    id="qa-text-result-editor"
                    editable
                    initialValue={form.getFieldValue("text_result") ?? ""}
                    placeholder='请输入预期结果'
                    workspaceSlug={workspaceSlug}
                    workspaceId={workspaceId ?? ""}
                    projectId=""
                    onChange={(_: any, val: string) => form.setFieldsValue({ text_result: val })}
                    uploadFile={handleUploadFile}
                    duplicateFile={handleDuplicateFile}
                    searchMentionCallback={async (payload) =>
                      await workspaceService.searchEntity(workspaceSlug?.toString() ?? "", {
                        ...payload,
                        project_id: "",
                      })
                    }
                    containerClassName="min-h-[100px] rounded-md"
                  />
                </Form.Item>
                <Form.Item name="text_result" hidden>
                  <Input />
                </Form.Item>
              </>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: "bold" }}>用例步骤</span>
                  <Dropdown
                    trigger={["click"]}
                    menu={{
                      selectable: true,
                      selectedKeys: [stepMode === 1 ? "text" : "step"],
                      items: [
                        { key: "step", label: "步骤描述" },
                        { key: "text", label: "文本描述" },
                      ],
                      onClick: ({ key }) => {
                        const nextMode = key === "text" ? 1 : 0;
                        setStepMode(nextMode);
                        form.setFieldsValue({ mode: nextMode });
                      },
                    }}
                  >
                    <Button
                      type="text"
                      className="px-0 text-sm font-medium text-gray-500 hover:text-gray-700"
                      style={{ fontSize: 14 }}
                    >
                      更改类型 <DownOutlined />
                    </Button>
                  </Dropdown>
                </div>
                <Form.Item name="steps">
                  <StepsEditor />
                </Form.Item>
              </>
            )}

            <Form.Item label={<span className="font-bold">备注</span>}>
              <RichTextEditor
                key={`qa-remark-editor-${editorResetKey}`}
                id="qa-remark-editor"
                editable
                initialValue={form.getFieldValue("remark") ?? ""}
                workspaceSlug={workspaceSlug}
                workspaceId={workspaceId ?? ""}
                placeholder='请输入备注'
                projectId=""
                onChange={(_: any, val: string) => form.setFieldsValue({ remark: val })}
                uploadFile={handleUploadFile}
                duplicateFile={handleDuplicateFile}
                searchMentionCallback={async (payload) =>
                  await workspaceService.searchEntity(workspaceSlug?.toString() ?? "", {
                    ...payload,
                    project_id: "",
                  })
                }
                containerClassName="min-h-[100px] rounded-md"
              />
            </Form.Item>
            <Form.Item name="remark" hidden>
              <Input />
            </Form.Item>

            {/* 模板用例没有工作项关联；产品页新建时也没有项目语境 */}
            {canLinkWorkItems && (
            <Form.Item
              label={
                <div style={{ display: "flex", alignItems: "center" }}>
                  <span className="font-bold">工作项</span>
                  <Button
                    type="link"
                    icon={<PlusOutlined />}
                    onClick={() => setIsWorkItemModalOpen(true)}
                    style={{ marginLeft: "auto" }}
                  >
                    添加
                  </Button>
                </div>
              }
              name="issues"
            >
              {/* 保留工作项回显表格 */}
              {selectedIssues.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <WorkItemTable<TIssue>
                    data={selectedIssues}
                    loading={false}
                    columns={workItemColumns as any}
                    rowKey="id"
                    current={1}
                    pageSize={selectedIssues.length}
                    total={selectedIssues.length}
                  />
                </div>
              )}
            </Form.Item>
            )}

            {/* 新增：附件属性（位于“工作项”下面）；模板库模式走 workspace 级上传 */}
            <Form.Item label={<span className="font-bold">附件</span>}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Button type="default" icon={<PlusOutlined />} onClick={handlePickAttachments}>
                  选择文件
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  style={{ display: "none" }}
                  onChange={handleFilesChosen}
                />
              </div>
              {attachmentFiles.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <ul style={{ margin: 0, paddingLeft: 16 }}>
                    {attachmentFiles.map((f, idx) => {
                      const key = `${f.name}-${f.size}-${f.lastModified}`;
                      const uploading = !!attachmentUploading[key];
                      return (
                        <li key={key} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span className="truncate" style={{ maxWidth: 360 }}>
                            {f.name}
                          </span>
                          <span style={{ color: uploading ? "#faad14" : "#52c41a" }}>
                            {uploading ? "上传中..." : "已上传"}
                          </span>
                          <Button
                            size="small"
                            type="link"
                            danger
                            onClick={() => handleRemoveAttachment(idx)}
                            disabled={uploading}
                          >
                            删除
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </Form.Item>
          </div>

          {/* 右侧区域 */}
          <div style={{ flex: 1, overflowY: "auto" }} className="space-y-4">



            <Form.Item
              label={<span className="font-bold">维护人</span>}
              name="assignee"
              rules={[{ required: true, message: "请选择维护人" }]}
              className="mb-2"
            >
              <MemberDropdown
                multiple={false}
                value={form.getFieldValue("assignee") ?? null}
                onChange={(val) => form.setFieldsValue({ assignee: val })}
                placeholder="选择维护人"
                className="w-full"
                buttonVariant="transparent-with-text"
                showUserDetails={true}
                optionsClassName="z-[1100]"
              />
            </Form.Item>

            {canChangeScope ? (
              <>
                <Form.Item label={<span className="font-bold">所属产品</span>} required className="mb-3">
                  <Select
                    placeholder="请选择所属产品"
                    value={scopeProductId}
                    options={scopeProductOptions}
                    onChange={handleScopeProductChange}
                    showSearch
                    filterOption={(input, option) => (option?.label ?? "").toLowerCase().includes(input.toLowerCase())}
                  />
                </Form.Item>
                <Form.Item label={<span className="font-bold">所属测试库</span>} required className="mb-3">
                  <Select
                    placeholder="请选择所属测试库"
                    value={scopeRepositoryId}
                    options={scopeRepositories.map((repo) => ({ value: repo.id, label: repo.name }))}
                    onChange={handleScopeRepositoryChange}
                    notFoundContent="该产品暂无用例库"
                    showSearch
                    filterOption={(input, option) => (option?.label ?? "").toLowerCase().includes(input.toLowerCase())}
                  />
                </Form.Item>
              </>
            ) : (
              <Form.Item label={<span className="font-bold">所属测试库</span>} name="repository" className="mb-3">
                <Input placeholder="所属测试库" disabled />
              </Form.Item>
            )}

            {/* 将模块改为下拉框 */}
            <Form.Item label={<span className="font-bold">模块</span>} name="module" className="mb-3">
              <Select
                placeholder="请选择模块"
                options={moduleOptions}
                allowClear
                showSearch
                filterOption={(input, option) => (option?.label ?? "").toLowerCase().includes(input.toLowerCase())}
              />
            </Form.Item>

            <Form.Item
              label={<span className="font-bold">用例编号</span>}
              name="code"
              className="mb-3"
            >
              <Input placeholder="例如：ABC-123" />
            </Form.Item>

            <Form.Item label={<span className="font-bold">用例类型</span>} name="type" className="mb-3">
              <Select
                placeholder="请选择用例类型"
                options={caseTypeOptions}
                showSearch
                filterOption={(input, option) => (option?.label ?? "").toLowerCase().includes(input.toLowerCase())}
              />
            </Form.Item>

            <Form.Item label={<span className="font-bold">优先级</span>} name="priority" className="mb-3">
              <Select
                placeholder="请选择优先级"
                options={casePriorityOptions}
                showSearch
                filterOption={(input, option) => (option?.label ?? "").toLowerCase().includes(input.toLowerCase())}
              />
            </Form.Item>

            <Form.Item label={<span className="font-bold">测试类型</span>} name="test_type" className="mb-3">
              <Select
                placeholder="请选择测试类型"
                options={caseTestTypeOptions}
                showSearch
                filterOption={(input, option) => (option?.label ?? "").toLowerCase().includes(input.toLowerCase())}
              />
            </Form.Item>

            {/* 标签 */}
            <Form.Item label={<span className="font-bold">标签</span>} className="mb-3">
              <div
                className="flex flex-wrap items-center gap-2 min-h-[32px] p-1 border border-subtle rounded cursor-text bg-white"
                onClick={() => {
                  const input = document.getElementById("label-input");
                  input?.focus();
                }}
              >
                {/* 渲染已有的标签 */}
                {labelList.map((label) => (
                  <div
                    key={label.id}
                    className="flex items-center gap-1 bg-blue-50 text-blue-600 px-2 py-0.5 rounded text-xs border border-blue-100 group"
                  >
                    <span>{label.name}</span>
                    <span
                      className="cursor-pointer opacity-50 group-hover:opacity-100 hover:text-red-500 transition-opacity"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteLabel(label.id);
                      }}
                    >
                      <LucideIcons.X size={12} />
                    </span>
                  </div>
                ))}

                {/* 输入框 */}
                <input
                  id="label-input"
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleCreateLabel();
                    }
                  }}
                  onBlur={handleCreateLabel}
                  placeholder={labelList.length === 0 ? "输入标签名称" : ""}
                  className="flex-1 min-w-[60px] outline-none text-sm bg-transparent"
                />
              </div>
            </Form.Item>
          </div>
        </div>
      </Form>

      {/* 新增：选择工作项独立模态组件调用（无项目语境不渲染） */}
      {canLinkWorkItems && (
        <WorkItemSelectModal
          isOpen={isWorkItemModalOpen}
          workspaceSlug={workspaceSlug}
          onClose={() => setIsWorkItemModalOpen(false)}
          onConfirm={handleWorkItemConfirm}
          // 新增：传入父组件的已选项实现回显
          initialSelectedIssues={selectedIssues}
        />
      )}
    </Modal>
  );
};
