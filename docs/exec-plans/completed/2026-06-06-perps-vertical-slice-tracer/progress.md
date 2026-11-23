# 进度日志（按时间倒序）

## DONE @ 2026-06-06 — P0 收官 ✅

写路径证明点过：大佬 testnet 点「测试买单(resting)」→ 经全新 @sigla 栈成功提单。**读 + 写垂直切片端到端跑通**，A 蓝图（package-per-context + 三层 React-free + 跨 context 硬边界 + 下游客户端战术 DDD + 共享 WS transport）确认可落地。

遗留技术债已记 TD-016（双份代码待收敛）/ TD-017（网络切换不重建）/ TD-018（tracer 临时脚手架待删）/ TD-019（viem→AbstractWallet cast）。本计划归档至 `completed/`。

下一步：起 P1（Account 全量 + Portfolio 读投影 + Funds）+ trade-core→packages 逐切片绞杀。

## 2026-06-06 — 读路径证明点 ✅ + 写路径全链落地（待 testnet 提单）

- **读路径证明点过**：大佬 live 确认 dev tracer 条 mark price 实时跳。
- **写路径 SDK 核心 + 装配全链落地**（option 2 节奏）：
  - shared-kernel `createExchangeClient`（wallet 类型取 `@nktkas/hyperliquid/signing` 的 AbstractWallet）
  - perps `PerpsExchangeRepository.placeLimit` + `cloidGenerator` + `usePlaceLimitOrder` + `PlaceLimitButton`
  - account `createTradingSigner`（agentWallet + 内置 nonce 单调）
  - apps/web `PerpsWriteTracer`：Privy embedded wallet → viem WalletClient → TradingSigner → PlaceLimitButton，挂进 tracer 条
  - 修正：OrderSession 去 nonce 预分配（D-005）；cloid `as` 多余断言；set-state-in-effect 重构；补 apps/web `@sigla/{account,shared-kernel}` 依赖
- **验证**：全链 check-types/lint 干净、perps 106 单测绿、**typecheck 净增 0**（仍只剩既有 15 条 TD-015）。SDK 钱包/签名/nonce/order/builder/response 类型全对齐 nktkas。
- **仍待大佬**：testnet 点「测试买单(resting)」→ 看 open orders 出现该单 → 写路径证明点 + P0 收官。

## 2026-06-06 — Task 4 地基完成（OrderSession 聚合 + TradingSigner 契约）

- 大佬选「不阻塞 baseline、继续 Task 4」。记 TD-015（既有 15 条）。
- **Task 4.1（契约）**：`@sigla/account` `TradingSigner`（signAction/injectBuilder/accountAddress）= Published Language。
- **Task 4.2（聚合）**：`@sigla/perps` `OrderSession`（cloid 唯一 + nonce 单调端口 + 生命周期 + reconcile），6 单测绿，perps 共 99 test。
- **未做（live edge，待 testnet + 证明点）**：ExchangeRepository 签名提单 / PreSubmitValidator / 提单 UI / testnet 实测。刻意不在无 live 验证时盲堆金融写码。
- **仍待大佬**：(1) 读路径证明点 `pnpm -F web dev` 看 mark price 跳；(2) 过点后给 testnet 环境，我补 4.3-4.5。

## 2026-06-06 — Task 2 + Task 3 完成（read-path 代码就绪，待 live 验证）

- **Task 2**（commit 126a890）：`@sigla/perps` 读切片。PerpMarket/HyperliquidPriceFormat 迁入（93 test 绿，含 SDK parity oracle）+ Info/Subscription repo + useMarketMid/MarkPrice + perpsRuntime。
- **Task 3**：`<MarkPrice>` 接进 TradePage 顶部 tracer 条，apps/web 加 `@sigla/perps` 依赖。typecheck 净增 0、lint 干净。
- **🔴 重要发现（非本计划引入）**：`pnpm typecheck` 基线闸现报 15 条新错，全在既有文件（wsBufferService/settings/analytics/funcs）。定性验证:checkout `188343e`（所有包工作之前）跑同一闸**也是 15 条** → 分支在动手前 typecheck 已红、baseline stale。本人未 baseline:update。**待大佬定**:是 fix 这 15 条 / 重新 snapshot baseline / 单列技术债。
- 下一步:**等大佬跑 `pnpm -F web dev` 看 tracer mark price 是否实时跳**（证明点）。过点后再谈 Task 4 写路径。

## 2026-06-06 — Task 0 + Task 1 完成

- **Task 0**（commit d839069）：scaffold `@sigla/{shared-kernel,account,perps}` 三包骨架 + eslint 第 13 块边界 lint（三层 React-free + 跨 context 禁深 import，用 no-restricted-imports）。探针验证两条规则真报错。三包 check-types 绿。
- **Task 1**：`@sigla/shared-kernel` 实质内容落地——money(`safeBN`)、network(`NetworkConfig` 复制 + Address 内联)、hl-acl(`HyperliquidTransport` 泛型 refcount/fan-out + `createInfoClient/createSubscriptionClient`)。lint(0) + test(10/10) + check-types 全绿。
- 下一步：Task 2（`@sigla/perps` 读切片：PerpMarket + allMids mid + MarkPrice ui）。

## 2026-06-06 — 计划起草

- `/grill-with-docs` 会话定稿多 bounded-context DDD 蓝图（CONTEXT-MAP + ADR-0007/0008/0009 + 8 个 context glossary，commit 188343e）。
- 据蓝图起草本 P0 tracer-bullet 计划：strangler-fig，读路径先行，写路径补全。
- 状态：**未开工**，待在独立 worktree 开始 Task 0。

> 注意：D-004 会引入「trade-core 与新包双份代码待收敛」的临时技术债——切片旧消费者迁完后须记入 tech-debt-tracker 并清原件。
