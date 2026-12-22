import { PERMISSION_KEYS } from "@plane/constants";
import { useUserPermissions } from "@/hooks/store/user";

/**
 * 客户需求使用独立权限组（project.customer_requirement.*），与后端 views/customer_requirement 同一口径。
 * 给评审结论不看 key，只看是不是这一轮指定的评审人。
 *
 * 不做 useMemo：权限读的是 observable。
 */
export const useCustomerRequirementPermissions = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const { allowProjectPermissionKeys } = useUserPermissions();
  const slug = workspaceSlug ?? "";
  const project = projectId ?? "";
  const can = (...permissionKeys: string[]) => allowProjectPermissionKeys(permissionKeys, slug, project);
  return {
    canView: can(PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_VIEW),
    canCreate: can(PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_CREATE),
    canEdit: can(PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_EDIT),
    canDelete: can(PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_DELETE),
    canExport: can(PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_EXPORT),
    canSubmit: can(
      PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_SUBMIT,
      PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_EDIT
    ),
    canManageModules: can(PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_MODULE_MANAGE),
  };
};

export type TCustomerRequirementPermissions = ReturnType<typeof useCustomerRequirementPermissions>;
