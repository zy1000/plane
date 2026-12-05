/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Outlet } from "react-router";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { ProjectFeatureGate } from "@/components/project/feature-gate";
import { ReleaseIssuesHeader } from "./header";
import { ReleaseIssuesMobileHeader } from "./mobile-header";

export default function ProjectReleaseIssuesLayout() {
  return (
    <>
      <AppHeader header={<ReleaseIssuesHeader />} mobileHeader={<ReleaseIssuesMobileHeader />} />
      <ContentWrapper>
        <ProjectFeatureGate featureKey="release_view">
          <Outlet />
        </ProjectFeatureGate>
      </ContentWrapper>
    </>
  );
}
