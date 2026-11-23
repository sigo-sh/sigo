import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE } from "@sigla/i18n-locales";

export const Route = createFileRoute("/earn")({
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({
      to: "/$locale/earn",
      params: { locale: DEFAULT_LOCALE },
      replace: true,
    });
  },
});
