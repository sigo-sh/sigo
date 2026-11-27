import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";

import { SigoApp } from "../../app.tsx";
import { RouteError } from "../../route-states.tsx";
import { accountSessionQuery } from "../account/account-session.ts";
import { AccountLoadError, MissingService } from "../account/account-states.tsx";
import { selectedService } from "../account/service-choice.ts";
import { isLegacyHome } from "./legacy-home.ts";
import { MyComputersPage } from "./my-computers-page.tsx";

// `/` 路由的页面。路由迁移的 expand 阶段：桌面工作台和旧的 `?remote=` 环境页仍由 SigoApp 按查询串分发
// （SIGO-123 迁到 /computers/$environmentId 后删除这条分支）；浏览器其余情况是「我的电脑」。

const route = getRouteApi("/");

export function ComputersHome() {
  const { shell } = route.useRouteContext();
  const search = route.useSearch();
  const service = selectedService(search);
  if (isLegacyHome(shell, search)) return <SigoApp />;
  if (!service) return <MissingService />;
  return <SignedInHome service={service} />;
}

function SignedInHome({ service }: { service: URL }) {
  const session = useSuspenseQuery(accountSessionQuery(service)).data;
  // 退出登录后跳去登录页之前的一瞬，会话已经清空。
  if (!session) return null;
  return <MyComputersPage service={service} name={session.user.name} />;
}

/** 「我的电脑」读不到账号服务时说明原因；旧页面的错误用通用错误态。 */
export function ComputersHomeError() {
  const { shell } = route.useRouteContext();
  const search = route.useSearch();
  return isLegacyHome(shell, search) ? <RouteError /> : <AccountLoadError />;
}
