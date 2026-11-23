import { createLazyFileRoute } from "@tanstack/react-router";

import { ValidatorPerformancePage } from "@/pages/earn/staking/validator-performance/ValidatorPerformancePage";

export const Route = createLazyFileRoute("/$locale/staking_/validatorPerformance")({
  component: ValidatorPerformancePage,
});
