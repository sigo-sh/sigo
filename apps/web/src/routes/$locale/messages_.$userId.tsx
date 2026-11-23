import { createFileRoute } from "@tanstack/react-router";

// 与某个已命名用户的私信（ADR-0252，SIGLA-2134）：路由按对方 user_id 寻址，页面 open（幂等）后拿会话 ID。
export const Route = createFileRoute("/$locale/messages_/$userId")({
  head: () => ({ meta: [{ title: "Messages | Sigla" }] }),
});
