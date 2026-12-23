"""研发项目 → 简道云的出站回写（仅修改已绑定项目），在项目更新事务提交后投递。

- 只在网关 / 简道云连不上（INTEGRATION_REMOTE_UNREACHABLE）时重试，指数退避 5 次（约 1/2/4/8/16 分钟）；
- 任务只带变更的字段名，发送时从库里读最新值：连续几次修改排队时后到的任务自然发出最新值。
"""

import logging

from celery import shared_task
from django.conf import settings

from plane.db.models import Project
from plane.integrations import project_sync
from plane.integrations.base import IntegrationError
from plane.integrations.jiandaoyun import update_entry_row
from plane.utils.exception_logger import log_exception

logger = logging.getLogger("plane")

MAX_RETRIES = 5
RETRY_BASE_SECONDS = 60


def _load(project_id):
    project = (
        Project.all_objects.select_related(
            "business_unit",
            "status",
            "project_type",
            "business_category",
        )
        .filter(pk=project_id)
        .first()
    )
    if not project_sync.is_bound(project):
        return None
    return project


@shared_task(bind=True, max_retries=MAX_RETRIES)
def push_rd_project_update(self, project_id, fields):
    project = _load(project_id)
    if project is None or not project_sync.is_push_enabled():
        return
    try:
        values = project_sync.to_remote_values(project, fields)
        if not values:
            return
        update_entry_row(
            settings.JIANDAOYUN_API_UPDATE_BASE_URL,
            settings.JIANDAOYUN_RD_PROJECT_APP_ID,
            settings.JIANDAOYUN_RD_PROJECT_ENTRY_ID,
            project.external_id,
            values,
        )
    except IntegrationError as exc:
        if exc.code == "INTEGRATION_REMOTE_UNREACHABLE" and self.request.retries < MAX_RETRIES:
            raise self.retry(exc=exc, countdown=RETRY_BASE_SECONDS * (2**self.request.retries))
        logger.warning("rd_project push failed: project=%s code=%s detail=%s", project_id, exc.code, exc.detail)
        return
    except Exception as exc:  # noqa: BLE001
        log_exception(exc)
        return
    logger.info(
        "rd_project pushed to jiandaoyun: project=%s external_id=%s fields=%s",
        project_id,
        project.external_id,
        list(values.keys()),
    )
