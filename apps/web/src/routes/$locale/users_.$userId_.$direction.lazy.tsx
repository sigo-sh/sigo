import { createLazyFileRoute } from "@tanstack/react-router";

import { PublicUserListPage } from "@/pages/users/PublicUserListPage";

export const Route = createLazyFileRoute("/$locale/users_/$userId_/$direction")({
  component: PublicUserListPage,
});
