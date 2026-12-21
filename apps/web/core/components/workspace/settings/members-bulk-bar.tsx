import { BriefcaseBusiness, Database, Globe, ShieldCheck } from "lucide-react";
import { Button } from "@plane/propel/button";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";

export type TBulkAccessTarget = "job_role" | "workspace" | "data";

type Props = {
  selectedCount: number;
  showNetworkZone: boolean;
  onClearSelection: () => void;
  onOpenAccessModal: (target: TBulkAccessTarget) => void;
  onOpenNetworkZoneModal: () => void;
};

/**
 * 成员表格勾选后的底部居中悬浮批量操作条（与数据字典 / 需求 / 用例保持同一悬浮条样式）。
 * 调用方须放在分页行外层的 relative 容器内。
 */
export function MembersBulkBar(props: Props) {
  const { selectedCount, showNetworkZone, onClearSelection, onOpenAccessModal, onOpenNetworkZoneModal } = props;

  return (
    <BulkOperationsBar
      selectedCount={selectedCount}
      selectedLabel={`已选择 ${selectedCount} 人`}
      onClearSelection={onClearSelection}
    >
      <Button variant="ghost" size="lg" onClick={() => onOpenAccessModal("job_role")}>
        <BriefcaseBusiness className="size-3.5" />
        设置角色
      </Button>
      <Button variant="ghost" size="lg" onClick={() => onOpenAccessModal("workspace")}>
        <ShieldCheck className="size-3.5" />
        工作区权限组
      </Button>
      <Button variant="ghost" size="lg" onClick={() => onOpenAccessModal("data")}>
        <Database className="size-3.5" />
        数据权限
      </Button>
      {showNetworkZone && (
        <>
          <span className="mx-0.5 h-4 border-l border-subtle" aria-hidden />
          <Button variant="ghost" size="lg" onClick={onOpenNetworkZoneModal}>
            <Globe className="size-3.5" />
            设置网络
          </Button>
        </>
      )}
    </BulkOperationsBar>
  );
}
