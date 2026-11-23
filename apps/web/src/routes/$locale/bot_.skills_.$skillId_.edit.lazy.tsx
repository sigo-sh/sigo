import { createLazyFileRoute } from "@tanstack/react-router";

import { SkillEditorPage } from "@/pages/bot/settings/skills/SkillEditorPage";

export const Route = createLazyFileRoute("/$locale/bot_/skills_/$skillId_/edit")({
  component: SkillEditorPage,
});
