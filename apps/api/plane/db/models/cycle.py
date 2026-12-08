# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import pytz

# Django imports
from django.conf import settings
from django.db import models
from django.utils.html import strip_tags
from django.utils import timezone

# Module imports
from .project import ProjectBaseModel


def get_default_filters():
    return {
        "priority": None,
        "state": None,
        "state_group": None,
        "assignees": None,
        "created_by": None,
        "labels": None,
        "start_date": None,
        "target_date": None,
        "subscriber": None,
    }


def get_default_display_filters():
    return {
        "group_by": None,
        "order_by": "-created_at",
        "type": None,
        "sub_issue": True,
        "show_empty_groups": True,
        "layout": "list",
        "calendar_date_range": "",
    }


def get_default_display_properties():
    return {
        "assignee": True,
        "attachment_count": True,
        "created_on": True,
        "due_date": True,
        "estimate": True,
        "key": True,
        "labels": True,
        "link": True,
        "priority": True,
        "start_date": True,
        "state": True,
        "sub_issue_count": True,
        "updated_on": True,
    }


class Cycle(ProjectBaseModel):
    class Status(models.TextChoices):
        NOT_STARTED = '未开始'
        IN_PROGRESS = '进行中'
        TESTING = '测试中'
        RETURNED = '已退回'
        COMPLETED = '已完成'
        CANCELLED = '已取消'

    name = models.CharField(max_length=255, verbose_name="Cycle Name")
    description = models.TextField(verbose_name="Cycle Description", blank=True)
    suggested_test_scope = models.TextField(
        verbose_name="Suggested Test Scope",
        blank=True,
        null=True,
    )
    start_date = models.DateTimeField(verbose_name="Start Date", blank=True, null=True)
    end_date = models.DateTimeField(verbose_name="End Date", blank=True, null=True)
    test_handoff_date = models.DateTimeField(verbose_name="Test Handoff Date", blank=True, null=True)
    owned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="owned_by_cycle",
    )
    view_props = models.JSONField(default=dict)
    sort_order = models.FloatField(default=65535)
    external_source = models.CharField(max_length=255, null=True, blank=True)
    external_id = models.CharField(max_length=255, blank=True, null=True)
    progress_snapshot = models.JSONField(default=dict)
    archived_at = models.DateTimeField(null=True)
    logo_props = models.JSONField(default=dict)
    # timezone
    TIMEZONE_CHOICES = tuple(zip(pytz.common_timezones, pytz.common_timezones))
    timezone = models.CharField(max_length=255, default="UTC", choices=TIMEZONE_CHOICES)
    version = models.IntegerField(default=1)
    sub_issue = models.BooleanField(default=False, verbose_name="Sub Issue Flag")
    status = models.CharField(choices=Status.choices, default=Status.NOT_STARTED, verbose_name="TestCase Status", blank=True,
                            null=True)

    module = models.ForeignKey("Module", on_delete=models.DO_NOTHING, related_name="cycles", null=True, blank=True)
    release = models.ForeignKey("Release", on_delete=models.DO_NOTHING, related_name="release_cycles", null=True, blank=True)
    # 所属项目阶段（父 / 子阶段都可挂），与迭代内工作项的阶段互不派生；ProjectStage 硬删，SET_NULL 置空
    stage = models.ForeignKey(
        "db.ProjectStage",
        on_delete=models.SET_NULL,
        related_name="cycles",
        null=True,
        blank=True,
        verbose_name="所属阶段",
    )
    files = models.ManyToManyField("db.File", blank=True, related_name="cycles")

    class Meta:
        verbose_name = "Cycle"
        verbose_name_plural = "Cycles"
        db_table = "cycles"
        ordering = ("-created_at",)

    def save(self, *args, **kwargs):
        if self._state.adding:
            smallest_sort_order = Cycle.objects.filter(project=self.project).aggregate(
                smallest=models.Min("sort_order")
            )["smallest"]

            if smallest_sort_order is not None:
                self.sort_order = smallest_sort_order - 10000

        super(Cycle, self).save(*args, **kwargs)

    def __str__(self):
        """Return name of the cycle"""
        return f"{self.name} <{self.project.name}>"


class CycleProduct(ProjectBaseModel):
    """迭代 ↔ 产品关联行：一个迭代关联 1 个或多个产品。

    新建迭代至少带一个；存量迭代可以没有，但一旦有了就不能清空。候选只取项目已关联
    的非产品集产品。规则与写入只在 utils/cycle_release_product.py，不要在别处直接写本表。
    关联行硬删（解除关联即删除），唯一约束仍按软删条件写，与其他关联表一致。
    """

    cycle = models.ForeignKey("db.Cycle", on_delete=models.CASCADE, related_name="cycle_products")
    product = models.ForeignKey("db.Product", on_delete=models.CASCADE, related_name="product_cycle_links")
    sort_order = models.FloatField(default=65535)

    class Meta:
        verbose_name = "Cycle Product"
        verbose_name_plural = "Cycle Products"
        db_table = "cycle_products"
        ordering = ("sort_order", "created_at")
        constraints = [
            models.UniqueConstraint(
                fields=["cycle", "product"],
                condition=models.Q(deleted_at__isnull=True),
                name="cycle_product_unique_when_deleted_at_null",
            )
        ]

    def __str__(self):
        return f"{self.cycle_id} @ product {self.product_id}"


class CycleOverduePhase(models.TextChoices):
    DEV = "dev", "研发延期"
    TEST = "test", "测试延期"


class CycleOverdueTrigger(models.TextChoices):
    SYSTEM = "system", "系统自动"
    USER = "user", "人工标记"


class CycleOverdueRecord(ProjectBaseModel):
    cycle = models.ForeignKey(
        Cycle,
        on_delete=models.CASCADE,
        related_name="overdue_records",
    )
    phase = models.CharField(max_length=8, choices=CycleOverduePhase.choices)
    started_at = models.DateTimeField(default=timezone.now)
    ended_at = models.DateTimeField(null=True, blank=True)
    triggered_by = models.CharField(
        max_length=8,
        choices=CycleOverdueTrigger.choices,
        default=CycleOverdueTrigger.SYSTEM,
    )
    snapshot_owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="%(class)s_snapshot_owner",
    )
    snapshot_status = models.CharField(max_length=32, blank=True, default="")

    class Meta:
        verbose_name = "Cycle Overdue Record"
        verbose_name_plural = "Cycle Overdue Records"
        db_table = "cycle_overdue_records"
        ordering = ("-started_at",)
        constraints = [
            models.UniqueConstraint(
                fields=["cycle", "phase"],
                condition=models.Q(ended_at__isnull=True, deleted_at__isnull=True),
                name="cycle_overdue_record_unique_active_per_phase",
            )
        ]


class CycleComment(ProjectBaseModel):
    cycle = models.ForeignKey(Cycle, on_delete=models.CASCADE, related_name="cycle_comments")
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="cycle_comments",
        null=True,
    )
    comment_stripped = models.TextField(verbose_name="Comment", blank=True)
    comment_json = models.JSONField(blank=True, default=dict)
    comment_html = models.TextField(blank=True, default="<p></p>")
    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="child_cycle_comments",
    )
    edited_at = models.DateTimeField(null=True, blank=True)

    def save(self, *args, **kwargs):
        self.comment_stripped = strip_tags(self.comment_html) if self.comment_html else ""
        super().save(*args, **kwargs)

    class Meta:
        verbose_name = "Cycle Comment"
        verbose_name_plural = "Cycle Comments"
        db_table = "cycle_comments"
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.cycle_id} {self.actor_id}"


class CycleActivity(ProjectBaseModel):
    cycle = models.ForeignKey(
        Cycle,
        on_delete=models.CASCADE,
        related_name="cycle_activities",
    )
    verb = models.CharField(max_length=255, verbose_name="Action", default="created")
    field = models.CharField(max_length=255, verbose_name="Field Name", blank=True, null=True)
    old_value = models.TextField(verbose_name="Old Value", blank=True, null=True)
    new_value = models.TextField(verbose_name="New Value", blank=True, null=True)
    comment = models.TextField(verbose_name="Comment", blank=True)
    cycle_comment = models.ForeignKey(
        "db.CycleComment",
        on_delete=models.SET_NULL,
        related_name="cycle_comment_activities",
        null=True,
        blank=True,
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="cycle_activities",
    )
    old_identifier = models.UUIDField(null=True)
    new_identifier = models.UUIDField(null=True)
    epoch = models.FloatField(null=True)
    extra = models.JSONField(default=dict, blank=True)

    class Meta:
        verbose_name = "Cycle Activity"
        verbose_name_plural = "Cycle Activities"
        db_table = "cycle_activities"
        ordering = ("-created_at",)
        indexes = [
            models.Index(fields=["cycle", "created_at"], name="cycle_activity_cycle_ts"),
        ]


class CycleIssue(ProjectBaseModel):
    """
    Cycle Issues
    """

    issue = models.ForeignKey("db.Issue", on_delete=models.CASCADE, related_name="issue_cycle")
    cycle = models.ForeignKey(Cycle, on_delete=models.CASCADE, related_name="issue_cycle")

    class Meta:
        unique_together = ["issue", "cycle", "deleted_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["cycle", "issue"],
                condition=models.Q(deleted_at__isnull=True),
                name="cycle_issue_when_deleted_at_null",
            )
        ]
        verbose_name = "Cycle Issue"
        verbose_name_plural = "Cycle Issues"
        db_table = "cycle_issues"
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.cycle}"


class CycleUserProperties(ProjectBaseModel):
    cycle = models.ForeignKey("db.Cycle", on_delete=models.CASCADE, related_name="cycle_user_properties")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="cycle_user_properties",
    )
    filters = models.JSONField(default=get_default_filters)
    display_filters = models.JSONField(default=get_default_display_filters)
    display_properties = models.JSONField(default=get_default_display_properties)
    rich_filters = models.JSONField(default=dict)

    class Meta:
        unique_together = ["cycle", "user", "deleted_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["cycle", "user"],
                condition=models.Q(deleted_at__isnull=True),
                name="cycle_user_properties_unique_cycle_user_when_deleted_at_null",
            )
        ]
        verbose_name = "Cycle User Property"
        verbose_name_plural = "Cycle User Properties"
        db_table = "cycle_user_properties"
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.cycle.name} {self.user.email}"
