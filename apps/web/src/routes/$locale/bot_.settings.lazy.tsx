import { createLazyFileRoute } from "@tanstack/react-router";

import { BotSettingsPage } from "@/pages/bot/settings/BotSettingsPage";

export const Route = createLazyFileRoute("/$locale/bot_/settings")({ component: BotSettingsPage });
