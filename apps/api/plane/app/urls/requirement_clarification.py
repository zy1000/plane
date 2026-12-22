"""需求澄清（Q&A）路由：项目侧、产品侧及两类需求详情侧反向关联。"""

from django.urls import path

from plane.app.views.requirement_clarification import (
    ClarificationCustomerRequirementLinkViewSet,
    ClarificationDevRequirementLinkViewSet,
    CustomerRequirementClarificationsViewSet,
    DevRequirementClarificationsViewSet,
    RequirementClarificationBulkAssigneeEndpoint,
    RequirementClarificationBulkDeleteEndpoint,
    RequirementClarificationBulkStatusEndpoint,
    RequirementClarificationExcelExportEndpoint,
    RequirementClarificationExcelImportEndpoint,
    RequirementClarificationExcelValidateEndpoint,
    RequirementClarificationFileAPI,
    RequirementClarificationOptionsEndpoint,
    RequirementClarificationViewSet,
)

urlpatterns = [
    # ---- 项目侧 ----
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/",
        RequirementClarificationViewSet.as_view({"get": "list", "post": "create"}),
        name="project-requirement-clarification-list",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/options/",
        RequirementClarificationOptionsEndpoint.as_view(),
        name="project-requirement-clarification-options",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/bulk/status/",
        RequirementClarificationBulkStatusEndpoint.as_view(),
        name="project-requirement-clarification-bulk-status",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/bulk/assignee/",
        RequirementClarificationBulkAssigneeEndpoint.as_view(),
        name="project-requirement-clarification-bulk-assignee",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/bulk/delete/",
        RequirementClarificationBulkDeleteEndpoint.as_view(),
        name="project-requirement-clarification-bulk-delete",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/excel/",
        RequirementClarificationExcelExportEndpoint.as_view(),
        name="project-requirement-clarification-excel-export",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/excel/validate/",
        RequirementClarificationExcelValidateEndpoint.as_view(),
        name="project-requirement-clarification-excel-validate",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/excel/import/",
        RequirementClarificationExcelImportEndpoint.as_view(),
        name="project-requirement-clarification-excel-import",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/<uuid:pk>/",
        RequirementClarificationViewSet.as_view(
            {"get": "retrieve", "patch": "partial_update", "delete": "destroy"}
        ),
        name="project-requirement-clarification-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/<uuid:pk>/adjacent/",
        RequirementClarificationViewSet.as_view({"get": "adjacent"}),
        name="project-requirement-clarification-adjacent",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/<uuid:clarification_id>/files/",
        RequirementClarificationFileAPI.as_view({"get": "list", "post": "upload"}),
        name="project-requirement-clarification-files",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/<uuid:clarification_id>/files/<uuid:asset_id>/",
        RequirementClarificationFileAPI.as_view(
            {"get": "download", "patch": "mark_uploaded", "delete": "destroy"}
        ),
        name="project-requirement-clarification-file-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/<uuid:clarification_id>/dev-requirements/",
        ClarificationDevRequirementLinkViewSet.as_view({"post": "create"}),
        name="project-requirement-clarification-dev-req-link",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/<uuid:clarification_id>/dev-requirements/<uuid:requirement_id>/",
        ClarificationDevRequirementLinkViewSet.as_view({"delete": "destroy"}),
        name="project-requirement-clarification-dev-req-unlink",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/<uuid:clarification_id>/customer-requirements/",
        ClarificationCustomerRequirementLinkViewSet.as_view({"post": "create"}),
        name="project-requirement-clarification-cust-req-link",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/requirement-clarifications/<uuid:clarification_id>/customer-requirements/<uuid:customer_requirement_id>/",
        ClarificationCustomerRequirementLinkViewSet.as_view({"delete": "destroy"}),
        name="project-requirement-clarification-cust-req-unlink",
    ),
    # ---- 产品侧 ----
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/",
        RequirementClarificationViewSet.as_view({"get": "list", "post": "create"}),
        name="product-requirement-clarification-list",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/options/",
        RequirementClarificationOptionsEndpoint.as_view(),
        name="product-requirement-clarification-options",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/bulk/status/",
        RequirementClarificationBulkStatusEndpoint.as_view(),
        name="product-requirement-clarification-bulk-status",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/bulk/assignee/",
        RequirementClarificationBulkAssigneeEndpoint.as_view(),
        name="product-requirement-clarification-bulk-assignee",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/bulk/delete/",
        RequirementClarificationBulkDeleteEndpoint.as_view(),
        name="product-requirement-clarification-bulk-delete",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/excel/",
        RequirementClarificationExcelExportEndpoint.as_view(),
        name="product-requirement-clarification-excel-export",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/excel/validate/",
        RequirementClarificationExcelValidateEndpoint.as_view(),
        name="product-requirement-clarification-excel-validate",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/excel/import/",
        RequirementClarificationExcelImportEndpoint.as_view(),
        name="product-requirement-clarification-excel-import",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/<uuid:pk>/",
        RequirementClarificationViewSet.as_view(
            {"get": "retrieve", "patch": "partial_update", "delete": "destroy"}
        ),
        name="product-requirement-clarification-detail",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/<uuid:pk>/adjacent/",
        RequirementClarificationViewSet.as_view({"get": "adjacent"}),
        name="product-requirement-clarification-adjacent",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/<uuid:clarification_id>/files/",
        RequirementClarificationFileAPI.as_view({"get": "list", "post": "upload"}),
        name="product-requirement-clarification-files",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/<uuid:clarification_id>/files/<uuid:asset_id>/",
        RequirementClarificationFileAPI.as_view(
            {"get": "download", "patch": "mark_uploaded", "delete": "destroy"}
        ),
        name="product-requirement-clarification-file-detail",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/<uuid:clarification_id>/dev-requirements/",
        ClarificationDevRequirementLinkViewSet.as_view({"post": "create"}),
        name="product-requirement-clarification-dev-req-link",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirement-clarifications/<uuid:clarification_id>/dev-requirements/<uuid:requirement_id>/",
        ClarificationDevRequirementLinkViewSet.as_view({"delete": "destroy"}),
        name="product-requirement-clarification-dev-req-unlink",
    ),
    # ---- 研发需求侧 / 客户需求侧反向关联 ----
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirements/<uuid:requirement_id>/clarifications/",
        DevRequirementClarificationsViewSet.as_view({"get": "list", "post": "create"}),
        name="dev-requirement-clarifications",
    ),
    path(
        "workspaces/<str:slug>/products/<uuid:product_id>/requirements/<uuid:requirement_id>/clarifications/<uuid:clarification_id>/",
        DevRequirementClarificationsViewSet.as_view({"delete": "destroy"}),
        name="dev-requirement-clarification-unlink",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirements/<uuid:customer_requirement_id>/clarifications/",
        CustomerRequirementClarificationsViewSet.as_view({"get": "list", "post": "create"}),
        name="customer-requirement-clarifications",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirements/<uuid:customer_requirement_id>/clarifications/<uuid:clarification_id>/",
        CustomerRequirementClarificationsViewSet.as_view({"delete": "destroy"}),
        name="customer-requirement-clarification-unlink",
    ),
]
