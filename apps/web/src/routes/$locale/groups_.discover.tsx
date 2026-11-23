import { createFileRoute } from "@tanstack/react-router";

// 群目录（ADR-0284 §5，SIGLA-2301）：会话列表 Groups 筛选的「发现群」/ 空态入口，
// 以及统一搜索 Groups 分组的 See all（带 `q`）都进这里。
export const Route = createFileRoute("/$locale/groups_/discover")({
  validateSearch: (search: Record<string, unknown>): { q?: string } => ({
    ...(typeof search["q"] === "string" && search["q"].trim() !== "" ? { q: search["q"] } : {}),
  }),
  head: () => ({ meta: [{ title: "Groups | Sigla" }] }),
});
