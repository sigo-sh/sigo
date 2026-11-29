import { isRelayId } from "@sigo/relay/contract";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { requireAccount } from "../features/account/account-session.ts";
import { selectedService } from "../features/account/service-choice.ts";
import { ComputerWorkbench } from "../features/workbench/computer-workbench.tsx";
import { workbenchSearchSchema } from "../features/workbench/workbench-links.ts";

// 某台电脑的工作台：本机经桌面协议或同源 `/api`，其余经 Web 的中继客户端打开，本机也用真实的环境 id（ADR-0011）。
// 非法的环境 id 回「我的电脑」（有本机环境连接时回本机）；经中继打开时、或浏览器打开「账号与设备」时，未登录去登录页并带上原地址。
// 终端流、中继隧道、Inbox 流都是长连接，留在页面和 headless hook 里，不放进 loader。
export const Route = createFileRoute("/computers/$environmentId")({
  validateSearch: workbenchSearchSchema,
  beforeLoad: async ({ context, location, params, search }) => {
    if (!isRelayId(params.environmentId)) throw redirect({ to: "/", search: {}, replace: true });
    // 浏览器的「账号与设备」先要登录（本机浏览器打开本机也一样）：未登录去登录页，登录后回到这个分区。
    if (!context.host && search.settings === "account")
      await requireAccount({
        queryClient: context.queryClient,
        service: selectedService(search),
        location,
      });
    if (context.local) {
      // preload 没给出本机环境 id 属于装配错误，交给路由错误态。
      if (!context.local.environmentId) throw new Error("Missing local environment id.");
      // 桌面的账号会话在主进程（其他电脑的中继材料经 IPC 代办）；本机浏览器打开本机不需要账号。
      if (context.host || params.environmentId === context.local.environmentId) return;
    }
    const service = selectedService(search);
    await requireAccount({ queryClient: context.queryClient, service, location });
  },
  component: ComputerWorkbench,
});
