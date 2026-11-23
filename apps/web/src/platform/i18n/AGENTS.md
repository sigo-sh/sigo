# platform/i18n — web 文案运行时

- `lingui.ts` 按 locale lazy-load `src/locales/lingui/*/messages.po`（ADR-0048 / ADR-0094）。
- 🔴 **那些 `.po` 是生成物**（ADR-0332）：由 `packages/i18n-catalog` 的 `pnpm i18n:split` 从源 catalog 拆出，不手改。改译文改 `packages/i18n-catalog/locales`，改源码后在根跑 `pnpm i18n:extract`；手改会被 `pnpm i18n:check` 拦。
- 壳内没有 `lingui.config`：`vite.config.mts` 的 lingui 插件按 `configPath`、macro 与 `vitest.config.ts` 经 `LINGUI_CONFIG` 读 `packages/i18n-catalog/lingui.shells.config.ts`。
- 两壳共用一份源：同英文不同义在调用点带语义 context（`msg({ message, context })` / `<Trans context=…>`，ADR-0332 §3）。
