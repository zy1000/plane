import { FileText, MessageCircleQuestion, UserRound } from "lucide-react";
import type { TInPageView, TViewKind } from "@/components/views/in-page";

/**
 * 项目「需求」页里并排的三类视图（研发需求 / 客户需求 / 需求澄清）。
 * 分类落在视图里：页签栏最前面每类一个固定页签，自建视图各属一类
 * （存在视图的 display_properties.kind 里，没有这个键的老视图都是研发需求）。
 */
export type TRequirementKind = "dev" | "customer" | "clarification";

/** 地址里的分类参数：?kind=customer / ?kind=clarification；研发需求不带 */
export const REQUIREMENT_KIND_PARAM = "kind";

export const REQUIREMENT_VIEW_KINDS: TViewKind[] = [
  { key: "dev", label: "研发需求", icon: <FileText strokeWidth={2} /> },
  { key: "customer", label: "客户需求", icon: <UserRound strokeWidth={2} /> },
  { key: "clarification", label: "需求澄清", icon: <MessageCircleQuestion strokeWidth={2} /> },
];

export const getRequirementViewKind = (view: TInPageView): TRequirementKind => {
  const kind = (view.display_properties as { kind?: string } | null | undefined)?.kind;
  if (kind === "customer") return "customer";
  if (kind === "clarification") return "clarification";
  return "dev";
};
