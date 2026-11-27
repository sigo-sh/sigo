import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";

import { accountSessionQuery } from "../account/account-session.ts";
import { MissingService } from "../account/account-states.tsx";
import { selectedService } from "../account/service-choice.ts";
import { MyComputersPage } from "./my-computers-page.tsx";

// `/` 路由的页面：浏览器的「我的电脑」（桌面在守卫里已转到本机工作台）。

const route = getRouteApi("/");

export function ComputersHome() {
  const service = selectedService(route.useSearch());
  if (!service) return <MissingService />;
  return <SignedInHome service={service} />;
}

function SignedInHome({ service }: { service: URL }) {
  const session = useSuspenseQuery(accountSessionQuery(service)).data;
  // 退出登录后跳去登录页之前的一瞬，会话已经清空。
  if (!session) return null;
  return <MyComputersPage service={service} name={session.user.name} />;
}
