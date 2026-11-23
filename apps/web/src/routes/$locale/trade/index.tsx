import { createFileRoute, redirect } from "@tanstack/react-router";

import { lastTradeLink } from "@/platform/routing/lastTradeMarket";

// /{locale}/trade → /{locale}/trade/{上次访问市场}（无记录回落 ETH，SIGLA-1089）
export const Route = createFileRoute("/$locale/trade/")({
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({ ...lastTradeLink(params.locale), replace: true });
  },
});
