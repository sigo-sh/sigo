/**
 * apps/mobile 专属 Prettier 配置（覆盖根 prettier.config.mjs）
 *
 * 为什么 mobile 要独立一份：mobile 是 NativeWind v4 + **Tailwind v3**（ADR-0037，
 * NativeWind 4 不支持 Tailwind v4），而根配置的 `prettier-plugin-tailwindcss@0.7.x`
 * 只支持 Tailwind v4（会去加载 v4 才有的 `tailwindcss/theme.css`）。二者错配会让
 * prettier 直接抛 `ENOENT: .../theme.css` → pre-commit 崩 → 被迫全程 --no-verify。
 *
 * 修法：mobile 继承根配置的一切，只**摘掉 tailwindcss 排序插件**（NativeWind 下
 * className 顺序不影响渲染，排序仅为整齐度，收益远低于 web），保留 import 排序。
 * @see docs/adr/0037（NativeWind v4 + Tailwind v3）
 *
 * @type {import("prettier").Config}
 */
// 相对路径引根配置：根 package `sigla-root` 不在 workspace globs（apps/* · contexts/* · packages/*）
// 内、hoisted 布局下也无自引 symlink → `sigla-root/prettier.config.mjs` 解析不到 → prettier 加载
// config 即崩（→ 全程 --no-verify）。相对路径不依赖 node_modules 解析。
// eslint-disable-next-line import-x/no-relative-packages -- 根 config 非可名包，此处相对引是唯一可解析写法
import base from "../../prettier.config.mjs";

export default {
  ...base,
  // 去掉 prettier-plugin-tailwindcss（Tailwind v4 专用，与 mobile v3 错配）；仅留 import 排序
  plugins: ["@ianvs/prettier-plugin-sort-imports"],
};
