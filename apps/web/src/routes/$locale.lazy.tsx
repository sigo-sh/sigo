import { createLazyFileRoute } from "@tanstack/react-router";

import { LocaleRoutePage } from "@/layout/LocaleRoutePage";

export const Route = createLazyFileRoute("/$locale")({
  component: LocaleRoutePage,
});
