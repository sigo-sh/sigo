# i18n-catalog

两壳**唯一**翻译源（ADR-0332）：`locales/{locale}/messages.po` 一份源 catalog + 把它按壳拆成运行时 `.po` 的工具链。只有翻译数据与构建期脚本，**不进任何运行时依赖图**（两壳不 import 本包；「支持哪些语言」归 `@sigla/i18n-locales`，ADR-0094）。

## 语言

| 词 | 含义 |
|---|---|
| **源 catalog** | `locales/{locale}/messages.po`。`lingui.config.ts` 的 extract 目标，收 `apps/web/src`、`apps/mobile/{src,app}` 与自动发现的、用了 macro 的 `contexts/*` / `packages/*` / `tooling/*` 包 src。`#:` 引用相对仓库根。翻译、回填、审校、质量闸只读写它。 |
| **生成物** | 两壳的 `apps/web/src/locales/lingui/…`、`apps/mobile/src/platform/i18n/locales/…`。`scripts/i18n-split.mjs` 按引用前缀分发：`apps/web/**` → web，`apps/mobile/**` → mobile，`contexts/**` / `packages/**` / `tooling/**` → 两边；obsolete 条目只留源。入库，不手改。 |
| **编译期配置** | `lingui.shells.config.ts`：只列两壳生成物的路径，给 vite 插件 / metro transformer / macro 编译用，永不参与 extract（与源 config 分开的原因见文件头注）。 |

## 命令（仓库根）

- `pnpm i18n:extract`：extract 源 catalog，再 split 生成两壳 `.po`。改了文案源码或译文就跑，产物一起提交。
- `pnpm i18n:split`：只重新生成两壳 `.po`（手工改了源 catalog 译文后）。
- `pnpm i18n:check`：extract + split 后源与生成物都必须无 diff，只比对不落盘；漏抽取、手改生成物都红。
