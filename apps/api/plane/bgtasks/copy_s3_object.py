# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import base64
import uuid
import requests
from bs4 import BeautifulSoup

# Django imports
from django.conf import settings

# Module imports
from plane.db.models import FileAsset, Page, Issue
from plane.utils.asset_upload import build_asset_metadata
from plane.utils.exception_logger import log_exception
from plane.settings.storage import S3Storage
from celery import shared_task
from plane.utils.url import normalize_url_path


def get_entity_id_field(entity_type, entity_id):
    entity_mapping = {
        FileAsset.EntityTypeContext.WORKSPACE_LOGO: {"workspace_id": entity_id},
        FileAsset.EntityTypeContext.PROJECT_COVER: {"project_id": entity_id},
        FileAsset.EntityTypeContext.USER_AVATAR: {"user_id": entity_id},
        FileAsset.EntityTypeContext.USER_COVER: {"user_id": entity_id},
        FileAsset.EntityTypeContext.ISSUE_ATTACHMENT: {"issue_id": entity_id},
        FileAsset.EntityTypeContext.ISSUE_DESCRIPTION: {"issue_id": entity_id},
        FileAsset.EntityTypeContext.PAGE_DESCRIPTION: {"page_id": entity_id},
        FileAsset.EntityTypeContext.PAGE_ATTACHMENT: {"page_id": entity_id},
        FileAsset.EntityTypeContext.COMMENT_DESCRIPTION: {"comment_id": entity_id},
        FileAsset.EntityTypeContext.DRAFT_ISSUE_DESCRIPTION: {"draft_issue_id": entity_id},
        FileAsset.EntityTypeContext.CASE_ATTACHMENT: {"case_id": entity_id},
    }
    return entity_mapping.get(entity_type, {})


def extract_asset_ids(html, tag, attr="src"):
    try:
        soup = BeautifulSoup(html, "html.parser")
        return [el.get(attr) for el in soup.find_all(tag) if el.get(attr)]
    except Exception as e:
        log_exception(e)
        return []


def replace_asset_ids(html, tag, duplicated_assets, attr="src"):
    try:
        soup = BeautifulSoup(html, "html.parser")
        for mention_tag in soup.find_all(tag):
            for asset in duplicated_assets:
                if mention_tag.get(attr) == asset["old_asset_id"]:
                    mention_tag[attr] = asset["new_asset_id"]
        return str(soup)
    except Exception as e:
        log_exception(e)
        return html


def update_description(entity, duplicated_assets, tag, attr="src"):
    updated_html = replace_asset_ids(entity.description_html, tag, duplicated_assets, attr=attr)
    entity.description_html = updated_html
    entity.save(update_fields=["description_html", "updated_at"])
    return updated_html


# Get the description binary and description from the live server
def sync_with_external_service(entity_name, description_html):
    try:
        data = {
            "description_html": description_html,
            "variant": "document" if entity_name == "PAGE" else "rich",
        }

        live_url = settings.LIVE_URL
        if not live_url:
            return {}

        url = normalize_url_path(f"{live_url}/convert-document/")
        headers = {}
        live_secret = getattr(settings, "LIVE_SERVER_SECRET_KEY", "") or ""
        if live_secret:
            headers["live-server-secret-key"] = live_secret

        response = requests.post(url, json=data, headers=headers or None, timeout=15)
        if response.status_code == 200:
            return response.json()
    except requests.RequestException as e:
        log_exception(e)
    return {}


def copy_assets(entity, entity_identifier, project_id, asset_ids, user_id):
    valid_ids = []
    for raw_id in asset_ids or []:
        try:
            valid_ids.append(str(uuid.UUID(str(raw_id))))
        except (ValueError, TypeError, AttributeError):
            continue
    if not valid_ids:
        return []

    duplicated_assets = []
    workspace = entity.workspace
    storage = S3Storage()
    original_assets = FileAsset.objects.filter(workspace=workspace, project_id=project_id, id__in=valid_ids)

    for original_asset in original_assets:
        # save() 钩子按 entity_type + 新 entity_identifier 自动落 path/filename
        duplicated_asset = FileAsset.objects.create(
            attributes={
                "name": original_asset.attributes.get("name"),
                "type": original_asset.attributes.get("type"),
                "size": original_asset.attributes.get("size"),
            },
            size=original_asset.size,
            workspace=workspace,
            created_by_id=user_id,
            entity_type=original_asset.entity_type,
            project_id=project_id,
            storage_metadata=original_asset.storage_metadata,
            network_zone=original_asset.network_zone,
            **get_entity_id_field(original_asset.entity_type, entity_identifier),
        )
        storage.copy_object(
            original_asset.storage_key,
            duplicated_asset.storage_key,
            metadata=build_asset_metadata(duplicated_asset),
            content_type=original_asset.attributes.get("type"),
        )
        duplicated_assets.append(
            {
                "new_asset_id": str(duplicated_asset.id),
                "old_asset_id": str(original_asset.id),
            }
        )
    if duplicated_assets:
        FileAsset.objects.filter(pk__in=[item["new_asset_id"] for item in duplicated_assets]).update(is_uploaded=True)

    return duplicated_assets


@shared_task
def copy_s3_objects_of_description_and_assets(
    entity_name, entity_identifier, project_id, slug, user_id, source_entity_identifier=None
):
    """
    Step 1: Extract asset ids from the description_html of the entity
    Step 2: Duplicate the assets (including PAGE_ATTACHMENT when duplicating a page)
    Step 3: Update the description_html of the entity with the new asset ids
    Step 4: Request the live server to generate the description_binary and description for the entity
    """
    try:
        model_class = {"PAGE": Page, "ISSUE": Issue}.get(entity_name)
        if not model_class:
            raise ValueError(f"Unsupported entity_name: {entity_name}")

        entity = model_class.objects.get(id=entity_identifier)
        image_asset_ids = extract_asset_ids(entity.description_html, "image-component", attr="src")
        duplicated_images = copy_assets(entity, entity_identifier, project_id, image_asset_ids, user_id)
        updated_html = update_description(entity, duplicated_images, "image-component", attr="src")

        if entity_name == "PAGE":
            inline_file_ids = extract_asset_ids(updated_html, "file-attachment-component", attr="asset-id")
            extra_attachment_ids = []
            if source_entity_identifier:
                extra_attachment_ids = [
                    str(aid)
                    for aid in FileAsset.objects.filter(
                        workspace_id=entity.workspace_id,
                        project_id=project_id,
                        page_id=source_entity_identifier,
                        entity_type=FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
                        is_uploaded=True,
                        is_deleted=False,
                    ).values_list("id", flat=True)
                ]
            all_file_ids = list(dict.fromkeys([*inline_file_ids, *extra_attachment_ids]))
            if all_file_ids:
                duplicated_files = copy_assets(entity, entity_identifier, project_id, all_file_ids, user_id)
                updated_html = update_description(
                    entity, duplicated_files, "file-attachment-component", attr="asset-id"
                )

        external_data = sync_with_external_service(entity_name, updated_html)

        if external_data:
            entity.description_json = external_data.get("description_json")
            entity.description_binary = base64.b64decode(external_data.get("description_binary"))
            entity.save(update_fields=["description_json", "description_binary", "updated_at"])

        return
    except Exception as e:
        log_exception(e)
        return []
