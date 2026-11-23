import { createFileRoute } from "@tanstack/react-router";

// 市场的自动群链接（ADR-0280，SIGLA-2298）：`/groups/market/<market>`（`perp:<coin>` / `spot:<tokenId>` / `outcome:<id>`）。
// 已落地的跳到 `/groups/<groupId>`；虚群显示「成为第一个加入的人」。
export const Route = createFileRoute("/$locale/groups_/market/$market")({
  head: () => ({ meta: [{ title: "Group | Sigla" }] }),
});
