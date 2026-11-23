import { createFileRoute } from "@tanstack/react-router";

// 交易员页（SIGLA-2110 / ADR-0251）：任意 HL 地址都有页面，与 mobile `/traders/<address>` 对称。
export const Route = createFileRoute("/$locale/traders_/$address")({
  head: () => ({ meta: [{ title: "Trader | Sigla" }] }),
});
