import { createLazyFileRoute } from "@tanstack/react-router";

import { BotHomePage } from "@/pages/bot/BotHomePage";

export const Route = createLazyFileRoute("/$locale/bot")({ component: BotHomePage });
