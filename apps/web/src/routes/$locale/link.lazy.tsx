import { createLazyFileRoute } from "@tanstack/react-router";

import { ExternalLinkPage } from "@/pages/link/ExternalLinkPage";

export const Route = createLazyFileRoute("/$locale/link")({
  component: ExternalLinkPage,
});
