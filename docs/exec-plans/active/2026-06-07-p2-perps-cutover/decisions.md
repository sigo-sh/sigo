# 决策日志（ADR-lite）

## D-001：读阶段先于写阶段

Phase A（读）先做，Phase B（写）后做。理由：(1) 读迁移风险低（无签名/资金）；(2) 写 footer（强平价/Max/mid 滑点）依赖行情数据，读栈先就位写阶段更顺；(3) 读先 cutover 能早暴露共享 transport 多 channel（l2Book/trades/candles）的真实负载问题。

## D-002：trade-core 本期**不全删**（签名层边界）

P2 只删 **perps 专属、已无消费者**的 trade-core 副本。trade-core 仍承载 **Enable Trading / user-signed action 签名**（hyperliquid-auth → trade-core HyperliquidClient/PrivySignerBridge，含刚修的 TD-020 signatureChainId）。`@sigla/account` 当前封装 hyperliquid-auth（D-001 of P1 = A），未自持签名实现。

**含义**：trade-core 全删 = 把签名层也迁进 @sigla/account 之后的独立任务（P3+）。P2 删 trade-core perps 孤儿时**必须 grep 确认无 import**（含 hyperliquid-auth 路径）再删，避免连带砸签名。

## D-003：严格 strangler-fig，绝不 delete-first

每个面：新栈建 parity → TradePage 切换 → testnet 验无回归 → **才**删旧码。删前 grep 确认无消费者。P1 的教训（PerpsOrderForm 最小、删旧会回退）已证明 delete-first 危险——P2 写阶段必须先补齐 parity（杠杆/TP-SL/滑点/footer）再替换。
