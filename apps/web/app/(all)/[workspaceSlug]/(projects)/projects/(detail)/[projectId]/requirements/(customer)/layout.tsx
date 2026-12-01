import { Outlet } from "react-router";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { CustomerRequirementDetailHeader } from "./header";

export default function CustomerRequirementDetailLayout() {
  return (
    <>
      <AppHeader header={<CustomerRequirementDetailHeader />} />
      <ContentWrapper>
        <Outlet />
      </ContentWrapper>
    </>
  );
}
