# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from plane.db.models import Profile, Workspace, WorkspaceMemberInvite


def get_redirection_path(user):
    # Handle redirections
    profile, _ = Profile.objects.get_or_create(user=user)

    # Redirect to onboarding if the user is not onboarded yet
    if not profile.is_onboarded:
        onboarding_step = profile.onboarding_step or {}
        if onboarding_step.get("profile_complete"):
            fallback_workspace = (
                Workspace.objects.filter(
                    workspace_member__member_id=user.id,
                    workspace_member__is_active=True,
                )
                .order_by("created_at")
                .first()
            )
            if fallback_workspace:
                profile.is_onboarded = True
                profile.onboarding_step = {
                    **onboarding_step,
                    "profile_complete": True,
                    "workspace_join": True,
                    "workspace_create": True,
                    "workspace_invite": True,
                }
                if not profile.last_workspace_id:
                    profile.last_workspace_id = fallback_workspace.id
                profile.save(update_fields=["is_onboarded", "onboarding_step", "last_workspace_id"])
                return f"{fallback_workspace.slug}"
        return "onboarding"

    # Redirect to the last workspace if the user has last workspace
    if (
        profile.last_workspace_id
        and Workspace.objects.filter(
            pk=profile.last_workspace_id,
            workspace_member__member_id=user.id,
            workspace_member__is_active=True,
        ).exists()
    ):
        workspace = Workspace.objects.filter(
            pk=profile.last_workspace_id,
            workspace_member__member_id=user.id,
            workspace_member__is_active=True,
        ).first()
        return f"{workspace.slug}"

    fallback_workspace = (
        Workspace.objects.filter(workspace_member__member_id=user.id, workspace_member__is_active=True)
        .order_by("created_at")
        .first()
    )
    # Redirect to fallback workspace
    if fallback_workspace:
        return f"{fallback_workspace.slug}"

    # Redirect to invitations if the user has unaccepted invitations
    if WorkspaceMemberInvite.objects.filter(email=user.email).count():
        return "invitations"

    # Redirect the user to create workspace
    return "create-workspace"
