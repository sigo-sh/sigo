import { createLazyFileRoute } from "@tanstack/react-router";

import { DirectMessagePage } from "@/pages/messages/DirectMessagePage";

export const Route = createLazyFileRoute("/$locale/messages_/$userId")({
  component: DirectMessagePage,
});
