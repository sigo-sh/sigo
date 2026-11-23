import { createFileRoute, redirect } from "@tanstack/react-router";

import { DEFAULT_LOCALE, isSupportedLocale } from "@sigla/i18n-locales";

// bot 线程的 universal link 不带语言（Telegram 回复里的「Open in Sigla」：`/bot/<bot_id>?m=<message_id>`，SIGLA-2469）：只补壳路由，
// `m` 交给线程页定位那条消息。语言按用户现有偏好（`localeStore`：壳桥 → 上次选的 → 默认），不钉默认语言（review S4）；store 按需加载，
// 不进主路由图。
export const Route = createFileRoute("/bot_/$botId")({
  beforeLoad: async ({ params, search }) => {
    const message = (search as Record<string, unknown>)["m"];
    const { useLocaleStore } = await import("@/platform/i18n/localeStore");
    const lang = useLocaleStore.getState().lang;
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 的 redirect 控制流。
    throw redirect({
      to: "/$locale/bot/$botId",
      params: { locale: isSupportedLocale(lang) ? lang : DEFAULT_LOCALE, botId: params.botId },
      search: typeof message === "string" ? { m: message } : {},
      replace: true,
    });
  },
});
