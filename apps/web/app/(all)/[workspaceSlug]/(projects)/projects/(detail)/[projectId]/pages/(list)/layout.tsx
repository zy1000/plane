/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useParams } from "react-router";
import { ProjectDocumentsWorkbench } from "@/components/documents";

export default function ProjectDocumentsWorkbenchLayout() {
  const { workspaceSlug = "", projectId = "", pageId } = useParams<{
    workspaceSlug: string;
    projectId: string;
    pageId?: string;
  }>();

  return (
    <div className="h-full w-full overflow-hidden">
      <ProjectDocumentsWorkbench
        key={`${workspaceSlug}:${projectId}`}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        activePageId={pageId}
      />
    </div>
  );
}
