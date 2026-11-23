import { createLazyFileRoute } from "@tanstack/react-router";

import { SkillsPage } from "@/pages/bot/settings/skills/SkillsPage";

export const Route = createLazyFileRoute("/$locale/bot_/skills")({
  component: SkillsPage,
});
