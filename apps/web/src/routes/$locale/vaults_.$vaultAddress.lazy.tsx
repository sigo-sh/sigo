import { createLazyFileRoute } from "@tanstack/react-router";

import { VaultDetailRoutePage } from "@/pages/earn/vaults/detail/VaultDetailRoutePage";

export const Route = createLazyFileRoute("/$locale/vaults_/$vaultAddress")({
  component: VaultDetailRoutePage,
});
