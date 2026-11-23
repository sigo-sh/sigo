import { createFileRoute } from "@tanstack/react-router";

// component=ApiWalletsPage 在 api-wallets.lazy.tsx（客户端按需加载）
export const Route = createFileRoute("/$locale/api-wallets")({
  head: () => ({ meta: [{ title: "API wallets | Sigla" }] }),
});
