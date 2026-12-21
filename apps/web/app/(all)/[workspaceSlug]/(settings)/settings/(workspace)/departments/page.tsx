import { Navigate } from "react-router";
import type { Route } from "./+types/page";

/** 旧地址：部门管理已合并进工作区设置「成员」页，保留路由做重定向以兼容书签与历史链接 */
export default function WorkspaceDepartmentsPage({ params }: Route.ComponentProps) {
  return <Navigate to={`/${params.workspaceSlug}/settings/members/`} replace />;
}
