import { createFileRoute, redirect } from "@tanstack/react-router";

// 旧 Staking 总览并入 Earn 的 Staking tab（ADR-0214 §2）；`staking_.*` 子页保留。
export const Route = createFileRoute("/$locale/staking")({
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({
      to: "/$locale/earn",
      params: { locale: params.locale },
      search: { tab: "staking" },
      replace: true,
    });
  },
});
