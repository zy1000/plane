"""产品 → 简道云的出站回写（仅修改已绑定产品），在产品更新事务提交后投递。

- 只在网关 / 简道云连不上（INTEGRATION_REMOTE_UNREACHABLE）时重试，指数退避 5 次（约 1/2/4/8/16 分钟）；
- 任务只带变更的字段名，发送时从库里读最新值：连续几次修改排队时后到的任务自然发出最新值。
"""

import logging

from celery import shared_task
from django.conf import settings

from plane.db.models import Product
from plane.integrations import product_sync
from plane.integrations.base import IntegrationError
from plane.integrations.jiandaoyun import update_entry_row
from plane.utils.exception_logger import log_exception

logger = logging.getLogger("plane")

MAX_RETRIES = 5
RETRY_BASE_SECONDS = 60


def _load(product_id):
    product = (
        Product.all_objects.select_related(
            "category",
            "status",
            "hardware_level",
            "structure_level",
            "software_level",
        )
        .filter(pk=product_id)
        .first()
    )
    if not product_sync.is_bound(product):
        return None
    return product


@shared_task(bind=True, max_retries=MAX_RETRIES)
def push_product_update(self, product_id, fields):
    product = _load(product_id)
    if product is None or not product_sync.is_push_enabled():
        return
    try:
        values = product_sync.to_remote_values(product, fields)
        if not values:
            return
        update_entry_row(
            settings.JIANDAOYUN_API_UPDATE_BASE_URL,
            settings.JIANDAOYUN_PRODUCT_APP_ID,
            settings.JIANDAOYUN_PRODUCT_ENTRY_ID,
            product.external_id,
            values,
        )
    except IntegrationError as exc:
        if exc.code == "INTEGRATION_REMOTE_UNREACHABLE" and self.request.retries < MAX_RETRIES:
            raise self.retry(exc=exc, countdown=RETRY_BASE_SECONDS * (2**self.request.retries))
        logger.warning("product push failed: product=%s code=%s detail=%s", product_id, exc.code, exc.detail)
        return
    except Exception as exc:  # noqa: BLE001
        log_exception(exc)
        return
    logger.info(
        "product pushed to jiandaoyun: product=%s external_id=%s fields=%s",
        product_id,
        product.external_id,
        list(values.keys()),
    )
