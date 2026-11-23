import { createLazyFileRoute } from "@tanstack/react-router";

import { DeploymentPage } from "@/pages/strategies/deployment/DeploymentPage";

export const Route = createLazyFileRoute(
  "/$locale/strategies_/$scriptId_/deployments/$deploymentId",
)({
  component: DeploymentPage,
});
