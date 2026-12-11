/**
 * 研发需求详情的「客户需求」块：这条研发需求被哪些客户需求关联着（客户需求 ↔ 研发需求多对多）。
 *
 * 关联行挂在 (客户需求, 项目) 下：项目侧只看本项目；产品侧按需求进过的项目逐个拉，
 * 进了多个项目时每组前面标项目名。没有任何行时整块不出现，入口在关联区的操作条上。
 * 改关联要那个项目的客户需求编辑权限（project.customer_requirement.edit），按组各自判断。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { UserRound } from "lucide-react";
import { PERMISSION_KEYS } from "@plane/constants";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirement } from "@plane/types";
import { CustomerRequirementLinkRows } from "@/components/customer-requirements/customer-requirement-link-rows";
import { CustomerRequirementPickerModal } from "@/components/customer-requirements/customer-requirement-picker-modal";
import { useOwnerCustomerRequirements } from "@/hooks/store/use-customer-requirement-links";
import { useUserPermissions } from "@/hooks/store/user";
import { RequirementRelationCollapsible } from "./requirement-relation-collapsible";

type TProjectOption = { id: string; name: string };

const ProjectGroup = observer(function ProjectGroup(props: {
  workspaceSlug: string;
  projectId: string;
  requirementId: string;
  /** 产品侧多个项目时给项目名，分组显示 */
  projectName?: string;
  onCount: (projectId: string, count: number) => void;
}) {
  const { workspaceSlug, projectId, requirementId, projectName, onCount } = props;
  const { allowProjectPermissionKeys } = useUserPermissions();
  const { customerRequirements, isLoading, hasError, unlinkCustomerRequirement } = useOwnerCustomerRequirements({
    workspaceSlug,
    projectId,
    owner: "requirement",
    ownerId: requirementId,
  });
  const canManage = allowProjectPermissionKeys(
    [PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_EDIT],
    workspaceSlug,
    projectId
  );

  useEffect(() => {
    if (isLoading) return;
    // 无权查看这个项目（403）按 0 算：看不到就不显示
    onCount(projectId, hasError ? 0 : customerRequirements.length);
  }, [customerRequirements.length, hasError, isLoading, onCount, projectId]);

  if (customerRequirements.length === 0) return null;

  return (
    <div>
      {projectName && (
        <div className="flex h-8 items-center pl-[32px] text-12 font-medium text-tertiary">{projectName}</div>
      )}
      <CustomerRequirementLinkRows
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        items={customerRequirements}
        onUnlink={canManage ? unlinkCustomerRequirement : undefined}
      />
    </div>
  );
});

export const RequirementCustomerRequirementsSection = observer(function RequirementCustomerRequirementsSection(props: {
  workspaceSlug: string;
  requirement: TRequirement;
  /** 项目侧：本项目；产品侧不传，用 projects */
  projectId?: string;
  /** 产品侧：需求进过的项目（id + 名字） */
  projects?: TProjectOption[];
  /** 「关联客户需求」弹窗落在哪个项目；null = 关着 */
  pickerProjectId: string | null;
  onPickerClose: () => void;
}) {
  const { workspaceSlug, requirement, projectId, projects, pickerProjectId, onPickerClose } = props;
  const projectIds = useMemo(
    () => (projectId ? [projectId] : (projects ?? []).map((project) => project.id)),
    [projectId, projects]
  );
  const nameById = useMemo(() => new Map((projects ?? []).map((project) => [project.id, project.name])), [projects]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const handleCount = useCallback((id: string, count: number) => {
    setCounts((prev) => (prev[id] === count ? prev : { ...prev, [id]: count }));
  }, []);
  const total = projectIds.reduce((sum, id) => sum + (counts[id] ?? 0), 0);
  const showProjectNames = !projectId && projectIds.length > 1;

  // 弹窗要知道这个项目里已经关联了哪些（不进候选），与组内列表共用同一个 SWR key
  const { customerRequirements: pickerLinked, linkCustomerRequirements } = useOwnerCustomerRequirements({
    workspaceSlug,
    projectId: pickerProjectId ?? undefined,
    owner: "requirement",
    ownerId: requirement.id,
  });

  const handleSubmit = async (ids: string[]) => {
    await linkCustomerRequirements(ids);
    setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${ids.length} 条客户需求` });
  };

  return (
    <>
      {/* 组件得一直挂着才能拉数；全空时只把外壳藏起来 */}
      <div className={total === 0 ? "hidden" : undefined}>
        <RequirementRelationCollapsible title="客户需求" icon={UserRound} count={total}>
          <div className="pb-1">
            {projectIds.map((id) => (
              <ProjectGroup
                key={id}
                workspaceSlug={workspaceSlug}
                projectId={id}
                requirementId={requirement.id}
                projectName={showProjectNames ? nameById.get(id) : undefined}
                onCount={handleCount}
              />
            ))}
          </div>
        </RequirementRelationCollapsible>
      </div>

      <CustomerRequirementPickerModal
        workspaceSlug={workspaceSlug}
        projectId={pickerProjectId ?? undefined}
        isOpen={pickerProjectId !== null}
        targetKind="requirement"
        targetLabel={[requirement.display_id, requirement.title].filter(Boolean).join(" ")}
        excludeIds={pickerLinked.map((item) => item.id)}
        onClose={onPickerClose}
        onSubmit={handleSubmit}
      />
    </>
  );
});
