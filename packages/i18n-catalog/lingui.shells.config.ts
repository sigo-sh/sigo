import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "@lingui/cli";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@sigla/i18n-locales";

// 两壳**编译期**的 Lingui 配置（ADR-0332 §2）：web 的 `@lingui/vite-plugin`、mobile 的
// `@lingui/metro-transformer`、两壳与测试里的 `@lingui/babel-plugin-lingui-macro` 都读它
// （web 经 vite.config / vitest.config 设 `LINGUI_CONFIG`，mobile 经 metro.config 设、metro worker 继承）。
//
// 为什么不和 `lingui.config.ts` 合一份：vite 插件与 metro transformer 编译一个 `.po` 时，要在
// config 的 `catalogs` 里找到路径匹配的那条，而两壳加载的是 `i18n:split` 生成到壳内的 `.po`；
// 若把两壳路径也写进源 config，`lingui extract` 会把它们当 catalog 重写（引用为空 ⇒ 整份标 obsolete）。
// 故 extract 用源 config，编译用本文件，`include` 留空——本文件永不参与 extract。

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

export default defineConfig({
  rootDir: repoRoot,
  sourceLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  catalogs: [
    { path: "<rootDir>/apps/web/src/locales/lingui/{locale}/messages", include: [] },
    { path: "<rootDir>/apps/mobile/src/platform/i18n/locales/{locale}/messages", include: [] },
  ],
});
