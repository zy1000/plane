import { Outlet } from "react-router";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { ClarificationDetailHeader } from "./header";

export default function ClarificationDetailLayout() {
  return (
    <>
      <AppHeader header={<ClarificationDetailHeader />} />
      <ContentWrapper>
        <Outlet />
      </ContentWrapper>
    </>
  );
}
