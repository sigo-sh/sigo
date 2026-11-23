# apps/web — 响应式 web 壳

## 定位

`apps/web` = 响应式 web 壳（TanStack Router + Vite + React Start）。整页装配（ADR-0010）与全部 web JSX 渲染器（ADR-0049）住这里：消费各 context 的 `.` 门 headless 内核（hook / entity / store / calculator），用 `@sigla/uikit` / `@sigla/widgets` 渲染。
**壳是「装配 + 渲染主场」，不是业务落点**——业务、派生、calculator 在 `contexts/*` + `shared-kernel`。本壳纯静态（ADR-0083 D2）：`/api/*` 与 secrets 在 [`apps/server`](../server/AGENTS.md)。

## UI 规则

- **UI 先查 `@sigla/uikit`**（清单 = `ls packages/uikit/src/ui/`），再查 `@sigla/widgets`（TradingView / DepthChart / Long-ShortButton / LeverageSlider）。uikit 已覆盖的原生原语（`table` / `button` / `input` / `select` / `dialog` / `textarea`）由 eslint 拦；确无对应件时 `// eslint-disable-next-line no-restricted-syntax -- 理由`。
- 用 uikit 组件前读 `coding-standards` skill 的 `references/uikit-composition.md`（表单 Field / InputGroup、Button、submitToast、Dialog / Card 组合、语义色）。
- **统一聊天界面**（bot 线程 / 私信 / 群聊的消息行与输入框）走 `@sigla/widgets/chat`：正文只经 `RichText`，界面不 import 任何 context，卡片按 kind 注册进 `CardSlot`。共用列表 / 骨架 / 滚动在 `src/platform/chat/`（bot 与 social 两个渲染面都消费，见 [ADR-0365](../../docs/adr/0365-unified-chat-surface-chat-kernel-message-view-and-rich-text-entities.md)）；`pnpm arch:chat-surface` 拦回退。
- **Boot Fallback**（`platform/shell/BootFallback.tsx`，盖「文档已到 / JS 未就绪」那段）：零 i18n / 零 uikit 依赖、四个槽用同一份组件、图形必须是 SVG / 文本 / 图片。改它或改 `routes/__root.tsx`、`boot/AppRoot.tsx` 的 fallback 槽前，先读该文件头注。

## 目录结构（ADR-0053 职责五桶）

`src/` 按职责分桶——新代码先问「是哪一桶」：

| 目录 | 装什么 | 判据 |
|---|---|---|
| `routes/` | TanStack Router 文件路由：`X.tsx` 只放 server-safe route lifecycle，`X.lazy.tsx` 只把 imported page component 接到本文件直接声明的 `createLazyFileRoute`（生成器不追踪 `Route` re-export） | 路由声明，零业务 |
| `boot/` | 根装配：`AppRoot.tsx` / `router.tsx` / `queryClient.ts` | 启动期一次性接线 |
| `pages/` | 页面装配 + 渲染区块，每块 = 一个用户可达页面面，含该页全部 JSX 渲染器 | 有路由指向它 |
| `layout/` | 全局 chrome：Header / Nav / AppAuthProviders | 所有页面共享的框架 |
| `account/` | 跨页账户渲染与平台接线：AccountPopover / Enable Trading 文案与 CTA / Polygon wallet adapter / 账户活动面板（共享 signer / 身份 / 门控 hook 在 `contexts/account/headless`） | 被多个 pages / layout 消费、且依赖 web 渲染或钱包平台 |
| `platform/` | 壳级服务：`auth/`（扫码配对登录 + DEV 自动登录，ADR-0207）`i18n/` `routing/` `wallet/` `observability/` `theme/` `shell/`（env / Error / 常量）`shell-adapter/`（web / desktop 构建目标差异，`boot/` 按 `VITE_SIGLA_SHELL` 挑一份，ADR-0210） | 与任何页面无关的横切基础设施 |
| `locales/` `assets/` `style/` `types/` | Lingui .po / 静态资源 / 全局 CSS / `.d.ts` 垫片 | 非代码资产 |

区块内部约定：

- 页面根组件 `<Xxx>Page.tsx`；大区块按路由面 / 域分子目录，共享件只上提到最近共同祖先。各区块自己的「新文件落哪」见该区块 `AGENTS.md`。
- 页面区块之间互不 import——跨页共享走 `account/` / `platform/` 或 `@sigla/*` 包。
- 测试 colocate（`.test.tsx` 贴源文件，不建 `__tests__/`）。barrel `index.ts` 只给被跨区块消费的区块（`account/`、`pages/funding/`），其余直引文件。
- 两壳功能目录同构（ADR-0331 §3）：`pages/<面>/` 与 mobile `screens/<面>/` 同名同构，目标名对照表见 `src/pages/AGENTS.md`；`pnpm arch:shell-symmetry` 拦新增不对称，`pnpm arch:shell-mirror` 拦两壳新增同名非测试 `.ts`（逻辑进 context `headless/`）。
- 机器闸（不枚举面名，新增面自动生效，报红时照提示改）：`package-by-feature/*` lint（兄弟面互引、类型桶目录）· `pnpm arch:dir-shape`（区块根只住跨面共享件、单层文件数）· `pnpm arch:thin-routes`（薄路由）。

## 命令与收尾

- 起 dev server：`run` skill。后端单开关 `SIGLA_DEV_BACKEND=remote|local` 成对决定 API + Bot origin（默认 remote = staging）。
- 改了 React：可跑 `pnpm react-doctor --scope changed`（CI 兜底）。
- 改动按 `verify` skill 在浏览器验证，关键检查点截图。
- 测试：受影响 workspace 的全量 unit / integration；E2E 按改动旅程选跑，本地默认不跑全量，收尾列出实际运行的 spec / config 与选择理由。三级选法见 [`e2e/README.md`](./e2e/README.md)「收尾选跑哪些 spec」。
- 新增路由 / 页面 / 写路径旅程：确认这条装配旅程有 e2e 兜（同上节）。

## 按需指针

| 你要做的事 | 去哪 |
|---|---|
| 改交易页 | [`pages/trade/AGENTS.md`](./src/pages/trade/AGENTS.md) |
| 改预测市场页（非-HL，判官是 Polymarket 官方文档，ADR-0065） | [`pages/prediction/AGENTS.md`](./src/pages/prediction/AGENTS.md) |
| 照设计稿实现 | `uikit-composition.md`「从设计稿还原时」节（ADR-0061：token / 组件优先于像素；设计稿是视觉意图，不照搬 inline style 与 hex） |
| 复现 / 观察 UI bug | 第一步就用 ego-browser（本行覆盖 `diagnosing-bugs` skill Phase 1 泛指的 headless 脚本）；Sigla 约定见 `sigla-browser` skill，登录 / 入口 / 截图口径同 `verify` skill。它只管复现观察；可重跑红绿环走 `apps/web/e2e`，HL 数据 bug 走 `window.__hlTap` → fixture 重放（[`debugging-realtime.md`](../../docs/agents/debugging-realtime.md)） |
| 巡检找未知 bug | `dogfood` skill，用 `Focus on <ctx>` 限定 scope |
| 写 / 跑 / 修 e2e | [`e2e/README.md`](./e2e/README.md)（ADR-0050 两层：确定性 `pnpm e2e` · testnet 真写 `pnpm e2e:testnet-write`）；写法走 `e2e` skill，照 `seed.spec.ts` 手写（ADR-0054） |
| 部署 | 日常走自动部署，不用 skill；应急手动走 `deploy-cloudflare` skill（三步、构建期 env、prerender 坑、冒烟） |
| 对比官方 HL 与本地 Sigla | ego-browser（自带官方 HL testnet 登录态，ADR-0133），见 [`hl-comparison-browser.md`](../../docs/agents/hl-comparison-browser.md) |
