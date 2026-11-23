import { createLazyFileRoute } from "@tanstack/react-router";

import { EarnPage } from "@/pages/earn/EarnPage";

export const Route = createLazyFileRoute("/$locale/earn")({
  component: EarnPage,
});
