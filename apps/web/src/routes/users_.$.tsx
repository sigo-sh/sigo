import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE } from "@sigla/i18n-locales";

// 非法分享路径不能被当成 locale，再静默回落到交易页。
export const Route = createFileRoute("/users_/$")({
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 的 redirect 控制流。
    throw redirect({
      to: "/$locale/users/link-error",
      params: { locale: DEFAULT_LOCALE },
      replace: true,
    });
  },
});
