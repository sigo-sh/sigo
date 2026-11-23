import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE } from "@sigla/i18n-locales";

// 分享链接不带语言；只补壳路由，稳定用户身份原样保留。
export const Route = createFileRoute("/users_/$userId")({
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 的 redirect 控制流。
    throw redirect({
      to: "/$locale/users/$userId",
      params: { locale: DEFAULT_LOCALE, userId: params.userId },
      replace: true,
    });
  },
});
