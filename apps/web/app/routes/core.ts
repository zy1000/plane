/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { index, layout, route } from "@react-router/dev/routes";
import type { RouteConfig, RouteConfigEntry } from "@react-router/dev/routes";

export const coreRoutes: RouteConfigEntry[] = [
  // ========================================================================
  // USER MANAGEMENT ROUTES
  // ========================================================================

  // Home - Sign In
  layout("./(home)/layout.tsx", [index("./(home)/page.tsx")]),

  // Sign Up
  layout("./(all)/sign-up/layout.tsx", [route("sign-up", "./(all)/sign-up/page.tsx")]),

  // Account Routes - Password Management
  layout("./(all)/accounts/forgot-password/layout.tsx", [
    route("accounts/forgot-password", "./(all)/accounts/forgot-password/page.tsx"),
  ]),
  layout("./(all)/accounts/reset-password/layout.tsx", [
    route("accounts/reset-password", "./(all)/accounts/reset-password/page.tsx"),
  ]),
  layout("./(all)/accounts/set-password/layout.tsx", [
    route("accounts/set-password", "./(all)/accounts/set-password/page.tsx"),
  ]),

  // Create Workspace
  layout("./(all)/create-workspace/layout.tsx", [route("create-workspace", "./(all)/create-workspace/page.tsx")]),

  // Onboarding
  layout("./(all)/onboarding/layout.tsx", [route("onboarding", "./(all)/onboarding/page.tsx")]),

  // Invitations
  layout("./(all)/invitations/layout.tsx", [route("invitations", "./(all)/invitations/page.tsx")]),

  // Workspace Invitations
  layout("./(all)/workspace-invitations/layout.tsx", [
    route("workspace-invitations", "./(all)/workspace-invitations/page.tsx"),
  ]),

  // ========================================================================
  // ALL APP ROUTES
  // ========================================================================
  layout("./(all)/layout.tsx", [
    // ======================================================================
    // WORKSPACE-SCOPED ROUTES
    // ======================================================================
    layout("./(all)/[workspaceSlug]/layout.tsx", [
      // ====================================================================
      // PROJECTS APP SECTION - WORKSPACE LEVEL ROUTES
      // ====================================================================
      layout("./(all)/[workspaceSlug]/(projects)/layout.tsx", [
        // --------------------------------------------------------------------
        // WORKSPACE LEVEL ROUTES
        // --------------------------------------------------------------------

        // Workspace Home
        route(":workspaceSlug", "./(all)/[workspaceSlug]/(projects)/page.tsx"),

        // Active Cycles
        layout("./(all)/[workspaceSlug]/(projects)/active-cycles/layout.tsx", [
          route(":workspaceSlug/active-cycles", "./(all)/[workspaceSlug]/(projects)/active-cycles/page.tsx"),
        ]),

        // Analytics
        layout("./(all)/[workspaceSlug]/(projects)/analytics/[tabId]/layout.tsx", [
          route(":workspaceSlug/analytics/:tabId", "./(all)/[workspaceSlug]/(projects)/analytics/[tabId]/page.tsx"),
        ]),

        // Browse
        layout("./(all)/[workspaceSlug]/(projects)/browse/[workItem]/layout.tsx", [
          route(":workspaceSlug/browse/:workItem", "./(all)/[workspaceSlug]/(projects)/browse/[workItem]/page.tsx"),
        ]),

        // Drafts
        layout("./(all)/[workspaceSlug]/(projects)/drafts/layout.tsx", [
          route(":workspaceSlug/drafts", "./(all)/[workspaceSlug]/(projects)/drafts/page.tsx"),
        ]),
        layout("./(all)/[workspaceSlug]/(projects)/releasenote/layout.tsx", [
          route(":workspaceSlug/releasenote", "./(all)/[workspaceSlug]/(projects)/releasenote/page.tsx"),
        ]),

        // Notifications
        layout("./(all)/[workspaceSlug]/(projects)/notifications/layout.tsx", [
          route(":workspaceSlug/notifications", "./(all)/[workspaceSlug]/(projects)/notifications/page.tsx"),
        ]),

        // Profile
        layout("./(all)/[workspaceSlug]/(projects)/profile/[userId]/layout.tsx", [
          route(":workspaceSlug/profile/:userId", "./(all)/[workspaceSlug]/(projects)/profile/[userId]/page.tsx"),
          route(
            ":workspaceSlug/profile/:userId/:profileViewId",
            "./(all)/[workspaceSlug]/(projects)/profile/[userId]/[profileViewId]/page.tsx"
          ),
          route(
            ":workspaceSlug/profile/:userId/pending",
            "./(all)/[workspaceSlug]/(projects)/profile/[userId]/pending/page.tsx"
          ),
          route(
            ":workspaceSlug/profile/:userId/processed",
            "./(all)/[workspaceSlug]/(projects)/profile/[userId]/processed/page.tsx"
          ),
          route(
            ":workspaceSlug/profile/:userId/initiated",
            "./(all)/[workspaceSlug]/(projects)/profile/[userId]/initiated/page.tsx"
          ),
        ]),

        // Stickies
        layout("./(all)/[workspaceSlug]/(projects)/stickies/layout.tsx", [
          route(":workspaceSlug/stickies", "./(all)/[workspaceSlug]/(projects)/stickies/page.tsx"),
        ]),

        // Products
        layout("./(all)/[workspaceSlug]/(projects)/products/layout.tsx", [
          route(":workspaceSlug/products", "./(all)/[workspaceSlug]/(projects)/products/page.tsx"),
          layout("./(all)/[workspaceSlug]/(projects)/products/[productId]/layout.tsx", [
            route(
              ":workspaceSlug/products/:productId",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/dashboard",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/dashboard/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/overview",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/overview/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/requirements",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/requirements/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/requirements/clarifications/:clarificationId",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/requirements/clarifications/[clarificationId]/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/requirements/:requirementId",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/requirements/[requirementId]/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/work-items",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/work-items/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/projects",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/projects/page.tsx"
            ),
            // 产品集（is_set 的产品）独有：集内产品
            route(
              ":workspaceSlug/products/:productId/set-products",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/set-products/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/stage-reviews",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/stage-reviews/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/cycles",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/cycles/page.tsx"
            ),
            route(
              ":workspaceSlug/products/:productId/releases",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/releases/page.tsx"
            ),
            // 测试：用例库 / 用例 / 用例评审（2026-11 从项目挪来）
            layout("./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/layout.tsx", [
              route(
                ":workspaceSlug/products/:productId/testhub",
                "./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/page.tsx"
              ),
              route(
                ":workspaceSlug/products/:productId/testhub/cases",
                "./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/cases/page.tsx"
              ),
              route(
                ":workspaceSlug/products/:productId/testhub/cases/mind",
                "./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/cases/mind/page.tsx"
              ),
              route(
                ":workspaceSlug/products/:productId/testhub/cases/compare",
                "./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/cases/compare/page.tsx"
              ),
              route(
                ":workspaceSlug/products/:productId/testhub/cases/:caseId",
                "./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/cases/[caseId]/page.tsx"
              ),
              route(
                ":workspaceSlug/products/:productId/testhub/reviews",
                "./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/reviews/page.tsx"
              ),
              route(
                ":workspaceSlug/products/:productId/testhub/caseManagementReviewDetail",
                "./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/caseManagementReviewDetail/page.tsx"
              ),
              route(
                ":workspaceSlug/products/:productId/testhub/case-review",
                "./(all)/[workspaceSlug]/(projects)/products/[productId]/testhub/case-review/page.tsx"
              ),
            ]),
            route(
              ":workspaceSlug/products/:productId/settings",
              "./(all)/[workspaceSlug]/(projects)/products/[productId]/settings/page.tsx"
            ),
          ]),
        ]),

        // Template Management
        layout("./(all)/[workspaceSlug]/(projects)/templates/layout.tsx", [
          route(":workspaceSlug/templates", "./(all)/[workspaceSlug]/(projects)/templates/page.tsx"),
          layout("./(all)/[workspaceSlug]/(projects)/templates/libraries/layout.tsx", [
            route(
              ":workspaceSlug/templates/libraries",
              "./(all)/[workspaceSlug]/(projects)/templates/libraries/page.tsx"
            ),
            route(
              ":workspaceSlug/templates/libraries/:libraryId",
              "./(all)/[workspaceSlug]/(projects)/templates/libraries/[libraryId]/page.tsx"
            ),
            route(
              ":workspaceSlug/templates/libraries/:libraryId/requirements/:requirementId",
              "./(all)/[workspaceSlug]/(projects)/templates/libraries/[libraryId]/requirements/[requirementId]/page.tsx"
            ),
          ]),
          route(
            ":workspaceSlug/templates/product",
            "./(all)/[workspaceSlug]/(projects)/templates/product/page.tsx"
          ),
          route(":workspaceSlug/templates/reviews", "./(all)/[workspaceSlug]/(projects)/templates/reviews/page.tsx"),
          // 工作项类型库：所有研发模式共用的类型 / 状态 / 工作流 / 字段，流转配置是它的子页
          route(
            ":workspaceSlug/templates/issue-types",
            "./(all)/[workspaceSlug]/(projects)/templates/issue-types/page.tsx"
          ),
          route(
            ":workspaceSlug/templates/issue-types/workflows/:workflowId",
            "./(all)/[workspaceSlug]/(projects)/templates/issue-types/workflows/[workflowId]/page.tsx"
          ),
          // 工作项通用字段库
          route(
            ":workspaceSlug/templates/issue-fields",
            "./(all)/[workspaceSlug]/(projects)/templates/issue-fields/page.tsx"
          ),
          // 需求类型（列表 + 某个类型的字段配置页）与需求通用字段库
          route(
            ":workspaceSlug/templates/requirement-types",
            "./(all)/[workspaceSlug]/(projects)/templates/requirement-types/page.tsx"
          ),
          route(
            ":workspaceSlug/templates/requirement-types/:requirementTypeId",
            "./(all)/[workspaceSlug]/(projects)/templates/requirement-types/[requirementTypeId]/page.tsx"
          ),
          route(
            ":workspaceSlug/templates/requirement-fields",
            "./(all)/[workspaceSlug]/(projects)/templates/requirement-fields/page.tsx"
          ),
          // 阶段类型、数据字典：从工作区设置挪进来，旧的 /settings/** 地址在下方 redirects 里兜底
          route(
            ":workspaceSlug/templates/stage-types",
            "./(all)/[workspaceSlug]/(projects)/templates/stage-types/page.tsx"
          ),
          route(
            ":workspaceSlug/templates/data-dictionaries",
            "./(all)/[workspaceSlug]/(projects)/templates/data-dictionaries/page.tsx"
          ),
          route(
            ":workspaceSlug/templates/dev-modes",
            "./(all)/[workspaceSlug]/(projects)/templates/dev-modes/page.tsx"
          ),
          // 详情的头部与子页签在 layout 里，子页（阶段 / 组件开关 / 工作项配置）进 Outlet
          layout("./(all)/[workspaceSlug]/(projects)/templates/dev-modes/[devModeId]/layout.tsx", [
            route(
              ":workspaceSlug/templates/dev-modes/:devModeId",
              "./(all)/[workspaceSlug]/(projects)/templates/dev-modes/[devModeId]/page.tsx"
            ),
            route(
              ":workspaceSlug/templates/dev-modes/:devModeId/features",
              "./(all)/[workspaceSlug]/(projects)/templates/dev-modes/[devModeId]/features/page.tsx"
            ),
            // 工作项：本模式关联的类型库类型（类型本身在 templates/issue-types 维护）
            route(
              ":workspaceSlug/templates/dev-modes/:devModeId/issue-scheme",
              "./(all)/[workspaceSlug]/(projects)/templates/dev-modes/[devModeId]/issue-scheme/page.tsx"
            ),
            // 研发模式视图：跟随本模式的项目共用的页内视图
            route(
              ":workspaceSlug/templates/dev-modes/:devModeId/views",
              "./(all)/[workspaceSlug]/(projects)/templates/dev-modes/[devModeId]/views/page.tsx"
            ),
            // 客户需求模块：按研发模式预定义创建项目时自动生成的客户需求模块树
            route(
              ":workspaceSlug/templates/dev-modes/:devModeId/customer-modules",
              "./(all)/[workspaceSlug]/(projects)/templates/dev-modes/[devModeId]/customer-modules/page.tsx"
            ),
          ]),
          route(
            ":workspaceSlug/templates/test-cases",
            "./(all)/[workspaceSlug]/(projects)/templates/test-cases/page.tsx"
          ),
          route(
            ":workspaceSlug/templates/test-cases/:repositoryId",
            "./(all)/[workspaceSlug]/(projects)/templates/test-cases/[repositoryId]/page.tsx"
          ),
          route(
            ":workspaceSlug/templates/test-cases/case/:caseId",
            "./(all)/[workspaceSlug]/(projects)/templates/test-cases/case/[caseId]/page.tsx"
          ),
        ]),

        // Workspace Views
        layout("./(all)/[workspaceSlug]/(projects)/workspace-views/layout.tsx", [
          route(":workspaceSlug/workspace-views", "./(all)/[workspaceSlug]/(projects)/workspace-views/page.tsx"),
          route(
            ":workspaceSlug/workspace-views/:globalViewId",
            "./(all)/[workspaceSlug]/(projects)/workspace-views/[globalViewId]/page.tsx"
          ),
        ]),

        // Workspace Timesheets
        layout("./(all)/[workspaceSlug]/(projects)/timesheets/layout.tsx", [
          route(":workspaceSlug/timesheets", "./(all)/[workspaceSlug]/(projects)/timesheets/page.tsx"),
          route(":workspaceSlug/timesheets/overview", "./(all)/[workspaceSlug]/(projects)/timesheets/overview/page.tsx"),
          route(":workspaceSlug/timesheets/report", "./(all)/[workspaceSlug]/(projects)/timesheets/report/page.tsx"),
        ]),

        // Archived Projects
        layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/archives/layout.tsx", [
          route(
            ":workspaceSlug/projects/archives",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/archives/page.tsx"
          ),
        ]),

        // --------------------------------------------------------------------
        // PROJECT LEVEL ROUTES
        // --------------------------------------------------------------------

        // Project List
        layout("./(all)/[workspaceSlug]/(projects)/projects/(list)/layout.tsx", [
          route(":workspaceSlug/projects", "./(all)/[workspaceSlug]/(projects)/projects/(list)/page.tsx"),
        ]),

        // Reviews - Stage Review / Tailoring Direct Detail
        // 保留原项目 URL，但脱离 [projectId]/layout.tsx，允许非项目成员的审核人 / 签批人按对象级直达审签
        layout(
          "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/stage-reviews/(detail)/layout.tsx",
          [
            route(
              ":workspaceSlug/projects/:projectId/reviews/stage-reviews/:reviewId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/stage-reviews/(detail)/[reviewId]/page.tsx"
            ),
          ]
        ),
        layout(
          "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/tailorings/(detail)/layout.tsx",
          [
            route(
              ":workspaceSlug/projects/:projectId/reviews/tailorings/:tailoringId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/tailorings/(detail)/[tailoringId]/page.tsx"
            ),
          ]
        ),

        // Project Detail
        layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/layout.tsx", [
          route(
            ":workspaceSlug/projects/:projectId/overview",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/overview/(list)/page.tsx"
          ),
          // Project Issues List
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/issues/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/issues",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/issues/(list)/page.tsx"
            ),
          ]),
          // Product Requirements — 关联进本项目的产品需求（RequirementProject）。
          // 刻意接管 /requirements 这个 URL，不加重定向：老书签打开的就是新页面。
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/requirements/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/requirements",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/requirements/(list)/page.tsx"
            ),
          ]),
          // Project Products — 本项目关联的产品（ProductProject），需求候选池的入口。
          // 页头由页面组件自己渲染（同产品侧「关联项目」页），不套 layout。
          route(
            ":workspaceSlug/projects/:projectId/products",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/products/page.tsx"
          ),
          // Defects List (bug / defect)
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/defects/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/defects",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/defects/(list)/page.tsx"
            ),
          ]),
          // Issue Detail
          route(
            ":workspaceSlug/projects/:projectId/issues/:issueId",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/issues/(detail)/[issueId]/page.tsx"
          ),

          // Cycle Detail
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/cycles/(detail)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/cycles/:cycleId/overview",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/cycles/(overview)/[cycleId]/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/cycles/:cycleId/attachments",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/cycles/(attachments)/[cycleId]/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/cycles/:cycleId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/cycles/(detail)/[cycleId]/page.tsx"
            ),
          ]),

          // Cycles List
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/cycles/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/cycles",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/cycles/(list)/page.tsx"
            ),
          ]),

          // Module Detail
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/modules/(detail)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/modules/:moduleId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/modules/(detail)/[moduleId]/page.tsx"
            ),
          ]),

          // Modules List
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/modules/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/modules",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/modules/(list)/page.tsx"
            ),
          ]),

          // Release Detail
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/releases/(detail)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/releases/:releaseId/overview",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/releases/(overview)/[releaseId]/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/releases/:releaseId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/releases/(detail)/[releaseId]/page.tsx"
            ),
          ]),

          // Releases List
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/releases/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/releases",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/releases/(list)/page.tsx"
            ),
          ]),

          // View Detail
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/views/(detail)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/views/:viewId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/views/(detail)/[viewId]/page.tsx"
            ),
          ]),

          // Views List
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/views/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/views",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/views/(list)/page.tsx"
            ),
          ]),

          // Project Documents Workbench (list + detail unified layout)
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/pages/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/pages",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/pages/(list)/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/pages/:pageId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/pages/(detail)/[pageId]/page.tsx"
            ),
          ]),
          // Reviews —— 阶段评审与裁剪合并成一个「评审」标签，两者是它的子页
          // 裸路径 /reviews 转到默认子页（见该 page 的权限判断）
          route(
            ":workspaceSlug/projects/:projectId/reviews",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/page.tsx"
          ),

          // Reviews - Stage Reviews List
          layout(
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/stage-reviews/(list)/layout.tsx",
            [
              route(
                ":workspaceSlug/projects/:projectId/reviews/stage-reviews",
                "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/stage-reviews/(list)/page.tsx"
              ),
            ]
          ),

          // Reviews - Tailorings List
          layout(
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/tailorings/(list)/layout.tsx",
            [
              route(
                ":workspaceSlug/projects/:projectId/reviews/tailorings",
                "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/reviews/tailorings/(list)/page.tsx"
              ),
            ]
          ),

          // Customer Requirements（客户需求）：列表在项目「需求」页的客户需求视图里，这里只有独立详情页。
          // 地址挂在 /requirements/ 下面，项目导航的「需求」才会跟着高亮
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/requirements/(customer)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/requirements/customer/:requirementId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/requirements/(customer)/[requirementId]/page.tsx"
            ),
          ]),
          // Requirement Clarifications（需求澄清）：独立详情页，挂在 /requirements/ 下保持项目导航「需求」高亮
          layout(
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/requirements/(clarifications)/layout.tsx",
            [
              route(
                ":workspaceSlug/projects/:projectId/requirements/clarifications/:clarificationId",
                "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/requirements/(clarifications)/[clarificationId]/page.tsx"
              ),
            ]
          ),
          // Risks（项目风险）：列表 + 独立详情页（抽屉与详情页共用一个组件）
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/risks/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/risks",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/risks/(list)/page.tsx"
            ),
          ]),
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/risks/(detail)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/risks/:riskId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/risks/(detail)/[riskId]/page.tsx"
            ),
          ]),

          // Project stages（PMS-101，原 milestones）
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/stages/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/stages",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/stages/(list)/page.tsx"
            ),
          ]),

          // Project stage detail：挂在该阶段（含子阶段）上的工作项
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/stages/(detail)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/stages/:stageId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/stages/(detail)/[stageId]/page.tsx"
            ),
          ]),

          // Project plan（规划）：阶段 › 迭代 › 工作项时间轴
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/plan/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/plan",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/plan/page.tsx"
            ),
          ]),

          route(
            ":workspaceSlug/projects/:projectId/filestore",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/filestore/page.tsx"
          ),
          route(
            ":workspaceSlug/projects/:projectId/filestore/onlyoffice/:assetId",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/filestore/onlyoffice/[assetId]/page.tsx"
          ),
          route(
            ":workspaceSlug/projects/:projectId/filestore/xmind/:assetId",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/filestore/xmind/[assetId]/page.tsx"
          ),
          route(
            ":workspaceSlug/projects/:projectId/filestore/preview/:assetId",
            "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/filestore/preview/[assetId]/page.tsx"
          ),

          // Intake list
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/intake/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/intake",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/intake/page.tsx"
            ),
          ]),
          // Test Management
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/testhub",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/page.tsx"
            ),
            // 关联产品的用例 / 评审：入口页挑默认产品，产品 id 进路径后与产品入口共用页面
            route(
              ":workspaceSlug/projects/:projectId/testhub/cases",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/cases/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/reviews",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/reviews/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/products/:productId/cases",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/products/[productId]/cases/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/products/:productId/cases/mind",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/products/[productId]/cases/mind/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/products/:productId/cases/compare",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/products/[productId]/cases/compare/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/products/:productId/cases/:caseId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/products/[productId]/cases/[caseId]/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/products/:productId/reviews",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/products/[productId]/reviews/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/products/:productId/caseManagementReviewDetail",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/products/[productId]/caseManagementReviewDetail/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/products/:productId/case-review",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/products/[productId]/case-review/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/plans",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/plans/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/plan-cases",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/plan-cases/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/test-execution",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/test-execution/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/reports",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/reports/page.tsx"
            ),
            route(
              ":workspaceSlug/projects/:projectId/testhub/report-detail",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/testhub/report-detail/page.tsx"
            ),
          ]),

          // Project Archives - Issues, Cycles, Modules
          // Project Archives - Issues - List
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/issues/(list)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/archives/issues",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/issues/(list)/page.tsx"
            ),
          ]),

          // Project Archives - Issues - Detail
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/issues/(detail)/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/archives/issues/:archivedIssueId",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/issues/(detail)/[archivedIssueId]/page.tsx"
            ),
          ]),

          // Project Archives - Cycles
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/cycles/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/archives/cycles",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/cycles/page.tsx"
            ),
          ]),

          // Project Archives - Modules
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/modules/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/archives/modules",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/modules/page.tsx"
            ),
          ]),

          // Project Archives - Releases
          layout("./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/releases/layout.tsx", [
            route(
              ":workspaceSlug/projects/:projectId/archives/releases",
              "./(all)/[workspaceSlug]/(projects)/projects/(detail)/[projectId]/archives/releases/page.tsx"
            ),
          ]),
        ]),
      ]),

      // ====================================================================
      // SETTINGS SECTION
      // ====================================================================
      layout("./(all)/[workspaceSlug]/(settings)/layout.tsx", [
        // --------------------------------------------------------------------
        // WORKSPACE SETTINGS
        // --------------------------------------------------------------------

        layout("./(all)/[workspaceSlug]/(settings)/settings/(workspace)/layout.tsx", [
          route(":workspaceSlug/settings", "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/page.tsx"),
          route(
            ":workspaceSlug/settings/my-access",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/my-access/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/members",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/members/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/groups",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/groups/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/permission",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/permission-groups/page.tsx"
          ),
          // 权限组详情（工作区权限组 / 项目权限组模板）
          route(
            ":workspaceSlug/settings/permission/:roleId",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/permission-groups/[roleId]/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/templates",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/templates/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/exports",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/exports/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/webhooks",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/webhooks/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/webhooks/:webhookId",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/webhooks/[webhookId]/page.tsx"
          ),
          // Workspace departments（只读，人员信息集成同步）
          route(
            ":workspaceSlug/settings/departments",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/departments/page.tsx"
          ),
          // Workspace job roles（角色 = 数据字典 job_role 的值）
          route(
            ":workspaceSlug/settings/job-roles",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/job-roles/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/job-roles/:jobRoleId",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/job-roles/[jobRoleId]/page.tsx"
          ),
          // Workspace notifications（邮件通知规则 + 发送记录）
          route(
            ":workspaceSlug/settings/notifications",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/notifications/page.tsx"
          ),
          // Workspace third-party integrations
          route(
            ":workspaceSlug/settings/integrations",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/integrations/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/releasenote",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/releasenote/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/issue-type-categories",
            "./(all)/[workspaceSlug]/(settings)/settings/(workspace)/issue-type-categories/page.tsx"
          ),
        ]),

        // --------------------------------------------------------------------
        // PROJECT SETTINGS
        // --------------------------------------------------------------------

        layout("./(all)/[workspaceSlug]/(settings)/settings/projects/layout.tsx", [
          // No Projects available page
          route(":workspaceSlug/settings/projects", "./(all)/[workspaceSlug]/(settings)/settings/projects/page.tsx"),
          layout("./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/layout.tsx", [
            // Project Settings
            route(
              ":workspaceSlug/settings/projects/:projectId",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/page.tsx"
            ),
            // Project Members
            route(
              ":workspaceSlug/settings/projects/:projectId/members",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/members/page.tsx"
            ),
            // Project Teams
            route(
              ":workspaceSlug/settings/projects/:projectId/teams",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/teams/page.tsx"
            ),
            // Project permission groups（权限组列表 / 详情）
            route(
              ":workspaceSlug/settings/projects/:projectId/permission",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/permission-groups/page.tsx"
            ),
            route(
              ":workspaceSlug/settings/projects/:projectId/permission/:groupId",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/permission-groups/[groupId]/page.tsx"
            ),
            // Project products（产品：产品研发矩阵）
            route(
              ":workspaceSlug/settings/projects/:projectId/products",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/products/page.tsx"
            ),
            // Project Features
            route(
              ":workspaceSlug/settings/projects/:projectId/features/cycles",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/features/cycles/page.tsx"
            ),
            route(
              ":workspaceSlug/settings/projects/:projectId/features/modules",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/features/modules/page.tsx"
            ),
            route(
              ":workspaceSlug/settings/projects/:projectId/features/releases",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/features/releases/page.tsx"
            ),
            route(
              ":workspaceSlug/settings/projects/:projectId/features/views",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/features/views/page.tsx"
            ),
            route(
              ":workspaceSlug/settings/projects/:projectId/features/pages",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/features/pages/page.tsx"
            ),
            route(
              ":workspaceSlug/settings/projects/:projectId/features/intake",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/features/intake/page.tsx"
            ),
            route(
              ":workspaceSlug/settings/projects/:projectId/features/reviews",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/features/reviews/page.tsx"
            ),
            // Project States
            route(
              ":workspaceSlug/settings/projects/:projectId/states",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/states/page.tsx"
            ),
            // Project Issue Types
            route(
              ":workspaceSlug/settings/projects/:projectId/issue-types",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/issue-types/page.tsx"
            ),
            // Project Labels
            route(
              ":workspaceSlug/settings/projects/:projectId/labels",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/labels/page.tsx"
            ),
            // Project Estimates
            route(
              ":workspaceSlug/settings/projects/:projectId/estimates",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/estimates/page.tsx"
            ),
            // Project Automations
            layout("./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/automations/layout.tsx", [
              route(
                ":workspaceSlug/settings/projects/:projectId/automations",
                "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/automations/page.tsx"
              ),
            ]),
            // Project Workflow
            layout("./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/workflow/layout.tsx", [
              route(
                ":workspaceSlug/settings/projects/:projectId/workflow",
                "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/workflow/page.tsx"
              ),
              route(
                ":workspaceSlug/settings/projects/:projectId/workflow/:workflowId",
                "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/workflow/[workflowId]/page.tsx"
              ),
            ]),
            route(
              ":workspaceSlug/settings/projects/:projectId/pms-sync",
              "./(all)/[workspaceSlug]/(settings)/settings/projects/[projectId]/pms-sync/page.tsx"
            ),
          ]),
        ]),

        // --------------------------------------------------------------------
        // PRODUCT SETTINGS
        // --------------------------------------------------------------------

        layout("./(all)/[workspaceSlug]/(settings)/settings/products/[productId]/layout.tsx", [
          route(
            ":workspaceSlug/settings/products/:productId",
            "./(all)/[workspaceSlug]/(settings)/settings/products/[productId]/page.tsx"
          ),
          route(
            ":workspaceSlug/settings/products/:productId/teams",
            "./(all)/[workspaceSlug]/(settings)/settings/products/[productId]/teams/page.tsx"
          ),
        ]),
      ]),
    ]),
    // ======================================================================
    // STANDALONE ROUTES (outside workspace context)
    // ======================================================================

    // --------------------------------------------------------------------
    // PROFILE SETTINGS
    // --------------------------------------------------------------------

    layout("./(all)/settings/profile/layout.tsx", [
      route("settings/profile/:profileTabId", "./(all)/settings/profile/[profileTabId]/page.tsx"),
    ]),
  ]),

  // ========================================================================
  // REDIRECT ROUTES
  // ========================================================================
  // Legacy URL redirects for backward compatibility

  // --------------------------------------------------------------------
  // REDIRECT ROUTES
  // --------------------------------------------------------------------

  // Project settings redirect: /:workspaceSlug/projects/:projectId/settings/:path*
  // → /:workspaceSlug/settings/projects/:projectId/:path*
  route(":workspaceSlug/projects/:projectId/settings/*", "routes/redirects/core/project-settings.tsx"),

  // Analytics redirect: /:workspaceSlug/analytics → /:workspaceSlug/analytics/overview
  route(":workspaceSlug/analytics", "routes/redirects/core/analytics.tsx"),

  // Timesheets: 旧路径 /timesheets/fill → /timesheets
  route(":workspaceSlug/timesheets/fill", "routes/redirects/core/timesheets-fill.tsx"),

  // Timesheets: 旧路径 /timesheets/manage → /timesheets
  route(":workspaceSlug/timesheets/manage", "routes/redirects/core/timesheets-manage.tsx"),

  // 需求类型: 旧路径 → 模板中心 /templates/requirement-types/**
  // （先后在 /templates/requirements 与 /settings/requirement-types 落过脚）
  // 裸路径与 splat 都注册，不依赖 splat 能否匹配空串
  route(":workspaceSlug/templates/requirements", "routes/redirects/core/requirement-types.tsx"),
  route(":workspaceSlug/templates/requirements/*", "routes/redirects/core/requirement-types.tsx"),
  route(":workspaceSlug/settings/requirement-types", "routes/redirects/core/requirement-types.tsx"),
  route(":workspaceSlug/settings/requirement-types/*", "routes/redirects/core/requirement-types.tsx"),

  // 数据字典 / 阶段类型: 旧路径 /settings/** → 模板中心（带上 ?dictionary= 等查询串）
  route(":workspaceSlug/settings/data-dictionaries", "routes/redirects/core/data-dictionaries.tsx"),
  route(":workspaceSlug/settings/stage-types", "routes/redirects/core/stage-types.tsx"),

  // 工作流流转配置：模式方案下的旧路径 → 工作项类型库 /templates/issue-types/workflows/:workflowId
  route(
    ":workspaceSlug/templates/dev-modes/:devModeId/issue-scheme/workflows/:workflowId",
    "routes/redirects/core/dev-mode-issue-scheme-workflow.tsx"
  ),

  // API tokens redirect: /:workspaceSlug/settings/api-tokens
  // → /settings/profile/api-tokens
  route(":workspaceSlug/settings/api-tokens", "routes/redirects/core/api-tokens.tsx"),

  // Inbox redirect: /:workspaceSlug/projects/:projectId/inbox
  // → /:workspaceSlug/projects/:projectId/intake
  route(":workspaceSlug/projects/:projectId/inbox", "routes/redirects/core/inbox.tsx"),

  // 评审：裁剪表与阶段评审并入 /reviews 之前的旧路径（存量收藏与分享出去的链接）
  // 裸路径与 splat 都注册，不依赖 splat 能否匹配空串
  route(":workspaceSlug/projects/:projectId/review-tailorings", "routes/redirects/core/review-tailorings.tsx"),
  route(":workspaceSlug/projects/:projectId/review-tailorings/*", "routes/redirects/core/review-tailorings.tsx"),
  route(":workspaceSlug/projects/:projectId/stage-reviews", "routes/redirects/core/stage-reviews.tsx"),
  route(":workspaceSlug/projects/:projectId/stage-reviews/*", "routes/redirects/core/stage-reviews.tsx"),

  // Sign-up redirects
  route("accounts/sign-up", "routes/redirects/core/accounts-signup.tsx"),

  // Sign-in redirects (all redirect to home page)
  route("sign-in", "routes/redirects/core/sign-in.tsx"),
  route("signin", "routes/redirects/core/signin.tsx"),
  route("login", "routes/redirects/core/login.tsx"),

  // Register redirect
  route("register", "routes/redirects/core/register.tsx"),

  // Profile settings redirects
  route("profile/*", "routes/redirects/core/profile-settings.tsx"),

  // Account settings redirects
  route(":workspaceSlug/settings/account/*", "routes/redirects/core/workspace-account-settings.tsx"),
] satisfies RouteConfig;
