import { isRelayId } from "@sigo/relay/contract";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { requireAccount } from "../features/account/account-session.ts";
import { selectedService } from "../features/account/service-choice.ts";
import { ComputerWorkbench } from "../features/workbench/computer-workbench.tsx";
import { workbenchSearchSchema } from "../features/workbench/workbench-links.ts";

// 某台电脑的工作台：浏览器经中继、桌面经主进程打开，本机也用真实的环境 id（ADR-0011）。
// 非法的环境 id 回「我的电脑」（桌面回本机）；浏览器未登录时去登录页并带上原地址。
// 终端流、中继隧道、Inbox 流都是长连接，留在页面和 headless hook 里，不放进 loader。
export const Route = createFileRoute("/computers/$environmentId")({
  validateSearch: workbenchSearchSchema,
  beforeLoad: async ({ context, location, params, search }) => {
    if (!isRelayId(params.environmentId)) throw redirect({ to: "/", search: {}, replace: true });
    if (context.shell === "desktop") {
      // preload 没给出本机环境 id 属于装配错误，交给路由错误态。
      if (!context.localEnvironmentId) throw new Error("Missing local environment id.");
      return;
    }
    const service = selectedService(search);
    await requireAccount({ queryClient: context.queryClient, service, location });
  },
  component: ComputerWorkbench,
});
