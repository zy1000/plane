# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import json


# Third party imports
from celery import shared_task

# Django imports
from django.utils import timezone

# Module imports
from plane.db.models import Page, PageVersion
from plane.utils.exception_logger import log_exception

PAGE_VERSION_TASK_TIMEOUT = 600
MAX_AUTO_PAGE_VERSIONS = 30


def prune_auto_page_versions(page_id):
    """仅淘汰超出上限的自动快照，命名版本（is_named=True）永久保留。"""
    overflow_ids = list(
        PageVersion.objects.filter(page_id=page_id, is_named=False)
        .order_by("-last_saved_at")
        .values_list("id", flat=True)[MAX_AUTO_PAGE_VERSIONS:]
    )
    if overflow_ids:
        PageVersion.objects.filter(id__in=overflow_ids).delete()


@shared_task
def track_page_version(page_id, existing_instance, user_id):
    try:
        # Get the page
        page = Page.objects.get(id=page_id)
        if page.is_folder:
            return

        # Get the current instance
        current_instance = json.loads(existing_instance) if existing_instance is not None else {}
        sub_pages = {}

        # Create or update auto snapshot if description_html changed
        if current_instance.get("description_html") != page.description_html:
            # 仅检查最新一条记录：若最新记录是手动命名版本，绝不覆盖，必须新建自动快照
            latest_version = (
                PageVersion.objects.filter(page_id=page_id)
                .order_by("-last_saved_at")
                .first()
            )

            if (
                latest_version
                and not latest_version.is_named
                and str(latest_version.owned_by_id) == str(user_id)
                and (timezone.now() - latest_version.last_saved_at).total_seconds() <= PAGE_VERSION_TASK_TIMEOUT
            ):
                latest_version.description_html = page.description_html
                latest_version.description_binary = page.description_binary
                latest_version.description_json = page.description_json
                latest_version.description_stripped = page.description_stripped
                latest_version.sub_pages_data = sub_pages
                latest_version.save(
                    update_fields=[
                        "description_html",
                        "description_binary",
                        "description_json",
                        "description_stripped",
                        "sub_pages_data",
                        "updated_at",
                    ]
                )
            else:
                PageVersion.objects.create(
                    page_id=page_id,
                    workspace_id=page.workspace_id,
                    is_named=False,
                    version_name="",
                    version_note="",
                    description_json=page.description_json,
                    description_html=page.description_html,
                    description_binary=page.description_binary,
                    description_stripped=page.description_stripped,
                    owned_by_id=user_id,
                    last_saved_at=timezone.now(),
                    sub_pages_data=sub_pages,
                )

            prune_auto_page_versions(page_id)

        return
    except Page.DoesNotExist:
        return
    except Exception as e:
        log_exception(e)
        return
