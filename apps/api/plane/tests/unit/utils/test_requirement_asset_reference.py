"""跨产品需求附件引用的结构化匹配（鉴权兜底）。"""

from uuid import uuid4

import pytest
from django.db.models.functions import Cast
from django.db.models import TextField

from plane.app.views.asset.v2 import _requirement_structured_asset_reference_q
from plane.db.models import Product, Requirement, WorkspaceMember
from plane.tests.factories import UserFactory, WorkspaceFactory


@pytest.mark.django_db
def test_structured_asset_reference_ignores_bare_uuid_in_description():
    owner = UserFactory()
    workspace = WorkspaceFactory(owner=owner)
    WorkspaceMember.objects.create(workspace=workspace, member=owner, role=20)
    product = Product.objects.create(
        name="Product A",
        identifier="PRDA",
        workspace=workspace,
        owner=owner,
    )
    asset_id = uuid4()
    requirement_with_bare_uuid = Requirement.objects.create(
        workspace=workspace,
        product=product,
        title="leak test",
        description_html=f"<p>not an attachment {asset_id}</p>",
        attachments=[],
        data={},
    )
    requirement_with_attachment = Requirement.objects.create(
        workspace=workspace,
        product=product,
        title="legit ref",
        description_html="<p>ok</p>",
        attachments=[{"asset_id": str(asset_id), "name": "x.pdf", "type": "application/pdf", "size": 1}],
        data={},
    )

    asset_id_str = str(asset_id)
    ref_q = _requirement_structured_asset_reference_q(asset_id_str)
    qs = Requirement.objects.filter(product=product).annotate(
        data_text=Cast("data", output_field=TextField())
    ).filter(ref_q)

    matched_ids = set(qs.values_list("id", flat=True))
    assert requirement_with_attachment.id in matched_ids
    assert requirement_with_bare_uuid.id not in matched_ids