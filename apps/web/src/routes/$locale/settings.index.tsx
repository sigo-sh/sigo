import { createFileRoute, redirect } from "@tanstack/react-router";

// `/settings` 没有自己的页面：落到第一个分组（SIGLA-1919）。
export const Route = createFileRoute("/$locale/settings/")({
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({
      to: "/$locale/settings/$section",
      params: { locale: params.locale, section: "account" },
      replace: true,
    });
  },
});
