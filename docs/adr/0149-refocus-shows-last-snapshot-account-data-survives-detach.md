---
status: accepted
date: 2026-09-28
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0153-asset-ctx-feed-keeps-last-ctx-display-only-opt-in
codified_in: []
---

# ADR-0149: 失焦切回先显示上一份——账户数据退订不擦、React Query 失焦不进 gc

## 状态

Accepted（2026-09-28，大佬在 grilling 会话中裁定）。

**部分 supersede**：

- [ADR-0130](./0130-shell-wide-screen-demand-boundary-screens-stay-mounted-data-detaches.md) 决策 2 中「失焦 ⇒ React Query `subscribed: false`」一句：改为 `enabled: false`。
- `CoinFeed` 文件头「teardown 后 state 重置回 initial（防长时间无人订阅后 re-retain 读陈数据）」一条：对账户维 feed（`defineAccountFeed`）不再成立。

ADR-0130 的其余内容（display / data 两根轴、失焦只断数据、屏常驻不卸载、签名收 demand）不变；`defineAccountFeed`「不开宽限期」不变——退订仍然即刻发生。

## 背景

mobile 首页 Total Equity 在切底部 tab 回来后闪骨架屏，高频可复现。两个独立成因：

1. **spot 余额 feed 一退订就擦空**。Home 失焦 ⇒ `useSpotAccountStore` 不再 retain ⇒ refcount 归零 ⇒ `CoinFeed.close()` 把 store 重置成 `{ account: undefined, isLoading: true }`。切回要等 HTTP 首拉落地，期间 `usePortfolioOverview` 的 `isLoading` 为真 ⇒ 骨架。每次切 tab 必现。
2. **React Query 切片失焦超过 5 分钟被 gc**。`demandQueryGates` 返回 `subscribed: false` ⇒ observer 不挂到 cache ⇒ query 零观察者 ⇒ `gcTime`（5 分钟）到期即收。切回时 account mode / perps / vaults / earn 任一缺失，`buildPortfolioOverview` 就把合计置 `undefined`。

两者本质相同：**「失焦只断数据」被实现成了「失焦丢数据」**。ADR-0130 要的是前者——屏常驻、切回 3 commit；丢数据让「屏常驻」在账户数字上前功尽弃。

## 决策

### 决策 1：账户维 feed 退订即断，但保留最后一份载荷

`CoinFeed` 新增 `stateAfterClose?: (last) => S`，默认行为不变（重置回 `initial`）。`defineAccountFeed` 传入 `(last) => ({ ...last, isStreamLive: false })`：

- 线确实断了，所以 `isStreamLive` 摘掉；
- `isLoading` 原样——拿到过数据的 entry 不回到「从没拿到」，切回直接出上一份，首拉 / 首帧到达后静默替换；
- 从没拿到过就 release 的 entry 仍是 `isLoading: true`，不把「未知」伪装成「已加载」。

公共行情 feed（盘口 / 成交 / mid）**不开**：高频流的旧快照比骨架更误导，它们已有 `PUBLIC_FEED_GRACE_MS` 宽限期覆盖短往返。

> **修订（2026-09-28，[ADR-0153](./0153-asset-ctx-feed-keeps-last-ctx-display-only-opt-in.md)）**：`activeAssetCtx` 例外——退订后保留最后一份 ctx 并标 `fromCurrentSubscription: false`；只有 Portfolio 的 `useMarkPrices` 显式读取，通用读口与签名路径仍按缺值处理。

`restart()`（原地重建数据源，如切网络）仍重置回 `initial`——另一张网的余额不能留。

### 决策 2：`demandQueryGates` 由 `subscribed` 改为 `enabled`

`demandQueryGates(demand, precondition)` 返回 `{ enabled: precondition && demand.data, notifyOnChangeProps }`：

- `enabled: false` 同样停掉轮询与重取，但 observer **仍挂在 cache 上** ⇒ 只要常驻屏还在，数据就不进 gc 倒计时。数据寿命跟随「显示它的屏是否还在」，不跟随一个拍脑袋的 `gcTime`。
- 切回后 `enabled` 恢复，stale 的 query 按自身 `staleTime` 重取，期间显示上一份。
- 调用方自己的启用前提（有地址 / 有 coin；无前提传 `true`）经 `precondition` 取「与」。**必填**——同 ADR-0130 决策 2「不留可选参数」。🔴 不得在展开之后再单写 `enabled`——那会盖掉数据需求，失焦屏在后台照样取数。

`gcTime` 保持 5 分钟，此后只管「已无任何屏在读」的 query。

### 决策 3：切回的重验窗口不是离线降级

[SIGLA-672](https://linear.app/forsigner/issue/SIGLA-672) 约束「降级显示必须带『N 秒前的数据』」。失焦切回的重验窗口（在线、重订阅通常亚秒级）**不属于**该约束：显示上一份完整合计、不加时间戳、不加刷新指示。真正的断线 / 断流标注仍归 SIGLA-672。

错误优先于旧值：重订阅判错（`isError`）时 UI 照旧出 `Unavailable` + Retry，不拿旧数冒充成功。

## 取舍

- **否决：portfolio 层记住上一份合计**。只治 Total Equity 一处，Portfolio 页 / 余额列表等其他账户数字照闪，是在消费侧打补丁。
- **否决：账户 feed 开宽限期**。线不断、没有陈旧问题，但只盖住短往返（切走超过宽限期仍闪），且与「账户维不开宽限期」（订阅位上限、换账户后不替旧身份挂订阅）冲突。
- **否决：抬高 `gcTime`**。数字是拍的，且对「已无屏在读」的 query 也一并延寿。
- **否决：登出时清理账户 feed / query**。数据按地址分 entry / queryKey，换账户读不到旧身份的数；HL 账户状态按地址公开可查，内存残留不构成隐私问题。YAGNI。

## 后果

- 交易页切回后的亚秒窗口内，下单票据可能读到上一份余额。HL 是金融权威源，保证金不足会被拒单；且与 web 壳 React Query 默认的 stale-while-revalidate 一致。需要「这份数是否实时」的消费方读 `isStreamLive`（ADR-0324 起由 `freshness` 取代，退订后落 `stale`）。
- 骨架屏只剩两种场合：冷启首拉、切到一个从没加载过的账户。
- 回归护栏：`defineAccountFeed.test.ts`（release 保留载荷 / re-retain 不回 loading / 从未加载仍 loading）、`marketDataDemand.test.ts`、`useAccountMode.test.tsx`（`gcTime: 0` 下 IDLE 不丢数）。
