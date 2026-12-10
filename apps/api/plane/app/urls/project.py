# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path, include
from rest_framework.routers import SimpleRouter

from plane.app.views import (
    ProjectViewSet,
    DeployBoardViewSet,
    ProjectInvitationsViewset,
    ProjectMemberViewSet,
    ProjectMemberUserEndpoint,
    ProjectJoinEndpoint,
    ProjectUserViewsEndpoint,
    ProjectIdentifierEndpoint,
    ProjectFavoritesViewSet,
    UserProjectInvitationsViewset,
    UserProjectRolesEndpoint,
    ProjectArchiveUnarchiveEndpoint,
    ProjectCloseReopenEndpoint,
    ProjectMemberPreferenceEndpoint,
    ProjectMemberCustomRolesAPIView,
)
from plane.app.views.project.member import (
    ProjectMemberBulkJobRolesAPIView,
    ProjectMemberImportTemplateAPIView,
    ProjectMemberImportValidateAPIView,
    ProjectMyPermissionKeysAPIView,
)
from plane.app.views.project.announcement import AnnouncementAPIView
from plane.app.views.project.base import ProjectAPI
from plane.app.views.project.pms import PmsSyncAPIView, ProjectPmsInfoAPIView, ProjectPmsInfoDetailAPIView
from plane.app.views.project.role import (
    ProjectRoleJobRolesAPIView,
    ProjectRoleMembersAPIView,
    ProjectRolePermissionAPIView,
    ProjectRoleViewSet,
    ProjectVisibleMembersAPIView,
)
from plane.app.views.project.group import ProjectGroupRoleViewSet, ProjectGroupViewSet
from plane.app.views.project.template import ProjectTemplateAPIView

router = SimpleRouter()
router.register('project', ProjectAPI, basename='projects')

urlpatterns = [
    path(
        "workspaces/<str:slug>/projects/",
        ProjectViewSet.as_view({"get": "list", "post": "create"}),
        name="project",
    ),
    path('workspaces/<str:slug>/', include(router.urls)),
    path(
        "workspaces/<str:slug>/projects/details/",
        ProjectViewSet.as_view({"get": "list_detail"}),
        name="project",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:pk>/",
        ProjectViewSet.as_view(
            {
                "get": "retrieve",
                "put": "update",
                "patch": "partial_update",
                "delete": "destroy",
            }
        ),
        name="project",
    ),
    path(
        "workspaces/<str:slug>/project-identifiers/",
        ProjectIdentifierEndpoint.as_view(),
        name="project-identifiers",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/invitations/",
        ProjectInvitationsViewset.as_view({"get": "list", "post": "create"}),
        name="project-member-invite",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/invitations/<uuid:pk>/",
        ProjectInvitationsViewset.as_view({"get": "retrieve", "delete": "destroy"}),
        name="project-member-invite",
    ),
    path(
        "users/me/workspaces/<str:slug>/projects/invitations/",
        UserProjectInvitationsViewset.as_view({"get": "list", "post": "create"}),
        name="user-project-invitations",
    ),
    path(
        "users/me/workspaces/<str:slug>/project-roles/",
        UserProjectRolesEndpoint.as_view(),
        name="user-project-roles",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/join/<uuid:pk>/",
        ProjectJoinEndpoint.as_view(),
        name="project-join",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/members/",
        ProjectMemberViewSet.as_view({"get": "list", "post": "create"}),
        name="project-member",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/members/<uuid:pk>/",
        ProjectMemberViewSet.as_view({"get": "retrieve", "patch": "partial_update", "delete": "destroy"}),
        name="project-member",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/members/leave/",
        ProjectMemberViewSet.as_view({"post": "leave"}),
        name="project-member",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/members/job-roles/",
        ProjectMemberBulkJobRolesAPIView.as_view(),
        name="project-member-bulk-job-roles",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/members/import/template/",
        ProjectMemberImportTemplateAPIView.as_view(),
        name="project-member-import-template",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/members/import/validate/",
        ProjectMemberImportValidateAPIView.as_view(),
        name="project-member-import-validate",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/members/<uuid:pk>/custom-roles/",
        ProjectMemberCustomRolesAPIView.as_view(),
        name="project-member-custom-roles",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/project-views/",
        ProjectUserViewsEndpoint.as_view(),
        name="project-view",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/project-members/me/",
        ProjectMemberUserEndpoint.as_view(),
        name="project-member-view",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/my-permission-keys/",
        ProjectMyPermissionKeysAPIView.as_view(),
        name="project-my-permission-keys",
    ),
    path(
        "workspaces/<str:slug>/user-favorite-projects/",
        ProjectFavoritesViewSet.as_view({"get": "list", "post": "create"}),
        name="project-favorite",
    ),
    path(
        "workspaces/<str:slug>/user-favorite-projects/<uuid:project_id>/",
        ProjectFavoritesViewSet.as_view({"delete": "destroy"}),
        name="project-favorite",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/project-deploy-boards/",
        DeployBoardViewSet.as_view({"get": "list", "post": "create"}),
        name="project-deploy-board",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/project-deploy-boards/<uuid:pk>/",
        DeployBoardViewSet.as_view({"get": "retrieve", "patch": "partial_update", "delete": "destroy"}),
        name="project-deploy-board",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/archive/",
        ProjectArchiveUnarchiveEndpoint.as_view(),
        name="project-archive-unarchive",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/close/",
        ProjectCloseReopenEndpoint.as_view(),
        name="project-close-reopen",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/preferences/member/<uuid:member_id>/",
        ProjectMemberPreferenceEndpoint.as_view(),
        name="project-member-preference",
    ),
    path('workspaces/<str:slug>/projects/template/', ProjectTemplateAPIView.as_view(), name='project-template'),
    # Project roles
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/roles/",
        ProjectRoleViewSet.as_view({"get": "list", "post": "create"}),
        name="project-role",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/roles/<uuid:pk>/",
        ProjectRoleViewSet.as_view({"get": "retrieve", "patch": "partial_update", "delete": "destroy"}),
        name="project-role-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/roles/<uuid:pk>/members/",
        ProjectRoleMembersAPIView.as_view(),
        name="project-role-members",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/roles/<uuid:pk>/job-roles/",
        ProjectRoleJobRolesAPIView.as_view(),
        name="project-role-job-roles",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/roles/<uuid:pk>/job-roles/<uuid:job_role_id>/",
        ProjectRoleJobRolesAPIView.as_view(),
        name="project-role-job-role-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/roles/<uuid:pk>/permissions/",
        ProjectRolePermissionAPIView.as_view(),
        name="project-role-permissions",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/visible-members/",
        ProjectVisibleMembersAPIView.as_view(),
        name="project-visible-members",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/groups/",
        ProjectGroupViewSet.as_view({"get": "list"}),
        name="project-groups",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/groups/<uuid:group_id>/members/",
        ProjectGroupViewSet.as_view({"get": "members"}),
        name="project-group-members",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/groups/<uuid:group_id>/roles/",
        ProjectGroupRoleViewSet.as_view({"post": "create"}),
        name="project-group-roles",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/groups/<uuid:group_id>/roles/<uuid:pk>/",
        ProjectGroupRoleViewSet.as_view({"patch": "partial_update", "delete": "destroy"}),
        name="project-group-roles",
    ),
    path("workspaces/<str:slug>/projects/<uuid:project_id>/announcement/", AnnouncementAPIView.as_view(),
         name='project-announcement'),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pms-info/",
        ProjectPmsInfoAPIView.as_view(),
        name="project-pms-info",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pms-info/sync/",
        PmsSyncAPIView.as_view(),
        name="project-pms-info-sync",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pms-info/<int:pk>/",
        ProjectPmsInfoDetailAPIView.as_view(),
        name="project-pms-info-detail",
    ),
]
