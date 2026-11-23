---
status: accepted
date: 2026-09-28
supersedes: []
amends:
  - 0149-refocus-shows-last-snapshot-account-data-survives-detach
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0153: `activeAssetCtx` feed 退订后保留最后一份 ctx，只有 Portfolio 展示显式读取

## 状态

Accepted（2026-09-28，大佬在 [SIGLA-912](https://linear.app/forsigner/issue/SIGLA-912) 里定了口径：保留旧值）。

**部分修订** [ADR-0149](./0149-refocus-shows-last-snapshot-account-data-survives-detach.md) 决策 1 里「公共行情 feed（盘口 / 成交 / mid）不开」这一条：`activeAssetCtx` 成为例外，但只对显式选择读取的展示读口生效。盘口、成交、bbo 不受影响。

## 背景

[ADR-0152](./0152-all-dexs-asset-ctxs-via-ws-batch-subscription.md) 决策 4 把 Portfolio 的 mark 改成用 `useMarkPrices` 逐 coin retain `activeAssetCtx`。这个 feed 用的是 `CoinFeed` 的默认行为：最后一个持有者离开、宽限期也过了之后，entry 重置回 `initial`（`ctx: undefined`）。改之前 Portfolio 的 mark 走 React Query，会保留上一份数据。所以现在第一次打开 Portfolio，或者离开超过宽限期再回来，每个持仓的 mark / 市值 / uPnL 都会先显示 `—`，等各自第一帧 WS 到了才出数。

Portfolio 上的仓位本身来自账户 feed，按 ADR-0149 在回屏时显示的就是上一份快照。只有 mark 那一列闪 `—`，和仓位数据的口径对不上。

同一个 feed 还喂着签名路径：下单票据的 mid / mark 估算、`useReadMarkSnapshot`（免确认平仓的锚价），以及经 `useAssetCtx` / `useMarkPrice` 拿 mark 当参考价的反手、市价平仓、TP/SL 宿主（web 和 mobile 都有）。一个几小时前的 mark 不能流进这些路径。

## 决策

1. `createAssetCtxFeed` 配 `stateAfterClose`：退订后保留最后一份 ctx，同时标 `fromCurrentSubscription: false`。WS 帧 reduce 进来时标 `true`。这个标记只表示「本次订阅已经收到过帧」。它不做推帧活性检测，所以和账户 feed 的 `isStreamLive` 含义不同，故意不用同一个名字。
2. **默认按安全处理**。通用读口 `useAssetCtx`、`useMarkPrice`、`useReadMarkSnapshot` 和下单票据都通过 `currentSubscriptionCtx(state)` 读 ctx，保留下来的旧 ctx 在它们那里算缺值，行为和改动前的重置一样。交易页行情条也不变，宽限期过后回来照样先显示 `—`。
3. **展示读口显式选择读取**。只有 `useMarkPrices`（Portfolio 专用，输出只进格式化后的字符串）直接读 `state.ctx`，所以回屏时先显示上一份 mark，第一帧到了再静默替换。
4. 以后要新增能读保留值的读口，必须是纯展示用途，在代码注释里引用本 ADR，并且不能导出给签名宿主用。

## 取舍

- **否决：`stateAfterClose: (last) => last`，全体读口都能看到旧值**。反手、市价平仓、TP/SL、下单票据会在第一帧到达前用旧 mark 构建命令。`CoinFeed` 的 entry 永远不删，这个 mark 可能是几小时前的。
- **否决：Portfolio 用 `allDexsAssetCtxs` 快照兜底**。只有全市场 feed 加载过才有数据；冷启动直接进 Portfolio 还是会闪。而且 ADR-0152 决策 4 的出发点就是让 Portfolio 不去订全市场 ctx。
- **否决：Portfolio 在 hook 里自己记住上一份 mark**。这是在消费侧打补丁，和 ADR-0149 否决「portfolio 层记住上一份合计」是同一个理由。

## 后果

- Portfolio 回屏时的亚秒窗口里，mark / 市值 / uPnL 用的是上一份 mark，这和同屏仓位数据（ADR-0149）的口径一致。按 ADR-0149 决策 3，这个窗口不属于 SIGLA-672 所说的离线降级，不加时间戳。
- 冷启动，或者从没订阅过的 coin，仍然显示 `—`，不会把「未知」伪装成有值。
- `restart()`（例如切网络）仍然重置回 `initial`，另一张网的 mark 不会留下来。
- 回归护栏：
  - `useMarkPrices.integration.test.tsx`：回屏后第一帧到达前，仍读得到上一份 mark。
  - `useAssetCtx.test.tsx`：通用读口在重新订阅后、第一帧到达前返回 undefined；`useReadMarkSnapshot` 回退为空串。
  - `useOrderTicket.test.tsx`：回屏后第一帧到达前，票据的 mid 为空。
