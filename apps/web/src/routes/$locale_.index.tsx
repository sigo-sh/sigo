import { createFileRoute, redirect } from "@tanstack/react-router";

import {
  DEFAULT_LOCALE,
  isSupportedLocale,
  servesOwnLanding,
  type LandingReadyLocale,
} from "@sigla/i18n-locales";

import { createLandingI18n } from "@/pages/landing/landingI18n";
import { LANDING_RENDER_MESSAGES } from "@/pages/landing/landingRenderMessages";
import { buildLandingHead } from "@/pages/landing/landingSeo";
import { appHomeLink } from "@/platform/routing/appEntry";

/**
 * `/{locale}` 单段 root，**两种归宿**：
 *
 *   1. 已发布自己 landing 产物的 locale（`servesOwnLanding`，即发布清单减默认 locale）
 *      → 直接渲染该 locale 的静态 landing。
 *   2. 其余（未 landing-ready 的 Supported Locale、默认 locale、压根不支持的串）
 *      → 照旧重定向进默认交易页。
 *
 * 🔴 **文件名带 `_` 是刻意的**（`$locale_.index` = 从 `$locale` 布局里**脱嵌套**）：landing
 * 必须渲在 `AppRoot` 之外（ADR-0098 D3）。留在 `$locale/` 下的话，match 链会先挂上
 * `$locale.lazy.tsx` 的 `LocaleRoutePage`（含 zustand 壳级 runtime）——那是 prerender 求值
 * 不了、也不该进 landing 传递闭包的东西。脱嵌套的代价是本路由要自己校验 locale
 * （原本由 `$locale` 的 `beforeLoad` 兜），故下面两条 redirect 分支都在。
 *
 * 生产上 `/en-US` 走不到这里——`worker.ts` 先 308 归一回 `/`（ADR-0105 决策 3）。dev / e2e 没有
 * Worker，它会落到分支 2 进交易页，与本票之前的行为逐字相同。
 */
export const Route = createFileRoute("/$locale_/")({
  beforeLoad: ({ params }) => {
    if (servesOwnLanding(params.locale)) return;
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
    throw redirect({
      ...appHomeLink(isSupportedLocale(params.locale) ? params.locale : DEFAULT_LOCALE),
      replace: true,
    });
  },
  head: ({ params }) => {
    // 走到分支 2 的 locale 没有 landing 产物，也就没有 landing 的 head 可给：
    // 它下一帧就 redirect 走了，head 留给交易页那份。
    if (!servesOwnLanding(params.locale)) return {};
    const locale: LandingReadyLocale = params.locale;
    return buildLandingHead(locale, createLandingI18n(locale, LANDING_RENDER_MESSAGES[locale]));
  },
});
