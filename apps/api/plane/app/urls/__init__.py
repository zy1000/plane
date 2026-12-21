# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from .analytic import urlpatterns as analytic_urls
from .api import urlpatterns as api_urls
from .asset import urlpatterns as asset_urls
from .cycle import urlpatterns as cycle_urls
from .estimate import urlpatterns as estimate_urls
from .external import urlpatterns as external_urls
from .intake import urlpatterns as intake_urls
from .issue import urlpatterns as issue_urls
from .module import urlpatterns as module_urls
from .release import urlpatterns as release_urls
from .notification import urlpatterns as notification_urls
from .notify import urlpatterns as notify_urls
from .page import urlpatterns as page_urls
from .project import urlpatterns as project_urls
from .product import urlpatterns as product_urls
from .data_dictionary import urlpatterns as data_dictionary_urls
from .external_integration import urlpatterns as external_integration_urls
from .department import urlpatterns as department_urls
from .job_role import urlpatterns as job_role_urls
from .requirement import urlpatterns as requirement_urls
from .stage_review import urlpatterns as stage_review_urls
from .stage_type import urlpatterns as stage_type_urls
from .product_category import urlpatterns as product_category_urls
from .dev_mode import urlpatterns as dev_mode_urls
from .search import urlpatterns as search_urls
from .state import urlpatterns as state_urls
from .user import urlpatterns as user_urls
from .views import urlpatterns as view_urls
from .webhook import urlpatterns as webhook_urls
from .workspace import urlpatterns as workspace_urls
from .timezone import urlpatterns as timezone_urls
from .exporter import urlpatterns as exporter_urls
from .custom import urlpatterns as custom_urls
from .issue_type import urlpatterns as issue_type_urls
from .issue_scheme import urlpatterns as issue_scheme_urls
from .qa import urlpatterns as qa_urls
from .project_stage import urlpatterns as project_stage_urls
from .risk import urlpatterns as risk_urls
from .customer_requirement import urlpatterns as customer_requirement_urls
from .requirement_clarification import urlpatterns as requirement_clarification_urls
from .filestore import urlpatterns as filestore_urls
from .changelog import urlpatterns as changelog_urls
from .workflow import urlpatterns as workflow_urls
from .timesheet import urlpatterns as timesheet_urls
from .no_auth import urlpatterns as no_auth_urls

urlpatterns = [
    *analytic_urls,
    *asset_urls,
    *cycle_urls,
    *estimate_urls,
    *external_urls,
    *intake_urls,
    *issue_urls,
    *module_urls,
    *release_urls,
    *notification_urls,
    *notify_urls,
    *page_urls,
    *project_urls,
    *product_urls,
    *data_dictionary_urls,
    *external_integration_urls,
    *department_urls,
    *job_role_urls,
    *requirement_urls,
    *stage_review_urls,
    *stage_type_urls,
    *product_category_urls,
    *dev_mode_urls,
    *search_urls,
    *state_urls,
    *user_urls,
    *view_urls,
    *workspace_urls,
    *api_urls,
    *webhook_urls,
    *timezone_urls,
    *custom_urls,
    *issue_type_urls,
    *issue_scheme_urls,
    *exporter_urls,
    *qa_urls,
    *project_stage_urls,
    *risk_urls,
    *customer_requirement_urls,
    *requirement_clarification_urls,
    *filestore_urls,
    *changelog_urls,
    *workflow_urls,
    *timesheet_urls,
    *no_auth_urls,
]
