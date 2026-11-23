import { createFileRoute } from "@tanstack/react-router";

// 群页 = 群链接（ADR-0279，SIGLA-2289）：按群 ID 寻址，公开群任何登录用户可读，加入后可发。
export const Route = createFileRoute("/$locale/groups_/$groupId")({
  head: () => ({ meta: [{ title: "Group | Sigla" }] }),
});
