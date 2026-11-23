# 进度日志（按时间倒序）

## DONE @ 2026-06-06 — P1 收官

- TD-020 修复(signatureChainId 跟随钱包活动链)后,大佬 testnet **Enable Trading 经全新 @sigla 栈跑通**,写入口打通。P1 实质目标达成:
  - **Account 生产化**:useTradingSigner(网络切换重建)+ useTradingGate(门控 + Enable Trading)
  - **Perps 写真实化**:usePlaceOrder(limit+market)+ PerpsOrderForm(自洽门控/签名/校验)接真 Account
- **原 Task 4(退役 tracer + 删旧 useCreateOrder)移交 P2**:PerpsOrderForm 是最小表单,删全功能旧 CreateOrderPanel 会回退,write 双份收敛卡在 UI parity(超 P1 范围)。
- 收割:TD-017 / TD-019 关闭(Task 1)、TD-020 修复;新记 TD-021(既有 NetworkConfig 测试失败)。
- 本计划归档 completed/。下一步:P2。

## 2026-06-06 — Task 3.1/3.2 完成（Perps 写真实化代码，待 testnet 矩阵）

- `usePlaceOrder`（limit + market）替代 `usePlaceLimitOrder`；domain `computeMarketLimitPrice`（market→IOC limit）+ `Side`/`TimeInForce` 归 domain（修 domain←infra 方向）；repo `submitOrder`（含 reduceOnly）。
- `PerpsOrderForm`（自洽门控 + 签名 + 提单 + 校验）取代 P0 硬编码 resting 按钮；apps/web `PerpsWriteTracer` 瘦成渲染它。删旧 usePlaceLimitOrder/PlaceLimitButton。
- 验证：perps 109 test 全绿（+3 marketOrder）、lint 0、全量 typecheck 净增 0。
- **待大佬 testnet（3.3）**：订单矩阵 limit/market/reduceOnly + Enable Trading 流程实测。

### 3.3 testnet 诊断（/diagnose，2026-06-06）

- 现象：点 Enable Trading 报 "Failed to sign typed data with viem wallet"（新栈 PerpsOrderForm 与旧 CreateOrderPanel 同报）。
- **根因（实锤）**：user-signed action `approveAgent` 的 EIP-712 domain chainId=421614（trade-core NetworkConfig testnet），但 master 钱包活动链=33431 → Privy/viem 强制活动链==domain chainId 失败。throw 点全在既有 `PrivySignerBridge.ts:55` / `NktkasExchangeRepository.approveAgent`，**非 P1 引入**。L1 order（agent，signL1Action）不校验活动链，故 P0 下单与本次新栈下单路径不受影响——只 Enable Trading（user-signed）撞墙。
- 记 **TD-020**（既有 bug：signatureChainId 不跟随钱包活动链）。
- **解锁**：master 钱包切到 Arbitrum Sepolia(421614) → Enable Trading 可签 → 继续验 3.3 订单矩阵。根治（signatureChainId 动态）= TD-020，独立任务（trade-core 既有栈），按建议**排 P1 之后**，先不阻塞新架构验证。

## 2026-06-06 — Task 2 完成（Account 门控）

- `account/domain/TradingGate.ts` `classifyTradingGate`（auth 9 态 → 交易 4 态，纯、不依赖 trade-core）+ `account/ui/useTradingGate`（发布门控 + Enable Trading 顺序连签）。
- 关键：approveBuilderFee 的 number 参数被 coordinator 忽略（内部从 NetworkConfig 取 fee），enableTrading 无单位歧义。
- 验证：account check-types/lint/test(6) 全绿。Enable Trading 实跑 Task 3 testnet 验。
- 下一步：Task 3（Perps 写真实化 usePlaceOrder + 接门控）——**testnet 墙**。

## 2026-06-06 — Task 1 完成（Account 生产 TradingSigner）

- D-001 定 A（account 封装 hyperliquid-auth）。
- `account/infrastructure/viemAgentWallet`（Privy provider → viem WalletClient，从 apps/web 下沉）+ `account/ui/useTradingSigner`（`useHyperliquidAuth` 取 master/agent，网络切换重建）。apps/web `PerpsWriteTracer` 简化为消费 `useTradingSigner`。
- **收割**：TD-019 关闭（viem WalletClient 直接 assignable，去掉 cast）；TD-017 解决（切网重建 signer → perps memo 级联重建，Task 3 testnet 终验）。
- 验证：account check-types/lint/test(2) 全绿、全量 typecheck 净增 0（仍 TD-015 既有 15）。
- 下一步：Task 2（Account 门控 Ready/WrongRole/Enable Trading）。

## 2026-06-06 — 计划起草

- P0 收官后据蓝图起 P1。范围（大佬拍板）：**Account 生产化 + Perps 写真实化**，退役写 tracer + 收敛 write 双份；Portfolio / Perps read 迁移 / Funds 推 P2。
- 关键先决：`decisions.md` D-001（account 封装 hyperliquid-auth vs 吸收）开工前定，倾向 A（封装）。
- 状态：**未开工**，待独立 worktree + D-001 确认后从 Task 1 起。
- 收割目标：TD-017（网络切换重建）关闭、TD-018 写部分关闭、TD-016 write 双份收敛、TD-019 评估。
