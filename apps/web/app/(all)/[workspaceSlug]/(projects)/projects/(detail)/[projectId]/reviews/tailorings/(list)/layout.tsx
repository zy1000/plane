import { Outlet } from "react-router";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { ProjectFeatureGate } from "@/components/project/feature-gate";
import { ReviewTailoringsListHeader } from "./header";

export default function ProjectReviewTailoringsListLayout() {
  return (
    <>
      <AppHeader header={<ReviewTailoringsListHeader />} />
      <ContentWrapper>
        <ProjectFeatureGate featureKey="review_view">
          <Outlet />
        </ProjectFeatureGate>
      </ContentWrapper>
    </>
  );
}
