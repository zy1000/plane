# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import os

from django.core.management import BaseCommand, call_command

from plane.db.permission_bootstrap import ensure_static_permissions


class Command(BaseCommand):
    help = "Run all API pre-start bootstrap steps inside a single Django process"
    requires_system_checks = []

    def add_arguments(self, parser):
        parser.add_argument(
            "machine_signature",
            nargs="?",
            type=str,
            default=None,
            help="Machine signature",
        )

    def handle(self, *args, **options):
        machine_signature = (
            options.get("machine_signature")
            or os.environ.get("MACHINE_SIGNATURE")
            or "machine-signature"
        )

        call_command("wait_for_db", stdout=self.stdout, stderr=self.stderr)
        call_command("wait_for_migrations", stdout=self.stdout, stderr=self.stderr)
        # 若进程冷启动阶段数据库尚未就绪导致 AppConfig.ready() 跳过了权限表同步，在此补齐
        ensure_static_permissions()
        call_command(
            "register_instance",
            machine_signature,
            stdout=self.stdout,
            stderr=self.stderr,
        )
        call_command("configure_instance", stdout=self.stdout, stderr=self.stderr)
        call_command("create_bucket", stdout=self.stdout, stderr=self.stderr)
        call_command("clear_cache", stdout=self.stdout, stderr=self.stderr)
