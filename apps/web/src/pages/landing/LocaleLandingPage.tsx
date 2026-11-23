/**
 * `/{locale}` 的 landing 组件 —— 从路由参数取本次产物的 locale。
 *
 * `beforeLoad`（`routes/$locale_.index.tsx`）已经把非发布 locale redirect 走了，故这里的
 * `null` 分支运行时不可达，只用来收窄类型。单独成文件的理由同 `RootLandingPage.tsx`。
 */
import { getRouteApi } from "@tanstack/react-router";

import { servesOwnLanding } from "@sigla/i18n-locales";

import { LandingPage } from "./LandingPage";
import { LANDING_LOCALE_ROUTE_ID } from "./landingRouteLocale";

const routeApi = getRouteApi(LANDING_LOCALE_ROUTE_ID);

export function LocaleLandingPage() {
  const { locale } = routeApi.useParams();
  return servesOwnLanding(locale) ? <LandingPage locale={locale} /> : null;
}
