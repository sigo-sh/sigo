import { createFileRoute } from "@tanstack/react-router";

import { requireAccount } from "../features/account/account-session.ts";
import { selectedService } from "../features/account/service-choice.ts";
import { enforceShell } from "../features/environment/shell-guard.ts";
import {
  settingsSectionSchema,
  settingsSearchSchema,
} from "../features/settings/settings-links.ts";
import { SettingsRoutePage } from "../features/settings/settings-page.tsx";

// 设置分区：分区名用枚举校验，未知分区回落到该壳的默认分区；只属于某一个壳的分区由壳守卫转到等价页面
// （桌面「通用」↔ 浏览器「外观」，浏览器「账号与设备」是 `/devices`）。浏览器未登录时去登录页并带上原地址。
export const Route = createFileRoute("/settings/$section")({
  validateSearch: settingsSearchSchema,
  beforeLoad: async ({ context, location, params, search }) => {
    enforceShell(
      Boolean(context.host),
      { page: "settings", section: params.section },
      search,
      Boolean(context.local),
    );
    // 守卫已把不属于这个壳的分区转走，到这里分区名一定合法。
    const section = settingsSectionSchema.parse(params.section);
    if (context.local) {
      // 本机环境连接（桌面、本机浏览器）不需要账号；桌面 preload 没给出本机环境 id 属于装配错误，交给路由错误态。
      if (!context.local.environmentId) throw new Error("Missing local environment id.");
    } else {
      const service = selectedService(search);
      await requireAccount({ queryClient: context.queryClient, service, location });
    }
    return { section };
  },
  component: SettingsRoutePage,
});
