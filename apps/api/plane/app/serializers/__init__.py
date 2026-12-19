# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from .base import BaseSerializer
from .user import (
    UserSerializer,
    UserLiteSerializer,
    ChangePasswordSerializer,
    ResetPasswordSerializer,
    UserAdminLiteSerializer,
    UserMeSerializer,
    UserMeSettingsSerializer,
    ProfileSerializer,
    AccountSerializer,
)
from .workspace import (
    WorkSpaceSerializer,
    WorkSpaceMemberSerializer,
    WorkSpaceMemberInviteSerializer,
    WorkspaceLiteSerializer,
    WorkspaceThemeSerializer,
    PermissionSerializer,
    WorkspaceRoleSerializer,
    WorkspaceRolePermissionBindingSerializer,
    WorkspaceGroupSerializer,
    WorkspaceGroupMemberSerializer,
    WorkspaceGroupRoleSerializer,
    WorkspaceMemberAdminSerializer,
    WorkspaceMemberMeSerializer,
    WorkspaceMemberCustomRolesSerializer,
    WorkspaceMemberGroupsSerializer,
    WorkspaceUserPropertiesSerializer,
    WorkspaceUserLinkSerializer,
    WorkspaceRecentVisitSerializer,
    WorkspaceHomePreferenceSerializer,
    StickySerializer,
)
from .project import (
    ProjectSerializer,
    ProjectListSerializer,
    ProjectCloseSerializer,
    ProjectDetailSerializer,
    ProjectMemberSerializer,
    ProjectMemberInviteSerializer,
    ProjectIdentifierSerializer,
    ProjectLiteSerializer,
    ProjectMemberLiteSerializer,
    DeployBoardSerializer,
    ProjectMemberAdminSerializer,
    ProjectPublicMemberSerializer,
    ProjectMemberRoleSerializer,
    ProjectMemberPreferenceSerializer,
    ProjectRoleSerializer,
    ProjectGroupRoleSerializer,
    ProjectGroupSummarySerializer,
    ProjectGroupMemberOptionSerializer,
    ProjectRolePermissionBindingSerializer,
    ProjectPmsInfo,
)
from .state import StateSerializer, StateLiteSerializer
from .view import IssueViewSerializer, ViewIssueListSerializer
from .cycle import (
    CycleActivitySerializer,
    CycleCommentSerializer,
    CycleSerializer,
    CycleIssueSerializer,
    CycleOverdueRecordSerializer,
    CycleWriteSerializer,
    ProductCycleSerializer,
    CycleUserPropertiesSerializer,
)
from .asset import FileAssetSerializer
from .issue import (
    IssueCreateSerializer,
    IssueActivitySerializer,
    IssueCommentSerializer,
    ProjectUserPropertySerializer,
    IssueAssigneeSerializer,
    LabelSerializer,
    IssueSerializer,
    IssueFlatSerializer,
    IssueStateSerializer,
    IssueLinkSerializer,
    IssueIntakeSerializer,
    IssueLiteSerializer,
    IssueAttachmentSerializer,
    IssueSubscriberSerializer,
    IssueReactionSerializer,
    CommentReactionSerializer,
    IssueVoteSerializer,
    IssueRelationSerializer,
    RelatedIssueSerializer,
    IssuePublicSerializer,
    IssueDetailSerializer,
    IssueReactionLiteSerializer,
    IssueAttachmentLiteSerializer,
    IssueLinkLiteSerializer,
    IssueVersionDetailSerializer,
    IssueDescriptionVersionDetailSerializer,
    IssueListDetailSerializer,
)

from .module import (
    ModuleDetailSerializer,
    ModuleWriteSerializer,
    ModuleSerializer,
    ModuleIssueSerializer,
    ModuleLinkSerializer,
    ModuleUserPropertiesSerializer,
)

from .release import (
    ReleaseDetailSerializer,
    ReleaseWriteSerializer,
    ReleaseSerializer,
    ReleaseIssueSerializer,
    ReleaseLinkSerializer,
    ReleaseUserPropertiesSerializer,
    ReleaseOverdueRecordSerializer,
    ReleaseCommentSerializer,
    ReleaseActivitySerializer,
    ProductReleaseSerializer,
)

from .api import APITokenSerializer, APITokenReadSerializer

from .importer import ImporterSerializer

from .page import (
    PageSerializer,
    PageDetailSerializer,
    PageMoveSerializer,
    PageAttachmentSerializer,
    PageVersionSerializer,
    PageBinaryUpdateSerializer,
    PageVersionDetailSerializer,
)

from .estimate import (
    EstimateSerializer,
    EstimatePointSerializer,
    EstimateReadSerializer,
    WorkspaceEstimateSerializer,
)

from .intake import (
    IntakeSerializer,
    IntakeIssueSerializer,
    IssueStateIntakeSerializer,
    IntakeIssueLiteSerializer,
    IntakeIssueDetailSerializer,
)

from .analytic import AnalyticViewSerializer

from .notification import NotificationSerializer, UserNotificationPreferenceSerializer

from .exporter import ExporterHistorySerializer

from .webhook import WebhookSerializer, WebhookLogSerializer

from .favorite import UserFavoriteSerializer

from .draft import (
    DraftIssueCreateSerializer,
    DraftIssueSerializer,
    DraftIssueDetailSerializer,
)

from .qa import (
    TestPlanCreateUpdateSerializer,
    TestCaseRepositorySerializer,
    TestCaseRepositoryDetailSerializer,
    TestCaseCommentSerializer,
    TestCaseActivitySerializer,
)
from .changelog import ChangeLogSerializer, ChangeLogReadRequestSerializer
from .profile_metric import WorkspaceUserMetricItemSerializer, WorkspaceUserMetricQuerySerializer
from .requirement import (
    RequirementBatchSaveSerializer,
    RequirementCreateSerializer,
    RequirementFilterSerializer,
    RequirementImportSerializer,
    RequirementSerializer,
    RequirementSetModuleSerializer,
    RequirementStatusWriteSerializer,
    RequirementUpdateSerializer,
)
from .requirement_library import RequirementLibrarySerializer
from .requirement_module import (
    RequirementModuleSerializer,
    RequirementModuleWriteSerializer,
)
from .requirement_type import (
    RequirementTypeConfigurationWriteSerializer,
    RequirementTypeSerializer,
)
from .requirement_change import (
    RequirementBaselineEntrySerializer,
    RequirementBaselineSerializer,
    RequirementBaselineWriteSerializer,
    RequirementApprovalInboxSerializer,
    RequirementChangeActionSerializer,
    RequirementChangeApprovalSerializer,
    RequirementChangeItemSerializer,
    RequirementChangeRequestDetailSerializer,
    RequirementChangeRequestSerializer,
    RequirementChangeSubmitSerializer,
    RequirementProjectChangeSubmitSerializer,
    RequirementSchemaRevisionSerializer,
    RequirementVersionSerializer,
)
from .requirement_fill import (
    RequirementFillApplySerializer,
    RequirementFillPreviewSerializer,
)
from .requirement_copy import (
    RequirementCopySerializer,
    RequirementCopySourceItemSerializer,
)
