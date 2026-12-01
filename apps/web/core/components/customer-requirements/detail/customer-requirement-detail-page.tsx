import { useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PageHead } from "@/components/core/page-title";
import {
  buildCustomerRequirementModulePathMap,
  useCustomerRequirementModules,
} from "@/hooks/store/use-customer-requirement-modules";
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type { TCustomerRequirementOptions } from "@/types/customer-requirement";
import { useCustomerRequirementPermissions } from "../permissions";
import { CustomerRequirementDetailRoot } from "./customer-requirement-detail-root";

const service = new CustomerRequirementService();

const EMPTY_OPTIONS: TCustomerRequirementOptions = {
  source: null,
  requirement_type: null,
  priority: null,
  close_reason: null,
};

/**
 * 一条客户需求的独立详情页：抽屉里「在新页面中打开」、通知、我的工作都来这里，内容与抽屉同一套。
 * 没有列表可借，模块树和四本字典自己拉。
 */
export const CustomerRequirementDetailPage = observer(function CustomerRequirementDetailPage({
  workspaceSlug,
  projectId,
  requirementId,
}: {
  workspaceSlug: string;
  projectId: string;
  requirementId: string;
}) {
  const { getProjectById } = useProject();
  const { workspaceUserInfo } = useUserPermissions();
  const { canView } = useCustomerRequirementPermissions(workspaceSlug, projectId);
  const moduleStore = useCustomerRequirementModules(workspaceSlug, projectId);
  const [options, setOptions] = useState<TCustomerRequirementOptions>(EMPTY_OPTIONS);
  const modulePathMap = useMemo(() => buildCustomerRequirementModulePathMap(moduleStore.modules), [moduleStore.modules]);

  useEffect(() => {
    let cancelled = false;
    service
      .options(workspaceSlug, projectId)
      .then((next) => {
        if (!cancelled) setOptions(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [workspaceSlug, projectId]);

  const projectName = getProjectById(projectId)?.name;

  // 权限是异步拉的，没回来之前不要闪 403
  if (workspaceUserInfo && !canView) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  return (
    <>
      <PageHead title={projectName ? `${projectName} - 客户需求` : "客户需求"} />
      <div className="flex h-full flex-col">
        <CustomerRequirementDetailRoot
          variant="page"
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          requirementId={requirementId}
          modules={moduleStore.modules}
          modulePathMap={modulePathMap}
          options={options}
          // 换了模块：自己这棵树的计数没人看，但路径要跟上
          onUpdated={() => void moduleStore.refresh().catch(() => undefined)}
        />
      </div>
    </>
  );
});
