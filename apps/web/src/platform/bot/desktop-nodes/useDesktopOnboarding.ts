import { useState } from "react";

import { useApproverPairing } from "./ThisComputer";

// 接入引导（DesktopOnboarding）的步骤状态：住在列表面板里，接入成功后「Connect」行消失也不丢。
type OnboardingStep = "intro" | "extension" | "phone";

/** 接入引导的步骤状态（第 3 步顺带开审批手机二维码）。 */
export function useDesktopOnboarding() {
  const [step, setStep] = useState<OnboardingStep | null>(null);
  const pairing = useApproverPairing();
  return {
    step,
    pairing,
    start: () => setStep("intro"),
    toExtension: () => setStep("extension"),
    toPhone: () => {
      setStep("phone");
      void pairing.start(true);
    },
    close: () => {
      setStep(null);
      pairing.close();
    },
  };
}
