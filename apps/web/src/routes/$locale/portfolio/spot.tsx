import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/portfolio/spot")({
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({
      to: "/$locale/portfolio",
      params: { locale: params.locale },
      search: { tab: "balances" },
      replace: true,
    });
  },
});
