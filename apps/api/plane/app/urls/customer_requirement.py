from django.urls import path

from plane.app.views.customer_requirement import (
    CustomerRequirementActivityEndpoint,
    CustomerRequirementBulkEndpoint,
    CustomerRequirementFileAPI,
    CustomerRequirementModuleAPIView,
    CustomerRequirementModuleBulkAPIView,
    CustomerRequirementModuleDetailAPIView,
    CustomerRequirementModuleMoveAPIView,
    CustomerRequirementOptionsEndpoint,
    CustomerRequirementReviewViewSet,
    CustomerRequirementViewSet,
)

BASE = "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirements"
MODULES = "workspaces/<str:slug>/projects/<uuid:project_id>/customer-requirement-modules"

urlpatterns = [
    path(
        f"{BASE}/",
        CustomerRequirementViewSet.as_view({"get": "list", "post": "create"}),
        name="customer-requirements",
    ),
    path(
        f"{BASE}/options/",
        CustomerRequirementOptionsEndpoint.as_view(),
        name="customer-requirement-options",
    ),
    # 批量操作（详情里的单条操作也走这里，ids 只给一个）
    path(
        f"{BASE}/bulk/module/",
        CustomerRequirementBulkEndpoint.as_view({"post": "set_module"}),
        name="customer-requirement-bulk-module",
    ),
    path(
        f"{BASE}/bulk/status/",
        CustomerRequirementBulkEndpoint.as_view({"post": "set_status"}),
        name="customer-requirement-bulk-status",
    ),
    path(
        f"{BASE}/bulk/submit-review/",
        CustomerRequirementBulkEndpoint.as_view({"post": "submit_review"}),
        name="customer-requirement-bulk-submit-review",
    ),
    path(
        f"{BASE}/bulk/delete/",
        CustomerRequirementBulkEndpoint.as_view({"post": "bulk_delete"}),
        name="customer-requirement-bulk-delete",
    ),
    path(
        f"{BASE}/<uuid:pk>/",
        CustomerRequirementViewSet.as_view({"get": "retrieve", "patch": "partial_update", "delete": "destroy"}),
        name="customer-requirement-detail",
    ),
    # 评审：全部轮次 / 撤回 / 给结论
    path(
        f"{BASE}/<uuid:requirement_id>/reviews/",
        CustomerRequirementReviewViewSet.as_view({"get": "list"}),
        name="customer-requirement-reviews",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/reviews/withdraw/",
        CustomerRequirementReviewViewSet.as_view({"post": "withdraw"}),
        name="customer-requirement-review-withdraw",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/reviews/decide/",
        CustomerRequirementReviewViewSet.as_view({"post": "decide"}),
        name="customer-requirement-review-decide",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/activities/",
        CustomerRequirementActivityEndpoint.as_view(),
        name="customer-requirement-activities",
    ),
    # 附件：两步预签名上传
    path(
        f"{BASE}/<uuid:requirement_id>/files/",
        CustomerRequirementFileAPI.as_view({"get": "list", "post": "upload"}),
        name="customer-requirement-files",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/files/<uuid:asset_id>/",
        CustomerRequirementFileAPI.as_view({"delete": "destroy"}),
        name="customer-requirement-file-detail",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/files/<uuid:asset_id>/uploaded/",
        CustomerRequirementFileAPI.as_view({"patch": "mark_uploaded"}),
        name="customer-requirement-file-uploaded",
    ),
    path(
        f"{BASE}/<uuid:requirement_id>/files/<uuid:asset_id>/download/",
        CustomerRequirementFileAPI.as_view({"get": "download"}),
        name="customer-requirement-file-download",
    ),
    # 模块树
    path(f"{MODULES}/", CustomerRequirementModuleAPIView.as_view(), name="customer-requirement-modules"),
    path(f"{MODULES}/move/", CustomerRequirementModuleMoveAPIView.as_view(), name="customer-requirement-module-move"),
    path(f"{MODULES}/bulk/", CustomerRequirementModuleBulkAPIView.as_view(), name="customer-requirement-module-bulk"),
    path(
        f"{MODULES}/<uuid:module_id>/",
        CustomerRequirementModuleDetailAPIView.as_view(),
        name="customer-requirement-module-detail",
    ),
]
