"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Tree, message, Empty, Spin } from "antd";
import { AppModal as Modal } from "@/components/common/app-modal";
import type { TreeProps } from "antd";
import { Briefcase, Check, FolderInput, Loader2, Search, X } from "lucide-react";
import { cn } from "@plane/utils";
import {
  CaseRepositoryIcon,
  MODULE_TREE_SKIN_CLASS,
  ModuleTreeSkinStyles,
  ModuleTreeTitle,
  moduleTreeSwitcherIcon,
} from "@/components/qa/module-tree";
import { CaseService } from "@/services/qa/case.service";
import { CaseModuleService } from "@/services/qa/case-module.service";
import { filterTree } from "./case-tree-utils";

type Props = {
  isOpen: boolean;
  handleClose: () => void;
  workspaceSlug: string;
  repositoryId: string;
  projectId?: string;
  selectedCaseIds: string[];
  onSuccess: () => void;
  /** 额外合并进用例库列表请求的查询参数（如模板场景传 { is_template: true }）；不传时请求与现状一致 */
  repositoryQuery?: Record<string, any>;
  /** product 为空的用例库分组标签（如模板场景传「模板库」）；默认「未关联产品」 */
  emptyProjectGroupLabel?: string;
};

/** 复制目标：到模块为平铺复制；到用例库时按源模块结构在目标库匹配/创建同名模块链 */
type CopyTarget = { kind: "module" | "repository"; id: string; name: string };

const caseService = new CaseService();
const caseModuleService = new CaseModuleService();

const NO_PROJECT_KEY = "__no_project__";

/** 选中的目标行尾打勾 */
const selectedMark = <Check className="size-3.5 shrink-0 text-primary" />;

/** 收集过滤后树中所有非叶子节点的 key，搜索时全部展开以直接看到命中结果 */
const collectExpandableKeys = (nodes: any[]): React.Key[] =>
  (nodes || []).flatMap((n) => (n?.children?.length ? [n.key, ...collectExpandableKeys(n.children)] : []));

export const CopyCaseModal: React.FC<Props> = ({
  isOpen,
  handleClose,
  workspaceSlug,
  selectedCaseIds,
  onSuccess,
  repositoryQuery,
  emptyProjectGroupLabel,
}) => {
  const [target, setTarget] = useState<CopyTarget | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [autoExpandParent, setAutoExpandParent] = useState<boolean>(true);
  const [search, setSearch] = useState<string>("");
  // 当前工作空间下 项目 -> 用例库 -> 模块 的全量数据：来自用户模块树接口一次拉全，不分页，
  // 避免此前按用例库分页导致同一项目的库被分页边界切开而展示不全
  const [projects, setProjects] = useState<any[]>([]);

  const onExpand: TreeProps["onExpand"] = (keys) => {
    setExpandedKeys(keys);
    setAutoExpandParent(false);
  };

  // 序列化后作为依赖，避免调用方内联对象字面量导致重复请求
  const repositoryQueryKey = JSON.stringify(repositoryQuery ?? null);

  useEffect(() => {
    if (!isOpen) return;
    setTarget(null);
    setSearch("");
    setExpandedKeys([]);
    setAutoExpandParent(true);
    setFetching(true);
    caseModuleService
      .getUserModuleTree(repositoryQuery)
      .then((workspaces) => {
        // 接口返回用户所在全部工作空间，这里限定当前工作空间：支持跨项目复制，同时避免跨工作空间越权
        const current = (workspaces || []).find((ws: any) => ws?.slug === workspaceSlug);
        // 用例库 2026-11 起按产品分组（接口字段 products）
        setProjects(current?.products || []);
      })
      .catch((err) => {
        console.error("获取用例库/模块失败:", err);
        message.error("获取用例库/模块失败");
      })
      .finally(() => setFetching(false));
    // repositoryQuery 以序列化 key 参与依赖，避免对象字面量身份抖动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, workspaceSlug, repositoryQueryKey]);

  const projectCount = projects.length;
  const repoCount = useMemo(
    () => projects.reduce((n: number, p: any) => n + (p?.repositories?.length || 0), 0),
    [projects]
  );

  const handleOk = async () => {
    if (!target) {
      message.warning("请选择目标用例库或模块");
      return;
    }
    if (selectedCaseIds.length === 0) {
      message.warning("未选择任何用例");
      return;
    }

    setSubmitting(true);
    try {
      await caseService.copyCase(
        workspaceSlug,
        selectedCaseIds,
        target.kind === "module" ? { moduleId: target.id } : { repositoryId: target.id }
      );
      message.success("复制成功");
      onSuccess();
      handleClose();
    } catch (error: any) {
      console.error("复制用例失败:", error);
      message.error(error?.error || error?.detail || "复制用例失败");
    } finally {
      setSubmitting(false);
    }
  };

  const onSelect: TreeProps["onSelect"] = (_selectedKeys, info) => {
    // 再次点击已选中节点会触发 selected=false（expandAction=click 下只是折叠），忽略以保持当前目标
    if (!info.selected) return;
    const node: any = info.node;
    if (node?.kind === "module" && node?.moduleId) {
      setTarget({ kind: "module", id: String(node.moduleId), name: String(node.name || "") });
    } else if (node?.kind === "repository" && node?.repositoryId) {
      setTarget({ kind: "repository", id: String(node.repositoryId), name: String(node.name || "") });
    }
  };

  const buildModuleNodes = (list: any[], repositoryIdValue: string): any[] => {
    if (!Array.isArray(list)) return [];
    return list.map((node: any) => {
      const nodeId = String(node?.id);
      const name = String(node?.name ?? "-");
      const childrenNodes = buildModuleNodes(node?.children || [], repositoryIdValue);
      const isSelected = target?.kind === "module" && target.id === nodeId;
      return {
        title: <ModuleTreeTitle label={name} suffix={isSelected ? selectedMark : undefined} />,
        key: `module:${nodeId}`,
        name,
        kind: "module",
        repositoryId: repositoryIdValue,
        moduleId: nodeId,
        selectable: true,
        children: childrenNodes,
      };
    });
  };

  const projectNodes = useMemo(() => {
    const named = projects.map((proj: any) => {
      const hasProject = !!proj?.id;
      const projId = hasProject ? String(proj.id) : NO_PROJECT_KEY;
      // product 为空的分组（接口返回「未关联产品」），允许调用方自定义标签（如模板场景「模板库」）
      const baseName = hasProject
        ? String(proj?.name || projId)
        : emptyProjectGroupLabel || String(proj?.name || "未关联产品");
      const shortName = hasProject && proj?.short_name ? String(proj.short_name) : "";
      const projectName = shortName ? `${baseName}（${shortName}）` : baseName;
      return { proj, projId, projectName };
    });
    named.sort((a, b) => a.projectName.localeCompare(b.projectName));

    return named.map(({ proj, projId, projectName }) => {
      const repoNodes = (Array.isArray(proj?.repositories) ? proj.repositories : []).map((repo: any) => {
        const repoId = String(repo?.id);
        const repoName = String(repo?.name ?? "-");
        const isSelected = target?.kind === "repository" && target.id === repoId;
        const moduleNodes = buildModuleNodes(repo?.modules || [], repoId);
        return {
          title: (
            <ModuleTreeTitle
              label={moduleNodes.length === 0 ? `${repoName}（空）` : repoName}
              icon={<CaseRepositoryIcon />}
              muted={moduleNodes.length === 0}
              suffix={isSelected ? selectedMark : undefined}
            />
          ),
          key: `repo:${repoId}`,
          name: repoName,
          kind: "repository",
          repositoryId: repoId,
          selectable: true,
          children: moduleNodes,
        };
      });
      return {
        title: <ModuleTreeTitle label={projectName} icon={<Briefcase className="size-3.5" />} count={repoNodes.length} />,
        key: `project:${projId}`,
        name: projectName,
        kind: "project",
        projectId: projId,
        selectable: false,
        children: repoNodes,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, target, emptyProjectGroupLabel]);

  const filteredProjectNodes = useMemo(() => filterTree(projectNodes, search), [projectNodes, search]);

  const handleSearchChange = (value: string) => {
    setSearch(value);
    const query = value.trim();
    // 搜索时展开命中路径上的全部节点，便于直接看到结果；清空后全部收起
    setExpandedKeys(query ? collectExpandableKeys(filterTree(projectNodes, query)) : []);
    setAutoExpandParent(true);
  };

  const handleSearchClear = () => handleSearchChange("");

  // 不再包一层「全部用例库」根节点：它不可选，只多一层缩进；项目直接是第一层
  const treeData = filteredProjectNodes;

  const isEmpty = filteredProjectNodes.length === 0;
  const selectedKeys = target ? [target.kind === "module" ? `module:${target.id}` : `repo:${target.id}`] : [];

  return (
    <Modal
      open={isOpen}
      onCancel={handleClose}
      footer={null}
      closable={false}
      title={null}
      width={640}
      centered
      styles={{
        content: { padding: 0, borderRadius: 16, overflow: "hidden" },
        body: { padding: 0 },
        mask: { background: "rgba(2,6,23,0.5)", backdropFilter: "blur(3px)" },
      }}
    >
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @keyframes cmFadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
            .copy-module-body { animation: cmFadeIn .28s ease; }
            .copy-module-search:focus {
              border-color: var(--border-color-accent-strong);
              box-shadow: 0 0 0 3px color-mix(in oklch, var(--border-color-accent-strong) 16%, transparent);
            }
          `,
        }}
      />
      <ModuleTreeSkinStyles />
      <div className="copy-module-body flex flex-col bg-surface-1">
        {/* Header */}
        <div className="relative overflow-hidden border-b border-subtle px-5 py-4">
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "linear-gradient(100deg, color-mix(in oklch, var(--background-color-accent-subtle) 75%, transparent), transparent 60%)",
            }}
          />
          <div className="relative flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-primary text-on-color shadow-sm">
              <FolderInput size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-[15px] font-semibold leading-tight tracking-tight text-primary">复制到</h3>
            </div>
            <button
              type="button"
              aria-label="关闭"
              onClick={handleClose}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Toolbar / search */}
        <div className="px-5 pt-3">
          <div className="group relative">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-tertiary transition-colors group-focus-within:text-accent-primary"
            />
            <input
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && search) {
                  e.stopPropagation();
                  handleSearchClear();
                }
              }}
              placeholder="搜索产品 / 用例库 / 模块"
              className="copy-module-search h-9 w-full rounded-lg border border-subtle bg-layer-1 pl-9 pr-9 text-[13px] text-primary outline-none transition-shadow placeholder:text-placeholder"
            />
            {search && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={handleSearchClear}
                className="absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Tree */}
        <div className="px-5 py-3">
          <Spin spinning={fetching}>
            <div className="vertical-scrollbar h-[320px] overflow-y-auto rounded-xl border border-subtle bg-surface-1 p-1.5">
              {isEmpty ? (
                <div className="flex h-full items-center justify-center">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      <span className="text-xs text-tertiary">
                        {search.trim() ? "未找到匹配的产品 / 用例库 / 模块" : "暂无用例库"}
                      </span>
                    }
                  />
                </div>
              ) : (
                <Tree
                  blockNode
                  expandAction="click"
                  showIcon={false}
                  onSelect={onSelect}
                  onExpand={onExpand}
                  expandedKeys={expandedKeys}
                  autoExpandParent={autoExpandParent}
                  treeData={treeData}
                  selectedKeys={selectedKeys}
                  switcherIcon={moduleTreeSwitcherIcon}
                  className={MODULE_TREE_SKIN_CLASS}
                />
              )}
            </div>
          </Spin>
        </div>

        {/* Footer */}
        <div className="space-y-3 border-t border-subtle px-5 py-3">
          <span className="text-xs text-tertiary">
            共 <span className="font-medium text-secondary">{projectCount}</span> 个产品 ·{" "}
            <span className="font-medium text-secondary">{repoCount}</span> 个用例库
          </span>

          <div className={cn("flex items-center gap-3", target ? "justify-between" : "justify-end")}>
            {target && (
              <div className="flex min-w-0 flex-col gap-0.5 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-primary text-on-color">
                    <Check size={12} />
                  </span>
                  <span className="shrink-0 text-secondary">{target.kind === "module" ? "目标模块" : "目标用例库"}</span>
                  <span className="truncate font-medium text-primary" style={{ maxWidth: 220 }}>
                    {target.name || "已选择"}
                  </span>
                </div>
                {target.kind === "repository" && (
                  <span className="pl-7 text-[11px] text-tertiary">将按原模块结构复制到该用例库</span>
                )}
              </div>
            )}
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg border border-subtle px-3.5 py-1.5 text-sm text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleOk}
                disabled={!target || submitting}
                className="flex items-center gap-1.5 rounded-lg bg-accent-primary px-3.5 py-1.5 text-sm font-medium text-on-color transition-colors hover:bg-accent-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <FolderInput size={14} />}
                复制到此处
              </button>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};
