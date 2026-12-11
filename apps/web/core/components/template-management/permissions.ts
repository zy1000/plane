import {
  WORKSPACE_CASE_TEMPLATE_IMPORT_EXPORT_PERMISSION_KEY,
  WORKSPACE_CASE_TEMPLATE_MANAGE_PERMISSION_KEY,
  WORKSPACE_CASE_TEMPLATE_READ_PERMISSION_KEYS,
  WORKSPACE_DATA_DICTIONARY_READ_PERMISSION_KEYS,
  WORKSPACE_DEV_MODE_MANAGE_PERMISSION_KEY,
  WORKSPACE_DEV_MODE_READ_PERMISSION_KEYS,
  WORKSPACE_ISSUE_SCHEME_MANAGE_PERMISSION_KEY,
  WORKSPACE_ISSUE_SCHEME_READ_PERMISSION_KEYS,
  WORKSPACE_PRODUCT_TEMPLATE_MANAGE_PERMISSION_KEY,
  WORKSPACE_PRODUCT_TEMPLATE_READ_PERMISSION_KEYS,
  WORKSPACE_REQUIREMENT_LIBRARY_IMPORT_EXPORT_PERMISSION_KEY,
  WORKSPACE_REQUIREMENT_LIBRARY_MANAGE_PERMISSION_KEY,
  WORKSPACE_REQUIREMENT_LIBRARY_READ_PERMISSION_KEYS,
  WORKSPACE_REQUIREMENT_TYPE_READ_PERMISSION_KEYS,
  PERMISSION_KEYS,
  WORKSPACE_REVIEW_TEMPLATE_MANAGE_PERMISSION_KEY,
  WORKSPACE_REVIEW_TEMPLATE_READ_PERMISSION_KEYS,
  WORKSPACE_STAGE_TYPE_READ_PERMISSION_KEYS,
} from "@plane/constants";
import { useUserPermissions } from "@/hooks/store/user";

export type TTemplatePermissions = {
  canViewProductTemplates: boolean;
  canManageProductTemplates: boolean;
  canViewLibraries: boolean;
  canManageLibraries: boolean;
  canImportExportLibraries: boolean;
  canViewCaseTemplates: boolean;
  canManageCaseTemplates: boolean;
  canImportExportCaseTemplates: boolean;
  canViewReviewTemplates: boolean;
  canManageReviewTemplates: boolean;
  canViewDevModes: boolean;
  canManageDevModes: boolean;
  /** 工作项方案（类型库 / 通用字段库 / 工作流）：看 view / manage，写只认 manage */
  canViewIssueSchemes: boolean;
  canManageIssueSchemes: boolean;
  /** 需求类型与需求通用字段库：菜单入口看 view / manage，页面内容工作区成员可读（后端同口径） */
  canViewRequirementTypes: boolean;
  /** 需求类型与需求通用字段库的增删改，与后端同一把 key */
  canManageRequirementTypes: boolean;
  /** 数据字典：看 view / manage，增删改只认 manage（与后端一致） */
  canViewDataDictionaries: boolean;
  canManageDataDictionaries: boolean;
  /** 阶段类型：看 view / manage，增删改只认 manage（与后端一致） */
  canViewStageTypes: boolean;
  canManageStageTypes: boolean;
  /** 模板中心整体是否可见：任一页签能看 */
  canAccessTemplates: boolean;
};

/**
 * 模板中心（需求标准库 / 用例模板库 / 评审模板库）的工作区级权限。
 *
 * 后端口径见 plane/app/permissions/keys.py 的 WORKSPACE_REQUIREMENT_LIBRARY_* /
 * WORKSPACE_CASE_TEMPLATE_* / WORKSPACE_REVIEW_TEMPLATE_*：读接受 view 或 manage，
 * 写只认 manage，Excel 另有 import_export（**导入**还要 manage，因为导入本身就是写）。
 * 评审模板库与研发模式都没有导入导出，各只有 view / manage 两个 key。
 *
 * 不做 useMemo：allowWorkspacePermissionKeys 读的是 observable，缓存住会让
 * observer 组件在权限变化时收不到通知。
 */
export const useTemplatePermissions = (workspaceSlug: string | undefined): TTemplatePermissions => {
  const { allowWorkspacePermissionKeys } = useUserPermissions();
  const slug = workspaceSlug ?? "";

  const canViewProductTemplates = allowWorkspacePermissionKeys(WORKSPACE_PRODUCT_TEMPLATE_READ_PERMISSION_KEYS, slug);
  const canViewLibraries = allowWorkspacePermissionKeys(WORKSPACE_REQUIREMENT_LIBRARY_READ_PERMISSION_KEYS, slug);
  const canViewCaseTemplates = allowWorkspacePermissionKeys(WORKSPACE_CASE_TEMPLATE_READ_PERMISSION_KEYS, slug);
  const canViewReviewTemplates = allowWorkspacePermissionKeys(WORKSPACE_REVIEW_TEMPLATE_READ_PERMISSION_KEYS, slug);
  const canViewDevModes = allowWorkspacePermissionKeys(WORKSPACE_DEV_MODE_READ_PERMISSION_KEYS, slug);
  const canViewIssueSchemes = allowWorkspacePermissionKeys(WORKSPACE_ISSUE_SCHEME_READ_PERMISSION_KEYS, slug);
  const canViewRequirementTypes = allowWorkspacePermissionKeys(WORKSPACE_REQUIREMENT_TYPE_READ_PERMISSION_KEYS, slug);
  const canViewDataDictionaries = allowWorkspacePermissionKeys(WORKSPACE_DATA_DICTIONARY_READ_PERMISSION_KEYS, slug);
  const canViewStageTypes = allowWorkspacePermissionKeys(WORKSPACE_STAGE_TYPE_READ_PERMISSION_KEYS, slug);

  return {
    canViewProductTemplates,
    canManageProductTemplates: allowWorkspacePermissionKeys([WORKSPACE_PRODUCT_TEMPLATE_MANAGE_PERMISSION_KEY], slug),
    canViewLibraries,
    canManageLibraries: allowWorkspacePermissionKeys([WORKSPACE_REQUIREMENT_LIBRARY_MANAGE_PERMISSION_KEY], slug),
    canImportExportLibraries: allowWorkspacePermissionKeys(
      [WORKSPACE_REQUIREMENT_LIBRARY_IMPORT_EXPORT_PERMISSION_KEY],
      slug
    ),
    canViewCaseTemplates,
    canManageCaseTemplates: allowWorkspacePermissionKeys([WORKSPACE_CASE_TEMPLATE_MANAGE_PERMISSION_KEY], slug),
    canImportExportCaseTemplates: allowWorkspacePermissionKeys(
      [WORKSPACE_CASE_TEMPLATE_IMPORT_EXPORT_PERMISSION_KEY],
      slug
    ),
    canViewReviewTemplates,
    canManageReviewTemplates: allowWorkspacePermissionKeys([WORKSPACE_REVIEW_TEMPLATE_MANAGE_PERMISSION_KEY], slug),
    canViewDevModes,
    canManageDevModes: allowWorkspacePermissionKeys([WORKSPACE_DEV_MODE_MANAGE_PERMISSION_KEY], slug),
    canViewIssueSchemes,
    canManageIssueSchemes: allowWorkspacePermissionKeys([WORKSPACE_ISSUE_SCHEME_MANAGE_PERMISSION_KEY], slug),
    canViewRequirementTypes,
    canManageRequirementTypes: allowWorkspacePermissionKeys(
      [PERMISSION_KEYS.WORKSPACE_REQUIREMENT_TYPE_MANAGE],
      slug
    ),
    canViewDataDictionaries,
    canManageDataDictionaries: allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_DATA_DICTIONARY_MANAGE], slug),
    canViewStageTypes,
    canManageStageTypes: allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_STAGE_TYPE_MANAGE], slug),
    canAccessTemplates:
      canViewProductTemplates ||
      canViewLibraries ||
      canViewCaseTemplates ||
      canViewReviewTemplates ||
      canViewDevModes ||
      canViewIssueSchemes ||
      canViewRequirementTypes ||
      canViewDataDictionaries ||
      canViewStageTypes,
  };
};
