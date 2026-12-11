/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { UserRound, X } from "lucide-react";
import { PERMISSION_KEYS } from "@plane/constants";
import { CustomMenu } from "@plane/ui";
import { CustomerRequirementPickerModal } from "@/components/customer-requirements/customer-requirement-picker-modal";
import type { TLinkSelectionItem } from "@/components/customer-requirements/link-selection-group";
import { useUserPermissions } from "@/hooks/store/user";

type Props = {
  workspaceSlug: string;
  projectId: string;
  value: string[];
  onChange: (customerRequirementIds: string[]) => void;
  tabIndex?: number;
};

/** 与属性区其它自绘按钮（添加父项）同一外形 */
const BUTTON_CLASS =
  "flex h-full cursor-pointer items-center gap-1 rounded-sm border-[0.5px] border-strong px-2 py-0.5 text-caption-sm-regular hover:bg-layer-1";

/**
 * 新建工作项属性区的「客户需求」：先选好，工作项建成后再挂上（base.tsx 里和迭代 / 模块 / 发布一起做，失败并进同一条提示）。
 * 没选时是一个普通的属性按钮，点开就是「关联客户需求」表格弹窗；选了显示第一条的编号 + 标题 +N，
 * 点开是一个小菜单：逐条移除、继续选择。挂关联要客户需求的编辑权限，没有就不出这个按钮。
 */
export const CustomerRequirementProperty = observer(function CustomerRequirementProperty(props: Props) {
  const { workspaceSlug, projectId, value, onChange, tabIndex } = props;
  const { allowProjectPermissionKeys } = useUserPermissions();
  /** 选择弹窗回来的编号和标题：表单里只存 id */
  const [labels, setLabels] = useState<Record<string, TLinkSelectionItem>>({});
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  if (!allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_EDIT], workspaceSlug, projectId))
    return null;

  const selected = value.map((id) => labels[id] ?? { id, code: "", title: "" });
  const [first] = selected;
  const content = (
    <>
      <UserRound className="h-3 w-3 flex-shrink-0" />
      {first ? (
        <>
          {first.code && <span className="font-mono text-tertiary">{first.code}</span>}
          <span className="max-w-40 truncate">{first.title}</span>
          {selected.length > 1 && <span className="text-tertiary">+{selected.length - 1}</span>}
        </>
      ) : (
        <span className="whitespace-nowrap">客户需求</span>
      )}
    </>
  );

  return (
    <div className="h-7">
      {selected.length === 0 ? (
        <button type="button" className={BUTTON_CLASS} tabIndex={tabIndex} onClick={() => setIsPickerOpen(true)}>
          {content}
        </button>
      ) : (
        <CustomMenu
          customButton={
            <button type="button" className={BUTTON_CLASS} title={selected.map((item) => item.title).join("\n")}>
              {content}
            </button>
          }
          placement="bottom-start"
          className="h-full"
          customButtonClassName="h-full"
          tabIndex={tabIndex}
          maxHeight="md"
        >
          {selected.map((item) => (
            <CustomMenu.MenuItem
              key={item.id}
              className="!p-1"
              onClick={() => onChange(value.filter((id) => id !== item.id))}
            >
              <span className="flex min-w-0 items-center gap-2">
                <X className="size-3 shrink-0 text-tertiary" aria-label="移除" />
                {item.code && <span className="font-mono shrink-0 text-11 text-tertiary">{item.code}</span>}
                <span className="max-w-56 truncate">{item.title}</span>
              </span>
            </CustomMenu.MenuItem>
          ))}
          <CustomMenu.MenuItem className="!p-1 text-accent-primary" onClick={() => setIsPickerOpen(true)}>
            继续选择
          </CustomMenu.MenuItem>
        </CustomMenu>
      )}

      <CustomerRequirementPickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={isPickerOpen}
        targetKind="issue"
        excludeIds={value}
        onClose={() => setIsPickerOpen(false)}
        onSubmit={async (ids, rows) => {
          setLabels((current) => ({
            ...current,
            ...Object.fromEntries(rows.map((row) => [row.id, { id: row.id, code: row.code, title: row.title }])),
          }));
          onChange([...value, ...ids.filter((id) => !value.includes(id))]);
        }}
      />
    </div>
  );
});
