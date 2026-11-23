import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateMarketsSearch } from "@/pages/markets/marketsSearch";

// 旧 Outcomes 列表并入 Markets 的 Outcomes 分类（ADR-0214 §2）；`outcomes_.$slug` 详情路由保留。
export const Route = createFileRoute("/$locale/outcomes")({
  validateSearch: validateMarketsSearch,
  beforeLoad: ({ params, search }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({
      to: "/$locale/markets",
      params: { locale: params.locale },
      search: { ...search, tab: "outcome" },
      replace: true,
    });
  },
});
