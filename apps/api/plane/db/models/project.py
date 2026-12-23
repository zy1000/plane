# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import pytz
from decimal import Decimal
from uuid import uuid4

# Django imports
from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models, transaction
from django.db.models import Q

# Module imports
from plane.db.mixins import AuditModel, SoftDeletionManager

from .base import BaseModel

def validate_estimated_hours_half_step(value):
    """预估工时必须为 0.5 小时的整数倍（如 100、100.5、101）。"""
    if value is None:
        return
    d = value if isinstance(value, Decimal) else Decimal(str(value))
    doubled = d * Decimal("2")
    if doubled % Decimal("1") != Decimal("0"):
        raise ValidationError(
            "Estimated hours must be in 0.5 hour increments (e.g. 100, 100.5, 101).",
            code="estimated_hours_half_step",
        )


class SoftProjectManager(SoftDeletionManager):
    def get_queryset(self):
        return super().get_queryset().filter(is_template=False)


def get_default_props():
    return {
        "filters": {
            "priority": None,
            "state": None,
            "state_group": None,
            "assignees": None,
            "created_by": None,
            "labels": None,
            "start_date": None,
            "target_date": None,
            "subscriber": None,
        },
        "display_filters": {
            "group_by": None,
            "order_by": "-created_at",
            "type": None,
            "sub_issue": True,
            "show_empty_groups": True,
            "layout": "list",
            "calendar_date_range": "",
        },
    }


def get_default_preferences():
    return {"pages": {"block_display": True}, "navigation": {"default_tab": "work_items", "hide_in_more_menu": []}}


class Project(BaseModel):
    name = models.CharField(max_length=255, verbose_name="Project Name")
    description = models.TextField(verbose_name="Project Description", blank=True)
    description_text = models.JSONField(verbose_name="Project Description RT", blank=True, null=True)
    description_html = models.JSONField(verbose_name="Project Description HTML", blank=True, null=True)
    workspace = models.ForeignKey("db.WorkSpace", on_delete=models.CASCADE, related_name="workspace_project")
    identifier = models.CharField(max_length=12, verbose_name="Project Identifier", db_index=True)
    default_assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="default_assignee",
        null=True,
        blank=True,
    )
    project_lead = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="project_lead",
        null=True,
        blank=True,
    )
    emoji = models.CharField(max_length=255, null=True, blank=True)
    icon_prop = models.JSONField(null=True)
    module_view = models.BooleanField(default=True)
    cycle_view = models.BooleanField(default=True)
    issue_views_view = models.BooleanField(default=True)
    page_view = models.BooleanField(default=True)
    intake_view = models.BooleanField(default=True)
    # 0387 新增。发布 tab 此前跟着 module_view 走，评审 tab 恒显示；有了研发模式的
    # 组件开关，这两个组件必须各有自己的项目位，否则模式开了项目也关不掉。
    release_view = models.BooleanField(default=True)
    review_view = models.BooleanField(default=True)
    is_time_tracking_enabled = models.BooleanField(default=False)
    is_issue_type_enabled = models.BooleanField(default=False)
    # 研发模式：必选、创建后不可改（ProjectSerializer.validate 拦 PATCH）。
    # RESTRICT 同上面的字典 FK：直接删被引用的模式会报错，真正的保护在
    # DevModeViewSet.destroy 的引用检查（count_projects_using）。
    # related_name="projects" 是那个检查点约定的名字，别改。
    dev_mode = models.ForeignKey(
        "db.DevMode",
        on_delete=models.RESTRICT,
        related_name="projects",
        verbose_name="研发模式",
    )
    # 项目当前使用的工作项方案：指向工作区的类型库 = 跟随研发模式（只看得到模式关联的类型），
    # 指向自己的项目方案 = 项目自定义。由 save() 取 dev_mode.issue_scheme / 由脱离接口换，任何项目接口都不能直接写。
    # related_name="projects" 是按项目取类型 / 状态的查询约定（scheme__projects=<project_id>），别改。
    issue_scheme = models.ForeignKey(
        "db.IssueScheme",
        on_delete=models.RESTRICT,
        related_name="projects",
        verbose_name="工作项方案",
    )
    cover_image = models.TextField(blank=True, null=True)
    cover_image_asset = models.ForeignKey(
        "db.FileAsset",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="project_cover_image",
    )
    estimate = models.ForeignKey("db.Estimate", on_delete=models.SET_NULL, related_name="projects", null=True)
    archive_in = models.IntegerField(default=0, validators=[MinValueValidator(0), MaxValueValidator(12)])
    close_in = models.IntegerField(default=0, validators=[MinValueValidator(0), MaxValueValidator(12)])
    logo_props = models.JSONField(default=dict)
    default_state = models.ForeignKey("db.State", on_delete=models.SET_NULL, null=True, related_name="default_state")
    archived_at = models.DateTimeField(null=True)
    # timezone
    TIMEZONE_CHOICES = tuple(zip(pytz.common_timezones, pytz.common_timezones))
    timezone = models.CharField(max_length=255, default="UTC", choices=TIMEZONE_CHOICES)
    # external_id for imports
    external_source = models.CharField(max_length=255, null=True, blank=True)
    external_id = models.CharField(max_length=255, blank=True, null=True)

    is_template = models.BooleanField(default=False)
    estimated_hours = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=100,
        validators=[
            MinValueValidator(Decimal("0")),
            validate_estimated_hours_half_step,
        ],
        verbose_name="Estimated Hours",
        help_text="Total estimated working hours for this project (default: 100h)",
    )
    pms_project_name = models.CharField(max_length=255, null=True, blank=True)
    # 简道云「研发项目」的研发项目编号（rd_proj_no，形如 代号-YYNNN），同步来的项目每次覆盖；本地自建的可空
    rd_project_no = models.CharField(max_length=255, null=True, blank=True, verbose_name="研发项目编号")

    # ---- 0348 扩展字段，口径与 Product 0347 逐条对应 ----
    # 项目代号：非空 check（见 Meta.constraints）；save() 在空时回落 name。
    # 0415 起允许重复：简道云一个代号下挂多个研发项目。
    code = models.CharField(max_length=255, verbose_name="项目代号")
    # 字典 FK：DB 允许空（迁移前的存量项目为空，前端编辑时强制补齐），
    # API 层 status / project_type 必填、business_unit / business_category 选填。
    # RESTRICT 而非 PROTECT：直接删被引用的字典值同样报错，但整个工作区硬删时
    # Project 与 DataDictionaryItem 同批级联可以通过。真正的保护在
    # DataDictionaryItemViewSet.destroy 的引用检查（utils/data_dictionary.py::is_item_in_use）。
    business_unit = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.RESTRICT,
        null=True,
        blank=True,
        related_name="projects_by_business_unit",
        verbose_name="所属BU",
    )
    status = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.RESTRICT,
        null=True,
        blank=True,
        related_name="projects_by_status",
        verbose_name="项目状态",
    )
    project_type = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.RESTRICT,
        null=True,
        blank=True,
        related_name="projects_by_project_type",
        verbose_name="项目类型",
    )
    # 0417 取代原 product_type（产品类型）列；简道云「研发项目」的 busi_type 同步过来
    business_category = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.RESTRICT,
        null=True,
        blank=True,
        related_name="projects_by_business_category",
        verbose_name="业务分类",
    )
    # 只要求工作区活跃成员，不进 ProjectMember（与 Product.project_lead 同口径；
    # 注意不同于本模型的 project_lead —— 那个会在创建时被加成项目管理员）
    product_manager = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="product_manager_projects",
        verbose_name="研发产品经理",
    )
    start_date = models.DateField(null=True, blank=True, verbose_name="开始日期")
    end_date = models.DateField(null=True, blank=True, verbose_name="完成日期")
    # 列表「关闭项目」时记录（0433）；end_date 是计划完成日期，逾期判断看它，别混用。重新开启时清空。
    actual_end_date = models.DateField(null=True, blank=True, verbose_name="实际完成日期")
    close_note = models.TextField(blank=True, default="", verbose_name="关闭备注")

    objects = SoftProjectManager()

    def __init__(self, *args, **kwargs):
        # Track if timezone is provided, if so, don't override it with the workspace timezone when saving
        self.is_timezone_provided = kwargs.get("timezone") is not None
        super().__init__(*args, **kwargs)

    @property
    def cover_image_url(self):
        # Return cover image url
        if self.cover_image_asset:
            return self.cover_image_asset.asset_url

        # Return cover image url
        if self.cover_image:
            return self.cover_image

        return None

    def __str__(self):
        """Return name of the project"""
        return f"{self.name} <{self.workspace.name}>"

    class Meta:
        # 名称不唯一（0030 起）：名称 = 简道云研发项目名称，远端本身就有重名
        unique_together = [
            ["identifier", "workspace", "deleted_at"],
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["identifier", "workspace"],
                condition=Q(deleted_at__isnull=True),
                name="project_unique_identifier_workspace_when_deleted_at_null",
            ),
            # 空代号没有意义，且会让第一个漏填的项目静默拿到 ''，直到第二个才撞唯一约束
            models.CheckConstraint(check=~Q(code=""), name="project_code_not_blank"),
        ]
        verbose_name = "Project"
        verbose_name_plural = "Projects"
        db_table = "projects"
        ordering = ("-created_at",)

    def save(self, *args, **kwargs):
        from plane.db.models import Workspace
        from plane.utils.dev_mode import resolve_default_dev_mode_id

        self.identifier = self.identifier.strip().upper()
        # ORM 直建（workspace_seed_task / dummy_data_task / 模板 / 外部 API / 测试）的兜底，
        # 口径与迁移 0348 的回填一致：代号缺省 = 名称，名称也空则 identifier。
        # API 层 code 仍是必填（ProjectSerializer.validate_code），这里只是别让 CheckConstraint 在非 API 路径上炸。
        # 先 strip 再判空："   " 也算空，别让它撞 project_code_not_blank
        self.code = (self.code or "").strip() or (self.name or "").strip() or self.identifier
        is_creating = self._state.adding

        # dev_mode 是 NOT NULL，但 ORM 直建的路径（workspace_seed / dummy_data_task /
        # 模板 / 测试）不会传它。口径与上面的 code 一样：API 层必填（ProjectSerializer），
        # 这里只是给非 API 路径兜一个默认值，别让它撞 NOT NULL。
        if self.dev_mode_id is None:
            self.dev_mode_id = resolve_default_dev_mode_id(self.workspace_id)

        if is_creating and not self.is_timezone_provided:
            workspace = Workspace.objects.get(id=self.workspace_id)
            self.timezone = workspace.timezone

        from .issue_scheme import IssueScheme

        with transaction.atomic():
            # 没指定方案 = 跟随研发模式：指向类型库（模式的 issue_scheme）。覆盖所有建项目的路径
            # （接口、简道云同步、测试）。要项目自定义的路径（workspace_seed、dummy_data 会写自己的状态）
            # 在保存前用 utils.issue_scheme.attach_own_scheme 先建好自己的方案。
            if self.issue_scheme_id is None:
                from .dev_mode import DevMode

                self.issue_scheme_id = (
                    DevMode.objects.filter(pk=self.dev_mode_id).values_list("issue_scheme_id", flat=True).first()
                )
            if self.issue_scheme_id is None:
                # 兜底：模式还没有方案时给项目单建一个。项目方案反向引用项目（OneToOne），这里先于
                # 项目行插入：Postgres 上 Django 的外键约束是 DEFERRABLE INITIALLY DEFERRED，同一事务内先后无妨。
                self.issue_scheme = IssueScheme.objects.create(
                    workspace_id=self.workspace_id, name=self.name, project_id=self.pk
                )
            elif not is_creating and (kwargs.get("update_fields") is None or "name" in kwargs["update_fields"]):
                # 改名时同步项目方案的名字（只用于展示和排错）
                IssueScheme.objects.filter(project_id=self.pk).exclude(name=self.name).update(name=self.name)
            return super().save(*args, **kwargs)


class ProjectBaseModel(BaseModel):
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="project_%(class)s")
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="workspace_%(class)s")

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        self.workspace = self.project.workspace
        super(ProjectBaseModel, self).save(*args, **kwargs)


class ProjectMemberInvite(ProjectBaseModel):
    email = models.CharField(max_length=255)
    accepted = models.BooleanField(default=False)
    token = models.CharField(max_length=255)
    message = models.TextField(null=True)
    responded_at = models.DateTimeField(null=True)

    class Meta:
        verbose_name = "Project Member Invite"
        verbose_name_plural = "Project Member Invites"
        db_table = "project_member_invites"
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.project.name} {self.email} {self.accepted}"


class ProjectRole(ProjectBaseModel):
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True, null=True)
    permissions = models.JSONField(default=dict)
    source_template = models.ForeignKey(
        "db.WorkspaceRole",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="derived_project_roles",
    )

    class Meta:
        unique_together = [["project", "name", "deleted_at"]]
        constraints = [
            models.UniqueConstraint(
                fields=["project", "name"],
                condition=Q(deleted_at__isnull=True),
                name="project_role_unique_project_name_when_deleted_at_null",
            )
        ]
        verbose_name = "Project Role"
        verbose_name_plural = "Project Roles"
        db_table = "project_roles"
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.name} <{self.project.name}>"


class ProjectMember(ProjectBaseModel):
    member = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="member_project",
    )
    comment = models.TextField(blank=True, null=True)
    view_props = models.JSONField(default=get_default_props)
    default_props = models.JSONField(default=get_default_props)
    preferences = models.JSONField(default=get_default_preferences)
    sort_order = models.FloatField(default=65535)
    is_active = models.BooleanField(default=True)
    custom_roles = models.ManyToManyField(
        "ProjectRole",
        through="ProjectMemberRole",
        blank=True,
        related_name="role_members",
    )
    # 角色（「他在这个项目里是干什么的」），审批人、评审候选按它找人
    job_roles = models.ManyToManyField(
        "db.DataDictionaryItem",
        through="ProjectMemberJobRole",
        blank=True,
        related_name="project_members",
    )

    def save(self, *args, **kwargs):
        if self._state.adding and self.member:
            # 访客提前打开过项目时会由 user-properties 接口先建好属性行，这里需判重避免撞唯一约束
            if not ProjectUserProperty.objects.filter(project=self.project, user=self.member).exists():
                # Get the minimum sort_order for this member in the workspace
                min_sort_order_result = ProjectUserProperty.objects.filter(
                    workspace_id=self.project.workspace_id, user=self.member
                ).aggregate(min_sort_order=models.Min("sort_order"))
                min_sort_order = min_sort_order_result.get("min_sort_order")

                # create project user property with project sort order
                ProjectUserProperty.objects.get_or_create(
                    project=self.project,
                    user=self.member,
                    defaults={
                        "workspace_id": self.project.workspace_id,
                        "sort_order": (min_sort_order - 10000 if min_sort_order is not None else 65535),
                    },
                )

        super(ProjectMember, self).save(*args, **kwargs)

    class Meta:
        unique_together = ["project", "member", "deleted_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["project", "member"],
                condition=Q(deleted_at__isnull=True),
                name="project_member_unique_project_member_when_deleted_at_null",
            )
        ]
        verbose_name = "Project Member"
        verbose_name_plural = "Project Members"
        db_table = "project_members"
        ordering = ("-created_at",)

    def __str__(self):
        """Return members of the project"""
        return f"{self.member.email} <{self.project.name}>"


class ProjectMemberRole(ProjectBaseModel):
    """ProjectMember ↔ ProjectRole M2M 中间表"""

    member = models.ForeignKey(ProjectMember, on_delete=models.CASCADE, related_name="member_roles")
    role = models.ForeignKey(ProjectRole, on_delete=models.CASCADE, related_name="role_member_entries")

    class Meta:
        unique_together = [["member", "role", "deleted_at"]]
        constraints = [
            models.UniqueConstraint(
                fields=["member", "role"],
                condition=Q(deleted_at__isnull=True),
                name="project_member_role_unique_member_role_when_deleted_at_null",
            )
        ]
        verbose_name = "Project Member Role"
        verbose_name_plural = "Project Member Roles"
        db_table = "project_member_roles"
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.member} -> {self.role.name}"


class ProjectGroupRole(ProjectBaseModel):
    """WorkspaceGroup 在某个项目中被授予的 ProjectRole（组在此项目的权限授权）"""

    group = models.ForeignKey("db.WorkspaceGroup", on_delete=models.CASCADE, related_name="project_group_roles")
    role = models.ForeignKey(ProjectRole, on_delete=models.CASCADE, related_name="group_role_entries")

    def clean(self):
        super().clean()
        if self.role_id and self.project_id != self.role.project_id:
            raise ValidationError("The role does not belong to this project.")
        if self.group_id and self.project_id and self.group.workspace_id != self.project.workspace_id:
            raise ValidationError("The group does not belong to this project's workspace.")

    def save(self, *args, **kwargs):
        if self.role_id:
            self.project_id = self.role.project_id
            self.workspace_id = self.role.workspace_id
        self.full_clean(exclude=["created_by", "updated_by"])
        return super().save(*args, **kwargs)

    class Meta:
        unique_together = [["group", "role", "deleted_at"]]
        constraints = [
            models.UniqueConstraint(
                fields=["group", "role"],
                condition=Q(deleted_at__isnull=True),
                name="project_group_role_unique_group_role_when_deleted_at_null",
            )
        ]
        verbose_name = "Project Group Role"
        verbose_name_plural = "Project Group Roles"
        db_table = "project_group_roles"
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.group.name} -> {self.role.name}"


# TODO: Remove workspace relation later
class ProjectIdentifier(AuditModel):
    workspace = models.ForeignKey("db.Workspace", models.CASCADE, related_name="project_identifiers", null=True)
    project = models.OneToOneField(Project, on_delete=models.CASCADE, related_name="project_identifier")
    name = models.CharField(max_length=12, db_index=True)

    class Meta:
        unique_together = ["name", "workspace", "deleted_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["name", "workspace"],
                condition=Q(deleted_at__isnull=True),
                name="unique_name_workspace_when_deleted_at_null",
            )
        ]
        verbose_name = "Project Identifier"
        verbose_name_plural = "Project Identifiers"
        db_table = "project_identifiers"
        ordering = ("-created_at",)


def get_anchor():
    return uuid4().hex


def get_default_views():
    return {
        "list": True,
        "kanban": True,
        "calendar": True,
        "gantt": True,
        "spreadsheet": True,
    }


# DEPRECATED TODO:
# used to get the old anchors for the project deploy boards
class ProjectDeployBoard(ProjectBaseModel):
    anchor = models.CharField(max_length=255, default=get_anchor, unique=True, db_index=True)
    comments = models.BooleanField(default=False)
    reactions = models.BooleanField(default=False)
    intake = models.ForeignKey("db.Intake", related_name="board_intake", on_delete=models.SET_NULL, null=True)
    votes = models.BooleanField(default=False)
    views = models.JSONField(default=get_default_views)

    class Meta:
        unique_together = ["project", "anchor"]
        verbose_name = "Project Deploy Board"
        verbose_name_plural = "Project Deploy Boards"
        db_table = "project_deploy_boards"
        ordering = ("-created_at",)

    def __str__(self):
        """Return project and anchor"""
        return f"{self.anchor} <{self.project.name}>"


class ProjectPublicMember(ProjectBaseModel):
    member = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="public_project_members",
    )

    class Meta:
        unique_together = ["project", "member", "deleted_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["project", "member"],
                condition=models.Q(deleted_at__isnull=True),
                name="project_public_member_unique_project_member_when_deleted_at_null",
            )
        ]
        verbose_name = "Project Public Member"
        verbose_name_plural = "Project Public Members"
        db_table = "project_public_members"
        ordering = ("-created_at",)


class ProjectTemplate(models.Model):
    id = models.AutoField(primary_key=True)
    name = models.CharField(max_length=255, verbose_name="Project Template Name")
    description = models.TextField(verbose_name="Project Description", blank=True)

    project = models.OneToOneField(Project, null=True, on_delete=models.CASCADE, related_name="template")

    class Meta:
        db_table = "project_template"


class ProjectUserProperty(ProjectBaseModel):
    from .issue import get_default_filters, get_default_display_filters, get_default_display_properties

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="project_property_user",
    )
    filters = models.JSONField(default=get_default_filters)
    display_filters = models.JSONField(default=get_default_display_filters)
    display_properties = models.JSONField(default=get_default_display_properties)
    rich_filters = models.JSONField(default=dict)
    preferences = models.JSONField(default=get_default_preferences)
    sort_order = models.FloatField(default=65535)

    class Meta:
        verbose_name = "Project User Property"
        verbose_name_plural = "Project User Properties"
        db_table = "project_user_properties"
        ordering = ("-created_at",)
        unique_together = ["user", "project", "deleted_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "project"],
                condition=Q(deleted_at__isnull=True),
                name="project_user_property_unique_user_project_when_deleted_at_null",
            )
        ]

    def __str__(self):
        """Return properties status of the project"""
        return str(self.user)


class ProjectAnnouncement(BaseModel):
    name = models.CharField(max_length=255, verbose_name="Project Announcement Name")
    description = models.TextField(verbose_name="Project Announcement Description", blank=True, null=True)

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="project_%(class)s")

    class Meta:
        db_table = "project_announcement"
        ordering = ("-created_at",)


class ProjectPmsInfo(models.Model):
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="project_pms_info")
    sub_project = models.CharField(max_length=255, verbose_name="子项目名称")
    project_code = models.CharField(max_length=255, verbose_name='项目编号')
    meter_type = models.CharField(max_length=255, verbose_name='产品类型')
    software_version = models.CharField(max_length=255, verbose_name='软件版本')
    tool_version = models.CharField(max_length=255, verbose_name='工具软件版本')
    reproduce = models.CharField(max_length=255, verbose_name='易现等级1')

    issue_ids = models.JSONField(default=list)

    class Meta:
        db_table = "project_pms_info"


class ProjectMemberJobRole(ProjectBaseModel):
    """项目成员挂的角色。纯连接行，硬删。"""

    member = models.ForeignKey(ProjectMember, on_delete=models.CASCADE, related_name="job_role_links")
    job_role = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.PROTECT,
        related_name="project_member_links",
    )

    class Meta:
        db_table = "project_member_job_roles"
        ordering = ("created_at",)
        constraints = [
            models.UniqueConstraint(
                fields=["member", "job_role"],
                condition=Q(deleted_at__isnull=True),
                name="project_member_job_role_unique_active",
            ),
        ]

    def delete(self, using=None, soft=False, *args, **kwargs):
        return super().delete(using=using, soft=False, *args, **kwargs)


class ProjectRoleJobRole(ProjectBaseModel):
    """本项目自定义权限组绑定的角色：本项目里挂这个角色的成员自动拥有这个组的权限。

    引用行（项目标准权限组）不在这里绑，跟模板走（WorkspaceRoleJobRole）。纯连接行，硬删。
    """

    role = models.ForeignKey(ProjectRole, on_delete=models.CASCADE, related_name="job_role_links")
    job_role = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.PROTECT,
        related_name="project_role_links",
    )

    class Meta:
        db_table = "project_role_job_roles"
        ordering = ("created_at",)
        constraints = [
            models.UniqueConstraint(
                fields=["role", "job_role"],
                condition=Q(deleted_at__isnull=True),
                name="project_role_job_role_unique_active",
            ),
        ]

    def clean(self):
        super().clean()
        if self.role_id and self.role.source_template_id:
            raise ValidationError("项目标准权限组的角色在工作区设置里绑定。")

    def save(self, *args, **kwargs):
        if self.role_id:
            self.project_id = self.role.project_id
            self.workspace_id = self.role.workspace_id
        self.full_clean(exclude=["created_by", "updated_by"])
        return super().save(*args, **kwargs)

    def delete(self, using=None, soft=False, *args, **kwargs):
        return super().delete(using=using, soft=False, *args, **kwargs)
