# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views import (
    CustomerRequirementPageRelationViewSet,
    CyclePageRelationViewSet,
    IssuePageRelationViewSet,
    PageDuplicateEndpoint,
    PageFavoriteViewSet,
    PageRelationsViewSet,
    PageResolveEntitiesEndpoint,
    PagesDescriptionViewSet,
    PageVersionCopyEndpoint,
    PageVersionEndpoint,
    PageViewSet,
    ReleasePageRelationViewSet,
    RequirementPageRelationViewSet,
)

urlpatterns = [
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages-summary/",
        PageViewSet.as_view({"get": "summary"}),
        name="project-pages-summary",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/",
        PageViewSet.as_view({"get": "list", "post": "create"}),
        name="project-pages",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/search/",
        PageViewSet.as_view({"get": "search"}),
        name="project-pages-search",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/archived/",
        PageViewSet.as_view({"get": "archived"}),
        name="project-pages-archived",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/",
        PageViewSet.as_view({"get": "retrieve", "patch": "partial_update", "delete": "destroy"}),
        name="project-page-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/move/",
        PageViewSet.as_view({"post": "move"}),
        name="project-page-move",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/attachments/",
        PageViewSet.as_view({"get": "attachments"}),
        name="project-page-attachments",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/mentions/",
        PageViewSet.as_view({"get": "mentions"}),
        name="project-page-mentions",
    ),
    # favorite pages
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/favorite-pages/<uuid:page_id>/",
        PageFavoriteViewSet.as_view({"post": "create", "delete": "destroy"}),
        name="user-favorite-pages",
    ),
    # archived pages
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/archive/",
        PageViewSet.as_view({"post": "archive", "delete": "unarchive"}),
        name="project-page-archive-unarchive",
    ),
    # lock and unlock
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/lock/",
        PageViewSet.as_view({"post": "lock", "delete": "unlock"}),
        name="project-pages-lock-unlock",
    ),
    # private and public page
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/access/",
        PageViewSet.as_view({"post": "access"}),
        name="project-pages-access",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/description/",
        PagesDescriptionViewSet.as_view({"get": "retrieve", "patch": "partial_update"}),
        name="page-description",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/versions/",
        PageVersionEndpoint.as_view(),
        name="page-versions",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/versions/<uuid:pk>/",
        PageVersionEndpoint.as_view(),
        name="page-version-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/versions/<uuid:pk>/restore/",
        PageVersionEndpoint.as_view(),
        name="page-version-restore",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/versions/<uuid:pk>/copy/",
        PageVersionCopyEndpoint.as_view(),
        name="page-version-copy",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/duplicate/",
        PageDuplicateEndpoint.as_view(),
        name="page-duplicate",
    ),
    # bidirectional document <-> entity relations
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/resolve-entities/",
        PageResolveEntitiesEndpoint.as_view(),
        name="project-pages-resolve-entities",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/relations/",
        PageRelationsViewSet.as_view({"get": "list", "post": "create"}),
        name="project-page-relations",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:page_id>/relations/<str:entity_type>/<uuid:entity_id>/",
        PageRelationsViewSet.as_view({"delete": "destroy"}),
        name="project-page-relation-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/issues/<uuid:issue_id>/pages/",
        IssuePageRelationViewSet.as_view({"get": "list", "post": "create"}),
        name="project-issue-pages",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/issues/<uuid:issue_id>/pages/<uuid:page_id>/",
        IssuePageRelationViewSet.as_view({"delete": "destroy"}),
        name="project-issue-page-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirements/<uuid:requirement_id>/pages/",
        RequirementPageRelationViewSet.as_view({"get": "list", "post": "create"}),
        name="project-requirement-pages",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirements/<uuid:requirement_id>/pages/<uuid:page_id>/",
        RequirementPageRelationViewSet.as_view({"delete": "destroy"}),
        name="project-requirement-page-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirements/<uuid:customer_requirement_id>/pages/",
        CustomerRequirementPageRelationViewSet.as_view({"get": "list", "post": "create"}),
        name="project-customer-requirement-pages",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirements/<uuid:customer_requirement_id>/pages/<uuid:page_id>/",
        CustomerRequirementPageRelationViewSet.as_view({"delete": "destroy"}),
        name="project-customer-requirement-page-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/cycles/<uuid:cycle_id>/pages/",
        CyclePageRelationViewSet.as_view({"get": "list", "post": "create"}),
        name="project-cycle-pages",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/cycles/<uuid:cycle_id>/pages/<uuid:page_id>/",
        CyclePageRelationViewSet.as_view({"delete": "destroy"}),
        name="project-cycle-page-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/releases/<uuid:release_id>/pages/",
        ReleasePageRelationViewSet.as_view({"get": "list", "post": "create"}),
        name="project-release-pages",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/releases/<uuid:release_id>/pages/<uuid:page_id>/",
        ReleasePageRelationViewSet.as_view({"delete": "destroy"}),
        name="project-release-page-detail",
    ),
]
