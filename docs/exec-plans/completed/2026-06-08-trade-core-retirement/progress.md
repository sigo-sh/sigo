# Progress Log — trade-core 退役

按时间倒序记录（最新在上）。

---

## 2026-06-08 [执行会话 /goal]

- 完成 **任务①**（commit 72436b3）：networkConfig/Network repoint → shared-kernel；useSwitchNetwork 脱 useTradeCore 脊椎。headless，typecheck+eslint baseline 绿。
- 完成 **任务②**（commit 5b913ce）：candle 中立原语下沉 shared-kernel/market-data（Candle/CandleFeed + 测试）；TradingView datafeed 改消费 CandleFeed + 本地 tvResolution，脱 useTradeCore().client。typecheck+测试绿。
- 完成 **任务③**（commit bd596c8）：hyperliquid-funding 溶解进 @sigla/funds（domain/depositAmount+DepositError、infra/DepositExecutor、ui/useDeposit）；删整包；apps/web repoint + 清 tsconfig/vitest 遗留。funds 17 测试绿，typecheck+eslint baseline 绿。
- **发现（改变 ④ 安全性质）**：`@sigla/hyperliquid-auth` + `@sigla/account` 新栈是**建在 trade-core 之上的 facade**——`HyperliquidAuthProvider` 吃 `tradeCore` prop，`OnboardingCoordinator` 包 trade-core `client`，从 trade-core 引 WalletState/WalletSource/asAddress。故 ④ = 把签名/onboarding/client 核迁进 account 的**跨 3 包签名关键路径重建**，且 master-签 approveAgent vs agent-签 trade 的身份区分等 HL 非典型细节无法 headless 验证（项目 #1 硬规则：HL 签名码必须 testnet 验证）。
- 阻塞：④⑤⑥ 是项目设计的 🔴 live-gated 层；是否在无 testnet 下做不可运行验证的签名核重建 = 用户风险裁决。
- 下一步：见 decisions D-208，待用户裁决。

## 2026-06-08 [执行会话 /goal —— 续：④⑤⑥ 完成，trade-core 删除]

用户裁决：彻底清理 trade-core（option A 框定为「为 testnet QA 准备分支」）。已完成全量 cutover（commit 34acc5a）。

- 完成 **④ auth 脊椎**：cycle-free 解法定案 = hyperliquid-auth 自包含（吸收 trade-core auth 核进 `src/backend/`，建在 shared-kernel hl-acl 上，删 `tradeCore` prop）。apps/web 删 TradeCoreProvider/useTradeCore + 5 个冗余 auth hook，repoint CTA/settings/useEnableTrading/useReadyAddress。
- 完成 **⑤ perps 读 cutover**：useUniverse/useAccountSummary 改薄适配 @sigla/perps。
- 完成 **⑥ 删包**：packages/trade-core 删除，全仓零 @sigla/trade-core 引用；apps/web + hyperliquid-auth 配置清理；parity oracle 随包删（D-207 落定）。
- 迁测：funds 17 + hyperliquid-auth backend onboarding 派生 9 + 既有 26 + account 6；apps/web 受影响测试全部 repoint。
- **验证**：typecheck baseline ✓ / eslint baseline ✓ / 单测 ✓（唯一失败 = AppAuthProviders `privy.appId` env 解析断言，**预存**，与本次无关）。
- **🔴 未完成项 = LIVE QA GATE**（不可 headless 验，需 testnet write-then-run）：
  1. Privy embedded/external → `approveAgent`（master 签）/ `approveBuilderFee` → HL testnet 跑通
  2. 下单 / 撤单（agent 签）签名身份正确
  3. 网络切换 testnet/mainnet endpoint 正确（D-004 防回归：无连/签生产）
  4. 入金（funds bridge）链路
  5. TradingView K 线（shared-kernel candle）历史 + 实时 tick
- 状态：代码级目标达成（trade-core 完全清理）；合并前须过上述 testnet QA。

## DONE @ 2026-06-08

LIVE QA GATE 已由大佬在 testnet 跑通验证（Privy→approveAgent/approveBuilderFee、下单/撤单、网络切换、入金、TradingView K线）。trade-core 完全清理目标达成并验证，计划归档。
