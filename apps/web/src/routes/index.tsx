import { createFileRoute } from "@tanstack/react-router";

import { DEFAULT_LOCALE } from "@sigla/i18n-locales";

import { createLandingI18n } from "@/pages/landing/landingI18n";
import { LANDING_RENDER_MESSAGES } from "@/pages/landing/landingRenderMessages";
import { buildLandingHead } from "@/pages/landing/landingSeo";

/**
 * `/` = 默认 locale 的 marketing landing（ADR-0098，supersede 此前的「裸根 → 交易终端」重定向）。
 *
 * **只有裸根**：深层 app 路由行为不变。本路由与 `$locale_.index.tsx`（非默认 landing-ready
 * locale 的单段 root）是全站仅有的两处走 SSG 真渲染的页面——`routes/__root.tsx` 的逃生口
 * 按 `landingRouteLocale.ts` 的判据认它们，绕开 `ClientOnly` + lazy 让 prerender 产物含真实 DOM。
 *
 * head 由 `buildLandingHead` 逐 locale 派生（title / description / og:* / twitter:* /
 * canonical / hreflang 全套），本路由喂的是 `DEFAULT_LOCALE`：`/` 是英文 canonical 与
 * `x-default`，`/en-US` 由 `worker.ts` 308 归一回这里（ADR-0105 决策 3）。
 *
 * head 在这里**整条覆盖**根路由那份全站兜底（`__root.tsx`）：TanStack 的 head 合并按
 * `title` / `name` / `property` 去重，后代覆盖祖先。产物层有闸（`scripts/assert-landing-prerender.mjs`）
 * ——meta 回归在浏览器里看不出来（客户端 head 照样会补上），只有 prerender 产物能抓。
 */
export const Route = createFileRoute("/")({
  head: () =>
    buildLandingHead(
      DEFAULT_LOCALE,
      createLandingI18n(DEFAULT_LOCALE, LANDING_RENDER_MESSAGES[DEFAULT_LOCALE]),
    ),
});
