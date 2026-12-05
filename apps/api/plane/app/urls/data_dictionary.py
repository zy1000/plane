from django.urls import path

from plane.app.views.data_dictionary import (
    DataDictionaryCategoryViewSet,
    DataDictionaryItemViewSet,
    DataDictionaryViewSet,
)

urlpatterns = [
    path(
        "workspaces/<str:slug>/data-dictionaries/",
        DataDictionaryViewSet.as_view({"get": "list", "post": "create"}),
        name="data-dictionaries",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/export/",
        DataDictionaryViewSet.as_view({"get": "export_all"}),
        name="data-dictionary-export-all",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:pk>/",
        DataDictionaryViewSet.as_view(
            {"get": "retrieve", "patch": "partial_update", "delete": "destroy"}
        ),
        name="data-dictionary-detail",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:pk>/usage/",
        DataDictionaryViewSet.as_view({"get": "usage"}),
        name="data-dictionary-usage",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:pk>/export/",
        DataDictionaryViewSet.as_view({"get": "export"}),
        name="data-dictionary-export",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:dictionary_id>/items/",
        DataDictionaryItemViewSet.as_view({"post": "create"}),
        name="data-dictionary-items",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:dictionary_id>/items/bulk/",
        DataDictionaryItemViewSet.as_view({"post": "bulk_create"}),
        name="data-dictionary-item-bulk",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:dictionary_id>/items/bulk-delete/",
        DataDictionaryItemViewSet.as_view({"post": "bulk_destroy"}),
        name="data-dictionary-item-bulk-delete",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:dictionary_id>/items/bulk-category/",
        DataDictionaryItemViewSet.as_view({"post": "bulk_set_category"}),
        name="data-dictionary-item-bulk-category",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:dictionary_id>/items/<uuid:pk>/",
        DataDictionaryItemViewSet.as_view(
            {"patch": "partial_update", "delete": "destroy"}
        ),
        name="data-dictionary-item-detail",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:dictionary_id>/categories/",
        DataDictionaryCategoryViewSet.as_view({"post": "create"}),
        name="data-dictionary-categories",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:dictionary_id>/categories/reorder/",
        DataDictionaryCategoryViewSet.as_view({"post": "reorder"}),
        name="data-dictionary-category-reorder",
    ),
    path(
        "workspaces/<str:slug>/data-dictionaries/<uuid:dictionary_id>/categories/<uuid:pk>/",
        DataDictionaryCategoryViewSet.as_view({"patch": "partial_update", "delete": "destroy"}),
        name="data-dictionary-category-detail",
    ),
]
