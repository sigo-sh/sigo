/**
 * LandingPage —— `sigla.pro/` 的 marketing 首页：单屏 hero + 山脊线地形背景（设计稿 `web-home`）。
 *
 * 🔴 **整页 server-safe**：它绕开根壳 `routes/__root.tsx` 的 `ClientOnly` + lazy 逃生口，
 * 在构建期被 prerender **真的渲染**成静态 HTML（SEO / OG / 首屏速度三个目标全由 SSG 满足，
 * 不引入运行时 SSR —— ADR-0070 的否决继续成立，ADR-0098）。因此本页及其传递闭包：
 *   · 禁 web3 / wallet / Privy / WS transport（那正是 ADR-0070 否决运行时 SSR 的根因）；
 *   · Lingui 使用 landing 自己的独立 instance/provider，不依赖 AppRoot；渲染 locale 由**路由**给
 *     （`/` 给默认 locale，`/{locale}` 给自己那一个），catalog 从 `landingRenderMessages.ts` 按
 *     locale 取——两者同源，杜绝「URL 是该 locale、正文是英文」的可索引产物（ADR-0105，SIGLA-535）；
 *   · 需要浏览器的部分（canvas 地形 + HL 行情标签）走 `ClientOnly` + lazy 岛，不进服务端模块图。
 *
 * 视觉权威 = Sigla Design canvas 的 `web-home` / `web-home-phone`（`design/project/`）。
 * 窄屏退化断点照稿取 720px（`min-[720px]:`）。
 */
import { useRef } from "react";

import type { LandingReadyLocale } from "@sigla/i18n-locales";

import { useApplyTheme } from "@/platform/theme/theme";

import { LandingFooter } from "./LandingFooter";
import { LandingHero } from "./LandingHero";
import { LandingI18nProvider } from "./LandingI18nProvider";
import { LANDING_RENDER_MESSAGES } from "./landingRenderMessages";
import { LandingTopbar } from "./LandingTopbar";
import { TerrainBackdrop } from "./terrain/TerrainBackdrop";

interface LandingPageProps {
  /** 本次渲染的 landing 产物属于哪个 locale（由路由决定，见 `landingRouteLocale.ts`）。 */
  readonly locale: LandingReadyLocale;
}

export function LandingPage({ locale }: LandingPageProps) {
  // 首次请求 landing 时仍在 `AppRoot` 外；从终端 SPA 返回时则保留壳级 runtime。
  // 两条路径都必须自己重打主题：THEME_BOOTSTRAP 在 paint 前设的 `data-theme`/`.dark`
  // 会被 React 水合抹掉（实测），漏掉这行整页水合完就退回浅色。
  useApplyTheme();
  const heroRef = useRef<HTMLElement | null>(null);

  return (
    <LandingI18nProvider locale={locale} messages={LANDING_RENDER_MESSAGES[locale]}>
      <div
        data-testid="landing-page"
        className="bg-background text-foreground relative h-screen min-h-160 overflow-hidden leading-[1.55]"
      >
        <TerrainBackdrop copyRef={heroRef} />
        <LandingTopbar locale={locale} />
        <main ref={heroRef}>
          <LandingHero locale={locale} />
        </main>
        <LandingFooter />
      </div>
    </LandingI18nProvider>
  );
}
