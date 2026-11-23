import { createLazyFileRoute } from "@tanstack/react-router";

import { JoinPage } from "@/pages/join/JoinPage";

export const Route = createLazyFileRoute("/$locale/join/$code")({
  component: JoinPage,
});
