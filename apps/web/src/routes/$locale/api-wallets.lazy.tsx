import { createLazyFileRoute } from "@tanstack/react-router";

import { ApiWalletsPage } from "@/pages/api-wallets/ApiWalletsPage";

export const Route = createLazyFileRoute("/$locale/api-wallets")({
  component: ApiWalletsPage,
});
