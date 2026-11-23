import { DEFAULT_LOCALE, servesOwnLanding, type LandingReadyLocale } from "@sigla/i18n-locales";

/** 裸根 `/` —— 默认 locale 的 landing（英文 canonical 与 `x-default`）。 */
export const LANDING_ROOT_ROUTE_ID = "/";

/**
 * 单段 locale root `/{locale}` —— 非默认 landing-ready locale 的 landing。
 *
 * 尾部 `_` 是 TanStack 的**脱嵌套**标记（源文件 `routes/$locale_.index.tsx`，见那里的注释）：
 * landing 必须渲在 `$locale` 布局之外。routeId 由生成器写进 `routeTree.gen.ts`，
 * `landingRouteLocale.test.ts` 拿生成结果对拍本常量，改名即红。
 *
 * 同一个 route 也伺候「重定向进默认交易页」那条路径（未发布 / 未支持的 locale），
 * 故只看 routeId 判不出是不是 landing，必须连 `params.locale` 一起看。
 */
export const LANDING_LOCALE_ROUTE_ID = "/$locale_/";

interface RouteMatchLike {
  readonly routeId: string;
  readonly params: Record<string, unknown>;
}

/**
 * 当前 match 链渲染的是哪一份 landing 产物；不是 landing 则 `undefined`。
 *
 * 根壳（`boot/RootDocument.tsx`）用它同时决定两件事：走不走绕开 `AppRoot` 的 SSG 逃生口，
 * 以及 `<html lang>` 印哪个标签。两件事必须同源——lang 与正文语言对不上正是产物 guard
 * 要抓的第一类失效。
 */
export function landingLocaleOfMatches(
  matches: readonly RouteMatchLike[],
): LandingReadyLocale | undefined {
  for (const match of matches) {
    if (match.routeId === LANDING_ROOT_ROUTE_ID) return DEFAULT_LOCALE;
    if (match.routeId !== LANDING_LOCALE_ROUTE_ID) continue;
    const locale = match.params["locale"];
    if (typeof locale === "string" && servesOwnLanding(locale)) return locale;
  }
  return undefined;
}
