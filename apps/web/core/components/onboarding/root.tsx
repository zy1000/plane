/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { IWorkspaceMemberInvitation, TOnboardingStep, TOnboardingSteps, TUserProfile } from "@plane/types";
import { EOnboardingSteps } from "@plane/types";
// components
import { LogoSpinner } from "@/components/common/logo-spinner";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUser, useUserProfile } from "@/hooks/store/user";
// local components
import { OnboardingHeader } from "./header";
import { OnboardingStepRoot } from "./steps";

type Props = {
  invitations?: IWorkspaceMemberInvitation[];
};

export const OnboardingRoot = observer(function OnboardingRoot({ invitations = [] }: Props) {
  const [currentStep, setCurrentStep] = useState<TOnboardingStep>(EOnboardingSteps.PROFILE_SETUP);
  const [isAutoFinishing, setIsAutoFinishing] = useState(false);
  const hasInitializedStepRef = useRef(false);
  const hasAttemptedAutoFinishRef = useRef(false);
  const isFinishingRef = useRef(false);
  // store hooks
  const { data: user } = useUser();
  const { data: userProfile, updateUserProfile, finishUserOnboarding } = useUserProfile();
  const { workspaces } = useWorkspace();

  const workspacesList = Object.values(workspaces ?? {});
  const isProfileOnlyComplete =
    Boolean(userProfile?.onboarding_step?.profile_complete) &&
    !userProfile?.onboarding_step?.workspace_create &&
    !userProfile?.onboarding_step?.workspace_join;
  const shouldAutoFinish = isProfileOnlyComplete && !userProfile?.is_onboarded && workspacesList.length > 0;

  // the workspace step only exists for users who are not in any workspace yet
  const totalSteps = workspacesList.length > 0 && currentStep === EOnboardingSteps.PROFILE_SETUP ? 1 : 2;

  // complete onboarding
  const finishOnboarding = useCallback(async () => {
    if (!user || isFinishingRef.current) return;
    isFinishingRef.current = true;
    try {
      await finishUserOnboarding();
    } catch (_error) {
      isFinishingRef.current = false;
      setIsAutoFinishing(false);
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "Failed",
        message: "Failed to finish onboarding, Please try again later.",
      });
    }
  }, [user, finishUserOnboarding]);

  // handle step change
  const stepChange = useCallback(
    async (steps: Partial<TOnboardingSteps>) => {
      if (!user) return;

      const payload: Partial<TUserProfile> = {
        onboarding_step: {
          ...userProfile.onboarding_step,
          ...steps,
        },
      };

      await updateUserProfile(payload);
    },
    [user, userProfile, updateUserProfile]
  );

  const handleStepChange = useCallback(
    (step: EOnboardingSteps) => {
      switch (step) {
        case EOnboardingSteps.PROFILE_SETUP:
          if (workspacesList.length > 0) finishOnboarding();
          else {
            stepChange({ profile_complete: true });
            setCurrentStep(EOnboardingSteps.WORKSPACE_CREATE_OR_JOIN);
          }
          break;
        case EOnboardingSteps.WORKSPACE_CREATE_OR_JOIN:
          finishOnboarding();
          break;
      }
    },
    [stepChange, finishOnboarding, workspacesList]
  );

  const updateCurrentStep = (step: EOnboardingSteps) => setCurrentStep(step);

  useEffect(() => {
    if (shouldAutoFinish && !hasAttemptedAutoFinishRef.current) {
      hasAttemptedAutoFinishRef.current = true;
      setIsAutoFinishing(true);
      void finishOnboarding();
      return;
    }

    if (!hasInitializedStepRef.current) {
      hasInitializedStepRef.current = true;
      if (isProfileOnlyComplete && workspacesList.length === 0) {
        setCurrentStep(EOnboardingSteps.WORKSPACE_CREATE_OR_JOIN);
      }
    }
  }, [shouldAutoFinish, isProfileOnlyComplete, workspacesList.length, finishOnboarding]);

  if (isAutoFinishing || (shouldAutoFinish && !hasAttemptedAutoFinishRef.current)) {
    return (
      <div className="grid h-full w-full place-items-center">
        <LogoSpinner />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header with progress */}
      <OnboardingHeader currentStep={currentStep} updateCurrentStep={updateCurrentStep} totalSteps={totalSteps} />

      {/* Main content area */}
      <OnboardingStepRoot currentStep={currentStep} invitations={invitations} handleStepChange={handleStepChange} />
    </div>
  );
});
