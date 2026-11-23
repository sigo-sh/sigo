import { createFileRoute } from "@tanstack/react-router";

// `bot`：Bot 检查栏的 See all 带进来，列表先按这个 Bot 筛（SIGLA-2190）；表格里的筛选照常可改。
export const Route = createFileRoute("/$locale/strategies")({
  validateSearch: (search: Record<string, unknown>): { bot?: string } => {
    const bot = search["bot"];
    return typeof bot === "string" && bot !== "" ? { bot } : {};
  },
  head: () => ({ meta: [{ title: "Strategies | Sigla" }] }),
});
