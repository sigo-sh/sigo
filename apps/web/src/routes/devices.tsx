import { createFileRoute } from "@tanstack/react-router";

import { requireAccount } from "../features/account/account-session.ts";
import { selectedService } from "../features/account/service-choice.ts";
import { enforceShell } from "../features/environment/shell-guard.ts";
import { settingsSearchSchema } from "../features/settings/settings-links.ts";
import { DevicesRoutePage } from "../features/settings/settings-page.tsx";

// 受信设备管理（浏览器的「账号与设备」）：账号与这台电脑上能访问它的设备。`computer` 指明管理哪台电脑。
// 桌面没有这一页，转到设置里的「账号与设备」。浏览器未登录时去登录页并带上原地址。
export const Route = createFileRoute("/devices")({
  validateSearch: settingsSearchSchema,
  beforeLoad: async ({ context, location, search }) => {
    enforceShell(Boolean(context.host), { page: "devices" }, search);
    const service = selectedService(search);
    await requireAccount({ queryClient: context.queryClient, service, location });
  },
  component: DevicesRoutePage,
});
