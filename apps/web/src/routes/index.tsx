import { readWebHandoff } from "@sigo/accounts/contract";
import { createFileRoute, redirect } from "@tanstack/react-router";

import {
  accountEnvironmentsQuery,
  requireAccount,
  withAccountSession,
} from "../features/account/account-session.ts";
import { AccountLoadError } from "../features/account/account-states.tsx";
import { selectedService } from "../features/account/service-choice.ts";
import { ComputersHome } from "../features/computers/computers-home.tsx";

// 「我的电脑」：托管 Web 未登录时去登录页。有本机环境连接（桌面、本机浏览器）时没有这一页，直接打开本机的工作台；
// 本机浏览器登录账号后也落回这里，先兑换登录交接。
export const Route = createFileRoute("/")({
  beforeLoad: async ({ context, location, search }) => {
    if (context.local) {
      if (!context.local.environmentId) throw new Error("Missing local environment id.");
      // 本机工作台页面登录后落回这里（`#handoff=`）：先兑换会话，守卫再跳回登录前的地址。
      if (readWebHandoff(location.hash))
        await requireAccount({
          queryClient: context.queryClient,
          service: selectedService(search),
          location,
        });
      // 只带上设置弹窗（`/?settings=…` 是打开本机设置的稳定地址），其余 search 不留。
      throw redirect({
        to: "/computers/$environmentId",
        params: { environmentId: context.local.environmentId },
        search: search.settings ? { settings: search.settings } : {},
        replace: true,
      });
    }
    const service = selectedService(search);
    await requireAccount({ queryClient: context.queryClient, service, location });
  },
  loaderDeps: ({ search }) => ({ service: search.service }),
  loader: async ({ context: { queryClient }, deps, location }) => {
    const service = selectedService(deps);
    if (!service) return;
    await withAccountSession({ queryClient, service, location }, () =>
      queryClient.ensureQueryData(accountEnvironmentsQuery(service)),
    );
  },
  errorComponent: AccountLoadError,
  component: ComputersHome,
});
