import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE } from "@sigla/i18n-locales";

// 「Get the Sigla App」与登录二维码（未装 App 时）的落点：补 locale 后到下载页（ADR-0207 §3）。
export const Route = createFileRoute("/pair")({
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({ to: "/$locale/pair", params: { locale: DEFAULT_LOCALE }, replace: true });
  },
});
