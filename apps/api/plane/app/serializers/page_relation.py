# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from rest_framework import serializers

from plane.db.models import PageEntityRelation


class PageManualRelationCreateSerializer(serializers.Serializer):
    entity_type = serializers.ChoiceField(choices=PageEntityRelation.EntityType.choices)
    entity_ids = serializers.ListField(
        child=serializers.UUIDField(),
        allow_empty=False,
        max_length=100,
    )


class EntityManualPageCreateSerializer(serializers.Serializer):
    page_ids = serializers.ListField(
        child=serializers.UUIDField(),
        allow_empty=False,
        max_length=100,
    )


class _ResolveEntityItemSerializer(serializers.Serializer):
    entity_type = serializers.ChoiceField(choices=PageEntityRelation.EntityType.choices)
    entity_id = serializers.UUIDField()


class ResolvePageEntitiesSerializer(serializers.Serializer):
    items = serializers.ListField(
        child=_ResolveEntityItemSerializer(),
        allow_empty=True,
        max_length=200,
    )
