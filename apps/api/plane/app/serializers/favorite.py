# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from collections import defaultdict

from django.db import models
from rest_framework import serializers

from plane.db.models import UserFavorite, Cycle, Module, Issue, IssueView, Page, Project, ProjectPage


class ProjectFavoriteLiteSerializer(serializers.ModelSerializer):
    class Meta:
        model = Project
        fields = ["id", "name", "rd_project_no", "logo_props"]


class PageFavoriteLiteSerializer(serializers.ModelSerializer):
    project_id = serializers.SerializerMethodField()

    class Meta:
        model = Page
        fields = ["id", "name", "logo_props", "project_id"]

    def get_project_id(self, obj):
        page_project_map = self.context.get("page_project_map")
        if page_project_map is not None:
            return page_project_map.get(obj.pk)
        return (
            ProjectPage.objects.filter(
                page_id=obj.pk,
                project__deleted_at__isnull=True,
                project__is_template=False,
            )
            .order_by("-project__created_at")
            .values_list("project_id", flat=True)
            .first()
        )


class CycleFavoriteLiteSerializer(serializers.ModelSerializer):
    class Meta:
        model = Cycle
        fields = ["id", "name", "logo_props", "project_id"]


class ModuleFavoriteLiteSerializer(serializers.ModelSerializer):
    class Meta:
        model = Module
        fields = ["id", "name", "logo_props", "project_id"]


class ViewFavoriteSerializer(serializers.ModelSerializer):
    class Meta:
        model = IssueView
        fields = ["id", "name", "logo_props", "project_id"]


ENTITY_FETCH_CONFIG = {
    "cycle": (Cycle, CycleFavoriteLiteSerializer, ("id", "name", "logo_props", "project_id")),
    "issue": (Issue, None, ()),
    "module": (Module, ModuleFavoriteLiteSerializer, ("id", "name", "logo_props", "project_id")),
    "view": (IssueView, ViewFavoriteSerializer, ("id", "name", "logo_props", "project_id")),
    "page": (Page, PageFavoriteLiteSerializer, ("id", "name", "logo_props", "access", "owned_by_id", "workspace_id")),
    "project": (Project, ProjectFavoriteLiteSerializer, ("id", "name", "rd_project_no", "logo_props")),
    "folder": (None, None, ()),
}


def get_entity_model_and_serializer(entity_type):
    entity_model, entity_serializer, _ = ENTITY_FETCH_CONFIG.get(entity_type, (None, None, ()))
    return (entity_model, entity_serializer)


def _prefetch_entity_data(favorites):
    """按 entity_type 批量预加载收藏关联实体，消除列表序列化时的逐条 N+1 与宽表查询。"""
    ids_by_type = defaultdict(set)
    for fav in favorites:
        if not fav.entity_identifier:
            continue
        entity_model, entity_serializer, _ = ENTITY_FETCH_CONFIG.get(fav.entity_type, (None, None, ()))
        if entity_model and entity_serializer:
            ids_by_type[fav.entity_type].add(fav.entity_identifier)

    prefetched = {}
    for entity_type, entity_ids in ids_by_type.items():
        entity_model, entity_serializer, only_fields = ENTITY_FETCH_CONFIG[entity_type]
        if entity_model is Page:
            pages = list(Page.objects.filter(pk__in=entity_ids).only(*only_fields))
            page_ids = [page.pk for page in pages]
            page_project_map = {}
            if page_ids:
                for page_id, project_id in (
                    ProjectPage.objects.filter(
                        page_id__in=page_ids,
                        project__deleted_at__isnull=True,
                        project__is_template=False,
                    )
                    .order_by("-project__created_at")
                    .values_list("page_id", "project_id")
                ):
                    page_project_map.setdefault(page_id, project_id)
            prefetched[entity_type] = (
                {page.pk: page for page in pages},
                page_project_map,
            )
        else:
            entities = entity_model.objects.filter(pk__in=entity_ids).only(*only_fields)
            prefetched[entity_type] = {entity.pk: entity_serializer(entity).data for entity in entities}
    return prefetched


class UserFavoriteListSerializer(serializers.ListSerializer):
    def to_representation(self, data):
        iterable = data.all() if isinstance(data, models.manager.BaseManager) else data
        favorites = list(iterable)
        self.child._prefetched_entity_map = _prefetch_entity_data(favorites)
        try:
            results = []
            for item in favorites:
                rep = self.child.to_representation(item)
                entity_model, entity_serializer, _ = ENTITY_FETCH_CONFIG.get(item.entity_type, (None, None, ()))
                # 关联实体已删或页面变为私有不可见时，不再返回 entity_data 为空的失效条目
                if entity_model and entity_serializer and rep.get("entity_data") is None:
                    continue
                results.append(rep)
            return results
        finally:
            self.child._prefetched_entity_map = None


class UserFavoriteSerializer(serializers.ModelSerializer):
    entity_data = serializers.SerializerMethodField()

    class Meta:
        model = UserFavorite
        list_serializer_class = UserFavoriteListSerializer
        fields = [
            "id",
            "entity_type",
            "entity_identifier",
            "entity_data",
            "name",
            "is_folder",
            "sequence",
            "parent",
            "workspace_id",
            "project_id",
        ]
        read_only_fields = ["workspace", "created_by", "updated_by"]

    def get_entity_data(self, obj):
        entity_type = obj.entity_type
        entity_identifier = obj.entity_identifier
        if not entity_identifier:
            return None

        entity_model, entity_serializer, only_fields = ENTITY_FETCH_CONFIG.get(entity_type, (None, None, ()))
        if not (entity_model and entity_serializer):
            return None

        prefetched = getattr(self, "_prefetched_entity_map", None)
        if prefetched is not None:
            if entity_model is Page:
                pages_by_id, page_project_map = prefetched.get(entity_type, ({}, {}))
                entity = pages_by_id.get(entity_identifier)
                if entity is None or entity.workspace_id != obj.workspace_id:
                    return None
                if entity.access == Page.PRIVATE_ACCESS and entity.owned_by_id != obj.user_id:
                    return None
                return PageFavoriteLiteSerializer(entity, context={"page_project_map": page_project_map}).data
            return prefetched.get(entity_type, {}).get(entity_identifier)

        try:
            if entity_model is Page:
                entity = Page.objects.only(*only_fields).get(pk=entity_identifier, workspace_id=obj.workspace_id)
                if entity.access == Page.PRIVATE_ACCESS and entity.owned_by_id != obj.user_id:
                    return None
            else:
                entity = entity_model.objects.only(*only_fields).get(pk=entity_identifier)
            return entity_serializer(entity).data
        except entity_model.DoesNotExist:
            return None
