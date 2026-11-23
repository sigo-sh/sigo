import { createLazyFileRoute } from "@tanstack/react-router";

import { BotTemplatesPage } from "@/pages/bot/home/BotTemplatesPage";

export const Route = createLazyFileRoute("/$locale/bot_/templates")({
  component: BotTemplatesPage,
});
