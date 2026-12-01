import { FileText, UserRound } from "lucide-react";
import type { IProjectView } from "@plane/types";
import type { TViewKind } from "@/components/views/in-page";

/**
 * 项目「需求」页里并排的两类需求。分类落在视图里：页签栏最前面每类一个固定页签，
 * 自建视图各属一类（存在视图的 display_properties.kind 里，没有这个键的老视图都是研发需求）。
 */
export type TRequirementKind = "dev" | "customer";

/** 地址里的分类参数：?kind=customer；研发需求不带 */
export const REQUIREMENT_KIND_PARAM = "kind";

export const REQUIREMENT_VIEW_KINDS: TViewKind[] = [
  { key: "dev", label: "研发需求", icon: <FileText strokeWidth={2} /> },
  { key: "customer", label: "客户需求", icon: <UserRound strokeWidth={2} /> },
];

export const getRequirementViewKind = (view: IProjectView): TRequirementKind =>
  (view.display_properties as { kind?: string } | null | undefined)?.kind === "customer" ? "customer" : "dev";
