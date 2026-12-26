"""需求澄清（Q&A，自研模块）。

需求澄清用于记录针对客户需求、研发需求（或尚未拆解的原始需求文档条款）的问答澄清过程。
一条需求澄清创建时归属于**项目**或**产品**二选一（由 DB CheckConstraint 强制），但只要
关联了研发需求，即在对应产品与关联项目两侧互通可见。

- 编号 ``code`` = ``RQ`` + 北京时间 YYMM + 至少三位流水号（如 RQ2612001，超 999 自动扩位），
  工作区内全局唯一、软删后永不复用（唯一约束不带 ``deleted_at`` 条件），在咨询锁内取号。
- 状态 ``status``：``open``（Open，默认）/ ``pending``（Pending）/ ``closed``（Closed）。
  切至 ``closed`` 时若关闭日期为空自动填当天，切回非关闭状态自动清空；``closed`` 状态下仍可编辑。
- 提出人 ``proposer_links`` 多选绑定工作区成员（``proposer`` 字段保留同步记录首位提出人以兼容历史查询）。
- 产品类别 ``category_links`` 多选绑定数据字典 ``product_category``（纯关系表，字典值硬删时自动级联清理）。
- 关联需求：与研发需求（``Requirement``）、客户需求（``Requirement``）分别多对多关联。
- 活动日志 ``activities``：同步记录创建、字段修改（同一次保存共享 ``batch_key``）、状态流转、
  需求关联/解绑与附件增删。
"""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q

from .base import BaseModel


class RequirementClarificationStatus(models.TextChoices):
    OPEN = "open", "Open"
    PENDING = "pending", "Pending"
    CLOSED = "closed", "Closed"


class RequirementClarification(BaseModel):
    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="requirement_clarifications",
        verbose_name="所属工作区",
    )
    project = models.ForeignKey(
        "db.Project",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="requirement_clarifications",
        verbose_name="归属项目",
    )
    product = models.ForeignKey(
        "db.Product",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="requirement_clarifications",
        verbose_name="归属产品",
    )
    code = models.CharField(max_length=20, db_index=True, verbose_name="编号")
    open_date = models.DateField(verbose_name="提出日期")
    proposer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="proposed_requirement_clarifications",
        verbose_name="提出人（主/兼容）",
    )
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="assigned_requirement_clarifications",
        verbose_name="负责人",
    )
    status = models.CharField(
        max_length=16,
        choices=RequirementClarificationStatus.choices,
        default=RequirementClarificationStatus.OPEN,
        db_index=True,
        verbose_name="状态",
    )
    close_date = models.DateField(null=True, blank=True, verbose_name="关闭日期")
    ref_doc = models.CharField(max_length=500, blank=True, default="", verbose_name="参考文档")
    page_section = models.CharField(max_length=200, blank=True, default="", verbose_name="页数/段落")
    original_requirement_html = models.TextField(blank=True, default="", verbose_name="原始需求(HTML)")
    original_requirement_stripped = models.TextField(blank=True, default="", verbose_name="原始需求(纯文本)")
    question_html = models.TextField(verbose_name="问题(HTML)")
    question_stripped = models.TextField(blank=True, default="", verbose_name="问题(纯文本)")
    answer_html = models.TextField(blank=True, default="", verbose_name="回复(HTML)")
    answer_stripped = models.TextField(blank=True, default="", verbose_name="回复(纯文本)")
    remark = models.TextField(blank=True, default="", verbose_name="备注")

    class Meta:
        db_table = "requirement_clarifications"
        ordering = ("-created_at",)
        verbose_name = "Requirement Clarification"
        verbose_name_plural = "Requirement Clarifications"
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "code"],
                name="req_clarification_unique_ws_code",
            ),
            models.CheckConstraint(
                check=(
                    Q(project__isnull=False, product__isnull=True)
                    | Q(project__isnull=True, product__isnull=False)
                ),
                name="req_clarification_single_origin_scope",
            ),
        ]
        indexes = [
            models.Index(fields=["workspace", "project", "status"]),
            models.Index(fields=["workspace", "product", "status"]),
        ]

    def save(self, *args, **kwargs):
        if not self.workspace_id:
            if self.project_id:
                self.workspace_id = self.project.workspace_id
            elif self.product_id:
                self.workspace_id = self.product.workspace_id
        super().save(*args, **kwargs)

    @property
    def scope_type(self):
        return "product" if self.product_id and not self.project_id else "project"

    def __str__(self):
        return f"{self.code}"


class RequirementClarificationProposer(models.Model):
    """需求澄清多选「提出人（Open By）」关系表（硬删）。"""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="requirement_clarification_proposers",
        verbose_name="所属工作区",
    )
    clarification = models.ForeignKey(
        RequirementClarification,
        on_delete=models.CASCADE,
        related_name="proposer_links",
        verbose_name="需求澄清",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="clarification_proposer_links",
        verbose_name="提出人",
    )
    created_at = models.DateTimeField(auto_now_add=True, verbose_name="创建时间")

    class Meta:
        db_table = "requirement_clarification_proposers"
        ordering = ("created_at",)
        verbose_name = "Requirement Clarification Proposer"
        verbose_name_plural = "Requirement Clarification Proposers"
        constraints = [
            models.UniqueConstraint(
                fields=["clarification", "user"],
                name="req_clarif_proposer_unique",
            ),
        ]

    def save(self, *args, **kwargs):
        if not self.workspace_id and self.clarification_id:
            self.workspace_id = self.clarification.workspace_id
        super().save(*args, **kwargs)


class RequirementClarificationProductCategory(models.Model):
    """需求澄清多选「产品类别」数据字典关系表（硬删，字典值硬删时自动级联清理）。"""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="requirement_clarification_product_categories",
        verbose_name="所属工作区",
    )
    clarification = models.ForeignKey(
        RequirementClarification,
        on_delete=models.CASCADE,
        related_name="category_links",
        verbose_name="需求澄清",
    )
    category_item = models.ForeignKey(
        "db.DataDictionaryItem",
        on_delete=models.CASCADE,
        related_name="clarification_links",
        verbose_name="产品类别字典值",
    )
    created_at = models.DateTimeField(auto_now_add=True, verbose_name="创建时间")

    class Meta:
        db_table = "requirement_clarification_product_categories"
        ordering = ("created_at",)
        verbose_name = "Requirement Clarification Product Category"
        verbose_name_plural = "Requirement Clarification Product Categories"
        constraints = [
            models.UniqueConstraint(
                fields=["clarification", "category_item"],
                name="req_clarif_prod_cat_unique",
            ),
        ]

    def save(self, *args, **kwargs):
        if not self.workspace_id and self.clarification_id:
            self.workspace_id = self.clarification.workspace_id
        super().save(*args, **kwargs)


class RequirementClarificationDevRequirement(BaseModel):
    """需求澄清 ↔ 研发需求多对多关联表。"""

    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="requirement_clarification_dev_requirements",
        verbose_name="所属工作区",
    )
    clarification = models.ForeignKey(
        RequirementClarification,
        on_delete=models.CASCADE,
        related_name="dev_requirement_links",
        verbose_name="需求澄清",
    )
    requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="clarification_links",
        verbose_name="研发需求",
    )

    class Meta:
        db_table = "requirement_clarification_dev_requirements"
        ordering = ("created_at",)
        verbose_name = "Requirement Clarification Dev Requirement"
        verbose_name_plural = "Requirement Clarification Dev Requirements"
        constraints = [
            models.UniqueConstraint(
                fields=["clarification", "requirement"],
                condition=Q(deleted_at__isnull=True),
                name="req_clarif_dev_req_unique",
            ),
        ]

    def save(self, *args, **kwargs):
        if not self.workspace_id and self.clarification_id:
            self.workspace_id = self.clarification.workspace_id
        super().save(*args, **kwargs)


class RequirementClarificationCustomerRequirement(BaseModel):
    """需求澄清 ↔ 客户需求多对多关联表。"""

    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="requirement_clarification_customer_requirements",
        verbose_name="所属工作区",
    )
    clarification = models.ForeignKey(
        RequirementClarification,
        on_delete=models.CASCADE,
        related_name="customer_requirement_links",
        verbose_name="需求澄清",
    )
    customer_requirement = models.ForeignKey(
        "db.Requirement",
        on_delete=models.CASCADE,
        related_name="customer_clarification_links",
        verbose_name="客户需求",
    )

    class Meta:
        db_table = "requirement_clarification_customer_requirements"
        ordering = ("created_at",)
        verbose_name = "Requirement Clarification Customer Requirement"
        verbose_name_plural = "Requirement Clarification Customer Requirements"
        constraints = [
            models.UniqueConstraint(
                fields=["clarification", "customer_requirement"],
                condition=Q(deleted_at__isnull=True),
                name="req_clarif_cust_req_unique",
            ),
        ]

    def save(self, *args, **kwargs):
        if not self.workspace_id and self.clarification_id:
            self.workspace_id = self.clarification.workspace_id
        super().save(*args, **kwargs)


class RequirementClarificationActivity(BaseModel):
    """需求澄清操作活动日志，同一次请求的多字段改动共享 ``batch_key``。"""

    workspace = models.ForeignKey(
        "db.Workspace",
        on_delete=models.CASCADE,
        related_name="requirement_clarification_activities",
        verbose_name="所属工作区",
    )
    clarification = models.ForeignKey(
        RequirementClarification,
        on_delete=models.CASCADE,
        related_name="activities",
        verbose_name="需求澄清",
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="requirement_clarification_activities",
        verbose_name="操作人",
    )
    verb = models.CharField(max_length=64, default="created", verbose_name="动作")
    field = models.CharField(max_length=64, null=True, blank=True, verbose_name="字段")
    old_value = models.TextField(null=True, blank=True, verbose_name="旧值")
    new_value = models.TextField(null=True, blank=True, verbose_name="新值")
    batch_key = models.UUIDField(null=True, blank=True, db_index=True, verbose_name="批次号")
    extra = models.JSONField(default=dict, blank=True, verbose_name="扩展数据")

    class Meta:
        db_table = "requirement_clarification_activities"
        ordering = ("created_at",)
        verbose_name = "Requirement Clarification Activity"
        verbose_name_plural = "Requirement Clarification Activities"
        indexes = [
            models.Index(fields=["clarification", "created_at"]),
        ]

    def save(self, *args, **kwargs):
        if not self.workspace_id and self.clarification_id:
            self.workspace_id = self.clarification.workspace_id
        super().save(*args, **kwargs)
