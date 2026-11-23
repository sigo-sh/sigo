import { createFileRoute } from "@tanstack/react-router";

// 回测页（SIGLA-1881，稿 `web-strategy-backtest`）：运行配置 + 报告同页。`id` = 打开某次回测的报告；`version` = 新回测用哪个版本
//（缺省最新版本）。
export const Route = createFileRoute("/$locale/strategies_/$scriptId_/backtest")({
  validateSearch: (search: Record<string, unknown>): { id?: string; version?: string } => {
    const id = typeof search["id"] === "string" && search["id"] !== "" ? search["id"] : undefined;
    const version =
      typeof search["version"] === "string" && search["version"] !== ""
        ? search["version"]
        : undefined;
    return { ...(id === undefined ? {} : { id }), ...(version === undefined ? {} : { version }) };
  },
  head: () => ({ meta: [{ title: "Backtest | Sigla" }] }),
});
