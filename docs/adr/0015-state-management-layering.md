---
status: accepted
date: 2026-06-10
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 状态管理分层：URL / RQ / 行情层 / UI store / 局部

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-10，`/grill-with-docs` 会话产出）

> ⚠️ **部分被 [ADR-0018](./0018-active-market-as-platform-neutral-state-url-as-adapter.md) supersede**：下表「URL 行」的「当前交易对 pair → 路由参数当真值、store 不复制」已改判——当前交易对升级为 perps application 的平台中立 `activeMarket` store 当真值、URL 降级为 web 双向 adapter（决定性新维度：未来 native App 无 URL）。本表其余各层归属不变。

## 决策

全应用状态按**来源 × 频率**分层，每类状态有且只有一个归属。归属判据一句话：**高频 × 无身份（市场公共数据）→ 行情层；低频 × 有身份（账户数据）→ React Query；客户端跨组件协作态 → zustand 小 store；其余局部 useState；「刷新/分享应还原」的归 URL**。WS 只是传输方式，不决定归属。

| 层 | 内容（例） | 承载 | 关键纪律 |
|---|---|---|---|
| URL | 当前交易对 pair、可分享页签 | 路由参数 | store 不复制一份，避免双源 |
| ① 服务器低频快照 | meta/universe、accountSummary、openOrders、userFills | React Query | 账户流改 WS 推送 `setQueryData`；轮询只做 WS 断线 fallback |
| ② 服务器高频流 | l2Book、trades、allMids、activeAssetCtx | zustand vanilla `createStore` per-channel + rAF 合帧，落各 context `infrastructure/` | 见下「行情层」 |
| ③ 跨组件 UI 协作态 | orderDraft、orderBookSettings、coinFavorites | zustand 小 store，per-context（`ui/stores/`） | 见下「准入判据」 |
| ④ 单组件交互态 | 弹窗开关、hover、输入中间值 | useState | 永远局部，默认起点 |
| （事务态） | 下单提交往返 | `useMutation` + `OrderSession`（application 层） | ack 后生命周期交 WS→RQ，不建独立 session store |

### 行情层（②）

- **承载**：每个 channel 一个 zustand vanilla `createStore`（不挂 React 树），由 context 的 runtime（如 `perpsRuntime`）持有，WS 解码回调写入。store 在 `infrastructure/`，React-free 铁律天然满足；UI 经 `useStore(store, selector)` 订阅。
- **rAF 合帧**：WS 回调写 store 但**通知订阅者经 requestAnimationFrame 坍缩**——一帧内多条推送只触发一次 React 渲染。把「推送频率」和「渲染频率」解耦是本层存在的理由。合帧策略按 channel 语义分两种：
  - **latest-wins**（l2Book / allMids / activeAssetCtx）：中间帧可丢，flush 时只取最新值；
  - **追加流**（trades）：中间推送不可丢，rAF 期间 buffer 累积、一帧 flush 一批。
- **写侧派生**：聚合 / spread / 累计深度 / imbalance 等读模型派生在 rAF flush 时**写侧算一次**，store 发布成品快照（如 `AggregatedBook` 读模型）；叶子 selector 只做切片，不在 N 个叶子重复算。同时满足「派生别在 UI 裸算」铁律（派生归 domain 读模型 / calculator，store 只搬运）。
- **叶子细粒度直订**：组件 props 只传身份（coin / market），不传数据流。谁用谁订：OrderBookList 订 levels 切片、PriceBar 只订 lastPx/spread、持仓行只订自己 coin 的 markPx。一条 trade 推送只渲 PriceBar，不动盘口列表。可测性靠替换 runtime 注入 store，不给组件加 props 逃生门。
- 底层连接仍是 ADR-0008 的唯一 `HyperliquidTransport` refcount fan-out，本 ADR 不改线缆层，只改「解码后的数据落在哪、怎么进组件」。

### React Query 边界（①）

- 账户数据（positions / openOrders / fills）从 5s 轮询升级为 **WS 推送 → `setQueryData` 写进对应 query**；轮询保留为断线 fallback。账户流是秒级低频，`setQueryData` 无性能压力；所有账户读保持「RQ hook 单一出口」，保留 enabled / invalidate / devtools 生态。
- HL 文档引证（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions ）：
  - `l2Book`：“Snapshot feed, pushed on each block that is at least 0.5s since last push”（单 coin 上限 ~2Hz）；
  - `userFills`：首条消息 `isSnapshot: true`，可作重连快照源；
  - 用户侧可用 channel：`orderUpdates` / `userFills` / `userEvents` / `clearinghouseState` / `webData3`（聚合）。具体选型（细 channel 组合 vs `webData3` 聚合）落地时按该文档页核实后定，不凭记忆——本仓早期笔记写的 `webData2` 已被文档的 `webData3` 取代，即是教训。

### UI store 准入判据与 persist 政策（③④）

1. **默认局部**：状态先 `useState`；只有当「第二个**非父子关系**的组件需要读/写它」时才升级进 zustand store（`useOrderDraft` 即此判据的合格先例：盘口点价 ↔ 下单面板）。弹窗开关、hover、输入中间值永远局部。
2. **persist 只准用于用户偏好**（设置 / 收藏 / 主题）；禁止 persist 业务数据和流程态——流程恢复用服务端状态重建（如 walletState 查询），不信 localStorage。
3. **每个 store 单一职责 + 具名 action**；禁 `setX(Partial<State>)` 任意写后门（状态变更必须可追溯）。

### god store 废除

`apps/web/src/app/state/global.ts` 按领域归位后删除：

- onboarding / disclaimer / 签名流程字段 → `hyperliquid-auth`（或 `app/auth`）内显式状态机 store；
- `accountName` / `subAccountId` → `account` context（领域状态，非壳状态）；
- `lang` / `remoteMessages` / `initialTitle` → i18n（ADR-0012；`remoteMessages` 疑似 Lingui 迁移后 dead state，拆解时核实报告）;
- `network` → `navigator.onLine` 的 `useSyncExternalStore`，不需要 store；
- `localChains` / `walletInstallGuide` → wallet 模块（顺带补 `unknown` 类型）。

### 事务态（OrderSession）

`useMutation` 只覆盖「提交 → ack」窗口（isPending 禁按钮、onError toast）；`OrderSession` 聚合（ADR-0009）在 application 层编排提交（cloid / nonce / 防重复 / TP-SL 子单）。HL ack 亚秒级、且 openOrders/fills 已走 WS→RQ，订单表秒内自动出现，故**不建独立 session store**（YAGNI）；产品真需要「部分成交进度」级 in-flight UI 时再升级为 cloid-keyed store。

## 为什么

交易页的硬约束是「CPU 不能高」，而 CPU 的头号来源是**推送频率 = 渲染频率的 1:1 耦合**：原实现每个订阅 hook 内部 `useState`，每条 WS 推送触发一次组件渲染，同 channel 多订阅者各自 setState 重复渲染；且面板父级订阅整份快照后 props 下传，一条 trade 推送渲染整棵面板子树。行情层 + rAF 合帧 + 叶子直订把渲染面收敛为「每帧最多一次 × 只渲用到该字段的叶子」，是机制保证而非 React Compiler 兜底。

Rejected alternatives：

- **行情进 React Query（setQueryData）**：RQ cache 为请求/响应语义设计，高频写触发 cache 通知 + structural sharing 纯开销，devtools 全是噪音，节流仍要自己包——语义错配。
- **手写外部 store + useSyncExternalStore**：可行但 selector 缓存 / equality / tearing 防护全要自己写对，属于易错轮子；zustand vanilla 就是这层的成熟封装。
- **hook 内 useState（原状）**：实现最简，但与性能硬约束直接冲突（见上）。
- **账户数据进行情层 store**：「凡 WS 皆行情层」概念对称，但账户数据丢掉 RQ 的 enabled / 失效 / 重试 / 断线重拉能力得自建，且同一份数据出现两套读取路径，维护性变差。频率和身份才是归属判据，传输方式不是。
- **缩短轮询间隔代替 WS**：成交后仍秒级延迟，且频繁打 `/info` 撞 HL IP 限流。

## Consequences

- 迁移工作（另行排期，不随本 ADR 落地）：行情订阅 hooks（`useMarketMid` / `useAssetCtx` / `usePositionMarkPrices` / orderbook、trades 链路）改造为行情层 store + 叶子直订；`OrderBook` 的 `{l2, trades, mid}` props 拆除；账户三 query 接 WS 推送；`global.ts` 拆解。
- `features/*/src/ui/stores/` 新增 store 时 review 按「准入判据 + persist 政策」执行；违反具名 action / Partial 任意写的写法不予合入。
- 行情层 store 落 `infrastructure/`，受三层 React-free lint 约束；`useStore` 包装 hook 落 `ui/`。
- ADR-0008（唯一 WS transport）、ADR-0009（OrderSession 唯一真聚合）不变，本 ADR 是其下游补充。
