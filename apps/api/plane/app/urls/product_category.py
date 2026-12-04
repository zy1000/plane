from django.urls import path

from plane.app.views.product_category import (
    ProductCategoryDetailEndpoint,
    ProductCategoryEndpoint,
    ProductCategoryModuleBulkEndpoint,
    ProductCategoryModuleDetailEndpoint,
    ProductCategoryModuleEndpoint,
    ProductCategoryModuleReorderEndpoint,
    ProductCategoryOptionsEndpoint,
    ProductCategoryReorderEndpoint,
)

urlpatterns = [
    path(
        "workspaces/<str:slug>/product-categories/",
        ProductCategoryEndpoint.as_view(),
        name="product-categories",
    ),
    # 静态段排在 <uuid> 之前
    # 选产品模板用的精简列表（工作区成员可读，不含在用产品 / 库）
    path(
        "workspaces/<str:slug>/product-categories/options/",
        ProductCategoryOptionsEndpoint.as_view(),
        name="product-category-options",
    ),
    path(
        "workspaces/<str:slug>/product-categories/reorder/",
        ProductCategoryReorderEndpoint.as_view(),
        name="product-categories-reorder",
    ),
    path(
        "workspaces/<str:slug>/product-categories/<uuid:category_id>/",
        ProductCategoryDetailEndpoint.as_view(),
        name="product-category-detail",
    ),
    path(
        "workspaces/<str:slug>/product-categories/<uuid:category_id>/modules/",
        ProductCategoryModuleEndpoint.as_view(),
        name="product-category-modules",
    ),
    path(
        "workspaces/<str:slug>/product-categories/<uuid:category_id>/modules/bulk/",
        ProductCategoryModuleBulkEndpoint.as_view(),
        name="product-category-modules-bulk",
    ),
    path(
        "workspaces/<str:slug>/product-categories/<uuid:category_id>/modules/reorder/",
        ProductCategoryModuleReorderEndpoint.as_view(),
        name="product-category-modules-reorder",
    ),
    path(
        "workspaces/<str:slug>/product-categories/<uuid:category_id>/modules/<uuid:module_id>/",
        ProductCategoryModuleDetailEndpoint.as_view(),
        name="product-category-module-detail",
    ),
]
