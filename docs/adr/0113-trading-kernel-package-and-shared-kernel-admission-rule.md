---
status: accepted
date: 2026-08-31
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0113: 交易共享机制归 `packages/trading-kernel`，并给 shared-kernel 立可机检的准入判据

- 状态：**Accepted**（2026-11-17，推荐项 B；按现体量修订迁移面与判据口径，见 [ADR-0323](./0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) §1–§2。本文体量数字为 2026-08-31 快照，以 0323 为准）
- 日期：2026-08-31
- 决策者：founder
- 关联体检：全仓架构体检（2026-08-31，`6fda31888`），压力点 01
- 关联 ADR：[0007](./0007-bounded-context-per-package-vertical-slice.md)（四桶判据）、[0025](./0025-classify-market-in-shared-kernel-app-dispatch.md)（`classifyMarket` = 协议 VO）、[`0031-realtime-feed-mechanism-in-shared-kernel`](./0031-realtime-feed-mechanism-in-shared-kernel.md)（**机制下沉、状态不下沉**——本 ADR 沿用其判据并补一条，不推翻）、[0102](./0102-directory-four-buckets-and-slicing-constitution.md)（四桶宪法 + 「不配机检闸就不立规」）、[0103](./0103-chase-order-client-resident-trading-process.md)（chase 落 shared-kernel）、[0107](./0107-order-ticket-controller-as-trading-context-order-interface.md)（order ticket 收敛为 context interface）

> ⚠️ 引 0031 请**带文件名**：`0031` 号被两篇占用（`0031-outcome-order-panel-two-token-and-mirror-spot-stack` 与 `0031-realtime-feed-mechanism-in-shared-kernel`），`0103` 被两篇占用（`0103-chase-order-client-resident-trading-process` 与 `0103-order-size-single-source-and-book-level-fill`），`0107` 被三篇占用。裸写号会指错。

## 背景

`@sigla/shared-kernel` 的定位是**技术底座**（CONTEXT-MAP：「`shared-kernel` 属技术共享 → `packages/`」）。2026-08-31 全仓体检实测，它 4940 行非测试源码里有 **1620 行（33%）是交易专属机制**：

| 子目录 | 非测试行数 | 内容 |
|---|---:|---|
| `chase/` | 1176 | `ChaseRunner` 743 + `chaseFailurePolicy` + `chasePriceDecision` + `chaseCloid` + `chaseBoundary` + `chaseStart` + `chaseNotices.types` |
| `order-ticket/` | 329 | `createOrderTicketReducer` + `SideVerdict` 类型 |
| `slippage/` | 115 | `HyperliquidSlippagePolicy` |

**每一条的入场都是合规的，本 ADR 不重审任何个案**：`0031-realtime-feed-mechanism` 立了「零 context 领域判断的纯机制 → 下沉 kernel」判据；[0103](./0103-chase-order-client-resident-trading-process.md) 据此把 chase 判为「零具体市场知识的共享机制」；[0025](./0025-classify-market-in-shared-kernel-app-dispatch.md) 把 `classifyMarket` 判为协议 VO；[0107](./0107-order-ticket-controller-as-trading-context-order-interface.md) 把下单票收敛成 context interface、reducer 作为私有 implementation 留在 kernel。

问题不在个案，在**判据的形状**与**总量无人看管**：

**1. 判据只问「够不够中立」，不问「谁在用」。** 任何两个交易 context 共用的东西都能通过。实测消费者集合——

| 导出 | perps | spot | outcome | apps/web | 非交易消费方 |
|---|---:|---:|---:|---:|---|
| `ChaseRunner` | 51 | 11 | 0 | 0 | **0** |
| `decideChasePrice` | 10 | 2 | 0 | 2 | **0** |
| `chaseBoundary` | 4 | 0 | 0 | 22 | **0** |
| `createOrderTicketReducer` | 2 | 2 | 2 | 0 | **0** |
| `HyperliquidSlippagePolicy` | 0 | 0 | 0 | 0 | **0**（零外部消费者，见 Consequences） |

对照 `classifyMarket`（0025 判定的协议 VO）：perps 6 · spot 19 · outcome 9 · **apps/web 8**——它确实被交易面之外的壳级派发消费，性质与上表五条不同。

**2. `.` 门是 16 个消费方的同一份 Published Language。** 11 个业务 context + 2 个 UI 壳 + 3 个横向包都声明了 `@sigla/shared-kernel` 依赖。而非交易 context 实测只用一小撮稳定核：

```
staking     Address · createExchangeClient · networkConfig · NetworkConfig · NumericInput · safeBN
lending     asAddress · createExchangeClient · networkConfig
vaults      Address · asAddress · createExchangeClient · isValidAddress · networkConfig · NetworkConfig · NumericInput · safeBN
leaderboard asAddress · isValidAddress · Network · networkConfig
funds       Address · asAddress · createExchangeClient · networkConfig · NetworkConfig · Numeric · NumericInput · safeBN
portfolio   Address · Numeric · safeBN · safeBNNullable
```

六个非交易 context，零次触及 chase / order-ticket / slippage。

**3. 这种漂移没有任何闸看得见。** 三把架构棘轮当前都是零存量，但它们都不管这件事：`arch:context-layer-root` 只扫 `contexts/`；`arch:dir-shape` 刚扩到 `contexts/*/src`（本 ADR 前一 commit），同样不扫 `packages/`。shared-kernel 的准入判据至今**只活在 ADR 正文里**——而 [0102](./0102-directory-four-buckets-and-slicing-constitution.md) 立的规矩是「每条硬规都必须配机检闸，写入即报错，否则不立规」。指令层对目录规则的实测合规率是 0/53，这条不该例外。

### 一条必须先证伪的常见论证：bundle 成本

`chase/` + `order-ticket/` + `slippage/` 三块的**全部**外部 import 只有 `bignumber.js`（8 处，另 3 处 `vitest` 在测试里）。零 React、零 zustand、零 `@nktkas/hyperliquid`。

所以「barrel 把交易机制拖进 staking 的产物」这条论证在本仓**不成立**——它们是纯函数与纯类，tree-shaking 拿得掉。（对照：`apps/server` 禁用 `.` 门的真实理由是 barrel 会拖 React/zustand，那是 `feeds/`、`hl-acl/` 的问题，不是这三块的。）

**真实成本只有两条**：① 评审面——改交易机制的 API 会波及一份 16 个消费方共用的 Published Language；② 落点判断——新人或 agent 拿到「perps 和 spot 都要用的下一个交易机制」时，现有判据会把它继续推进 shared-kernel，因为它**确实**中立。第二条才是复利的那条。

## 决策（推荐项 B：拆 `packages/trading-kernel`）

### 1. 新建横向包 `@sigla/trading-kernel`（`packages/` 第 8 包）

迁入 `chase/` + `order-ticket/` + `slippage/`（1620 行）。留在 `shared-kernel` 的是它本来的四件事——**协议 · 传输 · 数值 · 网络**：`hl-acl` · `feeds` · `market-data` · `price` · `cloid` · `money` · `network` · `address` · `storage` · `api` · `market`(`classifyMarket`, 0025) · `testing`。

依赖方向（不新增横向耦合）：

```
trading-kernel → shared-kernel
perps / spot / outcome → trading-kernel
apps/web（交易面） → trading-kernel
非交易 context（staking/lending/vaults/leaderboard/funds/portfolio/account/prediction）→ 不声明该依赖
```

`0031-realtime-feed-mechanism` 的「机制下沉、状态不下沉」原样继承：runner 实例仍由各交易 context 各持一个，`trading-kernel` 只发布类与纯函数，**不持状态、不开 transport、不认识具体市场**。

### 2. 准入判据补第二问（本 ADR 的真正产出）

原判据（`0031-realtime-feed-mechanism`）问一件事：

> 解码/机制是否需要「哪些 key/字段是本 context 的」领域判断——需要 → 留 context；不需要（纯机械）→ 进 kernel。

本 ADR 保留它，并补第二问，两问都过才进 `shared-kernel`：

> **消费方是否跨越交易面之外？** 若某机制的消费方集合 ⊆ {交易 context, 壳的交易面}，它属于 `trading-kernel`，不属于 `shared-kernel`——哪怕它完全中立。

一句话记法：**中立决定它能不能共享，消费面决定它共享给谁。**

### 3. 配机检闸 `arch:kernel-admission`

按 [0102](./0102-directory-four-buckets-and-slicing-constitution.md)「不配机检闸就不立规」，本判据落成探针：对 `shared-kernel/src/` 每个子目录，经 `index.ts` 反查其导出符号，再算全仓消费方集合；**若集合非空且 ⊆ 交易面，报红**并指向 `trading-kernel`。

- 空集不算通过（零消费者是另一类问题，见 Consequences）。
- 豁免走脚本内白名单 + 逐条理由，**且带 cap**——同 `arch:dir-shape` 的 `CATALOGUE_DIRS`：没有 cap 的豁免＝白条。
- 闸随实现票落地，不在本 ADR 内。

## 为什么（real trade-off）

选 B 而不是 A（维持单包、只补判据），代价与收益都要说实话：

- **收益不是性能，是落点的可推断性。** 上面已证伪 bundle 论证。B 的真收益是：`packages/` 的名字本身就回答了「下一个交易机制放哪」，不需要先读三篇 ADR。ADR-0102 把「agent 寻路优先——目录名即语义、落点可推断」列为判官排序第一条，B 直接服务这条。
- **代价是多一个包**：8 个横向包比 7 个多一份 package.json / tsconfig / vitest 配置与一次 CI 编译单元；`trading-kernel` 自身也会有准入压力（它同样需要被闸看着，判据是「≥2 个交易 context 消费」）。
- **B 不解决压力点 03。** `apps/web` 有 22 处直接引 `chaseBoundary`——搬完包只是把这 22 处的 import 换个名字，壳直接消费追价边界语义这件事本身不变。别把 B 当成那条的修复。

## 考虑过的方案

**A. 维持 shared-kernel 单包，只补第 2 条判据 + 闸。** 成本最低（零文件搬迁），且闸一样能拦住下一次漂移。否决理由：判据只活在闸的报错文案里，包名仍在说「这是技术底座」而里面 33% 是交易机制；落点可推断性没有改善。**若大佬认为多一个包的固定成本不值，A 是诚实的次优解**——它保住了「拦住下一次」，只是没有回收这一次。

**C. 立 `contexts/trading-core` 作为上游业务 context（同 `account` 的 Supplier 模式）。** 否决：它没有自己的 bounded context 语义——无 universe、无账户、无写权威、无 aggregate。做成 context 会诱使它长出状态，与 `0031-realtime-feed-mechanism` 的「状态不下沉」正面冲突。另：`packages/trade-core` 是 2026-06-08 strangler-fig 拆掉的上帝包（CONTEXT-MAP 记载），**名字复用会被读成回潮**，若最终选 C 也必须换名。

**D. 各交易 context 各自镜像一份 chase。** `0031-realtime-feed-mechanism` 与 [0103](./0103-chase-order-client-resident-trading-process.md) 已明确否决 copy-paste（perps/spot 的 `MidsFeed`、`createRafAppend`、reconcile 接线曾各存一份，正是被这两篇收编的）。不重开。

## Consequences

**迁移面（实测，若选 B）**：47 个文件 / 41 条 `@sigla/shared-kernel` import——`contexts/perps` 30 · `apps/web` 9 · `contexts/spot` 7 · `contexts/outcome` 1 · `apps/mobile` 0 · `apps/server` 0。两个非交易壳零改动。

**要同步修的文档与闸**：CONTEXT-MAP 包清单（横向 7 包 → 8 包）、[0102](./0102-directory-four-buckets-and-slicing-constitution.md) §2「packages/ 目标态 7 包」需 amend、`tooling/` 与 `packages/` 判据表述不变。

**顺带暴露、不在本 ADR 处置（报告，不动）**：

1. `HyperliquidSlippagePolicy`（115 行）**零外部消费者**，只被自己的 `slippage/index.ts` 再导出。迁移前应先判定它是不是 dead code——若是，正确动作是删，不是搬。
2. `apps/web` 22 处直接引 `chaseBoundary`：壳直接消费追价边界语义，属体检压力点 03（壳内业务逻辑下沉）的样本。
3. `contexts/perps/src/headless/hooks/useElementSize.ts` 用 `ResizeObserver`（DOM-only）却住在号称平台中立的 `headless/` 层，属压力点 04 的实证样本。

**未决**：`arch:kernel-admission` 探针的实现票；以及 `trading-kernel` 自身的准入判据是否需要独立的第三问（当前拟为「≥2 个交易 context 消费」，实现期实测校准）。
