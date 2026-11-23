import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE, isSupportedLocale } from "@sigla/i18n-locales";

import { lastTradeLink } from "@/platform/routing/lastTradeMarket";

export const Route = createFileRoute("/$")({
  beforeLoad: ({ params }) => {
    const requestedLocale = params._splat?.split("/", 1)[0];
    const locale = isSupportedLocale(requestedLocale) ? requestedLocale : DEFAULT_LOCALE;

    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({ ...lastTradeLink(locale), replace: true });
  },
});
