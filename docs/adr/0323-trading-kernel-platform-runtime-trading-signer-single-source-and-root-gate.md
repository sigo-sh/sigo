---
status: accepted
date: 2026-11-17
supersedes: []
amends:
  - 0102-directory-four-buckets-and-slicing-constitution
superseded_by: []
amended_by:
  - 0341-root-gate-landing-shell-gate-mock-plugin-and-signer-agent-address
  - 0360-trade-execution-joins-trading-set
codified_in: []
---

# 0323. 接受 ADR-0113 并按现体量修订；三个模块级单例改注入；交易签名单点；context 包根门机检

Date: 2026-11-17

## Status

Accepted（2026-11-17，SIG-49 打磨会话代拍板，大佬授权「不背历史包袱、按最佳实践定」）。落地票 SIG-49（父）及其子票。

- **接受** [ADR-0113](./0113-trading-kernel-package-and-shared-kernel-admission-rule.md) 推荐项 B（拆 `packages/trading-kernel` + `arch:kernel-admission`），并按 2026-11-17 体量修订其迁移面与判据细节（§1–§2）。
- **修订** [ADR-0102](./0102-directory-four-buckets-and-slicing-constitution.md) §2 的 `packages/` 目标态：加 `trading-kernel`。
- **承** [ADR-0135](./0135-runtime-registry-single-di-context-provider-depth-one.md)：壳→context 的运行时依赖只走 runtime-registry 一条轨。
- **承** [ADR-0019](./0019-network-switch-full-reload-page-lifetime-constant.md) / [ADR-0303](./0303-mobile-one-app-per-hl-network.md)：网络是页面（进程）生命周期常量。
- **修订** account `CONTEXT.md` 的 `TradingSigner` 契约描述（原文 `sign` / `injectBuilder` 在代码里从未存在）。
- 与 [ADR-0324](./0324-realtime-feed-freshness-contract.md)（SIG-50）同动 `packages/shared-kernel`，文件交界见 §6。

## 背景（2026-11-17 实测）

1. **交易机制体量翻倍**。ADR-0113 写时三块 1620 行；现在四块 3627 行非测试源码：`order-ticket/` 1627（`OrderTicketRuntime.ts` 726 行，直接 `import { createStore } from "zustand/vanilla"`）、`chase/` 1499（`ChaseRunner.ts` 984 行，有状态的客户端追单进程）、`twap/` 368、`slippage/` 133。`shared-kernel/CONTEXT.md` 首句「无状态」不再成立。
2. **消费方集合**（非测试 import，按包）：
   - `chase`：perps · spot · apps/web · apps/mobile；portfolio 只 `import type { ChaseMarket, ChaseSession }`；account 只在测试里用 `ChaseStartupUnconfirmedError`。
   - `order-ticket`：perps · spot · outcome · 两壳（`FooterCell` 等）。
   - `twap`：perps · spot · 两壳 · **bot**（经 `/server` 门：`TWAP_MIN/MAX_MINUTES`、`estimateTwapSuborders`、`TWAP_MIN_NOTIONAL`）。
   - `slippage`：perps · spot · 两壳 · `packages/trade-settings` · **bot**（`/server` 门的 `POSITION_TPSL_MAX_SLIPPAGE_BPS`）。ADR-0113 记的「`HyperliquidSlippagePolicy` 零外部消费者」已不成立，不是 dead code。
   - 四块对 shared-kernel 的反向依赖只有 `cloid` / `hl-acl/{l1ActionDispatcher,orderStatus}` / `money` / `display`，**不碰 `feeds/`**；shared-kernel 里除 `testing/MemoryOrderTicketPreferencesAdapter.ts` 外无文件反向依赖这四块。
3. **双轨 DI**。`networkConfig`（`network/NetworkConfig.ts:489`）、`transactionExpiry`（`hl-acl/transactionExpiry.ts:40`）、`numberFormatConfig`（`number/numberFormat.ts:57`）是模块级可变单例。直接 import 它们的非测试文件 142 个：context `headless/` 57 个（funds 24 · bot 10 · spot 5 · lending 4 · perps 3 · 其余 11）、两壳 81 个、trade-settings 3 个、vaults 非 headless 1 个。同时 ADR-0135 的 runtime-registry 是另一条注入轨。`withThousands` 等格式化函数隐式读 `numberFormat` 模块状态，非测试调用文件 212 个。
4. **签名者多实例**。`useTradingSigner()` 非测试调用点 37 个，每个 hook 实例各自 `createTradingSigner`，各持一个 `last` nonce 计数器。perps `useExchangeBundle`（`contexts/perps/src/headless/hooks/order/useExchangeRepo.ts:33-62`）在 `useMemo` 里为每个调用方新建 `ExchangeClient` + `OrderSession`（cloid 索引随之分裂）。
5. **nonce 冲突重试不全**。下单有：perps writer、spot 下单 / TWAP 用 `retryNonceConflictOnce`，outcome 下单内联一份（排除 `TransportError`）。perps 撤单 / 改单 / 改杠杆 / 调保证金、spot 撤单 / 改单、outcome 撤单都没有（潜在，未端到端验证）。HL：nonce 按签名者存最高 100 个，新 nonce 须大于集合最小值且从未用过（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#hyperliquid-nonces>）——同一 agent 的两个计数器同毫秒取号必撞。
6. **builder `{b,f}` 字面量**：客户端 4 处（perps `PerpsOrderSubmissionWriter.ts:123`、spot `SpotExchangeRepository.ts:170` / `:250`、outcome `OutcomeExchangeRepository.ts:145`，outcome 只对卖单带，HIP-4 <https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets>），Worker 侧 bot `hlOrderExecution.ts` 3 处。account `CONTEXT.md` 写的 `TradingSigner.injectBuilder` 不存在。
7. **包根面过宽**。`src/index.ts` 导出名（含类型）：perps 520 · social 438（另有 6 处 `export *`）· prediction 410 · funds 365 · account 306 · spot 265 · outcome 214，含 domain 值与 infrastructure 函数。`apps/` 下 288 个测试文件 `vi.mock("@sigla/<ctx>")` 包根。

## 决定

### 1. trading-kernel（接受 ADR-0113 B，修订迁移面）

- 新建 `packages/trading-kernel`（`@sigla/trading-kernel`），迁入 `order-ticket/` · `chase/` · `twap/` · `slippage/` 四块，连同 `testing/MemoryOrderTicketPreferencesAdapter.ts`。依赖方向 `trading-kernel → shared-kernel`，反向禁止。
- 门：`.`（含 `OrderTicketRuntime`，允许 `zustand/vanilla`）、`/server`（Worker 用：只收无 zustand 的纯叶子文件——TWAP 协议事实、滑点常量；bot 改从这里取）、`/testing`。shared-kernel `/server` 删掉这几条转出口，不留兼容转发（无存量用户）。
- 「状态不下沉」修订：`ChaseRunner` / `OrderTicketRuntime` 是**类与工厂**，实例仍由各交易 context 持有；trading-kernel 不持模块级状态、不开 transport、不认识具体市场。
- 一次迁完（导入路径改写是机械 codemod），不走 expand/contract 双发布。

**选项**：A 只补判据不搬包 / B 拆包 / C `contexts/trading-core`。**选 B**。理由同 ADR-0113：落点可推断；体量翻倍后 A 的「诚实次优」更不划算。C 仍否决。

### 2. 准入判据的机检口径

`arch:kernel-admission`（探针脚本，CI `pnpm check` 内）：

- 对 `shared-kernel/src/<子目录>`，经 `index.ts` / `server.ts` 反查导出符号，统计 `contexts/*` 与 `packages/*`（不含 shared-kernel 自身）**非测试文件的值导入**（`import type` 与测试文件不计）。
- **壳（`apps/*`）不计入**：壳装配一切，算进去任何子目录都「跨出交易面」，判据失效。
- 交易集 `TRADING = {perps, spot, outcome, bot, strategy, trade-settings}`。值消费方集合非空且 ⊆ `TRADING` ⇒ 报红，指向 trading-kernel。
- 反向闸：`@sigla/trading-kernel` 出现在交易集以外包的 `package.json` 依赖或值导入里 ⇒ 报红。类型导入放行（portfolio 的 `ChaseSession` 排序表即此例：它读交易实体做排序，本来就类型依赖 perps / spot）。
- 豁免：脚本内白名单逐条理由，cap = 3。

**选项**：计类型导入 / 只计值导入。**选只计值导入**。理由：类型随机制走，计入会让 portfolio 一条 `import type` 把整个 chase 判回 shared-kernel；值导入才是运行时耦合。

### 3. 三个单例

- **`networkConfig` 与 `transactionExpiry` 改注入**。shared-kernel 只导出类 / 工厂（`NetworkConfig`、`createTransactionExpiry`），删两个实例导出。`packages/runtime-registry` 新增 `platformRuntimeSlot: RuntimeSlot<PlatformRuntime>` 与 `usePlatformRuntime()`，`PlatformRuntime = { network: NetworkConfig; transactionExpiry: TransactionExpiry }`（runtime-registry 对 shared-kernel 只有 `import type`）。
  - 壳在 boot 建唯一实例：`apps/{web,mobile}/src/boot/platformRuntime.ts`；壳的装配根 `bindRuntime(platformRuntimeSlot, …)`；壳内非 React 代码（`apps/mobile/src/bootstrap.ts` 的 `switchNetwork`、`useSwitchNetwork`、TradingView）直接 import 这个壳内模块——壳拥有实例，不走 registry。
  - context `headless/` 一律 `usePlatformRuntime()`；`infrastructure/` / `application/` 一律构造注入（现状多数已如此）。
  - `/testing` 门：shared-kernel 出 `createTestPlatformRuntime()`，各 context 的测试 provider 绑它。
- **`numberFormatConfig` 保留为模块级环境态，但收口**。理由：它是显示偏好，与 Lingui 的 active locale 同类；212 个调用文件的纯格式化函数改成显式传参，换来的是每个格式化调用点多一个参数、React Compiler 依赖里多一项，收益为零。收口规则：`numberFormatConfig.set` 只准在 `apps/*/src/boot/**` 调（ESLint `no-restricted-syntax`），context / package 只读不写。
- **Worker 侧**：`/server` 门从未导出这三个实例，Worker 一直显式 `new NetworkConfig(...)`。新增闸：`contexts/*/src/server.ts` 可达文件与 `shared-kernel/src/server.ts` 不得 import `@sigla/runtime-registry`（ESLint `no-restricted-imports` 按文件集）。

**选项**：三者全进 registry / 三者都留单例只禁写 / 网络与过期进 registry、格式留环境态。**选第三项**。

### 4. 交易签名单点

- **一份 signer / 一个 nonce 源 / 一个 ExchangeClient，按 (accountAddress, agentAddress) 一份**。网络是页面常量，不进 key。account `application/` 新建 `TradingSignerRegistry`（非 React），由 account runtime 持有；`useTradingSigner()` 改为 `useSyncExternalStore` 读它，37 个调用点拿到同一实例。
- **契约收窄**：

  ```ts
  interface TradingSigner {
    readonly accountAddress: Address;
    /** 已注入 nonceManager（本 signer 唯一单调源）、expiresAfter、nonce 冲突重试的 SDK ExchangeClient。 */
    readonly exchange: ExchangeClient;
    /** 同策略的 L1 直发出口（ADR-0154）。 */
    readonly dispatchL1: L1ActionDispatcher;
    readonly isCurrent: () => boolean;
  }
  ```

  `agentWallet` / `nextNonce` 不再出现在契约上，交易 context 不再自己 `createExchangeClient`。
- **nonce 冲突重试归 signer**：`exchange` 的每个 L1 方法与 `dispatchL1` 都包一次「`classifyWalletError === "nonceConflict"` 且不是 `TransportError` ⇒ 重新取 nonce 重签重发一次」（沿用 outcome 现行判据）。nonce 冲突意味着 HL 未执行，重放安全。`retryNonceConflictOnce` 从 account 包根撤下，各 context 的手动包裹与 outcome 内联重试删除。多标签页仍各持一个计数器，重试仍有必要（account `CONTEXT.md`「nonceConflict 自动重试一次」）。
- **builder 单点 = 一个策略函数**，不做自动注入：account `domain/builderFee.ts` 出 `builderFeeField(network, { venue: "perp" | "spot" | "outcome"; side })` → `{ b, f } | undefined`（outcome 买单 `undefined`）。客户端 4 处与 bot 3 处都只调它；为 bot 开 account `/server` 门（只导出这一个函数）。闸：`getBuilderAddress()` / `getBuilderFeeTenthsOfBp()` 的调用限于 `contexts/account/**` 与 `shared-kernel/src/network/**`。
- **perps `OrderSession` 一份**：perps runtime 按 `TradingSigner` 实例（`WeakMap`）缓存 `{ repo, session, writer }`，`useExchangeBundle` 只读缓存；`wireOpenOrdersReconcile` 每个 session 只接一次。

**design-it-twice**：
- 甲：account 发布窄端口 `TradingWriter { order, cancel, modify, twapOrder, … }`，隐藏 SDK。接口随 HL action 种类线性增长，等于把 SDK 再抄一遍，浅模块。
- 乙（**选**）：发布已装策略的 SDK `ExchangeClient`。接口不变、实现吃掉 nonce / 过期 / 重试三件横切策略，深模块；交易 context 的 repository 只换构造来源。
- builder 不放进乙的自动注入：注入与否取决于 venue × side，wire 上只有 asset id，从 wire 反推是隐式规则；显式策略函数更好测。

### 5. context 包根门（`.`）机检

- `arch:root-gate` 探针（TS compiler API 读 `contexts/*/src/index.ts` 的每个导出）：允许 ① `export type` / interface ② 名为 `use*` 的函数 ③ 名为 `*Provider` 的组件 ④ 壳装配用的 `create*Runtime` / `*RuntimeSlot` / `bind*`。其余（domain 值、常量、infrastructure 函数、类）报红；`export *` 一律报红。豁免白名单逐条理由，每包 cap = 5。
- 壳确实要的 domain 值：**格式化 / 校验 / 派生**由 headless controller 或读模型 hook 返回已算好的值（ADR-0009：公式归 domain，UI 只格式化）；跨 context 中立的纯格式化留在 shared-kernel `display` / `number`。
- 壳测试禁止 `vi.mock("@sigla/<ctx>")`：改为经 `/testing` 门的 fake runtime 绑到 registry。ESLint `no-restricted-syntax` 拦 `vi.mock` 包根字面量，只在 `apps/**`。
- 先扩后收：探针与 ESLint 规则先以每包 baseline（现存量冻结）开闸，按包分批清 baseline，最后一批把 baseline 归零并删除 baseline 机制。

### 6. 与 SIG-50（ADR-0324）的文件交界

| 区域 | 归属 |
|---|---|
| `shared-kernel/src/{order-ticket,chase,twap,slippage}/**`（迁出）、`network/NetworkConfig.ts`、`number/numberFormat.ts`、`hl-acl/transactionExpiry.ts`、`hl-acl/createClients.ts`、`hl-acl/l1ActionDispatcher.ts` | SIG-49 |
| `shared-kernel/src/feeds/**`、`hl-acl/HyperliquidTransport.ts`、`hl-acl/HyperliquidRealtime*.ts`、新增 `hl-acl/channelCadence.ts` | SIG-50 |
| 汇总桶 `shared-kernel/src/{index,server}.ts`、`hl-acl/index.ts`、`feeds/index.ts`；两壳 boot（`apps/web/src/boot/AppRoot.tsx`、`apps/mobile/src/boot/MobileRuntimeProvider.tsx`） | 共享：只追加 / 删除自己的行，不重排；后合入方 rebase |
| perps 账户链（`useAccountStream`、`PerpsSubscriptionRepository`） | SIG-50；SIG-49 的 perps 包根门批次等它落地 |

SIG-50 的新增导出在 shared-kernel，不受 §5 约束（§5 只管 `contexts/*` 的 `.` 门）；它对 perps / spot 包根新增的导出须满足 §5。

### 7. 与 SIG-20（ADR-0311）的先后

SIG-20 剩 SIG-28（spot Stablecoin Swap / PM 还款）与 SIG-29（lending 四写动作），改的正是 spot / lending 的写路径与 `useTradingSigner` 消费方。本票的 trading-kernel 迁移、platform runtime 扩张、包根门闸开闸不碰这些写路径，可立即开工；signer 单点与触及 spot / lending 的批次以 SIG-28、SIG-29 `done` 为前提。

## Consequences

- `packages/` 多一个包；CONTEXT-MAP、shared-kernel `CONTEXT.md` 首句、account `CONTEXT.md` 的 `TradingSigner` 词条同步。
- 签名活路径（下单 / 撤单 / 改单 / 杠杆 / 保证金 / TWAP / outcome / lending）全部换了 client 来源：web 与 mobile 各自 testnet QA 跑通方可上生产。
- 宽重构约 13 张子票，按「先扩、按包分批迁、再收」排 stage，每批 CI 绿。
- 未决（实现期定）：`arch:root-gate` 的 cap 是否需要按包调整；trading-kernel 自身是否需要「≥2 个交易包消费」的第三问——先不立，等出现单消费方模块时再议。
