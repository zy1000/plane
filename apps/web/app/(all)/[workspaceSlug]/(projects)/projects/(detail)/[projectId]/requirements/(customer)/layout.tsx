import { Outlet } from "react-router";

/**
 * 客户需求独立详情工作台自带 50px 专属吸顶操作栏（返回列表、收起左栏、编号、审批/阶段胶囊、提交评审与上下条切换），
 * 与列表页保持一致不再额外叠一层重复的 AppHeader。
 */
export default function CustomerRequirementDetailLayout() {
  return <Outlet />;
}
