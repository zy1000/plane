/**
 * 新建弹窗里切换类型、而描述已经写过内容时的确认：要不要换成新类型的描述模板。
 * 判定逻辑在 use-issue-description-template，这里只管弹窗。
 */
import { useRef } from "react";
import { AlertModalCore } from "@plane/ui";

type TProps = {
  /** 待确认的新类型名；为空表示不弹 */
  typeName: string | undefined;
  onKeep: () => void;
  onReplace: () => void;
};

export function DescriptionTemplateConfirm({ typeName, onKeep, onReplace }: TProps) {
  // 关闭动画期间 typeName 已经清空，标题沿用上一次的名字，免得闪成「替换为「」…」
  const lastTypeName = useRef(typeName);
  if (typeName) lastTypeName.current = typeName;

  return (
    // 描述编辑器在 document 上监听 Esc 来关整个新建弹窗；这里的 Esc 只应该收起确认框
    <div
      className="contents"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onKeep();
      }}
    >
      <AlertModalCore
        isOpen={!!typeName}
        variant="primary"
        isSubmitting={false}
        title={`替换为「${lastTypeName.current ?? ""}」的描述模板？`}
        content="当前描述已填写，替换后会被覆盖。"
        primaryButtonText={{ default: "替换", loading: "替换" }}
        secondaryButtonText="保留当前描述"
        handleClose={onKeep}
        handleSubmit={onReplace}
      />
    </div>
  );
}
