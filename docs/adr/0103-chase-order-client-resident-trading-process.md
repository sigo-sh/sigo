---
status: accepted
date: 2026-08-18
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0103: Chase 是客户端常驻交易进程

- 状态：Accepted（2026-08-18）
- 日期：2026-08-18
- 关联票据：[SIGLA-73 Chase 追价单](https://linear.app/forsigner/issue/SIGLA-73)、[SIGLA-130 ADR 决策定案](https://linear.app/forsigner/issue/SIGLA-130)、[SIGLA-139 ALO modify spike](https://linear.app/forsigner/issue/SIGLA-139)、[SIGLA-381 Chase 空态与风险披露](https://linear.app/forsigner/issue/SIGLA-381)
- 关联 ADR：[0008](./0008-single-websocket-multi-context-decode.md)（HL 实时连接）、[0009](./0009-downstream-client-tactical-ddd.md)（下游客户端战术 DDD）、[0031](./0031-realtime-feed-mechanism-in-shared-kernel.md)（机制下沉、状态不下沉）、[0032](./0032-order-submit-feedback-toast-http-bound.md)（提交结果未知）
- 领域语言：[`contexts/perps/CONTEXT.md` 的「追价单（Chase Order）」](../../contexts/perps/CONTEXT.md#追价单chase-order)

## 背景

Chase 看起来像下单面板里的另一种订单类型，但 Hyperliquid（HL）并未发布 `chase` exchange action，`@nktkas/hyperliquid` SDK 也没有对应方法；协议只提供 Chase 所需的普通 `order` 与 `cancel` action。[HL Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types) 明确说明 Chase 运行在创建它的浏览器标签页内，最多同时运行五个；[Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint) 也没有定义 Chase action。因此 Chase 不是 HL 上的一张特殊订单，而是官方前端用一串 Post-Only 限价单实现的客户端行为。

这使 Chase 成为 Sigla 第一个**客户端常驻交易进程**：一旦启动，它必须持续读取 BBO、每秒决策，并用 `cancel` + `order` 把当前追价腿重挂到新价格。它不能建模成一次 repository 调用，也不能假设 HL 有可查询的 Chase 会话列表。

## 决策

### 1. Chase 机制跨交易 context 复用，状态仍由各 context 隔离持有

Chase 的 React-free 调度、定价、cloid 与会话状态机是零具体市场知识的共享机制，落在 `packages/shared-kernel/src/chase`；perps 与 spot 各自持有一个运行时实例，并注入本 context 的 BBO、精度、提交、撤单与 reconcile adapter。机制下沉、业务状态不下沉：两个交易 context 仍拥有各自的 market entity、`OrderSession` 与 exchange writer，互不横向依赖。

会话不持久化、不跨标签页或设备同步，也不由 `apps/server` 托管；刷新后不恢复运行中的会话，避免与盘口上仍存在的追价腿重复下单。web 壳只负责合并两个实例的只读投影、实施跨市场全局五单守卫，并按 market type 把终止动作路由回对应 runner。

Chase 会话不是新聚合。它是一段本地运行时状态；每一条追价腿仍是带 cloid 的真实 HL limit order，由所属交易 context 的唯一 `OrderSession` 维护提交到 WS/reconcile 之间的一致性。

### 2. 重定价采用撤单后重新下单

每次需要重定价时，先撤销当前追价腿，等待它进入终态，再提交下一条 `tif: "Alo"` 的追价腿；任何时刻最多只有一条腿可能 resting。我们不使用 `modify`。

`modify` 少一次 action，实测 address-based request 计数为 1（`cancel` + `order` 为 2），但它不具备 Chase 需要的失败安全性。SIGLA-139 在 testnet 实测确认：non-cross ALO modify 会取消旧 oid、以同一 cloid 创建新 oid；若新价格会 cross，HL 先取消当前 resting oid，再返回 `Post only order would have immediately matched`，最终 `openOrders` 为空。也就是说一次正常的盘口竞态会让 Chase 净丢腿。证据见 [`.scratch/chase-alo-modify/FINDINGS.md`](../../.scratch/chase-alo-modify/FINDINGS.md)。因此继续镜像官方采用撤单、等待权威终态、再以新 cloid 下单，不为节省一个 request 引入 modify 专属 oid 迁移与拒单状态机。

### 3. 追价腿走统一提交 seam

追价腿统一调用 `OrderSubmitter.submit`，不绕回 repository 自造轻量提交路径。该 seam 在写请求前固定 cloid、确保 writer 最多调用一次，并将结果收敛为 `accepted`、`rejected` 或 `unknown`；`unknown` 必须沿 ADR-0032 的原 cloid reconcile，不能生成新 cloid 盲重。

这条路径让每条腿进入 `OrderSession` 乐观态，并保留 Sigla builder code。循环只决定何时 place/reprice/stop，不复制提交受理、结果未知或 reconcile 的协议知识。

### 4. 停止循环与撤销挂单是两个动作

| 触发 | 客户端循环 | 当前追价腿 |
| --- | --- | --- |
| 全部成交 | 结束，标记已完成 | 已成交，无残留 |
| 用户主动终止 | 结束，标记已终止 | 主动撤销 |
| 关闭或刷新标签页 | 停止 | 保留在盘口 |
| 切换账号、钱包断连或失去交易能力 | 停止 | 保留在盘口 |
| 其它明确拒单 | 停止 | 保留在盘口 |

只有用户主动终止表达了“结束并清理”的意图，因此只有这条路径撤销残留腿。`beforeunload` 无法可靠完成异步签名与 exchange 请求，关闭/刷新只能提示风险，不能承诺撤单。其它被动停机也不应在身份或结果不确定时追加写操作。

残留腿不是孤儿状态：它是一张普通 HL limit order，在 Open Orders 读投影中可见、可由用户撤销。启动前的常驻风险披露收敛到 Chase 下单入口单点，说明“循环运行在当前浏览器标签页内”以及“停止后残留挂单可在 Open Orders 查看和撤销”；Chase 列表不重复展示同一常驻警告。确认弹窗继续承担提交前确认，运行期继续由全局风险横幅承接，不改变主动终止与被动停机的语义。

### 5. 与 HL 官方客户端的刻意偏离

| 偏离 | 决策理由 |
| --- | --- |
| 定价与数量计算使用 BigNumber，而非 JS `number` | 遵守本仓金融算术不变量，避免 tick、边界价与剩余量发生浮点漂移 |
| 每条追价腿携带 Sigla builder code | `order` action 协议支持 builder；Chase 应与 Sigla 其它普通订单保持商业路径一致 |
| 追价腿走 `OrderSubmitter` / `OrderSession` | 复用已有 cloid、提交结果未知与 reconcile 一致性边界，避免第二套交易写状态机 |
| 下单入口明示残留腿位于 Open Orders | 官方“运行在标签页内”的事实不足以解释停机后的真实挂单去向；启动前在下单入口单点补充文案，确认弹窗与运行期全局横幅分阶段承接风险，避免 Chase 列表同屏重复 |
| 分期先接 perps、再接 spot | SIGLA-140 已完成第二期接线；共享 runner 不复用 `PerpMarket`，spot 仍使用 `MAX_DECIMALS=8` 的独立精度规则 |

## 后果

- Chase 列表的数据源是本地运行时状态，不得照抄 TWAP 的服务端订阅/历史查询，也不存在跨设备权威列表。
- ChaseRunner 必须能注入 BBO、时钟、提交与撤单端口，以集成测试覆盖生命周期；React effect 不拥有循环状态机。
- 关闭页面、切账号或断连后，运行历史可丢，但真实追价腿仍由 HL Open Orders 保留；产品文案与主动终止行为必须始终维持这一区分。
- `apps/server` 不参与 Chase 调度或金融状态存储，继续遵守其不成为订单与成交权威源的边界。
- 官方“最多同时五个”由同一浏览器 Chase store 实施，Sigla 因此对 perps + spot 活跃会话做全局合计，而非每个市场类型各放五个。
