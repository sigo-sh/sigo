# Sigo 设计基础与组件库

SIGO-13 以 Berth 为来源建立。组件清单、成熟度、平台支持和排除原因见 [inventory.md](./inventory.md)。

## 目录

- `packages/design-tokens`：设计 token 单一来源，React-free。
  - `src/primitives.ts`：三族画板字面量（面梯子、状态色、强调色、Space 方块色）。
  - `src/modes.ts`：6 档 mode = 平台（web / ios / android）× 配色（dark / light）。web 档同时服务 desktop；mobile 生成器给 ios、android 各出一份调色板，`ThemeProvider` 按平台选用。组件不判断平台，平台差异只写在 mode 值里；某档没有的槽用 `absent(原因)` 显式声明。
  - `src/semantic.ts`：语义 token × 6 档 mode。命名规则（SIGO-132，web、mobile、画板共用一套）：名字 = 类前缀 + 用途。`surface-*` 是承载内容的面（`surface-canvas`、`surface-ground`、`surface-card`、`surface-modal`），`fg` / `fg-*` 是文字与图标（`fg-muted`、`fg-subtle`，画在某填充上的写 `fg-on-<填充>`），`line` / `line-*` 是边线、分隔线与焦点环（`line-hair`、`line-focus`），`fill-*` 是控件底、选中、半透明填充与遮罩（`fill-regular`、`fill-selected`、`fill-scrim`）；角色色族名即用途：`accent / accent-dim`、`status-attention / status-active / status-done / status-idle`（`-dim` 淡染底、`-ring` 描边）、`danger`、`tile-1…4`。新旧名对照见 SIGO-132；`tokens.test.ts` 的命名闸拦不合规则的名字，残留闸扫 web、mobile、画板与测试里的旧名。迁移期别名 `info / working / success / warning / sidebar-*` 和 `chart-*` 图表槽已在 SIGO-91 删除。
  - `src/rules.ts`：圆角、布局、控件高度、字号阶梯、层级、阴影。
  - `src/motion.ts`：时长、缓动、弹簧。
  - `src/css.ts`：web `theme.css` 生成器。`:root` 与局部 `.light` 是浅色基准，`.dark` 覆写深色；`.light` 供深色根下的局部浅色预览（外观页主题卡）。
  - `src/theme.css`：生成产物，已提交；不要手改。
  - `src/board.ts`：画板样式表生成器，Desk / Web 取 web 档、iOS 取 ios 档，变量名同 `theme.css`。
  - `src/catalog.ts`：语义 token 总目录（语义色 + `elevation-*` 阴影）与 `RETAINED_TOKENS`（无引用但暂留的 token 及原因）。
  - `src/checks.ts`：`tokens:check` 的四项检查：六档槽位齐全（缺的必须是 `absent(原因)`，`var()` 引用同档可解析）；`fg` / `fg-*` 必须声明承载面并逐 mode 过对比度；画板 `var(--x)` 必须是 token 或画板本地变量，挂 `.sd-*` / `.si-*` 的画板还要在 web / ios 档有值；壳、组件库、画板都没引用的 token 报错，除非写了保留原因。
  - `src/reference.ts` → [`tokens.md`](./tokens.md)：给 agent 读的 token 参考，每个 token 一行（六档值、用途、何时不用）；`src/dtcg.ts` → [`tokens.dtcg.json`](./tokens.dtcg.json)：DTCG 2025.10 互通产物，`src/dtcg-validate.ts` 校验类型与别名。两者都是生成产物，不要手改。
- `apps/web/src/ui`：web 组件库，基于 React + Radix + Tailwind v4。
  - 根目录 `*.tsx`：单文件原语（button、dialog、sidebar 等）；多文件组件用同名目录并在 `index.ts` 汇总（当前为 `date-picker/`）。
  - `patterns/`：组合件（DataTable、Panel、EmptyState 等）。
  - `motion/`：`motion` 包的独立入口，不进主入口。
  - `hooks/`、`lib/`：通用 hook 与纯工具 / 样式常量。
  - `styles/base.css`：非 token 的手写 CSS。
  - `index.ts`：公开入口。
- `apps/mobile/src/ui`：mobile 组件库，SIGO-15 起建立。
  - `foundation/`：token 消费面（命中区、圆角、动效、tone）。
  - `primitives/`：纯视觉原语与数据展示件。
  - `patterns/`：组合件，含聊天结构件。
  - `infra/`：底座与门（Sheet、pager、滑动、键盘容器）。
  - `index.ts`：唯一公开入口；壳内不要深 import 子目录。
- `apps/mobile/src/platform/theme`：mobile 主题适配层，`*.generated.*` 由 `pnpm tokens:generate` 从 `packages/design-tokens` 生成。

Sigo 的 `packages/` 约束为 React-free，所以 web / mobile 组件不放进 `packages/`；跨端只共享 token 和类型契约。

## 可选迁移审计

`pnpm audit:design` 需要本地 Berth 源码，因此不接入 `pnpm check`；按需运行：

```sh
BERTH_SOURCE=/path/to/berth pnpm audit:design
# 或 pnpm audit:design --source /path/to/berth
```

审计只核对源文件是否有实现和公开导出，不证明行为一致，也不替代视觉 / 真机验收；平台缺口仍以 [inventory.md](./inventory.md) 的验证记录为准。

## 组件规格

每个组件旁边一份 `<component>.spec.md`：结构、变体、状态、Props 对应、token、可访问语义、禁止事项，画板共享组件与代码组件的对应关系也写在里面。模板和 `design:check` 的检查项见 [component-spec-template.md](./component-spec-template.md)。画板共享组件还没有代码组件时，规格先放 [components/](./components/)。

| 画板共享组件                                         | 代码组件                                                 | 规格                                                                    |
| ---------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| [PaneCard](../design/PaneCard.dc.html)               | `PaneFrame`（`apps/web/src/ui/pane-frame.tsx`）          | [pane-frame.spec.md](../../apps/web/src/ui/pane-frame.spec.md)          |
| [DeskShell](../design/DeskShell.dc.html)             | `Workspace`（`apps/web/src/workspace-layout.tsx`）       | [workspace-layout.spec.md](../../apps/web/src/workspace-layout.spec.md) |
| [DeskSettingsNav](../design/DeskSettingsNav.dc.html) | `DeskSettingsNav`（`apps/web/src/desktop-settings.tsx`） | [desktop-settings.spec.md](../../apps/web/src/desktop-settings.spec.md) |
| [RequestCard](../design/RequestCard.dc.html)         | 未实现                                                   | [RequestCard.spec.md](./components/RequestCard.spec.md)                 |
| [ChatThread](../design/ChatThread.dc.html)           | 未实现                                                   | [ChatThread.spec.md](./components/ChatThread.spec.md)                   |

名字或 props 对不齐的地方记在 [manifest](../design/manifest.json) 的偏差里。

## 改 token

1. 改 `packages/design-tokens/src`。
2. 运行 `pnpm tokens:generate` 重新生成 `theme.css`、mobile 主题产物、画板样式表 `docs/design/sigo-desk.css` / `sigo-ios.css`（`src/board.ts`）、`tokens.md` 与 `tokens.dtcg.json`；画板样式表变了要在画布重新上传并替换各画板的 `/_blob/` 地址。
3. 运行 `pnpm tokens:check`（生成物同步 + 四项检查）与 `pnpm vitest run packages/design-tokens`。新增 token 没人引用时 `tokens:check` 会报悬空：先接入壳或画板，确需预留就在 `RETAINED_TOKENS` 写原因。

## 新增 web 组件

1. 先查 [inventory.md](./inventory.md) 和 `apps/web/src/ui/index.ts`，确认没有可扩展的组件。
2. 组件放 `apps/web/src/ui/<component>.tsx`，样式只用 token 派生的 Tailwind utility（`bg-surface-card`、`rounded-control`、`text-body`、`p-panel-p`）。
3. 从 `./index.js` 具名导出；只导入类型时写 `import type`。
4. 保留可访问语义：按钮用 `Button`、表单控件显式 `label` / `aria-*`、错误提示用 `Alert`。
5. 现有界面适用的原生控件直接替换，不留第二份手写样式。
6. 在组件旁边按[模板](./component-spec-template.md)写 `<component>.spec.md`。
7. 跑 `pnpm lint && pnpm types:check && pnpm design:check`，涉及交互时补 Playwright 验收。

## 新增 mobile 组件

1. 先查 [inventory.md](./inventory.md) 和 `apps/mobile/src/ui/index.ts`，确认没有可扩展的组件。
2. 组件放 `apps/mobile/src/ui/<foundation|primitives|patterns>/<component>/`，并用 NativeWind className 消费 token；颜色、字号、圆角不写死。
3. 从 `apps/mobile/src/ui/index.ts` 具名导出；壳内只从 `./ui` 导入，不深 import 子目录。
4. 主题变量由 `ThemeProvider` 注入；imperative 侧用 `useThemeColors()`。不要把 hex 抄进 Tailwind 配置。
5. 在组件目录里按[模板](./component-spec-template.md)写 `<component>.spec.md`。
6. 跑 `pnpm lint && pnpm types:check && pnpm vitest run apps/mobile/src/ui`；改动原生依赖后按 `mobile` skill 做 iOS / Android 构建验证。

## 视觉值回退门

`pnpm lint` 里的 `sigo/shell-visual-literal`（`tooling/oxlint-plugin-sigo.mjs`，范围表是规则上方的 `SHELL_SCOPES`，单测在 `tooling/tests/boundaries.test.mjs`）只管壳代码，组件库 `ui/` 和测试不在范围内：

- web：`apps/web/src` 下 `ui/` 以外的 `.ts` / `.tsx` 不写字面色值（`#hex`、`rgb()`、`oklch()`、类名里的 `-[#hex]` 等）、`[…px]` 任意值类名、样式对象里的 px 值（`width: "12px"`），以及 `fontSize` / `lineHeight` / `letterSpacing` 的写死数字。尺寸走 Tailwind 刻度或 token utility，颜色走语义槽。
- mobile：`apps/mobile/src` 下 `ui/`、`platform/theme/` 以外的代码不写字面色值，样式对象不写 `fontSize` / `lineHeight` / `letterSpacing`；字号走 `text-*` 字号档，颜色走 `useThemeColors()` 或语义类名。
- 不拦：图标 `size={18}` 这类尺寸、`fontWeight`。
- 暂不覆盖（只豁免 lint，不豁免上面「颜色、字号、圆角不写死」的规范）：`apps/web/src/styles.css` 里 header、表格、工作台旧样式的 px，等 MainCards 工作台主区按画板重构时一起清；mobile 壳 NativeWind 的布局任意值（如 `h-[52px]`）。

## 约束

- 不迁入 Berth 交易业务规则、资产语义和品牌资源。
- 终端画布保持 Sigo 的 ghostty 实现，不被组件库替换。
- 组件带依赖时先对齐版本；偏差写进 inventory 的依赖表。
- 外部输入校验、错误码和终端协议仍按 [编码规范](../../.agents/skills/coding-standards/SKILL.md) 执行。
