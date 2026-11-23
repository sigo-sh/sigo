import { createFileRoute, redirect } from "@tanstack/react-router";

// 旧 Vaults 列表并入 Earn 的 Vaults tab（ADR-0214 §2）；`vaults_.$vaultAddress` 详情路由保留。
export const Route = createFileRoute("/$locale/vaults")({
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({
      to: "/$locale/earn",
      params: { locale: params.locale },
      search: { tab: "vaults" },
      replace: true,
    });
  },
});
