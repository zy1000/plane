from __future__ import annotations

import os
from typing import Iterable, Optional
from uuid import uuid4

from django.db import IntegrityError, transaction
from django.utils import timezone

from plane.db.models import FileAsset, Project, Workspace
from plane.db.models.asset import FilePath
from plane.settings.storage import _sanitize_meta_value
from plane.utils.asset_path import _sanitize_filename
from plane.utils.asset_upload import build_asset_metadata
from plane.utils.asset_versions import (
    physical_delete_asset_versions,
    record_latest_object_version,
)
from plane.utils.file_path import (
    _key_segment_for,
    _walk_to_root,
    compute_storage_key_for_path,
    materialize_display_path,
)


FILESTORE_ENTITY_TYPE = FileAsset.EntityTypeContext.PROJECT_FILESTORE
FILESTORE_ROOT_ENTITY_TYPE = FilePath.EntityType.FILESTORE_ROOT
USER_FOLDER_ENTITY_TYPE = FilePath.EntityType.USER_FOLDER
PROJECT_ENTITY_TYPE = FilePath.EntityType.PROJECT
WORKSPACE_ENTITY_TYPE = FilePath.EntityType.WORKSPACE
FILESTORE_ROOT_NAME = "filestore"


def _sanitize_folder_name(name: str) -> str:
    raw = str(name or "").strip()
    if not raw:
        raise ValueError("Folder name is required")
    cleaned = _sanitize_filename(raw).strip()
    if not cleaned:
        raise ValueError("Folder name is invalid")
    return cleaned


def _get_or_create_path_node(
    *,
    parent: Optional[FilePath],
    entity_type: str,
    entity_id: Optional[str],
    name: str,
) -> FilePath:
    lookup = {
        "parent": parent,
        "entity_type": entity_type,
        "entity_id": str(entity_id) if entity_id is not None else None,
    }
    node = FilePath.objects.filter(**lookup).first()
    if node is None:
        try:
            with transaction.atomic():
                node = FilePath.objects.create(name=name, **lookup)
        except IntegrityError:
            node = FilePath.objects.filter(**lookup).first()
            if node is None:
                raise

    if node.name != name and name:
        node.name = name
        node.save(update_fields=["name"])
    return node


def _workspace_and_project_nodes(workspace_id: str, project_id: str) -> tuple[FilePath, FilePath]:
    workspace = Workspace.objects.only("id", "name").get(id=workspace_id)
    project = Project.objects.only("id", "name").get(id=project_id, workspace_id=workspace_id)

    workspace_node = _get_or_create_path_node(
        parent=None,
        entity_type=WORKSPACE_ENTITY_TYPE,
        entity_id=str(workspace.id),
        name=workspace.name or str(workspace.id),
    )
    project_node = _get_or_create_path_node(
        parent=workspace_node,
        entity_type=PROJECT_ENTITY_TYPE,
        entity_id=str(project.id),
        name=project.name or str(project.id),
    )
    return workspace_node, project_node


def ensure_filestore_root(workspace_id: str, project_id: str) -> FilePath:
    _, project_node = _workspace_and_project_nodes(
        workspace_id=str(workspace_id), project_id=str(project_id)
    )
    return _get_or_create_path_node(
        parent=project_node,
        entity_type=FILESTORE_ROOT_ENTITY_TYPE,
        entity_id=str(project_id),
        name=FILESTORE_ROOT_NAME,
    )


def get_filestore_root_for_folder(folder: FilePath) -> Optional[FilePath]:
    node = folder
    while node is not None:
        if node.entity_type == FILESTORE_ROOT_ENTITY_TYPE:
            return node
        node = node.parent
    return None


def is_folder_in_filestore_scope(folder: FilePath, workspace_id: str, project_id: str) -> bool:
    root = get_filestore_root_for_folder(folder)
    if root is None:
        return False
    if str(root.entity_id or "") != str(project_id):
        return False
    project_node = root.parent
    if project_node is None:
        return False
    if project_node.entity_type != PROJECT_ENTITY_TYPE:
        return False
    if str(project_node.entity_id or "") != str(project_id):
        return False
    workspace_node = project_node.parent
    if workspace_node is None:
        return False
    return (
        workspace_node.entity_type == WORKSPACE_ENTITY_TYPE
        and str(workspace_node.entity_id or "") == str(workspace_id)
    )


def _assert_filestore_scope(folder: FilePath, workspace_id: str, project_id: str) -> None:
    if not is_folder_in_filestore_scope(folder, workspace_id=workspace_id, project_id=project_id):
        raise ValueError("Folder is out of filestore scope")


def _dedup_folder_name(
    parent: FilePath,
    requested_name: str,
    *,
    exclude_folder_id=None,
    extra_taken: Optional[set[str]] = None,
) -> str:
    candidate = requested_name
    qs = FilePath.objects.filter(parent=parent, entity_type=USER_FOLDER_ENTITY_TYPE)
    if exclude_folder_id is not None:
        qs = qs.exclude(pk=exclude_folder_id)
    existing_raw = set(qs.values_list("name", flat=True))
    if extra_taken:
        existing_raw |= set(extra_taken)
    existing_sanitized = {(_sanitize_filename(name) or "").lower() for name in existing_raw}
    existing_lower = {name.lower() for name in existing_raw}

    def _is_taken(name: str) -> bool:
        return (
            name.lower() in existing_lower
            or (_sanitize_filename(name) or "").lower() in existing_sanitized
        )

    if not _is_taken(candidate):
        return candidate

    counter = 1
    while True:
        candidate = f"{requested_name} ({counter})"
        if not _is_taken(candidate):
            return candidate
        counter += 1


def prune_nested_selection(
    folders: Iterable[FilePath],
    assets: Iterable[FileAsset],
) -> tuple[list[FilePath], list[FileAsset]]:
    """按 MPTT 祖先关系裁剪已被选中的父目录包含的子目录和子文件。"""
    unique_folders: list[FilePath] = []
    seen_folder_ids: set[int] = set()
    for folder in folders:
        if folder.pk in seen_folder_ids:
            continue
        seen_folder_ids.add(folder.pk)
        unique_folders.append(folder)

    top_folders: list[FilePath] = []
    for folder in unique_folders:
        is_covered = any(
            other.pk != folder.pk
            and other.tree_id == folder.tree_id
            and other.lft < folder.lft < other.rght
            for other in unique_folders
        )
        if not is_covered:
            top_folders.append(folder)

    covered_folder_ids: set[int] = set()
    for folder in top_folders:
        covered_folder_ids.update(
            folder.get_descendants(include_self=True).values_list("id", flat=True)
        )

    pruned_assets: list[FileAsset] = []
    seen_asset_ids: set[str] = set()
    for asset in assets:
        aid = str(asset.id)
        if aid in seen_asset_ids:
            continue
        seen_asset_ids.add(aid)
        if asset.path_id in covered_folder_ids:
            continue
        pruned_assets.append(asset)

    return top_folders, pruned_assets


def detect_folder_conflicts(
    *,
    folders: Iterable[FilePath],
    target_folder: FilePath,
    mode: str = "move",
) -> list[dict]:
    """预检源文件夹移入/复制到 target_folder 时的同名冲突（含批内重名）。"""
    conflicts: list[dict] = []
    existing_raw = set(
        FilePath.objects.filter(
            parent=target_folder,
            entity_type=USER_FOLDER_ENTITY_TYPE,
        ).values_list("name", flat=True)
    )
    existing_lower = {name.lower() for name in existing_raw}
    existing_sanitized = {(_sanitize_filename(name) or "").lower() for name in existing_raw}
    batch_taken: set[str] = set()
    batch_lower: set[str] = set()
    batch_sanitized: set[str] = set()

    for folder in folders:
        if mode == "move" and folder.parent_id == target_folder.pk:
            continue
        name = folder.name
        sanitized = (_sanitize_filename(name) or "").lower()
        name_lower = name.lower()
        has_conflict = (
            name_lower in existing_lower
            or sanitized in existing_sanitized
            or name_lower in batch_lower
            or sanitized in batch_sanitized
        )
        if has_conflict:
            suggested = _dedup_folder_name(
                target_folder,
                name,
                exclude_folder_id=folder.pk if mode == "move" else None,
                extra_taken=batch_taken,
            )
            batch_taken.add(suggested)
            batch_lower.add(suggested.lower())
            batch_sanitized.add((_sanitize_filename(suggested) or "").lower())
            conflicts.append(
                {
                    "kind": "folder",
                    "folder_id": folder.pk,
                    "name": name,
                    "suggested_name": suggested,
                }
            )
        else:
            batch_taken.add(name)
            batch_lower.add(name_lower)
            batch_sanitized.add(sanitized)

    return conflicts


def detect_asset_conflicts(
    *,
    assets: Iterable[FileAsset],
    target_folder: FilePath,
    mode: str = "move",
) -> list[dict]:
    """预检源文件移入/复制到 target_folder 时的同名冲突（含批内重名）。"""
    conflicts: list[dict] = []
    existing_qs = FileAsset.objects.filter(path=target_folder, is_deleted=False)
    existing_by_name: dict[str, set] = {}
    for pk, fname in existing_qs.values_list("id", "filename"):
        if fname:
            existing_by_name.setdefault(fname, set()).add(pk)

    batch_taken: set[str] = set()
    for asset in assets:
        if mode == "move" and asset.path_id == target_folder.pk:
            continue
        source_name = asset.filename or _sanitize_filename(
            (asset.attributes or {}).get("name") if isinstance(asset.attributes, dict) else "file"
        )
        existing_pks = existing_by_name.get(source_name, set())
        exists_in_target = (
            bool(existing_pks - {asset.pk}) if mode == "move" else bool(existing_pks)
        )
        has_conflict = exists_in_target or source_name in batch_taken
        if has_conflict:
            suggested = _dedup_filename_with_space(
                path_id=target_folder.pk,
                original_name=source_name,
                exclude_asset_id=asset.pk if mode == "move" else None,
                extra_taken=batch_taken,
            )
            batch_taken.add(suggested)
            conflicts.append(
                {
                    "kind": "file",
                    "asset_id": str(asset.id),
                    "filename": source_name,
                    "name": source_name,
                    "suggested_name": suggested,
                }
            )
        else:
            batch_taken.add(source_name)

    return conflicts


def _build_moved_key_and_display_path(
    *,
    asset: FileAsset,
    moved_folder: FilePath,
    target_folder: FilePath,
    target_folder_name: str,
) -> tuple[str, str]:
    """预计算 moved_folder 移至 target_folder 下（并命名为 target_folder_name）后，子树内 asset 的新 key 与 display_path。"""
    target_chain = _walk_to_root(target_folder)
    target_key_segments = [s for s in (_key_segment_for(n) for n in target_chain) if s]
    moved_segment = _sanitize_filename(target_folder_name or "") or "folder"

    relative_nodes: list[FilePath] = []
    node = asset.path
    while node is not None and node.pk != moved_folder.pk:
        relative_nodes.append(node)
        node = node.parent
    relative_nodes.reverse()

    rel_key_segments = [s for s in (_key_segment_for(n) for n in relative_nodes) if s]
    new_key = "/".join(
        [*target_key_segments, moved_segment, *rel_key_segments, asset.filename or "file"]
    )

    base_display = materialize_display_path(target_folder)
    display_parts = [p for p in [base_display, target_folder_name] if p]
    for rel_node in relative_nodes:
        if rel_node.name:
            display_parts.append(rel_node.name)
    new_display_path = "/".join(display_parts)
    return new_key, new_display_path


def _clean_copied_attributes(attrs: Optional[dict], *, filename: str, size: int) -> dict:
    copied = dict(attrs or {})
    copied.pop("onlyoffice", None)
    copied.pop("onlyoffice_versions", None)
    copied["name"] = filename
    copied["size"] = int(size or copied.get("size") or 0)
    return copied


def create_user_folder(*, parent: FilePath, name: str, workspace_id: str, project_id: str) -> FilePath:
    _assert_filestore_scope(parent, workspace_id=workspace_id, project_id=project_id)
    if parent.entity_type not in {FILESTORE_ROOT_ENTITY_TYPE, USER_FOLDER_ENTITY_TYPE}:
        raise ValueError("Parent folder type is not allowed")

    folder_name = _sanitize_folder_name(name)
    if FilePath.objects.filter(
        parent=parent,
        entity_type=USER_FOLDER_ENTITY_TYPE,
        name=folder_name,
    ).exists():
        raise ValueError("Folder already exists")

    return FilePath.objects.create(
        parent=parent,
        entity_type=USER_FOLDER_ENTITY_TYPE,
        entity_id=uuid4().hex,
        name=folder_name,
    )


def _iter_filestore_assets_in_subtree(
    folder: FilePath,
    *,
    workspace_id: str,
    project_id: str,
    include_deleted: bool = False,
):
    node_ids = list(folder.get_descendants(include_self=True).values_list("id", flat=True))
    qs = FileAsset.objects.filter(
        path_id__in=node_ids,
        workspace_id=workspace_id,
        project_id=project_id,
        entity_type=FILESTORE_ENTITY_TYPE,
    ).select_related("path")
    if not include_deleted:
        qs = qs.filter(is_deleted=False)
    return qs


def _build_renamed_key_for_asset(asset: FileAsset, folder_id: int, new_name: str) -> str:
    chain = []
    node = asset.path
    while node is not None:
        chain.append(node)
        node = node.parent
    chain.reverse()

    segments = []
    for node in chain:
        et = node.entity_type
        if et == FilePath.EntityType.USER_ROOT:
            segment = "user"
        elif et == FILESTORE_ROOT_ENTITY_TYPE:
            segment = FILESTORE_ROOT_NAME
        elif et == USER_FOLDER_ENTITY_TYPE:
            segment = _sanitize_filename(new_name if node.pk == folder_id else node.name or "")
        elif et in {
            FilePath.EntityType.ISSUES_CATEGORY,
            FilePath.EntityType.DRAFTS_CATEGORY,
            FilePath.EntityType.PAGES_CATEGORY,
            FilePath.EntityType.CYCLES_CATEGORY,
            FilePath.EntityType.RELEASES_CATEGORY,
            FilePath.EntityType.CASES_CATEGORY,
            FilePath.EntityType.PLAN_CASE_RECORDS_CATEGORY,
            FilePath.EntityType.TEMP_CATEGORY,
        }:
            from plane.utils.asset_path import CATEGORY_SLUG_MAP

            segment = CATEGORY_SLUG_MAP.get(et, ("", ""))[1]
        else:
            segment = str(node.entity_id or "")

        if segment:
            segments.append(segment)

    segments.append(asset.filename or "file")
    return "/".join(segments)


def rename_user_folder(
    *,
    folder: FilePath,
    new_name: str,
    storage,
    workspace_id: str,
    project_id: str,
    updated_by_id=None,
) -> FilePath:
    if folder.entity_type != USER_FOLDER_ENTITY_TYPE:
        raise ValueError("Only user folder can be renamed")

    _assert_filestore_scope(folder, workspace_id=workspace_id, project_id=project_id)
    cleaned_name = _sanitize_folder_name(new_name)
    if cleaned_name == folder.name:
        return folder

    parent = folder.parent
    if parent is None:
        raise ValueError("Invalid folder parent")
    if FilePath.objects.filter(
        parent=parent,
        entity_type=USER_FOLDER_ENTITY_TYPE,
        name=cleaned_name,
    ).exclude(pk=folder.pk).exists():
        raise ValueError("Folder name already exists")

    assets = list(
        _iter_filestore_assets_in_subtree(
            folder,
            workspace_id=workspace_id,
            project_id=project_id,
            include_deleted=False,
        ).filter(is_uploaded=True)
    )
    copy_plan = []
    for asset in assets:
        old_key = asset.storage_key
        new_key = _build_renamed_key_for_asset(asset, folder.pk, cleaned_name)
        if old_key and new_key and old_key != new_key:
            copy_plan.append((asset, old_key, new_key))

    for asset, old_key, new_key in copy_plan:
        attrs = asset.attributes if isinstance(asset.attributes, dict) else {}
        content_type = attrs.get("type") or None
        response = storage.copy_object(
            object_name=old_key,
            new_object_name=new_key,
            metadata=build_asset_metadata(asset),
            content_type=content_type,
        )
        if response is None:
            raise RuntimeError(f"Failed to copy object {old_key} -> {new_key}")

    folder.name = cleaned_name
    folder.save(update_fields=["name"])

    if copy_plan:
        now = timezone.now()
        for asset, old_key, _ in copy_plan:
            storage.delete_all_object_versions(old_key)
            asset.versions.filter(deleted_at__isnull=True).update(
                deleted_at=now,
                is_current=False,
            )
            record_latest_object_version(
                asset=asset,
                storage=storage,
                created_by_id=updated_by_id or asset.updated_by_id or asset.created_by_id,
            )
    return folder


def delete_user_folder(
    *,
    folder: FilePath,
    storage,
    workspace_id: str,
    project_id: str,
) -> None:
    if folder.entity_type != USER_FOLDER_ENTITY_TYPE:
        raise ValueError("Only user folder can be deleted")
    _assert_filestore_scope(folder, workspace_id=workspace_id, project_id=project_id)

    assets = list(
        _iter_filestore_assets_in_subtree(
            folder,
            workspace_id=workspace_id,
            project_id=project_id,
            include_deleted=False,
        ).filter(is_uploaded=True)
    )
    object_names = [asset.storage_key for asset in assets if asset.storage_key]
    if object_names:
        for object_name in object_names:
            storage.delete_all_object_versions(object_name)

    folder.delete()


def _dedup_filename_with_space(
    *,
    path_id: int,
    original_name: str,
    exclude_asset_id=None,
    extra_taken: Optional[set] = None,
) -> str:
    name = (original_name or "").strip() or "file"
    qs = FileAsset.objects.filter(path_id=path_id, is_deleted=False)
    if exclude_asset_id is not None:
        qs = qs.exclude(pk=exclude_asset_id)
    existing = set(qs.values_list("filename", flat=True))
    if extra_taken:
        existing |= set(extra_taken)

    if name not in existing:
        return name

    base, ext = os.path.splitext(name)
    counter = 1
    while True:
        candidate = f"{base} ({counter}){ext}"
        if candidate not in existing:
            return candidate
        counter += 1


def rename_asset_file(
    *,
    asset: FileAsset,
    new_name: str,
    storage,
    workspace_id: str,
    project_id: str,
    updated_by_id=None,
) -> FileAsset:
    if asset.entity_type != FILESTORE_ENTITY_TYPE:
        raise ValueError("Only filestore file can be renamed")
    if asset.is_deleted or not asset.is_uploaded:
        raise ValueError("Asset is not available")
    if str(asset.workspace_id) != str(workspace_id) or str(asset.project_id) != str(project_id):
        raise ValueError("Asset is out of filestore scope")
    if asset.path is None:
        raise ValueError("Asset path is missing")
    _assert_filestore_scope(asset.path, workspace_id=workspace_id, project_id=project_id)

    cleaned_name = _sanitize_filename(str(new_name or "").strip()).strip()
    if not cleaned_name:
        raise ValueError("File name is required")

    old_filename = asset.filename or _sanitize_filename(
        (asset.attributes or {}).get("name") if isinstance(asset.attributes, dict) else "file"
    )
    if cleaned_name == old_filename:
        attrs = dict(asset.attributes or {})
        if asset.filename != cleaned_name or attrs.get("name") != cleaned_name:
            asset.filename = cleaned_name
            attrs["name"] = cleaned_name
            asset.attributes = attrs
            update_fields = ["filename", "attributes", "updated_at"]
            if updated_by_id is not None:
                asset.updated_by_id = updated_by_id
                update_fields.append("updated_by")
            asset.save(update_fields=update_fields, disable_auto_set_user=True)
        return asset

    if FileAsset.objects.filter(
        path=asset.path,
        filename=cleaned_name,
        is_deleted=False,
    ).exclude(pk=asset.pk).exists():
        raise FileExistsError("File name already exists")

    old_key = asset.storage_key
    new_key = compute_storage_key_for_path(asset.path, cleaned_name)
    if not old_key or not new_key:
        raise RuntimeError("Invalid file storage path")
    if old_key == new_key:
        return asset
    asset.versions.filter(deleted_at__isnull=True, object_name="").update(
        object_name=old_key
    )

    old_path = asset.path
    attrs = dict(asset.attributes or {})
    content_type = attrs.get("type") or None

    asset.filename = cleaned_name
    attrs["name"] = cleaned_name
    asset.attributes = attrs
    metadata = build_asset_metadata(asset)

    try:
        response = storage.copy_object(
            object_name=old_key,
            new_object_name=new_key,
            metadata=metadata,
            content_type=content_type,
        )
    except Exception as exc:
        asset.filename = old_filename
        asset.path = old_path
        raise RuntimeError("Failed to rename object in storage") from exc
    if response is None:
        asset.filename = old_filename
        asset.path = old_path
        raise RuntimeError("Failed to rename object in storage")

    asset.path = old_path
    asset.filename = cleaned_name
    asset.attributes = attrs
    try:
        update_fields = ["filename", "attributes", "updated_at"]
        if updated_by_id is not None:
            asset.updated_by_id = updated_by_id
            update_fields.append("updated_by")
        asset.save(update_fields=update_fields, disable_auto_set_user=True)
    except IntegrityError as exc:
        asset.filename = old_filename
        asset.path = old_path
        try:
            storage.delete_all_object_versions(new_key)
        except Exception:
            pass
        raise FileExistsError("File name already exists") from exc

    record_latest_object_version(
        asset=asset,
        storage=storage,
        created_by_id=updated_by_id,
    )
    return asset


def move_assets(
    *,
    assets: Iterable[FileAsset],
    target_folder: FilePath,
    storage,
    workspace_id: str,
    project_id: str,
    on_conflict: str = "rename",
    updated_by_id=None,
) -> dict:
    _assert_filestore_scope(target_folder, workspace_id=workspace_id, project_id=project_id)

    assets = [
        asset
        for asset in assets
        if asset.entity_type == FILESTORE_ENTITY_TYPE
        and not asset.is_deleted
        and str(asset.workspace_id) == str(workspace_id)
        and str(asset.project_id) == str(project_id)
    ]
    if not assets:
        return {"moved_ids": [], "conflicts": []}

    conflicts = []
    if on_conflict == "cancel":
        conflicts = detect_asset_conflicts(
            assets=assets,
            target_folder=target_folder,
            mode="move",
        )
        if conflicts:
            return {"moved_ids": [], "conflicts": conflicts}

    moved_ids = []
    taken_names: set[str] = set()
    for asset in assets:
        attrs = dict(asset.attributes or {})
        source_name = asset.filename or _sanitize_filename(attrs.get("name") or "file")
        if asset.path_id == target_folder.pk:
            taken_names.add(source_name)
            moved_ids.append(str(asset.id))
            continue

        conflict_asset = (
            FileAsset.objects.filter(path=target_folder, filename=source_name, is_deleted=False)
            .exclude(pk=asset.pk)
            .first()
        )
        has_conflict = conflict_asset is not None or source_name in taken_names

        if conflict_asset and on_conflict == "overwrite" and source_name not in taken_names:
            conflict_key = conflict_asset.storage_key
            if conflict_key:
                physical_delete_asset_versions(conflict_asset, storage)
            conflict_asset.is_deleted = True
            conflict_asset.deleted_at = timezone.now()
            conflict_asset.save(update_fields=["is_deleted", "deleted_at"])
            target_filename = source_name
        elif has_conflict:
            target_filename = _dedup_filename_with_space(
                path_id=target_folder.pk,
                original_name=source_name,
                exclude_asset_id=asset.pk,
                extra_taken=taken_names,
            )
        else:
            target_filename = source_name
        taken_names.add(target_filename)

        old_path = asset.path
        old_filename = asset.filename
        old_key = asset.storage_key
        new_key = compute_storage_key_for_path(target_folder, target_filename)
        if not old_key or not new_key:
            continue

        # 先用“目标路径”的 metadata 进行复制，复制成功后再落库。
        asset.path = target_folder
        asset.filename = target_filename
        metadata = build_asset_metadata(asset, original_name=target_filename)
        response = storage.copy_object(
            object_name=old_key,
            new_object_name=new_key,
            metadata=metadata,
            content_type=attrs.get("type") or None,
        )
        asset.path = old_path
        asset.filename = old_filename
        if response is None:
            continue

        attrs["name"] = target_filename
        asset.path = target_folder
        asset.filename = target_filename
        asset.attributes = attrs
        asset.save(update_fields=["path", "filename", "attributes"])
        storage.delete_all_object_versions(old_key)
        asset.versions.filter(deleted_at__isnull=True).update(
            deleted_at=timezone.now(),
            is_current=False,
        )
        record_latest_object_version(
            asset=asset,
            storage=storage,
            created_by_id=updated_by_id or asset.updated_by_id or asset.created_by_id,
        )
        moved_ids.append(str(asset.id))

    return {"moved_ids": moved_ids, "conflicts": conflicts}


def move_folders(
    *,
    folders: Iterable[FilePath],
    target_folder: FilePath,
    storage,
    workspace_id: str,
    project_id: str,
    on_conflict: str = "rename",
    updated_by_id=None,
) -> dict:
    """将用户文件夹（含整棵子树与对象存储文件）移动到目标文件夹下。"""
    _assert_filestore_scope(target_folder, workspace_id=workspace_id, project_id=project_id)
    if target_folder.entity_type not in {FILESTORE_ROOT_ENTITY_TYPE, USER_FOLDER_ENTITY_TYPE}:
        raise ValueError("目标位置不是有效的文件目录")

    valid_folders: list[FilePath] = []
    for folder in folders:
        if folder.entity_type != USER_FOLDER_ENTITY_TYPE:
            raise ValueError("不能移动根目录")
        _assert_filestore_scope(folder, workspace_id=workspace_id, project_id=project_id)
        if target_folder.pk == folder.pk or target_folder.is_descendant_of(folder):
            raise ValueError("不能将文件夹移动到自身或其子目录下")
        valid_folders.append(folder)

    if not valid_folders:
        return {"moved_folder_ids": [], "conflicts": []}

    conflicts = detect_folder_conflicts(
        folders=valid_folders,
        target_folder=target_folder,
        mode="move",
    )
    if conflicts:
        if on_conflict == "cancel":
            return {"moved_folder_ids": [], "conflicts": conflicts}
        if on_conflict == "overwrite":
            raise ValueError("文件夹同名时仅支持自动重命名")

    moved_folder_ids: list[int] = []
    taken_folder_names: set[str] = set()

    for source_folder in valid_folders:
        # 每次移动前刷新 MPTT 字段（lft/rght/tree_id/level），避免批内多次 move_to 使用旧坐标
        folder = FilePath.objects.select_related("parent").get(pk=source_folder.pk)
        refreshed_target = FilePath.objects.select_related("parent").get(pk=target_folder.pk)
        if refreshed_target.pk == folder.pk or refreshed_target.is_descendant_of(folder):
            raise ValueError("不能将文件夹移动到自身或其子目录下")

        if folder.parent_id == refreshed_target.pk:
            taken_folder_names.add(folder.name)
            moved_folder_ids.append(folder.pk)
            continue

        target_name = _dedup_folder_name(
            refreshed_target,
            folder.name,
            exclude_folder_id=folder.pk,
            extra_taken=taken_folder_names,
        )
        taken_folder_names.add(target_name)

        assets = list(
            _iter_filestore_assets_in_subtree(
                folder,
                workspace_id=workspace_id,
                project_id=project_id,
                include_deleted=False,
            ).filter(is_uploaded=True)
        )

        copy_plan: list[tuple[FileAsset, str, str, dict, Optional[str]]] = []
        for asset in assets:
            old_key = asset.storage_key
            new_key, new_display_path = _build_moved_key_and_display_path(
                asset=asset,
                moved_folder=folder,
                target_folder=refreshed_target,
                target_folder_name=target_name,
            )
            if old_key and new_key and old_key != new_key:
                attrs = asset.attributes if isinstance(asset.attributes, dict) else {}
                metadata = build_asset_metadata(asset)
                metadata["display-path"] = _sanitize_meta_value(new_display_path)
                copy_plan.append((asset, old_key, new_key, metadata, attrs.get("type") or None))

        copied_new_keys: list[str] = []
        try:
            for _, old_key, new_key, metadata, content_type in copy_plan:
                response = storage.copy_object(
                    object_name=old_key,
                    new_object_name=new_key,
                    metadata=metadata,
                    content_type=content_type,
                )
                if response is None:
                    raise RuntimeError(f"Failed to copy object {old_key} -> {new_key}")
                copied_new_keys.append(new_key)
        except Exception:
            for rollback_key in copied_new_keys:
                try:
                    storage.delete_all_object_versions(rollback_key)
                except Exception:
                    pass
            raise

        with transaction.atomic():
            folder.name = target_name
            folder.parent = refreshed_target
            folder.save()

        if copy_plan:
            now = timezone.now()
            for asset, old_key, _, _, _ in copy_plan:
                storage.delete_all_object_versions(old_key)
                asset.versions.filter(deleted_at__isnull=True).update(
                    deleted_at=now,
                    is_current=False,
                )
                asset.refresh_from_db()
                record_latest_object_version(
                    asset=asset,
                    storage=storage,
                    created_by_id=updated_by_id or asset.updated_by_id or asset.created_by_id,
                )

        moved_folder_ids.append(folder.pk)

    return {"moved_folder_ids": moved_folder_ids, "conflicts": []}


def copy_assets(
    *,
    assets: Iterable[FileAsset],
    target_folder: FilePath,
    storage,
    workspace_id: str,
    project_id: str,
    on_conflict: str = "rename",
    created_by_id=None,
) -> dict:
    _assert_filestore_scope(target_folder, workspace_id=workspace_id, project_id=project_id)

    assets = [
        asset
        for asset in assets
        if asset.entity_type == FILESTORE_ENTITY_TYPE
        and not asset.is_deleted
        and str(asset.workspace_id) == str(workspace_id)
        and str(asset.project_id) == str(project_id)
    ]
    if not assets:
        return {"copied_ids": [], "conflicts": []}

    if on_conflict == "cancel":
        conflicts = detect_asset_conflicts(
            assets=assets,
            target_folder=target_folder,
            mode="copy",
        )
        if conflicts:
            return {"copied_ids": [], "conflicts": conflicts}

    copied_ids = []
    taken_names: set[str] = set()
    for asset in assets:
        source_name = asset.filename or _sanitize_filename(
            (asset.attributes or {}).get("name") if isinstance(asset.attributes, dict) else "file"
        )
        new_filename = _dedup_filename_with_space(
            path_id=target_folder.pk,
            original_name=source_name,
            extra_taken=taken_names,
        )
        taken_names.add(new_filename)
        attrs = _clean_copied_attributes(
            asset.attributes if isinstance(asset.attributes, dict) else None,
            filename=new_filename,
            size=int(asset.size or 0),
        )

        new_asset = FileAsset.objects.create(
            attributes=attrs,
            size=float(asset.size or 0),
            workspace_id=workspace_id,
            project_id=project_id,
            created_by_id=created_by_id,
            entity_type=FILESTORE_ENTITY_TYPE,
            is_uploaded=True,
            storage_metadata=asset.storage_metadata or {},
            network_zone=asset.network_zone,
            path=target_folder,
            filename=new_filename,
        )

        content_type = attrs.get("type") if isinstance(attrs, dict) else None
        response = storage.copy_object(
            object_name=asset.storage_key,
            new_object_name=new_asset.storage_key,
            metadata=build_asset_metadata(new_asset),
            content_type=content_type or None,
        )
        if response is None:
            new_asset.delete()
            continue

        record_latest_object_version(
            asset=new_asset,
            storage=storage,
            created_by_id=created_by_id,
        )
        copied_ids.append(str(new_asset.id))

    return {"copied_ids": copied_ids, "conflicts": []}


def copy_folders(
    *,
    folders: Iterable[FilePath],
    target_folder: FilePath,
    storage,
    workspace_id: str,
    project_id: str,
    on_conflict: str = "rename",
    created_by_id=None,
) -> dict:
    """深拷贝用户文件夹及其所有子文件夹与文件到 target_folder 下。

    在写入前先将源子树节点与文件快照读入内存，确保即使复制到自身或子目录下也不会出现无限递归。
    """
    _assert_filestore_scope(target_folder, workspace_id=workspace_id, project_id=project_id)
    if target_folder.entity_type not in {FILESTORE_ROOT_ENTITY_TYPE, USER_FOLDER_ENTITY_TYPE}:
        raise ValueError("目标位置不是有效的文件目录")

    valid_folders: list[FilePath] = []
    for folder in folders:
        if folder.entity_type != USER_FOLDER_ENTITY_TYPE:
            raise ValueError("不能复制根目录")
        _assert_filestore_scope(folder, workspace_id=workspace_id, project_id=project_id)
        valid_folders.append(folder)

    if not valid_folders:
        return {"copied_folder_ids": [], "copied_asset_ids": [], "conflicts": []}

    if on_conflict == "cancel":
        conflicts = detect_folder_conflicts(
            folders=valid_folders,
            target_folder=target_folder,
            mode="copy",
        )
        if conflicts:
            return {"copied_folder_ids": [], "copied_asset_ids": [], "conflicts": conflicts}

    # 先一次性在内存中冻结所有源子树快照（节点 + 文件）
    snapshots: list[tuple[FilePath, list[FilePath], dict[int, list[FileAsset]]]] = []
    for root_src in valid_folders:
        subtree_nodes = list(
            root_src.get_descendants(include_self=True)
            .filter(entity_type=USER_FOLDER_ENTITY_TYPE)
            .order_by("lft")
        )
        subtree_ids = [n.pk for n in subtree_nodes]
        subtree_assets = list(
            FileAsset.objects.filter(
                path_id__in=subtree_ids,
                workspace_id=workspace_id,
                project_id=project_id,
                entity_type=FILESTORE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            ).select_related("path")
        )
        assets_by_folder: dict[int, list[FileAsset]] = {}
        for asset in subtree_assets:
            assets_by_folder.setdefault(asset.path_id, []).append(asset)
        snapshots.append((root_src, subtree_nodes, assets_by_folder))

    copied_folder_ids: list[int] = []
    copied_asset_ids: list[str] = []
    taken_folder_names: set[str] = set()

    for root_src, subtree_nodes, assets_by_folder in snapshots:
        refreshed_target = FilePath.objects.get(pk=target_folder.pk)
        top_name = _dedup_folder_name(
            refreshed_target,
            root_src.name,
            extra_taken=taken_folder_names,
        )
        taken_folder_names.add(top_name)

        new_folder_map: dict[int, FilePath] = {}
        for src_node in subtree_nodes:
            if src_node.pk == root_src.pk:
                parent_node = FilePath.objects.get(pk=refreshed_target.pk)
                node_name = top_name
            else:
                parent_ref = new_folder_map.get(src_node.parent_id)
                if parent_ref is None:
                    continue
                parent_node = FilePath.objects.get(pk=parent_ref.pk)
                node_name = src_node.name

            created_node = FilePath.objects.create(
                parent=parent_node,
                entity_type=USER_FOLDER_ENTITY_TYPE,
                entity_id=uuid4().hex,
                name=node_name,
            )
            new_folder_map[src_node.pk] = created_node
            if src_node.pk == root_src.pk:
                copied_folder_ids.append(created_node.pk)

            for src_asset in assets_by_folder.get(src_node.pk, []):
                old_key = src_asset.storage_key
                if not old_key:
                    continue
                source_name = src_asset.filename or _sanitize_filename(
                    (src_asset.attributes or {}).get("name")
                    if isinstance(src_asset.attributes, dict)
                    else "file"
                )
                attrs = _clean_copied_attributes(
                    src_asset.attributes if isinstance(src_asset.attributes, dict) else None,
                    filename=source_name,
                    size=int(src_asset.size or 0),
                )
                new_asset = FileAsset.objects.create(
                    attributes=attrs,
                    size=float(src_asset.size or 0),
                    workspace_id=workspace_id,
                    project_id=project_id,
                    created_by_id=created_by_id,
                    entity_type=FILESTORE_ENTITY_TYPE,
                    is_uploaded=True,
                    storage_metadata=src_asset.storage_metadata or {},
                    network_zone=src_asset.network_zone,
                    path=created_node,
                    filename=source_name,
                )
                content_type = attrs.get("type") if isinstance(attrs, dict) else None
                response = storage.copy_object(
                    object_name=old_key,
                    new_object_name=new_asset.storage_key,
                    metadata=build_asset_metadata(new_asset),
                    content_type=content_type or None,
                )
                if response is None:
                    new_asset.delete()
                    continue
                record_latest_object_version(
                    asset=new_asset,
                    storage=storage,
                    created_by_id=created_by_id,
                )
                copied_asset_ids.append(str(new_asset.id))

    return {
        "copied_folder_ids": copied_folder_ids,
        "copied_asset_ids": copied_asset_ids,
        "conflicts": [],
    }
