import { defineConfig } from "@lingui/cli";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@sigla/i18n-locales";

// main 进程自己画的原生界面（加固确认窗，ADR-0275）没有渲染层可借，文案在 main 本地化。
// 写法同 apps/server 的推送文案：`/* i18n */` 描述符 + 编译成 TS 静态导入（main 全量内联，无懒加载）。
export default defineConfig({
  sourceLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  catalogs: [
    {
      path: "<rootDir>/src/main/hardened-confirm/locales/{locale}/messages",
      include: [
        "<rootDir>/src/main/hardened-confirm/confirmText.ts",
        "<rootDir>/src/main/desktop-node/trayText.ts",
      ],
    },
  ],
  compileNamespace: "ts",
});
