import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE } from "@sigla/i18n-locales";

// 分享链接不带语言（`traderProfileLink` 就是 `/traders/<address>`）；只补壳路由，地址原样保留。
export const Route = createFileRoute("/traders_/$address")({
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 的 redirect 控制流。
    throw redirect({
      to: "/$locale/traders/$address",
      params: { locale: DEFAULT_LOCALE, address: params.address },
      replace: true,
    });
  },
});
