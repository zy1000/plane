import { createContext, useContext, useMemo, useState } from "react";
import type { TRequirementLibrary } from "@plane/types";
import { useRequirementLibraries } from "@/hooks/store/use-requirement-libraries";
import {
  useRequirementLibraryModules,
  type TRequirementLibraryModulesStore,
} from "@/hooks/store/use-requirement-library-modules";

type TRequirementLibrariesContext = ReturnType<typeof useRequirementLibraries> & {
  workspaceSlug: string;
  isCreateModalOpen: boolean;
  setIsCreateModalOpen: (value: boolean) => void;
  /** 编辑弹窗的目标库；null = 关着。与创建弹窗共用同一张表单 */
  libraryToEdit: TRequirementLibrary | null;
  setLibraryToEdit: (value: TRequirementLibrary | null) => void;
  /** 给标准库分组的模块树（列表页左栏 + 弹窗「所属模块」共用） */
  moduleStore: TRequirementLibraryModulesStore;
  /** 列表页左栏选中的模块：null = 全部标准库，UNASSIGNED_MODULE_KEY = 未归类；新建弹窗据此带默认模块 */
  selectedModuleId: string | null;
  setSelectedModuleId: (value: string | null) => void;
};

const RequirementLibrariesContext = createContext<TRequirementLibrariesContext | undefined>(undefined);

export function RequirementLibrariesProvider({
  children,
  workspaceSlug,
}: {
  children: React.ReactNode;
  workspaceSlug: string;
}) {
  const libraries = useRequirementLibraries(workspaceSlug);
  const moduleStore = useRequirementLibraryModules(workspaceSlug);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [libraryToEdit, setLibraryToEdit] = useState<TRequirementLibrary | null>(null);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const value = useMemo(
    () => ({
      ...libraries,
      workspaceSlug,
      isCreateModalOpen,
      setIsCreateModalOpen,
      libraryToEdit,
      setLibraryToEdit,
      moduleStore,
      selectedModuleId,
      setSelectedModuleId,
    }),
    [isCreateModalOpen, libraries, libraryToEdit, moduleStore, selectedModuleId, workspaceSlug]
  );

  return <RequirementLibrariesContext.Provider value={value}>{children}</RequirementLibrariesContext.Provider>;
}

export const useRequirementLibrariesContext = () => {
  const context = useContext(RequirementLibrariesContext);
  if (!context) throw new Error("useRequirementLibrariesContext must be used within RequirementLibrariesProvider");
  return context;
};
