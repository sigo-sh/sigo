# Sigo 设计基础与组件库

SIGO-13 以 Berth 为来源建立。组件清单、成熟度、平台支持和排除原因见 [inventory.md](./inventory.md)。本文件只说明目录和对应关系；改 token、加组件、写规格、进 Gallery、更新截图基线的步骤和约束在 [`design-system` skill](../../.agents/skills/design-system/SKILL.md)。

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
  - `src/catalog.ts`：语义 token 总目录（语义色 + `elevation-*` 阴影）、`RETAINED_TOKENS`（无引用但暂留的 token 及原因）与 `DEPRECATED_WEB_TOKENS`（Web 已废弃的 token、替代 token 和依据）。
  - `src/checks.ts`：`tokens:check` 的检查：六档槽位齐全（缺的必须是 `absent(原因)`，`var()` 引用同档可解析）；`fg` / `fg-*` 必须声明承载面并逐 mode 过对比度；画板 `var(--x)` 必须是 token 或画板本地变量，挂 `.sd-*` / `.si-*` 的画板还要在 web / ios 档有值；画板不在本地重定义 token 同名变量（存量记在 `docs/design/token-redefinitions.baseline.json`，只许变少，`pnpm tokens:baseline` 收紧）；壳、组件库、画板都没引用的 token 报错，除非写了保留原因；web 壳（含组件库、Gallery）的 Tailwind 颜色类和 token 命名空间的 `var(--x)` 必须指向 theme.css 里存在的变量；web 壳引用 Web 已废弃 token 的处数不超过 `docs/design/deprecated-token-references.baseline.json`（只许变少，`pnpm tokens:baseline` 收紧）。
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
- `apps/web/src/gallery`：web 组件 Gallery（开发入口 `apps/web/gallery.html?entry=<id>&theme=light|dark`，生产构建不含）。`catalog.ts` 是页面目录，`entries/*.tsx` 是页面，`fixtures.ts` 是固定数据。截图回归与 axe 在 `tooling/tests/gallery.spec.ts`，基线在 `tooling/tests/gallery.spec.ts-snapshots/`，存量 axe 违规在 `tooling/tests/gallery-known-violations.ts`。
- `apps/mobile/src/dev/gallery`：mobile 组件 Gallery，只在 `__DEV__` 构建里，深链 `sigo://dev/gallery` 或开发菜单打开；`entries/*.tsx` 按组分页。
- `apps/mobile/src/platform/theme`：mobile 主题适配层，`*.generated.*` 由 `pnpm tokens:generate` 从 `packages/design-tokens` 生成。

Sigo 的 `packages/` 约束为 React-free，所以 web / mobile 组件不放进 `packages/`；跨端只共享 token 和类型契约。

## 组件规格

每个组件旁边一份 `<component>.spec.md`，模板和 `design:check` 的检查项见 [component-spec-template.md](./component-spec-template.md)；画板共享组件还没有代码组件时，规格先放 `docs/design-system/components/`（目录当前为空，按需新建）。

| 画板共享组件                                         | 代码组件                                                                                                        | 规格                                                                                                                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [PaneCard](../design/PaneCard.dc.html)               | `PaneCard`（`apps/web/src/ui/pane-card.tsx`）                                                                   | [pane-card.spec.md](../../apps/web/src/ui/pane-card.spec.md)                                                                                                  |
| [DeskShell](../design/DeskShell.dc.html)             | `DeskShell`（`apps/web/src/features/workbench/desk-shell.tsx`）                                                 | [desk-shell.spec.md](../../apps/web/src/features/workbench/desk-shell.spec.md)                                                                                |
| [DeskSettingsNav](../design/DeskSettingsNav.dc.html) | `DeskSettingsNav`（`apps/web/src/features/settings/settings-shell.tsx`）                                        | [settings-shell.spec.md](../../apps/web/src/features/settings/settings-shell.spec.md)                                                                         |
| [RequestCard](../design/RequestCard.dc.html)         | `RequestCard`（`apps/web/src/ui/request-card.tsx`、`apps/mobile/src/ui/patterns/request-card/RequestCard.tsx`） | [request-card.spec.md](../../apps/web/src/ui/request-card.spec.md)、[RequestCard.spec.md](../../apps/mobile/src/ui/patterns/request-card/RequestCard.spec.md) |
| [ChatThread](../design/ChatThread.dc.html)           | `ChatThread`（`apps/web/src/ui/chat-thread.tsx`）                                                               | [chat-thread.spec.md](../../apps/web/src/ui/chat-thread.spec.md)                                                                                              |

名字或 props 对不齐的地方记在 [manifest](../design/manifest.json) 的偏差里。
