# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""工作项与需求「自定义附件字段」共享的值校验、规范化与输出元数据补齐。

存储形态（对象数组）：
    [
        {
            "asset_id": "<FileAsset UUID>",
            "name": "<用户可编辑的显示文件名>",
            "description": "<用户可编辑的文件描述>",
            "type": "<MIME>",
            "size": 12345,
            "created_by": "<User UUID | null>",
            "created_by_name": "<上传人展示名>",
            "created_at": "<ISO8601 | null>",
            "updated_at": "<ISO8601 | null>",
        }
    ]
"""

from __future__ import annotations

from typing import Any, Dict, Iterable, List, Optional, Tuple

from django.utils import timezone

from plane.db.models import FileAsset
from plane.utils.asset_path import _sanitize_filename

FIELD_TYPE_ATTACHMENT = "attachment"
MAX_DESCRIPTION_LENGTH = 500


def user_display_name(user) -> str:
    if user is None:
        return ""
    display = (getattr(user, "display_name", None) or "").strip()
    if display:
        return display
    full = f"{getattr(user, 'first_name', '') or ''} {getattr(user, 'last_name', '') or ''}".strip()
    if full:
        return full
    return (getattr(user, "email", None) or "").strip()


def _asset_default_name(asset: FileAsset) -> str:
    attrs = asset.attributes or {}
    return str(attrs.get("name") or asset.filename or "file")


def _clean_editable_name(raw_name: Any, fallback: str, *, allow_blank_fallback: bool = True) -> Tuple[str, Optional[str]]:
    if raw_name is None:
        return _sanitize_filename(fallback), None
    if not isinstance(raw_name, str):
        return "", "文件名称格式不正确"
    stripped = raw_name.strip()
    if not stripped:
        if allow_blank_fallback:
            return _sanitize_filename(fallback), None
        return "", "文件名称不能为空"
    return _sanitize_filename(stripped), None


def _clean_description(raw_desc: Any) -> Tuple[str, Optional[str]]:
    if raw_desc is None:
        return "", None
    if not isinstance(raw_desc, str):
        return "", "文件描述格式不正确"
    cleaned = raw_desc.strip()
    if len(cleaned) > MAX_DESCRIPTION_LENGTH:
        return "", f"文件描述不能超过 {MAX_DESCRIPTION_LENGTH} 个字符"
    return cleaned, None


def _prev_items_by_asset_id(existing_value: Any) -> Dict[str, Dict[str, Any]]:
    if not isinstance(existing_value, list):
        return {}
    mapping: Dict[str, Dict[str, Any]] = {}
    for item in existing_value:
        if isinstance(item, dict) and item.get("asset_id"):
            mapping[str(item["asset_id"])] = item
    return mapping


def _is_legacy_bare_ref(item: Dict[str, Any]) -> bool:
    """历史需求附件字段只有 asset_id / name / type / size 四个键，不含描述和审计时间。"""
    return (
        "description" not in item
        and "created_by" not in item
        and "created_at" not in item
        and "updated_at" not in item
    )


def canonicalize_attachment_items(
    raw_value: Any,
    *,
    assets_by_id: Dict[str, FileAsset],
    existing_value: Any = None,
    image_only: bool = False,
    allow_editable_meta: bool = True,
    with_meta: bool = True,
    preserve_legacy_unchanged: bool = False,
    reject_blank_name: bool = False,
) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    """把前端提交的附件数组校验并规范化为可落库结构。

    - 仅在用户新增条目或真实修改了 ``name`` / ``description`` 时更新 ``updated_at``；
    - ``preserve_legacy_unchanged=True`` 用于需求自定义附件字段：对老行里未做任何修改的
      存量项保持原有 4 键形状，防止修改需求其它列时误判附件变更触发评审。
    """
    if raw_value in (None, ""):
        return [], None
    if not isinstance(raw_value, list):
        return [], "附件字段需要传入数组"

    prev_map = _prev_items_by_asset_id(existing_value)
    now_iso = timezone.now().isoformat()
    seen_ids = set()
    result: List[Dict[str, Any]] = []

    for raw_item in raw_value:
        if not isinstance(raw_item, dict) or not raw_item.get("asset_id"):
            return [], "每个附件必须包含 asset_id"
        asset_id = str(raw_item["asset_id"])
        if asset_id in seen_ids:
            continue
        seen_ids.add(asset_id)

        asset = assets_by_id.get(asset_id)
        if asset is None:
            return [], "附件不存在或不属于当前范围"

        file_type = str((asset.attributes or {}).get("type") or "")
        if image_only and not file_type.startswith("image/"):
            return [], "图片字段仅支持上传图片文件"

        default_name = _asset_default_name(asset)
        prev = prev_map.get(asset_id)

        if allow_editable_meta:
            raw_name = raw_item.get("name") if "name" in raw_item else (prev.get("name") if prev else None)
            name, err = _clean_editable_name(
                raw_name,
                default_name,
                allow_blank_fallback=not (reject_blank_name and "name" in raw_item),
            )
            if err:
                return [], err
            raw_desc = (
                raw_item.get("description")
                if "description" in raw_item
                else (prev.get("description") if prev else "")
            )
            desc, err = _clean_description(raw_desc)
            if err:
                return [], err
        else:
            name = default_name
            desc = ""

        # 老需求行未触碰该附件项时保持原 4 键结构，避免触发虚假内容变更 diff
        if (
            preserve_legacy_unchanged
            and prev is not None
            and _is_legacy_bare_ref(prev)
            and name == str(prev.get("name") or default_name)
            and desc == ""
        ):
            result.append(
                {
                    "asset_id": asset_id,
                    "name": prev.get("name") or default_name,
                    "type": file_type,
                    "size": int(asset.size or 0),
                }
            )
            continue

        item: Dict[str, Any] = {
            "asset_id": asset_id,
            "name": name,
            "type": file_type,
            "size": int(asset.size or 0),
        }

        if allow_editable_meta:
            item["description"] = desc

        if with_meta:
            created_at_iso = (
                (prev.get("created_at") if prev else None)
                or (asset.created_at.isoformat() if asset.created_at else None)
            )
            created_by_id = (
                (prev.get("created_by") if prev else None)
                or (str(asset.created_by_id) if asset.created_by_id else None)
            )
            created_by_name = (
                (prev.get("created_by_name") if prev else None)
                or (user_display_name(asset.created_by) if asset.created_by_id else "")
            )
            if prev is None:
                updated_at_iso = created_at_iso or now_iso
            else:
                prev_name = str(prev.get("name") or default_name)
                prev_desc = str(prev.get("description") or "")
                meta_changed = (name != prev_name) or (desc != prev_desc)
                updated_at_iso = (
                    now_iso
                    if meta_changed
                    else (prev.get("updated_at") or created_at_iso or now_iso)
                )
            item["created_by"] = created_by_id
            item["created_by_name"] = created_by_name
            item["created_at"] = created_at_iso
            item["updated_at"] = updated_at_iso

        result.append(item)

    return result, None


def attachment_items_to_plain_text(value: Any) -> str:
    if not isinstance(value, list):
        return ""
    names = [
        str(item.get("name") or "").strip()
        for item in value
        if isinstance(item, dict) and str(item.get("name") or "").strip()
    ]
    return "、".join(names)


def _is_asset_ref_list(value: Any) -> bool:
    return (
        isinstance(value, list)
        and len(value) > 0
        and isinstance(value[0], dict)
        and bool(value[0].get("asset_id"))
    )


def _ref_needs_asset(
    ref: Dict[str, Any],
    *,
    zone_restricted: bool,
    asset_zones: Optional[Dict[str, str]],
    assets_by_id: Optional[Dict[str, Optional[FileAsset]]],
) -> bool:
    aid = str(ref["asset_id"])
    if assets_by_id is not None and aid in assets_by_id:
        return False
    needs_meta = (
        not ref.get("created_by_name")
        or not ref.get("created_at")
        or not ref.get("updated_at")
    )
    needs_zone = zone_restricted and (asset_zones is None or aid not in asset_zones)
    return needs_meta or needs_zone


def _collect_needed_asset_ids_from_refs(
    refs: Iterable[Any],
    bucket: set,
    *,
    zone_restricted: bool,
    asset_zones: Optional[Dict[str, str]],
    assets_by_id: Optional[Dict[str, Optional[FileAsset]]],
) -> None:
    for ref in refs:
        if isinstance(ref, dict) and ref.get("asset_id"):
            if _ref_needs_asset(
                ref,
                zone_restricted=zone_restricted,
                asset_zones=asset_zones,
                assets_by_id=assets_by_id,
            ):
                bucket.add(str(ref["asset_id"]))


def _collect_needed_asset_ids_from_data(
    data: Any,
    bucket: set,
    *,
    zone_restricted: bool,
    asset_zones: Optional[Dict[str, str]],
    assets_by_id: Optional[Dict[str, Optional[FileAsset]]],
) -> bool:
    if not isinstance(data, dict) or not data:
        return False
    has_any_ref = False
    for val in data.values():
        if _is_asset_ref_list(val):
            has_any_ref = True
            _collect_needed_asset_ids_from_refs(
                val,
                bucket,
                zone_restricted=zone_restricted,
                asset_zones=asset_zones,
                assets_by_id=assets_by_id,
            )
        elif isinstance(val, list):
            for sub_row in val:
                if isinstance(sub_row, dict) and isinstance(sub_row.get("values"), dict):
                    for sub_val in sub_row["values"].values():
                        if _is_asset_ref_list(sub_val):
                            has_any_ref = True
                            _collect_needed_asset_ids_from_refs(
                                sub_val,
                                bucket,
                                zone_restricted=zone_restricted,
                                asset_zones=asset_zones,
                                assets_by_id=assets_by_id,
                            )
    return has_any_ref


def _fetch_asset_meta_map(asset_ids: Iterable[str]) -> Dict[str, Optional[FileAsset]]:
    ids = [str(aid) for aid in asset_ids if aid]
    if not ids:
        return {}
    found: Dict[str, Optional[FileAsset]] = {
        str(asset.id): asset
        for asset in FileAsset.all_objects.filter(id__in=ids).select_related("created_by")
    }
    # 已查询但不存在的 ID 记为 None，避免序列化后续行时重复回源查库
    for aid in ids:
        found.setdefault(aid, None)
    return found


def prefetch_requirement_assets(
    rows: Iterable[Any],
    *,
    request=None,
    zone_restricted: Optional[bool] = None,
    asset_zones: Optional[Dict[str, str]] = None,
) -> Dict[str, Optional[FileAsset]]:
    """按批预取需求/客户需求列表行的附件与 data 中缺失元数据或受限判权所需的 FileAsset。"""
    from plane.utils.network_zone import requester_restricted

    if zone_restricted is None:
        zone_restricted = requester_restricted(request) if request is not None else False

    need_ids: set[str] = set()
    for row in rows:
        attachments = getattr(row, "attachments", None)
        if isinstance(attachments, list) and attachments:
            _collect_needed_asset_ids_from_refs(
                attachments,
                need_ids,
                zone_restricted=zone_restricted,
                asset_zones=asset_zones,
                assets_by_id=None,
            )
        custom_data = getattr(row, "data", None)
        if isinstance(custom_data, dict) and custom_data:
            _collect_needed_asset_ids_from_data(
                custom_data,
                need_ids,
                zone_restricted=zone_restricted,
                asset_zones=asset_zones,
                assets_by_id=None,
            )

    return _fetch_asset_meta_map(need_ids) if need_ids else {}


def enrich_attachment_refs(
    refs: Any,
    *,
    request=None,
    assets_by_id: Optional[Dict[str, Optional[FileAsset]]] = None,
    zone_restricted: Optional[bool] = None,
    asset_zones: Optional[Dict[str, str]] = None,
) -> Any:
    """输出阶段补齐单个附件数组的 description / 上传人 / 上传与修改时间 / can_download。"""
    if not isinstance(refs, list) or not refs:
        return refs

    from plane.utils.network_zone import requester_restricted, zone_downloadable

    if zone_restricted is None:
        zone_restricted = requester_restricted(request) if request is not None else False

    need_asset_ids: set[str] = set()
    _collect_needed_asset_ids_from_refs(
        refs,
        need_asset_ids,
        zone_restricted=zone_restricted,
        asset_zones=asset_zones,
        assets_by_id=assets_by_id,
    )

    fetched = _fetch_asset_meta_map(need_asset_ids) if need_asset_ids else {}
    merged_assets = {**(assets_by_id or {}), **fetched}

    enriched = []
    for ref in refs:
        if not isinstance(ref, dict) or not ref.get("asset_id"):
            enriched.append(ref)
            continue
        aid = str(ref["asset_id"])
        asset = merged_assets.get(aid)
        created_by = ref.get("created_by") or (
            str(asset.created_by_id) if asset and asset.created_by_id else None
        )
        created_by_name = ref.get("created_by_name") or (
            user_display_name(asset.created_by) if asset and asset.created_by_id else ""
        )
        created_at = ref.get("created_at") or (
            asset.created_at.isoformat() if asset and asset.created_at else None
        )
        updated_at = ref.get("updated_at") or created_at
        zone = (
            (asset_zones or {}).get(aid)
            if asset_zones is not None and aid in asset_zones
            else (getattr(asset, "network_zone", None) if asset else None)
        )
        enriched.append(
            {
                **ref,
                "description": ref.get("description") if isinstance(ref.get("description"), str) else "",
                "created_by": created_by,
                "created_by_name": created_by_name,
                "created_at": created_at,
                "updated_at": updated_at,
                "can_download": zone_downloadable(zone, zone_restricted),
            }
        )
    return enriched


def enrich_requirement_data_attachments(
    data: Any,
    *,
    request=None,
    assets_by_id: Optional[Dict[str, Optional[FileAsset]]] = None,
    zone_restricted: Optional[bool] = None,
    asset_zones: Optional[Dict[str, str]] = None,
) -> Any:
    """批量补齐需求/客户需求 `data` JSON 中所有附件/图片字段（含子表单内）的审计与下载信息。"""
    if not isinstance(data, dict) or not data:
        return data

    from plane.utils.network_zone import requester_restricted

    if zone_restricted is None:
        zone_restricted = requester_restricted(request) if request is not None else False

    # 仅收集缺失元数据或大网受限且尚未预取的 asset_id，避免列表序列化 N+1 查询
    need_ids: set[str] = set()
    has_any_ref = _collect_needed_asset_ids_from_data(
        data,
        need_ids,
        zone_restricted=zone_restricted,
        asset_zones=asset_zones,
        assets_by_id=assets_by_id,
    )

    if not has_any_ref:
        return data

    fetched = _fetch_asset_meta_map(need_ids) if need_ids else {}
    merged_assets = {**(assets_by_id or {}), **fetched}
    result = dict(data)
    for key, val in data.items():
        if _is_asset_ref_list(val):
            result[key] = enrich_attachment_refs(
                val,
                request=request,
                assets_by_id=merged_assets,
                zone_restricted=zone_restricted,
                asset_zones=asset_zones,
            )
        elif isinstance(val, list):
            changed_rows = False
            next_rows = []
            for sub_row in val:
                if isinstance(sub_row, dict) and isinstance(sub_row.get("values"), dict):
                    sub_values = dict(sub_row["values"])
                    row_changed = False
                    for sub_key, sub_val in sub_row["values"].items():
                        if _is_asset_ref_list(sub_val):
                            sub_values[sub_key] = enrich_attachment_refs(
                                sub_val,
                                request=request,
                                assets_by_id=merged_assets,
                                zone_restricted=zone_restricted,
                                asset_zones=asset_zones,
                            )
                            row_changed = True
                    if row_changed:
                        changed_rows = True
                        next_rows.append({**sub_row, "values": sub_values})
                    else:
                        next_rows.append(sub_row)
                else:
                    next_rows.append(sub_row)
            if changed_rows:
                result[key] = next_rows
    return result


def update_file_asset_metadata(
    asset: FileAsset,
    *,
    name: Any = None,
    description: Any = None,
    has_name: bool = False,
    has_description: bool = False,
    actor=None,
) -> Tuple[bool, Optional[str]]:
    """统一更新业务附件的逻辑显示名称（attributes['name']）与描述（description）。

    关键约束：
    - 严禁修改物理 ``asset.filename``，保持 MinIO ``storage_key`` 与路径唯一约束不变；
    - 仅在名称或描述发生真实变化时显式刷新 ``updated_at`` 与 ``updated_by``；
    - 拒绝空文件名并清洗路径分隔符与控制字符。
    """
    if asset.entity_type == FileAsset.EntityTypeContext.PROJECT_FILESTORE:
        return False, "文件库文件请使用重命名接口"

    attrs = dict(asset.attributes or {})
    current_name = str(attrs.get("name") or asset.filename or "file")
    current_desc = str(getattr(asset, "description", "") or "")

    next_name = current_name
    if has_name:
        cleaned_name, err = _clean_editable_name(
            name, current_name, allow_blank_fallback=False
        )
        if err:
            return False, err
        next_name = cleaned_name

    next_desc = current_desc
    if has_description:
        cleaned_desc, err = _clean_description(description)
        if err:
            return False, err
        next_desc = cleaned_desc

    changed = (next_name != current_name) or (next_desc != current_desc)
    if not changed:
        return False, None

    attrs["name"] = next_name
    asset.attributes = attrs
    asset.description = next_desc
    asset.updated_at = timezone.now()
    update_fields = ["attributes", "description", "updated_at"]
    if actor is not None and getattr(actor, "id", None):
        asset.updated_by_id = actor.id
        update_fields.append("updated_by")
    asset.save(update_fields=update_fields)
    return True, None

