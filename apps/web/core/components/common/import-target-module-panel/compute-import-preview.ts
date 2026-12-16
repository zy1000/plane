export const IMPORT_TARGET_UNASSIGNED = "__unassigned__";

export type TImportTargetModuleNode = {
  id: string;
  name: string;
  locked?: boolean;
  children?: TImportTargetModuleNode[];
};

export type TImportPreviewChildNode = {
  key: string;
  name: string;
  isExisting: boolean;
  directCount: number;
  totalCount: number;
  children: TImportPreviewChildNode[];
};

export type TImportPreviewResult = {
  targetLabel: string;
  isUnassigned: boolean;
  directCount: number;
  totalCount: number;
  existingCount: number;
  newCount: number;
  children: TImportPreviewChildNode[];
};

type TRawModuleLike = {
  id?: string | number | null;
  name?: string | null;
  locked?: boolean;
  category_module?: string | null;
  children?: TRawModuleLike[] | null;
};

/** 将需求模块树或 QA 用例模块树归一化为统一目标树结构 */
export const normalizeImportTargetModules = (rawList: TRawModuleLike[] | undefined | null): TImportTargetModuleNode[] => {
  if (!Array.isArray(rawList)) return [];
  const result: TImportTargetModuleNode[] = [];
  for (const raw of rawList) {
    const id = raw?.id != null ? String(raw.id) : "";
    if (!id) continue;
    result.push({
      id,
      name: String(raw?.name ?? "-"),
      locked: Boolean(raw?.locked || raw?.category_module),
      children: normalizeImportTargetModules(raw?.children),
    });
  }
  return result;
};

/** 在目标模块树中查找指定模块及其从根到自身的名称路径 */
export const findImportTargetModulePath = (
  nodes: TImportTargetModuleNode[],
  moduleId: string | null | undefined,
  ancestors: string[] = []
): { node: TImportTargetModuleNode; pathNames: string[] } | null => {
  if (!moduleId) return null;
  for (const node of nodes) {
    const currentPath = [...ancestors, node.name];
    if (node.id === moduleId) {
      return { node, pathNames: currentPath };
    }
    if (node.children?.length) {
      const found = findImportTargetModulePath(node.children, moduleId, currentPath);
      if (found) return found;
    }
  }
  return null;
};

/** 构建源库模块 id -> 完整路径名称数组（自顶向下）的索引 */
export const buildSourceModulePathMap = (
  rawTrees: (TRawModuleLike[] | undefined | null)[]
): Map<string, string[]> => {
  const map = new Map<string, string[]>();
  const walk = (nodes: TRawModuleLike[] | undefined | null, ancestors: string[]) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      const id = node?.id != null ? String(node.id) : "";
      if (!id) continue;
      const path = [...ancestors, String(node?.name ?? "-")];
      map.set(id, path);
      walk(node?.children, path);
    }
  };
  for (const tree of rawTrees) {
    walk(tree, []);
  }
  return map;
};

/** 源模块列展示文本：超过 2 层时保留末尾二级及以下名称，悬停可看完整路径 */
export const formatSourceModuleCell = (
  pathNames: string[] | undefined,
  unassignedLabel = "未归类"
): { display: string; full: string } => {
  if (!pathNames || pathNames.length === 0) {
    return { display: unassignedLabel, full: unassignedLabel };
  }
  const full = pathNames.join(" / ");
  const display = pathNames.length <= 2 ? full : `… / ${pathNames.slice(-2).join(" / ")}`;
  return { display, full };
};

type TInternalChildMapEntry = {
  key: string;
  name: string;
  isExisting: boolean;
  directCount: number;
  totalCount: number;
  childrenMap: Map<string, TInternalChildMapEntry>;
};

/** 计算导入后的目标目录结构预览树（剥离源库一级模块，保留二级及以下挂载到目标模块下） */
export const computeImportPreview = (params: {
  targetModules: TImportTargetModuleNode[];
  selectedTarget: string | null;
  fallbackTargetName?: string;
  includeSubmodules: boolean;
  /** 每条已选记录在源库的二级及以下相对模块路径（如 ["有功计量", "费率时段"]；直属一级或无模块传 []） */
  pickedSubPaths: string[][];
  unassignedLabel?: string;
}): TImportPreviewResult | null => {
  const {
    targetModules,
    selectedTarget,
    fallbackTargetName,
    includeSubmodules,
    pickedSubPaths,
    unassignedLabel = "未归类",
  } = params;

  if (!selectedTarget) return null;

  if (selectedTarget === IMPORT_TARGET_UNASSIGNED) {
    return {
      targetLabel: unassignedLabel,
      isUnassigned: true,
      directCount: pickedSubPaths.length,
      totalCount: pickedSubPaths.length,
      existingCount: 0,
      newCount: 0,
      children: [],
    };
  }

  const found = findImportTargetModulePath(targetModules, selectedTarget);
  const targetLabel = found ? found.pathNames.join(" / ") : fallbackTargetName || "";
  const rootExistingChildren = found?.node.children ?? [];

  let directCount = 0;
  const rootMap = new Map<string, TInternalChildMapEntry>();

  for (const subPath of pickedSubPaths) {
    if (!includeSubmodules || subPath.length === 0) {
      directCount += 1;
      continue;
    }

    let currMap = rootMap;
    let currExisting = rootExistingChildren;
    const prefixSegments: string[] = [];

    for (let i = 0; i < subPath.length; i += 1) {
      const segName = subPath[i];
      prefixSegments.push(segName);
      const matchedExisting = currExisting.find((child) => child.name === segName) ?? null;

      let entry = currMap.get(segName);
      if (!entry) {
        entry = {
          key: prefixSegments.join("/"),
          name: segName,
          isExisting: Boolean(matchedExisting),
          directCount: 0,
          totalCount: 0,
          childrenMap: new Map(),
        };
        currMap.set(segName, entry);
      }

      entry.totalCount += 1;
      if (i === subPath.length - 1) {
        entry.directCount += 1;
      }

      currMap = entry.childrenMap;
      currExisting = matchedExisting?.children ?? [];
    }
  }

  let existingCount = 0;
  let newCount = 0;

  const toArray = (map: Map<string, TInternalChildMapEntry>): TImportPreviewChildNode[] => {
    const list: TImportPreviewChildNode[] = [];
    for (const item of map.values()) {
      if (item.isExisting) existingCount += 1;
      else newCount += 1;
      list.push({
        key: item.key,
        name: item.name,
        isExisting: item.isExisting,
        directCount: item.directCount,
        totalCount: item.totalCount,
        children: toArray(item.childrenMap),
      });
    }
    return list;
  };

  return {
    targetLabel,
    isUnassigned: false,
    directCount,
    totalCount: pickedSubPaths.length,
    existingCount,
    newCount,
    children: toArray(rootMap),
  };
};

/** 将右栏选择态折算成提交给后端接口的 { canSubmitTarget, moduleId, includeSubmodules } */
export const resolveImportTargetSubmission = (selectedTarget: string | null, includeSubmodules: boolean) => {
  if (!selectedTarget) {
    return {
      canSubmitTarget: false,
      moduleId: null as string | null,
      includeSubmodules: false,
    };
  }
  if (selectedTarget === IMPORT_TARGET_UNASSIGNED) {
    return {
      canSubmitTarget: true,
      moduleId: null as string | null,
      includeSubmodules: false,
    };
  }
  return {
    canSubmitTarget: true,
    moduleId: selectedTarget,
    includeSubmodules,
  };
};
