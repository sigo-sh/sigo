import { createLazyFileRoute } from "@tanstack/react-router";

import { PublicUserLinkErrorPage } from "@/pages/users/PublicUserLinkErrorPage";

export const Route = createLazyFileRoute("/$locale/users_/link-error")({
  component: PublicUserLinkErrorPage,
});
