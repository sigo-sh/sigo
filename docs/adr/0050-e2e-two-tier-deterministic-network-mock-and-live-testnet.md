---
status: accepted
date: 2026-07-01
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0054-e2e-authoring-model-main-loop-over-test-agents
  - 0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors
codified_in: []
---

# e2e 基建重建：两层架构——确定性网络 mock 层（CI）+ Live testnet 层（手动/nightly）

## Status

accepted（2026-07-01 `/grill-with-docs` 会话定案）。**推翻并替换**重写前的整套 e2e 基建（`auth.setup.ts` localStorage 注入 + 指向死路由 `/perpetuals` 的 16 个 spec + `pages/` POM），既有 spec 与 fixture 相对当前 main 已全面过时（见「背景」），本 ADR 定的是全新地基。落地序列见文末「实施计划」。

> **部分 superseded by [ADR-0092](./0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors.md)**（2026-08-09）：**只取代「层二」第 2 项（wallet-mock 连接流须 `@live`）**。该项的前提是「外部钱包连接必经真 Privy（第三方网络依赖）」；ADR-0092 基线 1 之后外部钱包腿完全不经 Privy ⇒「连接 → 真签 `approveAgent` → hlMock ack → Ready」整条旅程首次可完全确定性 ⇒ 改由确定性层的 `mockWallet` 替身（`addInitScript` 注 EIP-1193 + EIP-6963 announce，该 spec 下 `DEV_AUTO_AUTH` 关）覆盖。**两层架构、层一全部、层二第 1 项（testnet 写路径 smoke 仍不可约）不变**；邮箱腿结构上进不了确定性层（密闭网收不到 OTP 邮件），落组件测 + testnet 人工。

> **作者模型经 [ADR-0054](./0054-e2e-authoring-model-main-loop-over-test-agents.md) 修订（2026-07-03）**：本 ADR 把 test-agents（planner/generator/healer + MCP）设为确定性层的主消费者；实践中从未真用（零 planner plan 产出、spec 全人手写），且官方三段循环适配「活 app 机械广度」而非本仓「mock 谐振腔上的领域回归深度」。ADR-0054 退役 test-agents，改由**主循环照 `seed.spec.ts` authored + agent-browser 现验 selector**。**确定性两层 + 录制 fixture 地基不变**（其 CI 快/无 secret/无第三方依赖/稳定回归门的理由独立成立，见下「后果·正」）。以下正文关于 test-agents 的表述按此理解。

## 背景

当前 `apps/web/e2e` 基建有三处结构性硬伤，且与当前 main 严重脱节：

1. **打生产**：`playwright.config.ts` 的 `baseURL = https://sigla.pro`——直接对生产跑测试，被 Cloudflare Zero Trust 拦、无法网络 mock、真下单动真钱。
2. **三套认证并存且主力已死**：①`auth.setup.ts` 注 `user`/`perpetuals-user` 到 localStorage——这是**重写前**的登录机制，当前 app（Privy + 链上 approveAgent，见 [ADR-0013](./0013-read-identity-vs-write-capability.md)/[ADR-0045](./0045-wallet-role-purity-account-per-login-identity.md)）根本不用这俩 key；②`wallet.ts` wallet-mock 伪装 MetaMask 走真 Privy；③`DEV_AUTO_AUTH` seam 本地签名绕 Privy 自动 onboard 到可交易（`/run` `/verify` 的登录路径）。三套目标不一、主力（①）测的是已不存在的东西。
3. **spec 全指向死路由**：16 个 spec 全 `goto('/zh-CN/perpetuals/:symbol')`，当前路由已是 `/$locale/trade/$`（`/perpetuals` 路由不存在）。整套是重写前遗物，不能当回归基线。
4. **交易测试打共享余额真 testnet**：8 个 project 靠 `dependencies` 链式串行，规避账户余额竞争——非确定性、慢、脆。

核心洞察，也是本轮「AI coding 时代最佳实践」的落点：仓库已装好 Playwright **test-agents**（planner/generator/healer + MCP，见 [test-agents 官方文档](https://playwright.dev/docs/test-agents)），但 agent 面对「共享余额的真 testnet + 真 Privy 签名」这种**非确定性**目标无法可靠生成/自愈测试。要让 test-agents 真正发挥价值，必须先给它一个**确定性**目标。

另一关键洞察：`DEV_AUTO_AUTH` **绕过 Privy 用本地私钥签名**——只要在网络边界把 `/exchange` 的 ack 也 mock 掉，连「下单表单→真签 EIP-712→mock ack→UI 更新」的**整条写路径流程**都能确定化。真正 mock 验不了、必须打真 HL 的，只剩「我们的签名/nonce/builder code 契约是否被 HL 接受」这一点——这是**不可约的 live 测试**。

## 决策

**e2e 重建为两层，按确定性切分：**

### 层一：确定性层（Deterministic tier，进 CI，每 PR）

- **目标环境**：Playwright `webServer` 拉起本地 `pnpm dev`（testnet 配置 + `DEV_AUTO_AUTH=1`），跑完自动关。隔离、可控、可改 env、可网络 mock。
- **认证**：`DEV_AUTO_AUTH` 本地签名身份——开局即登录 + 可交易，**零 fixture 脆性**，无 Privy、无 storageState 注入。
- **数据 = 全网络 mock**：Playwright `route` 拦 `POST **/info`（读投影）+ `**/exchange`（写 ack），`routeWebSocket` 拦 `wss **/ws`（响应 subscribe 握手、回放帧）。app 跑**真实代码**（含 `@sigla/shared-kernel/hl-acl` 解码 + `HyperliquidTransport` fan-out，见 [ADR-0008](./0008-single-ws-connection-transport-fanout.md)），只有网络边界被伪造 → **最高保真**、零生产代码 seam。
- **覆盖**：导航冒烟 / 行情渲染 / 表单校验 / 下单估算 / **下单全流程（真签→mock ack→UI 更新）** / portfolio 渲染。
- **fixture 来源**：`pnpm -C apps/web e2e:record` 从真 testnet 会话录一次（`window.__hlTap` 录 WS 帧，见 [debugging-realtime](../agents/debugging-realtime.md) + 抓 `/info` 响应）→ 冻成版本化 JSON ground truth（`mocks/recordings/`）→ 包一层 **typed override builder** 让 spec/agent 按需覆盖字段（空仓/满仓/爆仓等场景）。

### 层二：Live 层（手动 / nightly，不进默认 CI）

打 `@live` tag，CI 用 `--grep-invert @live` 排除。含两类**不可约**的真实契约验证：

1. **testnet 写路径 smoke**：真签名打**真 HL** `/exchange`，验 EIP-712 编码 / nonce / builder code 契约被接受——mock 验不了这个。极少量（1~2 条关键单）。
2. **wallet-mock 连接流**：wallet-mock 伪装 MetaMask 走**真 Privy**（第三方网络依赖）+ 真链 approveAgent，验真实登录/onboarding UX。此 spec 须 `DEV_AUTO_AUTH` 关（否则绕过了要测的连接 UI）。

> 归 Live 层的判据 = **依赖任何第三方/真链**（Privy 后端、真 HL 撮合）→ 无法确定化 → 不进 CI。对确定性诚实，CI 不会因 Privy 抖动或 testnet 拥堵 flaky。

### 结构与约定

- **目录**：`apps/web/e2e/{fixtures,mocks,builders,helpers,specs}`，`mocks/recordings/` 存录制 JSON。
- **单一 fixture 入口** `fixtures/test.ts`，可组合：`hlMock`（网络 mock，确定性层默认开）/ `autoAuth`（DEV_AUTO_AUTH 默认开）/ `mockWallet`（仅连接流）/ `dismissOverlay`（driver.js 引导兜底）。合并现有 `base.ts` + `wallet.ts`。
- **定位** = role/label 为主（`getByRole`/`getByLabel`），脆弱处补稳定 `data-testid`；只给真正复用的多步流（连接/onboarding）抽小 helper，不建重 POM。
- **test-agents 接线**：`seed.spec.ts` 默认 import 确定性 `test` fixture → generator 生成的测试天然继承 mock+auth；3 个 agent `.md` 更新引用新 builder + role 定位约定。
- **发现入口**：`apps/web/e2e/README.md` 承载术语表 + 用法 + 录制/运行/agent 工作流；`apps/web/AGENTS.md` 路由表加指针（守 [agent 能力须配发现入口] 规矩）。

## Considered Options

- **A 维持打生产 + 修死路由**：改动最小，但污染生产、被 Cloudflare 拦、无法网络 mock、非确定性、test-agents 无法自愈。**否**——病根（非确定性 + 打生产）没治。
- **B 全部打真 testnet（只修路由）**：真实，但慢/脆/共享余额串行链，agent 无法可靠生成。与「AI 时代最佳实践」直接相悖。**否**。
- **C 网络 mock 全套（含连接流也 mock Privy）让全部进 CI**：最确定，但 mock Privy 内部 API（无文档、易变）性价比极低且脆。**否**——连接流归 Live 层即可，不值得为它啃 Privy。
- **D app-seam 注入假 transport（不走网络层）**：不必模拟 WS 握手，但引入生产代码 seam（会腐/可能漏进生产）且绕过真实 ACL 解码，保真度低。**否**——`routeWebSocket`（Playwright ≥1.48，当前 1.61）已能在网络边界完整模拟，无需动生产代码。
- **E 逐个迁移旧 spec**：保留既有覆盖，但旧 spec 结构本身过时（POM + 死路由 + localStorage 认证），迁移成本高于在新基建上重写，且违背「不背历史负担」。**否**——全清重建。

## 后果

- **正**：CI e2e 快/并行/无 secret/无第三方依赖 → 稳定回归门；test-agents 有确定性目标 → 真能生成+自愈；真实契约验证收敛到极小 Live 集，职责清晰。
- **负 / 成本**：需一次性建网络 mock 基建（WS 握手回放最费工）+ 录制 fixture；fixture 有保鲜成本（`e2e:record` 刷新 + review 帧漂移）；写路径「真签是否被 HL 接受」仍靠 Live/testnet，不在 PR 门内（可接受——本就有手动 testnet QA 门）。
- **中立**：确定性层验的是「给定后端响应，前端行为对不对」，不验「后端响应本身对不对」——后者归 Live 层 + 各 context 的 infra ACL 单测。

## Addendum（2026-07-09 `/grill-with-docs` 会话）——确定性层覆盖扩张 + 下沉排除清单

初版确定性层刻意窄（导航/行情/表单/下单/portfolio）。本轮按「狭义 e2e」判据（**只补「只在真浏览器才现形、且低层抓不到」的故障**，与 [ADR-0051](./0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)「能被低层抓到的 bug 绝不上 e2e」同一条铁律）审计缺口，补 6 条、并显式排除一批下沉低层。

### 补入确定性层（6 条）

- **写路径浏览器旅程**（表格装配 + 按钮接线 + signer + 请求触发的整链，低层任一环抓不到）：`cancel-order-flow`（挂单表 → Cancel → /exchange `cancel` 携正确 oid）、`close-position-flow`（持仓表 → 平仓 dialog → reduce-only order）。
- **拒单 UX**（toast 渲染 + ErrorBoundary + 表单状态整链）：`order-reject-flow`——mock `/exchange` 回 HL 真实拒绝形状（200 + `response.data.statuses[0].error`，**非** HTTP 错误码），断言 error toast + 表单保活 + 无幽灵持仓。
- **装配 smoke**（独立代码路径的整页白屏面）：`vault-detail`（`/vaults/$addr` 独立 loader，用静态 discovery 项 `hlp` 兜底零 /info 依赖）、`spot-trade`（`/trade/{spotSymbol}` 切 SpotSurface + SpotOrderForm）。
- **i18n 运行时切换**（路由 + 懒加载 catalog，静态闸抓不到）：`locale-switch`——切 zh-CN 断言 CJK 渲染出来。

配套加的稳定 testid：`tab-orders` / `tab-positions`（AccountActivityView）、`lang-switch` / `lang-option-<locale>`（LangSwitch）、`spot-order-form`、`vault-detail`。新增 mock 场景 `scenarios.accountWithOrders()`（复用 `info-frontendOpenOrders.json` 录制）。

### 显式排除（下沉低层，勿再塞回 e2e）

审计确认下列**已在低层覆盖**，属纯 payload 形状/公式，进 e2e = 违 ADR-0051 铁律：

| 维度 | 低层归属 |
|---|---|
| 卖单方向(b=false) / reduce-only 组合 | `orderPlacement.integration.test.ts`（5 处断言） |
| 订单类型 payload：条件 / Scale / TWAP / TP-SL | `OrderSubmission.test.ts` + `scaleLadder`/`twapSchedule`/`tpslBinding`/`PositionTpsl` 等 domain/application 测 |
| 改杠杆 / 逐仓调保证金 payload | `useUpdateLeverage` / `useAdjustMarginAction` `.test.tsx` + `marginAdjustTicket.test.ts` |
| 持仓 TP/SL 挂载旅程 | payload 同上下沉；浏览器「表格→dialog→写」旅程结构同构于 `close-position-flow`/`cancel-order-flow`，不重复单开 |

**不补**（低信号）：settings 页、portfolio 子 tab、批量全平/全撤（结构同构于单条撤单/平仓）。**Live 层维持 2 条不扩**：撤单/平仓/批量走同一套 EIP-712 L1-action 签名信封，`write-smoke` 市价买单已证该信封被真 HL 接受，不构成新的不可约契约。
