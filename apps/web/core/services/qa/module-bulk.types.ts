/** 模块批量新建接口（各模块树 .../bulk/）的请求 items：缩进树 */
export type TBulkModuleItem = { name: string; children: TBulkModuleItem[] };

/** 模块批量新建接口的返回：同级已有同名记 exists、本次输入同级重复记 duplicate */
export type TBulkModuleResult = {
  created: number;
  ids: string[];
  skipped: { name: string; reason: "exists" | "duplicate" }[];
};

/** 模块批量删除接口（.../bulk-delete/）的返回：含级联删除的子模块总数与全部被删 ID */
export type TBulkDeleteModuleResult = {
  deleted: number;
  ids: string[];
};
