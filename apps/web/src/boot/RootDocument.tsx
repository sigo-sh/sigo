import { lazy, Suspense, useState } from "react";
import {
  ClientOnly,
  HeadContent,
  Outlet,
  Scripts,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";

import type { LandingReadyLocale } from "@sigla/i18n-locales";

import { landingLocaleOfMatches } from "@/pages/landing/landingRouteLocale";
import { BootFallback } from "@/platform/shell/BootFallback";

import { THEME_BOOTSTRAP } from "./themeBootstrap";

const AppRoot = lazy(() => import("./AppRoot").then((module) => ({ default: module.AppRoot })));
/** 非 landing 文档（SPA 壳与全部 app 路由）的 `lang`。逐 locale 的 app 内本地化归 SIGLA-358。 */
const APP_SHELL_LANG = "en";

/**
 * 本次渲染要不要走 landing 的 SSG 逃生口；要的话同时给出是哪个 locale 的产物。
 *
 * 两件事同源是刻意的：`<html lang>` 与正文语言对不上正是产物 guard 要抓的第一类失效，
 * 分成两处各判一次早晚会漂。
 */
function useInlineLandingLocale(): LandingReadyLocale | undefined {
  const router = useRouter();
  const landingLocale = useRouterState({
    select: (state) => landingLocaleOfMatches(state.matches),
  });
  const [hasEnteredApp, setHasEnteredApp] = useState(false);
  if (!landingLocale && !hasEnteredApp) setHasEnteredApp(true);

  // 首次请求 landing 仍走 SSG inline；从终端 SPA 导航回 landing 时保留 AppRoot，避免卸载壳级 runtime。
  return landingLocale && !router.isShell() && !hasEnteredApp ? landingLocale : undefined;
}

export function RootDocument(): React.ReactElement {
  const inlineLandingLocale = useInlineLandingLocale();
  const renderLandingInline = inlineLandingLocale !== undefined;
  return (
    <html lang={inlineLandingLocale ?? APP_SHELL_LANG} suppressHydrationWarning>
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body>
        {renderLandingInline ? (
          import.meta.env.DEV ? (
            <ClientOnly fallback={<BootFallback slot="client-only" />}>
              <Outlet />
            </ClientOnly>
          ) : (
            <Outlet />
          )
        ) : (
          <ClientOnly fallback={<BootFallback slot="client-only" />}>
            <Suspense fallback={<BootFallback slot="app-chunk" />}>
              <AppRoot />
            </Suspense>
          </ClientOnly>
        )}
        <Scripts />
      </body>
    </html>
  );
}
