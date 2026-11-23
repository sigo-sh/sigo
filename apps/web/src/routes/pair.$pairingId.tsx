import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE } from "@sigla/i18n-locales";

// 登录二维码 `https://sigla.pro/pair/<pairingId>`：装了 App 的经 universal / app link 直接拉起，走到这里说明没装——
// 去下载页。pairingId 不带过去：配对只能由 App 扫码推进，网页上拿着它什么也做不了。
export const Route = createFileRoute("/pair/$pairingId")({
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({ to: "/$locale/pair", params: { locale: DEFAULT_LOCALE }, replace: true });
  },
});
