import { createFileRoute } from "@tanstack/react-router";

// 私密群邀请链接（ADR-0278 §7，SIGLA-2307）：`/groups/invite/<token>`，非成员也能看群名与是否要审批。
export const Route = createFileRoute("/$locale/groups_/invite/$token")({
  head: () => ({ meta: [{ title: "Group invite | Sigla" }] }),
});
