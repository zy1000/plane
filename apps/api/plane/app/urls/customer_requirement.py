from django.urls import path

from plane.app.views.customer_requirement import (
    CustomerRequirementDevRequirementViewSet,
    CustomerRequirementIssueViewSet,
    IssueCustomerRequirementViewSet,
    RequirementCustomerRequirementViewSet,
)
from plane.app.views.requirement import (
    ProjectCustomerRequirementChangeItemViewSet,
    ProjectCustomerRequirementChangeRequestViewSet,
    ProjectCustomerRequirementChangeTrailViewSet,
    ProjectCustomerRequirementConfigurationAPIView,
    ProjectCustomerRequirementVersionViewSet,
    ProjectCustomerRequirementViewSet,
    RequirementModuleAPIView,
    RequirementModuleBulkAPIView,
    RequirementModuleBulkDeleteAPIView,
    RequirementModuleDetailAPIView,
    RequirementModuleMoveAPIView,
)

BASE = "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirements"
MODULES = "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirement-modules"
CHANGES = "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirement-change-requests"
PROJECT = "workspaces/<str:slug>/projects/<uuid:project_id>"

urlpatterns = [
    # 项目级客户需求配置（只读：权限、待审数、客户需求模板与字段树、关闭原因字典）
    path(
        f"{PROJECT}/customer-requirement-configuration/",
        ProjectCustomerRequirementConfigurationAPIView.as_view(),
        name="project-customer-requirement-configuration",
    ),
    # 客户需求条目 CRUD / 批量 / 状态 / 回滚 / Excel / 版本 / 轨迹 / 附件打包
    path(
        f"{BASE}/",
        ProjectCustomerRequirementViewSet.as_view({"get": "list", "post": "create"}),
        name="customer-requirements",
    ),
    path(
        f"{BASE}/bulk-delete/",
        ProjectCustomerRequirementViewSet.as_view({"post": "bulk_destroy"}),
        name="customer-requirement-bulk-delete",
    ),
    path(
        f"{BASE}/bulk-save/",
        ProjectCustomerRequirementViewSet.as_view({"post": "bulk_save"}),
        name="customer-requirement-bulk-save",
    ),
    path(
        f"{BASE}/bulk-update/",
        ProjectCustomerRequirementViewSet.as_view({"post": "bulk_update_properties"}),
        name="customer-requirement-bulk-update",
    ),
    path(
        f"{BASE}/set-module/",
        ProjectCustomerRequirementViewSet.as_view({"post": "set_module"}),
        name="customer-requirement-set-module",
    ),
    path(
        f"{BASE}/excel/",
        ProjectCustomerRequirementViewSet.as_view({"get": "export_excel"}),
        name="customer-requirement-excel-export",
    ),
    path(
        f"{BASE}/excel/validate/",
        ProjectCustomerRequirementViewSet.as_view({"post": "validate_excel_import"}),
        name="customer-requirement-excel-validate",
    ),
    path(
        f"{BASE}/excel/error-report/",
        ProjectCustomerRequirementViewSet.as_view({"post": "export_excel_error_report"}),
        name="customer-requirement-excel-error-report",
    ),
    path(
        f"{BASE}/excel/import/",
        ProjectCustomerRequirementViewSet.as_view({"post": "import_excel"}),
        name="customer-requirement-excel-import",
    ),
    path(
        f"{BASE}/<uuid:pk>/",
        ProjectCustomerRequirementViewSet.as_view(
            {"get": "retrieve", "patch": "partial_update", "delete": "destroy"}
        ),
        name="customer-requirement-detail",
    ),
    path(
        f"{BASE}/<uuid:pk>/adjacent/",
        ProjectCustomerRequirementViewSet.as_view({"get": "adjacent"}),
        name="customer-requirement-adjacent",
    ),
    path(
        f"{BASE}/<uuid:pk>/status/",
        ProjectCustomerRequirementViewSet.as_view({"patch": "set_status"}),
        name="customer-requirement-status",
    ),
    path(
        f"{BASE}/<uuid:pk>/rollback/",
        ProjectCustomerRequirementViewSet.as_view({"post": "rollback"}),
        name="customer-requirement-rollback",
    ),
    path(
        f"{BASE}/<uuid:pk>/attachments/batch-download/",
        ProjectCustomerRequirementViewSet.as_view({"get": "batch_download_attachments"}),
        name="customer-requirement-attachments-batch-download",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/trail/",
        ProjectCustomerRequirementChangeTrailViewSet.as_view({"get": "list"}),
        name="customer-requirement-trail",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/versions/",
        ProjectCustomerRequirementVersionViewSet.as_view({"get": "list"}),
        name="customer-requirement-versions",
    ),
    # 变更单审批
    path(
        f"{CHANGES}/",
        ProjectCustomerRequirementChangeRequestViewSet.as_view(
            {"get": "list", "post": "create"}
        ),
        name="customer-requirement-change-requests",
    ),
    path(
        f"{CHANGES}/<uuid:pk>/",
        ProjectCustomerRequirementChangeRequestViewSet.as_view({"get": "retrieve"}),
        name="customer-requirement-change-request-detail",
    ),
    path(
        f"{CHANGES}/<uuid:pk>/items/",
        ProjectCustomerRequirementChangeItemViewSet.as_view({"get": "list"}),
        name="customer-requirement-change-request-items",
    ),
    path(
        f"{CHANGES}/<uuid:pk>/act/",
        ProjectCustomerRequirementChangeRequestViewSet.as_view({"post": "act"}),
        name="customer-requirement-change-request-act",
    ),
    path(
        f"{CHANGES}/<uuid:pk>/cancel/",
        ProjectCustomerRequirementChangeRequestViewSet.as_view({"post": "cancel"}),
        name="customer-requirement-change-request-cancel",
    ),
    # 关联：客户需求 ↔ 工作项 / 研发需求（底层统一指向 Requirement.project）
    path(
        f"{BASE}/<uuid:requirement_id>/issues/",
        CustomerRequirementIssueViewSet.as_view({"get": "list", "post": "create"}),
        name="customer-requirement-issues",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/issues/<uuid:issue_id>/",
        CustomerRequirementIssueViewSet.as_view({"delete": "destroy"}),
        name="customer-requirement-issue-detail",
    ),
    path(
        f"{BASE}/<uuid:container_id>/dev-requirements/",
        CustomerRequirementDevRequirementViewSet.as_view({"get": "list", "post": "create"}),
        name="customer-requirement-dev-requirements",
    ),
    path(
        f"{BASE}/<uuid:container_id>/dev-requirements/<uuid:requirement_id>/",
        CustomerRequirementDevRequirementViewSet.as_view({"delete": "destroy"}),
        name="customer-requirement-dev-requirement-detail",
    ),
    path(
        f"{PROJECT}/issues/<uuid:issue_id>/customer-requirements/",
        IssueCustomerRequirementViewSet.as_view({"get": "list", "post": "create"}),
        name="issue-customer-requirements",
    ),
    path(
        f"{PROJECT}/issues/<uuid:issue_id>/customer-requirements/<uuid:customer_requirement_id>/",
        IssueCustomerRequirementViewSet.as_view({"delete": "destroy"}),
        name="issue-customer-requirement-detail",
    ),
    path(
        f"{PROJECT}/requirements/<uuid:requirement_id>/customer-requirements/",
        RequirementCustomerRequirementViewSet.as_view({"get": "list", "post": "create"}),
        name="requirement-customer-requirements",
    ),
    path(
        f"{PROJECT}/requirements/<uuid:requirement_id>/customer-requirements/<uuid:customer_requirement_id>/",
        RequirementCustomerRequirementViewSet.as_view({"delete": "destroy"}),
        name="requirement-customer-requirement-detail",
    ),
    # 模块树（复用 RequirementModuleAPIView，支持 project 作用域与研发模式多级锁）
    path(
        f"{MODULES}/",
        RequirementModuleAPIView.as_view(),
        name="customer-requirement-modules",
    ),
    path(
        f"{MODULES}/move/",
        RequirementModuleMoveAPIView.as_view(),
        name="customer-requirement-module-move",
    ),
    path(
        f"{MODULES}/bulk/",
        RequirementModuleBulkAPIView.as_view(),
        name="customer-requirement-module-bulk",
    ),
    path(
        f"{MODULES}/bulk-delete/",
        RequirementModuleBulkDeleteAPIView.as_view(),
        name="customer-requirement-module-bulk-delete",
    ),
    path(
        f"{MODULES}/<uuid:module_id>/",
        RequirementModuleDetailAPIView.as_view(),
        name="customer-requirement-module-detail",
    ),
]
