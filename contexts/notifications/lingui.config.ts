import { defineConfig } from "@lingui/cli";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@sigla/i18n-locales";

// 推送文案目录随推送域搬进 contexts/notifications（SIG-126）：按设备 locale 渲染，.po 与编译产物同住 domain/locales。
export default defineConfig({
  sourceLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  catalogs: [
    {
      path: "<rootDir>/src/domain/locales/{locale}/messages",
      include: ["<rootDir>/src/domain/notificationText.ts"],
    },
  ],
  compileNamespace: "ts",
});
