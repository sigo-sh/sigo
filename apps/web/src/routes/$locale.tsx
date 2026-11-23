import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE, isSupportedLocale } from "@sigla/i18n-locales";

import { defaultTradeLink } from "@/platform/routing/appEntry";

// 仅 beforeLoad（server-safe，不 import store）：校验 locale ∈ 受支持全集，非法→默认。
// component（LocaleLayout，含 zustand store 同步）在 $locale.lazy.tsx，客户端加载。
export const Route = createFileRoute("/$locale")({
  beforeLoad: ({ params }) => {
    if (!isSupportedLocale(params.locale)) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
      throw redirect({ ...defaultTradeLink(DEFAULT_LOCALE), replace: true });
    }
  },
});
