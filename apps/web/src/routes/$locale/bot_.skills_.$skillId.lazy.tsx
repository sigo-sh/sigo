import { createLazyFileRoute } from "@tanstack/react-router";

import { SkillDetailPage } from "@/pages/bot/settings/skills/SkillDetailPage";

export const Route = createLazyFileRoute("/$locale/bot_/skills_/$skillId")({
  component: SkillDetailPage,
});
