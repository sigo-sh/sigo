import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateMarketsSearch } from "@/pages/markets/marketsSearch";

// 旧跨所资金费率对比页并入 Markets 的 Funding 视图（ADR-0214 §2）。
export const Route = createFileRoute("/$locale/funding-comparison")({
  validateSearch: validateMarketsSearch,
  beforeLoad: ({ params, search }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({
      to: "/$locale/markets",
      params: { locale: params.locale },
      search: { ...search, view: "funding" },
      replace: true,
    });
  },
});
