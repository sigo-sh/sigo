import { createLazyFileRoute } from "@tanstack/react-router";

import { SettingsPage } from "@/pages/settings/SettingsPage";

export const Route = createLazyFileRoute("/$locale/settings/$section")({
  component: SettingsPage,
});
