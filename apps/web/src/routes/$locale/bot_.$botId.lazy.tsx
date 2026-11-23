import { createLazyFileRoute } from "@tanstack/react-router";

import { BotChatPage } from "@/pages/bot/chat/BotChatPage";

export const Route = createLazyFileRoute("/$locale/bot_/$botId")({ component: BotChatPage });
