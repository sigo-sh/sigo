import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import {
  DEFAULT_LOCALE,
  LANDING_READY_LOCALES,
  type LandingReadyLocale,
} from "@sigla/i18n-locales";

/**
 * landing 的规范 origin。**写死生产域名**：OG / canonical 要求绝对 URL，而抓取器只会来自
 * 对外可收录的那个环境（mainnet `sigla.pro`，ADR-0064）；staging 是 noindex，它把这些
 * meta 指到生产是无害的（没人会去抓）。
 */
export const SITE_ORIGIN = "https://sigla.pro";

/**
 * 某个 landing-ready locale 的对外 URL 路径。
 *
 * 默认 locale 落**裸根**：`/` 是英文 canonical 与 `x-default`，`/en-US` 反而 308 归一回 `/`
 * （ADR-0105 决策 3）。其余 locale 各占自己的单段 root。canonical / hreflang / sitemap /
 * 语言选择器全用这一个函数拼 URL，四处不各写一遍拼接规则。
 */
export function landingPath(locale: LandingReadyLocale): string {
  return locale === DEFAULT_LOCALE ? "/" : `/${locale}`;
}

/** 同上的绝对 URL 形态（canonical / hreflang / og:url 要求绝对地址）。 */
export function landingUrl(locale: LandingReadyLocale): string {
  return `${SITE_ORIGIN}${landingPath(locale)}`;
}

/**
 * 逐 locale 的分享图。
 *
 * headline 是**位图上的字**，抓取器不会替换它——`/zh-CN` 复用英文图等于中文页面分享出去仍是
 * 英文主张。资产由 `apps/web/scripts/gen-og-image.mjs` 逐 locale 画出，命名规则与本函数同源；
 * 「声明了却没生成」由产物 guard（`scripts/assert-landing-prerender.mjs`）双向钉住。
 */
export function landingOgImageUrl(locale: LandingReadyLocale): string {
  return locale === DEFAULT_LOCALE
    ? `${SITE_ORIGIN}/og-image.png`
    : `${SITE_ORIGIN}/og-image-${locale}.png`;
}

/**
 * landing 的 `<head>` —— title / description / og:* / twitter:* / canonical / hreflang。
 *
 * 收 `I18n` 而不是自己去取 catalog：catalog 常量 import 了 `.po`，vitest 缺 `lingui()` 插件
 * 进不了模块图（见 `landingRenderMessages.ts`）。把取值点留在路由，本模块就整个可单测。
 *
 * hreflang 集合**逐字派生自 `LANDING_READY_LOCALES`**：声明集合与实际产物集合因此不可能漂移，
 * 也不存在「声明了一个没生成的 locale 页面」。`x-default` 恒指默认 locale 的裸根。
 */
export function buildLandingHead(locale: LandingReadyLocale, i18n: I18n) {
  const title = i18n._(msg`Sigla — Your personal trading agent`);
  const description = i18n._(
    msg`Your personal AI trading agent on Hyperliquid. It researches, watches the market and trades within the limits you set. Your keys never leave your hands.`,
  );
  const url = landingUrl(locale);
  const ogImage = landingOgImageUrl(locale);

  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: i18n._(msg`Sigla`) },
      { property: "og:locale", content: locale.replace("-", "_") },
      { property: "og:url", content: url },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:image", content: ogImage },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: ogImage },
    ],
    links: [
      { rel: "canonical", href: url },
      ...LANDING_READY_LOCALES.map((alternate) => ({
        rel: "alternate",
        hreflang: alternate,
        href: landingUrl(alternate),
      })),
      { rel: "alternate", hreflang: "x-default", href: landingUrl(DEFAULT_LOCALE) },
    ],
  };
}
