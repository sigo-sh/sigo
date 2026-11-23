---
status: accepted
date: 2026-10-30
supersedes: []
amends:
  - 0204-trading-write-receipt-disposition-finality-and-unresolved-attempt
superseded_by: []
amended_by: []
codified_in: []
---

# 0215. 交易写编排收口 account：`runTrackedWrite` + 带身份的未决写尝试账本

Date: 2026-10-30

## Status

Accepted（2026-10-30，大佬拍板「按你建议」：A 骨架 + B 语义，improve-codebase-architecture 会话产出）。

部分修订 [ADR-0204](0204-trading-write-receipt-disposition-finality-and-unresolved-attempt.md) 决策 3：未决写尝试从「按写目标的布尔锁」升级为「按写目标挂多条**带身份**的尝试」；登记 / 回读解除的编排从三家 context 收口到 account。ADR-0204 其余决策（处置枚举、`finality`、每壳一个写呈现生命周期）不变。延续 ADR-0187（回执分类归各 context，code 闭合集不变）· ADR-0008（解码与回读归各 context）。

## 背景

ADR-0204 落地后，perps / spot / outcome 各写了一遍同一条序列：离线预检 → 写口未就绪 → 提交 → catch + `classifyL1ActionFailure` → 读签名者（agent 失效判定）→ 分类回执 → `unknown` 即登记写目标 → 后台按 cloid 回读 → 得出结论解锁。约 955 行，重复件：账本结构接口 ×3、`signerOf` ×3、cloid → 写目标 WeakMap ×3、`lockUnresolvedVerdict` ×2。

重复已经漂成缺陷：

1. **晚到的回读解掉更新的锁**：只有 outcome 解锁前核对 cloid（`outcomeUnresolvedAttempt.ts`），perps `concludeChaseLeg` / 回执补查、spot `concludeSpotChaseLeg` / 补查都直接 `resolve(target)`。同一写目标上若又登记了一次未决，旧回读的结论会把新锁一并解掉——「`unknown` 永不重发」被绕开。
2. **换账户不清身份**：账本按 master 清空写目标，但三份 context 私有 WeakMap 里的 cloid 留着，切回原账户后可能被误读。
3. 账本是布尔集合：同一目标两次未决（并发提交、壳侧登记）只剩一个标记，较新那次先得出结论就解锁，而较早那次仍可能挂在 HL 上。

## 决策

### 1. 账本记录「尝试」，不是「目标」

`UnresolvedWriteAttempts`（account，仍是**同步纯 store**，不跑异步）：

- `register(target, { cloids? })` 返回 `UnresolvedAttemptHandle`（含 `conclude()`）。每个写目标挂一组存活尝试，**非空即未决**。
- `handle.conclude()` 只移除自己那一条：晚到的结论解不掉更新的尝试，较新的结论也解不掉仍不明的较早尝试。
- `concludeCloid(cloid)`：Chase 孤儿腿看守读到权威结论时按 cloid 结案（原三处 WeakMap 收进账本）。
- `latestCloid(target)`：最新一次尝试的 cloid（无身份的登记会遮住旧 cloid），供 outcome 显式重查（SIGLA-1570）。
- `resolve(target)`：用户确认「我已核实」——清掉该目标全部尝试。
- 换 master：写目标、尝试与 cloid 索引一次清空；旧账户的 handle 结案空转。
- `getSnapshot()` 形状不变（`ReadonlySet<string>` 写目标集），壳与 `useSyncExternalStore` 消费方零改动。

### 2. 一次写的编排归 account：`runTrackedWrite`

```ts
runTrackedWrite({
  isOnline, ledger?, target?,       // 无 ledger / target ⇒ 不登记
  writer?,                          // 缺席 ⇒ unavailable，不发请求
  submit, classify,                 // classify 吃共享的 WriteSettlement<TRaw>
  failureOf?,                       // 缺省 classifyL1ActionFailure
  cloidsOf?, readBack?,             // 身份与后台回读，均由 context 提供
}): Promise<TReceipt>
```

account 统一承担：离线 / 未就绪预检、catch 与失败三分、签名者读取（失败按 null，不吞结果）、回执 `unknown` 登记、后台回读与错误日志、Chase 孤儿腿（`ChaseStartupUnconfirmedError`，kernel 类型）**先于任何 await** 登记。context 只交：写目标 key、提交闭包、分类器、回读函数。

多腿一张回执的入口（outcome 全部平仓）用同一模块里的两块积木：`settleTradingWrite`（单腿提交 + 失败分类 + 签名者）与 `trackUnresolvedAttempt`（登记 + 后台回读）。

`lockUnresolvedVerdict` 移入 account，与 `WriteActionVerdict` 同处。

### 3. 留在各 context 的

写目标规则、回执分类器与 code 闭合集（ADR-0187 §2）、回读函数与回读策略（perps 有界时刻表 / spot 单次 / outcome 3×2s，ADR-0204「复用各 context 既有 recover」），以及「票据不后台解锁、只走显式重查」这类产品决策（outcome 票据不传 `readBack` 即表达）。

## Considered Options

- **通用回执流水线（spec 约 9 个钩子，含 recheck / 批量 / 多种回读模式）** — 否。为 outcome 一处 recheck 引入 `classify(v | null)`，产品决策（是否后台解锁）退化成一个容易被误翻的配置项；一处 bug 同时打三家。
- **账本驱动异步回读（注入 reconciler、AbortController）** — 否。账本从同步 store 变成异步任务的所有者，测试与生命周期都变重；回读由编排函数发起、结论经 handle 回写，同样拿到身份守卫。
- **只修账本、编排仍各写一份** — 否。能修掉缺陷 1–3，但每家约 40 行编排与 `signerOf` 仍重复，下一个写入口照样漂。
- **新登记覆盖旧登记（单条尝试）** — 否。较新结论会解掉仍不明的较早尝试，见背景 3。

## Consequences

- `@sigla/account` 公开面增：`runTrackedWrite`、`settleTradingWrite`、`trackUnresolvedAttempt`、`WriteSettlement`、`UnresolvedAttemptHandle`、`UnresolvedAttemptLedger`、`lockUnresolvedVerdict`；`UnresolvedWriteAttempts.register` 返回 handle。
- 删除：三家 context 的账本结构接口、cloid WeakMap、conclude 助手、`signerOf`、perps / outcome 的 `lockUnresolvedVerdict` 副本、outcome `runOutcomeSubmission`。
- 测试按 interface：account 一套编排与账本身份测试；各 context 只留写目标、分类器、回读与一条接线测试。
- 签名活路径：web 与 mobile 各自 testnet QA 跑通方可上生产。
