# FINDINGS — 账户 WS channel 选型实测（ADR-0015 #04）

> **状态**：5 维全部实测完成（真实 testnet 账户，含一笔 ETH 挂单→撤单实操）。
> **脚本**：[`account-ws-channels.mjs`](./account-ws-channels.mjs)（参数化地址、可重跑；`--reconnect` 测 dim 4）
> **实测账户**：`0x7FEA6971Eb1663623690Edbb779a05DD9440d824`（testnet，2 持仓 SOL/ETH、194 fills；dim 5 临时挂 ETH 0.1@1700 后撤）
> **日期**：2026-06-10
> **文档判官**：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions>

## TL;DR —— 推荐：细 channel 组合，**聚合 webData3 出局**

选 **`clearinghouseState` + `openOrders` + `userFills`（+ 可选 `orderUpdates`）** 三/四条细 channel，
**不用** `webData3`。理由不是频率权衡，而是**字段覆盖一票否决**：

> **webData3 根本不携带 持仓 / 挂单 / 成交。** testnet 实测其 `data` 仅 `{ userState, perpDexStates }`：
> - `userState` = 账户抽象元数据：`{agentAddress, agentValidUntil, cumLedger, serverTime, isVault, user, dexAbstractionEnabled, abstraction:"unifiedAccount"}`——**无 marginSummary / assetPositions / openOrders / fills**。
> - `perpDexStates` = 226 个 per-dex 条目，每个仅 `{ totalVaultEquity }`——**无任何持仓**（全量扫描 `assetPositions` 命中 index = -1）。
>
> 即 webData3 面向「多 dex vault equity + 账户抽象状态」，**不是** webData2 时代那种「前端账户聚合」。
> 拿它替三个账户查询 = 字段全缺，方案在第一关淘汰，无需进入频率/延迟比较。

细 channel 与现有三个 `/info` 查询**近乎 1:1 同形**，迁移成本最低（见 dim 3）。

---

## 实测维度

### dim 1 — 推送频率与触发条件（空闲是否仍推）

两类 channel 行为泾渭分明：

| 类别 | channel | 空闲行为 | 实测间隔 |
|---|---|---|---|
| **定时快照（timer-driven）** | `clearinghouseState` / `openOrders` / `webData3` | **空闲仍推**，每 ~5s 一帧全量状态 | median ~4.97s（min 1.3s 为初始连发，max ~5.26s） |
| **事件驱动（event-driven）** | `userFills` / `orderUpdates` | 空闲**不推**；仅 连接/重连快照 + 新事件 | userFills：连接时 1 帧；orderUpdates：本窗 0 帧（账户无订单活动） |

> 工程含义（喂 #05）：`clearinghouseState`/`openOrders` 自带 ~5s 全量自刷新——**WS 健康 = 持续收到这些周期快照**，
> 据此可停掉轮询；周期快照中断 = 判定断线、恢复轮询 fallback。`userFills`/`orderUpdates` 只在有新成交/订单变化时来。

### dim 2 — 首条消息快照语义（isSnapshot）

| channel | 首条 isSnapshot | 说明 |
|---|---|---|
| `userFills` | **`true`** | 与文档一致（"the first message has isSnapshot: true"）；重连再次 `true`（见 dim 4） |
| `clearinghouseState` | 无该字段（`null`） | 每帧都是全量状态，无需快照标记 |
| `openOrders` | 无该字段（`null`） | 同上 |
| `webData3` | 无该字段（`null`） | 同上 |
| `orderUpdates` | 未观测（本窗 0 帧） | 待 dim 5 订单活动确认 |

### dim 3 — 字段覆盖 / 与现 DTO 映射成本

| 细 channel | `data` 形状 | 对应现 `/info` 查询 | 映射成本 |
|---|---|---|---|
| `clearinghouseState` | `{ dex, user, clearinghouseState: { marginSummary, crossMarginSummary, crossMaintenanceMarginUsed, withdrawable, assetPositions[], time } }` | `accountSummary`（POST `clearinghouseState`） | **零语义差**——内层 `clearinghouseState` 即 POST 返回体；剥一层 `.clearinghouseState` 即可 |
| `openOrders` | `{ dex, user, orders[] }` | `openOrders`（POST `openOrders`） | 剥一层 `.orders`，即现 DTO 数组 |
| `userFills` | `{ isSnapshot, user, fills[] }`，fill 字段 `{coin,px,sz,side,time,startPosition,dir,closedPnl,hash,oid,crossed,fee,builderFee,tid,cloid,feeToken,twapId}` | `userFills`（POST `userFills`） | 剥一层 `.fills`；字段含 `builderFee`/`cloid`/`twapId` 全齐 |

> 对比 webData3：`{ userState(账户抽象元数据), perpDexStates[226]{totalVaultEquity} }`——**三个查询所需字段一个都没有**。

### dim 4 — 断线重连行为（重连补快照吗）

`--reconnect` 在 +18s 主动断连、+20s 重连。实测：**重连后每个 channel 立即重发全量快照**——
`webData3`(+21.05s) / `clearinghouseState`(+21.10s) / `openOrders`(+21.10s) 重推全量，`userFills`(+21.19s)
**再次 `isSnapshot: true`**。

> 工程含义（喂 #05）：重连即「以快照重建」，无需手动补拉；`userFills` 的 `isSnapshot:true` 是重建去重的天然信号
> （重连快照覆盖、不 append）。无丢事件导致脏状态的风险——重连后整表被服务端全量盖写。

### dim 5 — 下单 → 推送端到端延迟

实测：挂一笔 ETH 卖单 0.1 @ 1700（远离市价、挂住）；订阅后约 +17s 由用户撤单。时间线：

| 时刻 | channel | 事件 |
|---|---|---|
| +1.06s（连接） | `openOrders` | **快照即含该挂单**（1 单）——openOrders 订阅快照带 resting orders |
| +1.06s（连接） | `orderUpdates` | **无**——orderUpdates **不在订阅时补发已挂订单**（纯事件流，撤单前 0 帧） |
| +18.11s（撤单） | `orderUpdates` | 推 `[{order: ETH A, status:"canceled"}]`（WsOrder[]） |
| +18.11s（撤单） | `openOrders` | **同帧** 1→0，且为**事件触发推送**（非等下一个 ~5s 周期 tick——上一帧在 +13.46s） |

要点：
- **撤单事件在 `orderUpdates` 与 `openOrders` 同一帧到达**（+18.11s），用户操作 → 推送亚秒级。
- **`openOrders` = ~5s 周期快照 + 订单变更时事件触发额外推送**（两者叠加）——既给基线全量、又秒级反映变更。
- **`orderUpdates` 纯事件、且订阅时不补 resting 快照** → 「当前挂单」初始状态必须靠 `openOrders`（或 clearinghouseState）；
  orderUpdates 只是补充「每次状态转移」的事件流。
- webData3 / clearinghouseState 同帧也推了，但其载荷不含订单 → 对订单状态无意义（再次印证 dim 3 的字段覆盖结论）。

> 工程含义（喂 #05）：**`openOrders` 单 channel 即可承载 openOrders 查询**——快照带当前挂单 + 变更时事件秒级推送，
> 不需要再叠 `orderUpdates`（YAGNI）。仅当将来要「逐次状态转移时间线」（如部分成交轨迹）才引 orderUpdates。

---

## 对 #05 的落地建议（账户数据 WS→RQ）

1. **订阅三细 channel**（经 ADR-0008 共享 transport）：`clearinghouseState` → `accountSummary` query、
   `openOrders` → `openOrders` query、`userFills` → `userFills` query。各自 `setQueryData`（剥一层即现 DTO，select/entity 归一化保留）。
   `openOrders` 实测既给 ~5s 周期快照、又在挂/撤/成交时**事件触发秒级推送**（dim 5），单 channel 即够——**不叠 `orderUpdates`**（YAGNI），
   仅将来要逐次状态转移时间线再引。
2. **轮询降级**：以「持续收到 `clearinghouseState`/`openOrders` 的 ~5s 周期快照」为 WS 健康判据，健康时停 refetchInterval；
   周期快照中断 → 恢复轮询。重连由服务端全量快照重建（dim 4），`userFills` 用 `isSnapshot:true` 去重。
3. **不碰 webData3**：它不解决账户数据问题；若将来要「多 dex vault equity / 账户抽象状态」再单独引。
4. 钱包未连接（无 addr）不订阅、不轮询，保留现行 `enabled` 语义。

## 文档与实测出入

- 文档把 `clearinghouseState` / `openOrders` 列为可用 WS 订阅类型（带可选 `dex`）——实测确认可订阅、且周期推送，
  **纠正了「这两者只能 POST /info」的早期印象**。
- 文档未写明各 channel 的空闲推送频率——实测补全：定时类 ~5s、事件类仅事件触发（见 dim 1）。
- 文档对 webData3 仅笼统说 "user state, perp dex states, vault equity, vault information"——实测确认其**不含**
  clearinghouse 持仓/挂单/成交，澄清了「webData3 = 前端账户聚合」的误解（那是已废弃的 webData2 语义）。
