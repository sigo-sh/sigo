# 决策日志（ADR-lite）

本计划执行期的局部决策。影响多任务的长期决策请升级到 `docs/adr/`。

## D-001：strangler-fig，不大爆炸重构（2026-06-06）

新包与现有 `trade-core` + `apps/web/modules/perpetuals` **并存**，只切一条 flow 到新包，旧码原封不动。

**为什么**：现有 app（PR 10-12 的 B 形态码）能跑，dev server 已通（TD-004 已解）。一次性把全量迁进 A 包结构风险极高、且会长期红。tracer bullet 的价值是**用最小代价证明结构成立**，证明后再逐切片绞杀。

## D-002：读路径先行作为早期证明点（2026-06-06）

P0 先做「一个币种实时 mark price」读路径（Task 1-3），再做写路径（Task 4）。

**为什么**：读路径已能全深度验证 kernel→context→app 通线 + 边界 lint + 三层 React-free + 共享 transport，**无需**拖入 account/Privy/签名的重量。写路径作为第二证明点补全「全深度」。Task 3 末尾设硬暂停点，证明点不过就不往下烧。

## D-003：边界强制用 eslint-plugin-boundaries + package exports 双层（2026-06-06）

跨 context「只走 index」由 package.json `exports`（物理）+ eslint 规则（早报错）双重保证；「三层 React-free」由 eslint 禁 `react` import 保证。任务 0.3 必须**故意写违规 import 验证能拦**，否则边界形同虚设。

**为什么**：ADR-0007 的全部价值押在「边界硬、agent 越界即报错」上。规则不验证 = 没有规则。

## D-004：迁入 trade-core 代码用「复制副本」而非「移动」（2026-06-06）

Task 1-2 把 `safeBN` / `HyperliquidPriceFormat` / `PerpMarket` 等迁进新包时**复制**，不删 trade-core 原件。

**为什么**：旧码仍被现有交易页消费（strangler-fig 未切完）。删原件会连锁挂掉旧页。待该切片旧消费者全部切到新包，再在后续计划里删原件（届时记一条技术债追踪「双份待收敛」）。

## D-005：nonce 单调归 Account，不归 OrderSession（建 tracer 时修正，2026-06-06）

OrderSession 初版让 `register()` 预分配 nonce；写 ExchangeRepository 时发现 nktkas `ExchangeClient` 在**签名时经 `nonceManager` 回调自拉 nonce**，若 OrderSession 再预分配会出现两个 nonce 源 → 冲突。

**决定**：nonce 单调源**唯一归 Account context**（单账户 → 单调，喂给 ExchangeClient 的 `nonceManager`）。`OrderSession` 只拥有 **cloid 唯一 + 乐观生命周期 + reconcile**。

**影响**：这**细化**了 ADR-0009 对 OrderSession 「cloid 索引 + nonce 单调」的表述——nonce 实际归 Account。已改 OrderSession（去 `NonceManager` dep、`register()→{cloid}`）。后续应在 ADR-0009 补一句脚注。
