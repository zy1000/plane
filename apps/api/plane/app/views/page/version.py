# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import base64
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response

from ..base import BaseAPIView
from plane.app.permissions import ProjectPagePermission
from plane.app.serializers import (
    PageDetailSerializer,
    PageVersionDetailSerializer,
    PageVersionSerializer,
)
from plane.bgtasks.copy_s3_object import (
    copy_s3_objects_of_description_and_assets,
    sync_with_external_service,
)
from plane.bgtasks.page_transaction_task import page_transaction
from plane.bgtasks.page_version_task import prune_auto_page_versions
from plane.db.models import Page, PageVersion, ProjectPage
from plane.utils.content_validator import validate_binary_data, validate_html_content
from plane.utils.page_errors import PAGE_UNTITLED_NAME, PageErrorCode, page_error_response
from plane.utils.page_relations import sync_page_entity_relations
from plane.utils.page_tree import get_scoped_page


class PageVersionEndpoint(BaseAPIView):
    permission_classes = [ProjectPagePermission]

    def get(self, request, slug, project_id, page_id, pk=None):
        if pk:
            page_version = (
                PageVersion.objects.select_related("owned_by")
                .filter(workspace__slug=slug, page_id=page_id, pk=pk)
                .first()
            )
            if page_version is None:
                return Response({"error": "版本记录不存在"}, status=status.HTTP_404_NOT_FOUND)

            previous_version = (
                PageVersion.objects.select_related("owned_by")
                .filter(workspace__slug=slug, page_id=page_id)
                .filter(
                    Q(last_saved_at__lt=page_version.last_saved_at)
                    | Q(last_saved_at=page_version.last_saved_at, created_at__lt=page_version.created_at)
                )
                .exclude(pk=page_version.pk)
                .defer("description_binary", "description_json")
                .order_by("-last_saved_at", "-created_at")
                .first()
            )
            serializer = PageVersionDetailSerializer(
                page_version,
                context={"previous_version": previous_version},
            )
            return Response(serializer.data, status=status.HTTP_200_OK)

        qs = (
            PageVersion.objects.filter(workspace__slug=slug, page_id=page_id)
            .select_related("owned_by")
            .defer(
                "description_binary",
                "description_html",
                "description_json",
            )
        )
        if request.query_params.get("filter") == "named":
            qs = qs.filter(is_named=True)

        page_versions = qs.order_by("-last_saved_at", "-created_at")
        serializer = PageVersionSerializer(page_versions, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def post(self, request, slug, project_id, page_id, pk=None):
        """
        - POST /versions/：手动创建一个永久保留的命名版本（飞书同款「创建版本」）。
        - POST /versions/<pk>/restore/：将文档无损还原到指定历史版本（还原前自动留存当前状态快照）。
        """
        page = getattr(request, "_target_page", None) or get_scoped_page(slug, project_id, page_id)
        if page is None or page.is_folder:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if page.is_locked:
            return page_error_response(PageErrorCode.VERSION_LOCKED, status.HTTP_400_BAD_REQUEST)
        if page.archived_at is not None:
            return page_error_response(PageErrorCode.VERSION_ARCHIVED, status.HTTP_400_BAD_REQUEST)

        # 1. 创建命名版本
        if not pk:
            version_name = (request.data.get("version_name") or "").strip()
            version_note = (request.data.get("version_note") or "").strip()
            if not version_name:
                return Response({"error": "请输入版本名称"}, status=status.HTTP_400_BAD_REQUEST)
            if len(version_name) > 120:
                return Response({"error": "版本名称长度不能超过 120 个字符"}, status=status.HTTP_400_BAD_REQUEST)

            snapshot_html = page.description_html or "<p></p>"
            snapshot_json = page.description_json or {}
            snapshot_binary = page.description_binary

            # 允许前端附带当前实时画布最新正文（避免协同 3 秒 debounce 尚未落盘时的最新修改丢失）
            raw_html = request.data.get("description_html")
            if isinstance(raw_html, str) and raw_html.strip():
                ok, err_msg, clean_html = validate_html_content(raw_html)
                if not ok:
                    return Response({"error": err_msg}, status=status.HTTP_400_BAD_REQUEST)
                snapshot_html = clean_html if clean_html is not None else raw_html

            raw_json = request.data.get("description_json")
            if isinstance(raw_json, dict):
                snapshot_json = raw_json

            raw_binary = request.data.get("description_binary")
            if isinstance(raw_binary, str) and raw_binary.strip():
                try:
                    decoded = base64.b64decode(raw_binary)
                    ok_bin, _ = validate_binary_data(decoded)
                    if ok_bin:
                        snapshot_binary = decoded
                except Exception:
                    pass

            created = PageVersion.objects.create(
                page_id=page.id,
                workspace_id=page.workspace_id,
                owned_by=request.user,
                created_by=request.user,
                updated_by=request.user,
                is_named=True,
                version_name=version_name,
                version_note=version_note,
                last_saved_at=timezone.now(),
                description_html=snapshot_html,
                description_json=snapshot_json,
                description_binary=snapshot_binary,
            )
            return Response(PageVersionSerializer(created).data, status=status.HTTP_201_CREATED)

        # 2. 无损还原到指定历史版本
        target_version = PageVersion.objects.filter(
            workspace__slug=slug, page_id=page_id, pk=pk
        ).first()
        if target_version is None:
            return Response({"error": "目标历史版本不存在"}, status=status.HTTP_404_NOT_FOUND)

        old_html = page.description_html
        # 还原前若当前正文与最新快照内容不同，先自动保存一条保护快照，可随时撤回
        latest_version = (
            PageVersion.objects.filter(page_id=page.id).order_by("-last_saved_at", "-created_at").first()
        )
        if latest_version is None or latest_version.description_html != page.description_html:
            PageVersion.objects.create(
                page_id=page.id,
                workspace_id=page.workspace_id,
                owned_by=request.user,
                created_by=request.user,
                updated_by=request.user,
                is_named=False,
                version_name="",
                version_note="",
                last_saved_at=timezone.now(),
                description_html=page.description_html,
                description_json=page.description_json,
                description_binary=page.description_binary,
                description_stripped=page.description_stripped,
            )

        restored_html = target_version.description_html or "<p></p>"
        restored_json = target_version.description_json or {}
        restored_binary = target_version.description_binary

        converted = sync_with_external_service("PAGE", restored_html)
        if converted and converted.get("description_binary"):
            try:
                restored_binary = base64.b64decode(converted["description_binary"])
                if converted.get("description_json"):
                    restored_json = converted["description_json"]
            except Exception:
                pass

        page.description_html = restored_html
        page.description_json = restored_json
        page.description_binary = restored_binary
        page.updated_by = request.user
        page.save(
            update_fields=[
                "description_html",
                "description_json",
                "description_binary",
                "updated_by",
                "updated_at",
            ]
        )

        # 还原后记录一条最新自动快照，且仅清理自动快照，绝不淘汰命名版本
        PageVersion.objects.create(
            page_id=page.id,
            workspace_id=page.workspace_id,
            owned_by=request.user,
            created_by=request.user,
            updated_by=request.user,
            is_named=False,
            version_name="",
            version_note="",
            last_saved_at=timezone.now(),
            description_html=page.description_html,
            description_json=page.description_json,
            description_binary=page.description_binary,
            description_stripped=page.description_stripped,
        )
        prune_auto_page_versions(page.id)

        sync_page_entity_relations(page, project_id=project_id, actor_id=request.user.id)
        page_transaction.delay(
            new_description_html=restored_html,
            old_description_html=old_html,
            page_id=page.id,
        )

        return Response(PageDetailSerializer(page).data, status=status.HTTP_200_OK)

    def patch(self, request, slug, project_id, page_id, pk=None):
        """编辑版本名称/说明、将自动快照标记为命名版本，或取消命名版本标记（不删除历史快照）。"""
        if not pk:
            return Response({"error": "缺少目标版本 ID"}, status=status.HTTP_400_BAD_REQUEST)

        page = getattr(request, "_target_page", None) or get_scoped_page(slug, project_id, page_id)
        if page is None or page.is_folder:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if page.is_locked:
            return page_error_response(PageErrorCode.VERSION_EDIT_LOCKED, status.HTTP_400_BAD_REQUEST)

        version = (
            PageVersion.objects.select_related("owned_by")
            .filter(workspace__slug=slug, page_id=page_id, pk=pk)
            .first()
        )
        if version is None:
            return Response({"error": "版本记录不存在"}, status=status.HTTP_404_NOT_FOUND)

        is_named = request.data.get("is_named", version.is_named)
        if isinstance(is_named, str):
            is_named = is_named.lower() in {"true", "1", "yes"}

        if is_named:
            version_name = (request.data.get("version_name") or "").strip()
            version_note = (request.data.get("version_note") or "").strip()
            if not version_name:
                return Response({"error": "请输入版本名称"}, status=status.HTTP_400_BAD_REQUEST)
            if len(version_name) > 120:
                return Response({"error": "版本名称长度不能超过 120 个字符"}, status=status.HTTP_400_BAD_REQUEST)
            version.is_named = True
            version.version_name = version_name
            version.version_note = version_note
        else:
            version.is_named = False
            version.version_name = ""
            version.version_note = ""

        version.updated_by = request.user
        version.save(
            update_fields=[
                "is_named",
                "version_name",
                "version_note",
                "updated_by",
                "updated_at",
            ]
        )
        return Response(PageVersionSerializer(version).data, status=status.HTTP_200_OK)


class PageVersionCopyEndpoint(BaseAPIView):
    """将历史版本另存为一篇同目录的新文档副本，不打断他人实时协同编辑。"""

    permission_classes = [ProjectPagePermission]

    def post(self, request, slug, project_id, page_id, pk=None):
        if not pk:
            return Response({"error": "缺少目标版本 ID"}, status=status.HTTP_400_BAD_REQUEST)

        source_page = getattr(request, "_target_page", None) or get_scoped_page(slug, project_id, page_id)
        if source_page is None or source_page.is_folder:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if source_page.access == Page.PRIVATE_ACCESS and source_page.owned_by_id != request.user.id:
            return page_error_response(PageErrorCode.VERSION_PRIVATE_FORBIDDEN, status.HTTP_403_FORBIDDEN)

        target_version = PageVersion.objects.filter(
            workspace__slug=slug, page_id=page_id, pk=pk
        ).first()
        if target_version is None:
            return Response({"error": "目标历史版本不存在"}, status=status.HTTP_404_NOT_FOUND)

        raw_name = (request.data.get("name") or "").strip()
        if not raw_name:
            suffix = target_version.version_name or "历史版本"
            raw_name = f"{source_page.name or PAGE_UNTITLED_NAME}（{suffix} 副本）"
        if len(raw_name) > 255:
            raw_name = raw_name[:255]

        restored_html = target_version.description_html or "<p></p>"
        restored_json = target_version.description_json or {}

        new_page = Page.objects.create(
            workspace_id=source_page.workspace_id,
            name=raw_name,
            description_html=restored_html,
            description_json=restored_json,
            description_binary=None,
            owned_by=request.user,
            access=source_page.access,
            color=source_page.color,
            parent_id=source_page.parent_id
            if not (source_page.parent and source_page.parent.archived_at)
            else None,
            is_folder=False,
            sort_order=source_page.sort_order + 250.0,
            view_props=source_page.view_props,
            logo_props=source_page.logo_props,
            created_by=request.user,
            updated_by=request.user,
        )

        ProjectPage.objects.create(
            workspace_id=new_page.workspace_id,
            project_id=project_id,
            page_id=new_page.id,
            created_by_id=request.user.id,
            updated_by_id=request.user.id,
        )

        # 为副本自动留存初始命名基线
        source_label = target_version.version_name or (
            target_version.last_saved_at.strftime("%Y-%m-%d %H:%M") if target_version.last_saved_at else "历史快照"
        )
        PageVersion.objects.create(
            page_id=new_page.id,
            workspace_id=new_page.workspace_id,
            owned_by=request.user,
            created_by=request.user,
            updated_by=request.user,
            is_named=True,
            version_name="V1.0 副本基线",
            version_note=f"由「{source_page.name or PAGE_UNTITLED_NAME}」的 {source_label} 另存创建",
            last_saved_at=timezone.now(),
            description_html=restored_html,
            description_json=restored_json,
        )

        # 同步记录引用并复制历史版本正文引用的图片和内联附件，避免副本附件显示已删除或跨文档失效
        sync_page_entity_relations(new_page, project_id=project_id, actor_id=request.user.id)
        page_transaction.delay(
            new_description_html=restored_html,
            old_description_html=None,
            page_id=new_page.id,
        )
        copy_s3_objects_of_description_and_assets.delay(
            entity_name="PAGE",
            entity_identifier=new_page.id,
            project_id=project_id,
            slug=slug,
            user_id=request.user.id,
        )

        return Response(PageDetailSerializer(new_page).data, status=status.HTTP_201_CREATED)
