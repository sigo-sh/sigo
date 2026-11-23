# Spike: `agent:inspect` / `agent:watch` —— Perps 运行时真值探针

**状态**：两支探针均跑通（mainnet + testnet 实测）。这是一条「运行时反馈闭环」基建的最小验证，
回应两篇 harness engineering 文章的核心主张（Anthropic《harness design for long-running apps》、
OpenAI《harness engineering》）：**把应用运行时真值变成 agent 机器可读的反馈**。

- **`agent:inspect`**（HTTP 一次性快照）：拉 `/info` 真值，diff「我方算的 vs HL 自报的」——见下文主体。
- **`agent:watch`**（WS 流式）：订阅 `activeAssetCtx`/`l2Book`，覆盖 HTTP 够不到的实时解码路径——见「WS 流式版」节。

## 解决的 harness 缺口

本仓现有的 agent 反馈闭环**全是静态**的：tsc / eslint / prettier / e2e-nudge。
但本仓 bug 高发区是「数字不对」——szDecimals 截断、signed PnL 符号、mark/oracle 解码、
F1 allMids 过滤等**运行时语义**，静态检查一个都抓不到（参见 `diagnose` skill、
`features/perps/CONTEXT.md`）。在此之前，要确认「我方解码/公式 vs HL 真值」是否一致，
只能人肉跑 app、人肉贴 console——agent 进不了这个环。

`agent:inspect` 给 agent 一条机器可读的运行时反馈：拉 HL `/info` 原始真值，喂进
**我方真实的 ACL（`PerpsInfoRepository`）+ calculator（`domain/calculators/*`）**，
把「我方算的 vs HL 自报的」并排 diff 成 JSON。agent 可直接：

```bash
pnpm agent:inspect ETH --user 0x023a... --mainnet | jq '.position.assertions[] | select(.match==false)'
```

定位解码/公式漂移，无需人当传话筒。

## 用法

```
pnpm agent:inspect <COIN> [--user <0xADDR>] [--testnet|--mainnet] [--pretty]
```

- 只读：仅走 `InfoClient`（`/info` HTTP 快照），**无签名、无下单、无 WS 生命周期**。
- 无 `--user`：只出**市场块**（szDecimals / maxLeverage / 我方 MMR / markPx / oracle / funding 1h+8h）。
- 带 `--user`：加**持仓块**，含 `assertions`（可断言）/ `informational`（仅参考）/ `allMatch` 总判。

落点：`features/perps/scripts/inspect.ts`（住 perps 包内，相对引 calculator/ACL，绕开 published
index 限制与 `exports` 封锁；不污染该 context 的 Published Language）。runner = `tsx`。

## spike 实测揭示的关键工程点（校准故事）

第一版对 ETH 盈利仓直接用「我方 live mark 快照」算 uPnL，报 0.835% 偏差、`match=false`——
**看似抓到 bug，实为假阳性**：根因是两次 `/info` HTTP 调用间 mark 价漂移了 ~0.0055%
（positionValue 与 uPnL 的 absDelta 是同一个价差项，只是 uPnL 小分母把它放大了）。

一个对每个盈利仓都喊「bug」的工具会失信——这正是 Anthropic 文中「out of the box Claude is a
poor QA agent，需校准」那条。修法：**用 HL 自报的 `positionValue` 反推同一快照的 implied mark**，
做**结构化** diff（隔离时间漂移，只测我方公式+符号+解码）：

- `assertions`（计入 `allMatch`，已隔离漂移，超容差=真 bug）：
  - `unrealizedPnL@hlImpliedMark` —— 实测 relDelta **0.0493%** → match ✓（PnL 公式+符号+解码正确）
  - `liquidationPx(decode passthrough)` —— null↔null → match ✓（解码透传一致）
- `informational`（不计入总判，漂移敏感，仅供参考）：
  - `unrealizedPnL@liveMark` / `positionValue@liveMark`

**结论**：现有 `PnLCalculator` + `PerpsInfoRepository` 对真实 mainnet 持仓解码/计算正确（容差内）。
更重要的是：这条闭环本身验证可用——它会**正确地**在解码/公式真漂移时亮红，并把快照非原子性的
噪声降级为「仅供参考」。

## 容差与边界

- 相对容差 `REL_TOLERANCE = 0.5%`（`assertions` 用）。
- 残留 0.0493% 来自 HL `positionValue` 的 mark/oracle 口径与舍入，不是我方 bug。
- 非原子快照（两次 `/info` 调用）是 HTTP 路径的固有限制，已用 implied-mark 结构化 diff 规避。

## WS 流式版（`agent:watch`）

```
pnpm agent:watch <COIN> [--secs N] [--mainnet|--testnet] [--pretty]
```

HTTP 的 `agent:inspect` 覆盖不到**实时 channel 的解码路径**——HL 服务端 grouped l2Book、activeAssetCtx 推送
有各自的解码坑（szDecimals 精度、bid/ask 排序、spread/depth 派生），且只在流式更新下暴露。
`agent:watch` 订阅真实 WS，喂进**真实的** `PerpsSubscriptionRepository` / `HlBookSource` +
`OrderBookProjection` 读模型，跑 N 秒采帧后 dump：

- `ctxStream`：activeAssetCtx 帧的 markPx/funding 采样（验证 ctx 推送解码 + 实时性）。
- `book`：服务端 grouped l2Book 末帧经累计深度投影算出的 `bestBid/bestAsk/spread/depth/topN`。
- `crossCheck`：**WS 解码的 markPx vs HTTP 解码的 markPx**——同一字段两条 channel 的解码应一致。
  实测 mainnet/testnet 均 **relDelta 0.0000% / agree=true**：两条 ACL 没有一条偷偷错。

实现要点：

- 复用真实的 `createSubscriptionClient` 工厂（架构诚实）。Node 20 无 global WebSocket →
  `scripts/_node-ws-polyfill.ts` 用 `ws` 填充 `globalThis.WebSocket`，**side-effect import 最先求值**
  （ES module import 提升，内联「import 间写 if」会失效——这条坑本身值得记下）。
- 采帧窗口 `setTimeout` 维持事件循环，窗口结束退订 + `process.exit(0)`（WS 连接否则吊住进程）。

**边界（重要）**：`agent:watch` 只测**解码 ACL 层**。React hook 的「切 coin 重置 state」类 bug
（见 memory `perps-subscription-hooks-reset-on-coin-change`）是组件层状态，Node 脚本够不到——
那要等下方浏览器/CDP driver。

## 生产化路径（按 ROI）

1. **接 `diagnose` skill** ✅（已做）：CONTEXT.md「调试」节把 `agent:inspect` 钉为数字不对类 bug 的
   现成 Phase-1 loop；`agent:watch` 同理覆盖盘口/ctx 流式解码。
2. **扩 coverage**：funding payment（`FundingCalculator`）、IM/MMR tier 递推（`MMRCalculator.resolveMarginTier`）、
   逐仓强平价（`calcLiquidationPrice`，需 cross 账户聚合 marginAvailable——本身值得一个独立 spike）。
3. **WS 流式版** ✅（已做，见上节）。下一步可把「解码帧 vs store 值」也纳入 diff。
4. **浏览器/CDP driver（更大的后续，未做）**：OpenAI 文中「让 agent 用 CDP 直接驱动应用 + 读运行时
   React/console/network」。复用 `apps/web/e2e` 的 Playwright 底座，把探针从「数据层真值」升到
   「全链路集成真值」——这是唯一能测 hook 级 state-reset bug 的层。本 spike 刻意先做最便宜、命中主
   bug 类的数据层版。
