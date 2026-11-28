import { createFileRoute, redirect } from "@tanstack/react-router";

import { defaultSection } from "../features/environment/shell-guard.ts";
import { settingsSearchSchema } from "../features/settings/settings-links.ts";

// `/settings` 没有分区：转到该壳的默认分区（桌面「通用」，浏览器「外观」），search 原样带过去，不留历史记录。
// 分区页再按自己的守卫处理登录与壳。
export const Route = createFileRoute("/settings/")({
  validateSearch: settingsSearchSchema,
  beforeLoad: ({ context, search }) => {
    throw redirect({
      to: "/settings/$section",
      params: { section: defaultSection(Boolean(context.host)) },
      search,
      replace: true,
    });
  },
});
