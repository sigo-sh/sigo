---
status: accepted
date: 2026-06-20
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 下单提交反馈 toast 绑定 HTTP `/exchange` ack（非 WS 成交）

下单（市价 / 限价 / 反向 / 平仓 / 将来 TWAP）的 loading toast 生命周期**绑定在 `/exchange` HTTP 请求上**：提交瞬间起 `loading`，HTTP ack 返回时原地落地成 `success`/`error`。**不等 WS 成交推送**——持仓/挂单刷新由 WS 各 stream 独立驱动，不参与 toast。镜像 [`app.hyperliquid.xyz`](https://app.hyperliquid.xyz) 官方行为。

## 背景：实测确认（2026-06-20）

官方站平时 HTTP ack（~1.5–2s）与 WS `userFills`（~1.5–2s）几乎同时到（实测差 6–19ms），肉眼看「loading 结束时持仓正好变」像是 WS 驱动。用 Playwright 埋点 + **人为延迟 HTTP 响应至 ~9.8s**（服务器照常执行、WS 照常 1.7s 推）做分离实验:

- WS `userFills` 1.7s 到 → **持仓表 1.7s 就更新**（WS 驱动）
- toast loading **死等到 9.8s HTTP ack 才落地**（WS 早到 8s 它不理）

→ **toast = HTTP 驱动,持仓表 = WS 驱动,两套独立机制,平时巧合同步。** 旁证:另一笔赶上 WS 断线重连,HTTP ack 2.57s 到但持仓表等 WS 重连后 3.81s 才更，同样印证持仓表 WS 门控、与 toast 无关。

## 决定

1. **机制原语下沉 `@sigla/uikit`**（挨 `sonner.tsx`）：`submitToast({ loading, run, resolve })` 管 `toast.loading(id)` → `await run()` → `toast[tone](msg, { id })` 生命周期,domain-agnostic。**用手动 toast id 替换,不用 `toast.promise`**——`mutateAsync` resolve 出的 `{status:"error"}` 是「promise 成功但逻辑失败」,`toast.promise` 会误判,手动 id 才能按 `result.status` 分支。
2. **写能力保持纯净**:`usePlaceOrder` 仍是纯 `useMutation`(vars→result),**不长 toast**;另起**按 action 分条的 submit 编排 hook**——`useSubmitOrder`（走 `order` action：市价/限价/平仓/反向）、future `useSubmitTwap`（走 `twapOrder` action,响应形状不同）——各自接 `submitToast` + 自己的分类器,共享同一描述符 + UI 映射。
3. **结果→反馈分类器放 application,纯函数无字符串**:`classifyOrderFeedback(intent, result): { tone, code, params }`。`code` 枚举、`params` 结构化值,React-free + i18n-free → 单测覆盖整张矩阵;UI 经 `messageFor(code, params)` 渲染文案（字符串不下沉 application,守 [ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md) 的「无串入下层」）。给 `PlaceOrderVars` 加 `intent` 标签（`open | close | reverse | twap…`）供分类器选文案。
   - **文案当前为裸中文模板串,不上 Lingui**:与既有整条 toast 面一致(原 `resolveOrderToast` / `useMarketClose` 等本就裸中文),且 **React Compiler 对「带插值的 Lingui tagged template」会 bail**（react-doctor 报 perf error）。描述符已 i18n-ready——待 toast 面整体 i18n 时,只改各 context 的 `messageFor` 一处。
4. **现货收敛同一形状**:`features/spot` 已有 HL 式 loading toast,但分类器直接返回成品串、编排内联组件内。重构成同一 `{tone,code,params}` 描述符（`spotOrderFeedback`）+ 复用 `submitToast`,全交易所一套约定;copy 仍裸中文(同上)。

## 分类器矩阵（`order` action，经 `@nktkas/hyperliquid` `OrderResponse` 类型核验）

HL 单笔 status union = `{resting}` | `{filled:{totalSz,avgPx}}` | `{error:string}` | `"waitingForFill"` | `"waitingForTrigger"`。**无单独 partial 状态;零成 IOC = `{error}`(典型「could not immediately match」),不存在 `filled.totalSz=0`。**

| intent × status | tone | 含义 |
|---|---|---|
| 市价 `filled` 全成（totalSz=请求） | success | 已开仓 X @ avgPx |
| 市价 `filled` 部成（totalSz<请求） | **success + 标注实际量** | 部成是成功执行,非异常,不用 warning 吓人 |
| 市价/IOC 零成 → `error` | error | 流动性不足 |
| 限价 `resting` | success | 限价单已挂（**非**已成交）|
| 平仓/反向 `filled` | success | 按 intent 文案 |
| `error: string` | error | 如实呈现 HL 拒绝原因 |

**限价/TWAP 的真正成交**是另一回事——WS `userFills` 驱动的独立「成交通知」,**不属于此 loading toast**（loading 早在 `resting`/`accepted` ack 时结束,绝不能转着圈等成交）。该通知单列为后续 feature,不在本决定范围。TWAP submit 当前是 stub,本 ADR 只定其反馈契约（`twapOrder` → `{running:{twapId}}` | `{error}`）,落地待 TWAP 出 stub。

## 关键权衡

- **HTTP-ack 绑定 vs WS-fill 绑定**:选 HTTP——ack 是「订单被撮合接受」的权威 signal（响应体直接带 fill/resting/error）,且镜像官方;WS 绑定会让限价单挂单期间 toast 无限转。代价:限价/TWAP 的「后续成交」需另做通知。
- **共享原语 vs 各 context 自写**:选共享 `submitToast`,防 spot/perps 已出现的文案/行为漂移。
- **范围收敛**:本决定只覆盖下单提交;cancel / updateLeverage / updateIsolatedMargin 等既有 toast 不在本次重构（可后续自愿采用 `submitToast`）。

## Addendum（2026-06-28）：补完限价平仓 + 一键全平的 loading 反馈

初版落地时,**市价平仓 / 反向**已走 `useSubmitOrder`→`submitToast`(有 loading→落地),但**限价平仓(`useLimitClose`)与一键全平(`useCloseAll`)仍用裸 `toast.success/error`**,提交瞬间没有「提交中…」过渡态——与主下单 / 市价平仓体验不一致。本次统一收口:

1. **限价平仓**:`useLimitClose` 改走 `useSubmitOrder(intent="close")`,瘦成与 `useMarketClose`/`useReverse` 同款薄封装,删自有裸 toast。
2. **一键全平**:`useCloseAll` 的批量循环用 `submitToast` 原语包成**整批一个聚合 toast**(loading「全部平仓提交中…」→「已提交全部平仓(N 笔)」/ 受理 0 笔→error)。批量结果是计数聚合,**不走 per-item 分类器**(粒度不同于单笔)。

**分类器新增矩阵行**:限价平仓 = 反向 reduceOnly **GTC** 限价单,会 `resting`(挂着未成交),而原矩阵只设想了开仓限价 resting。`classifyOrderFeedback` 的 `resting` 分支改为**按 `intent` 分流**——`close`→新 `close.resting`(文案「限价平仓单已挂出」),否则 `open.resting`。reverse 恒 IOC 市价、永不 rest,不分支。

| intent × status | tone | 含义 |
|---|---|---|
| **限价平仓 `resting`** | success | 限价平仓单已挂（**非**已成交）→ `close.resting` |

> ⚠️ 仍守原 ADR 边界:`resting` 是「受理成功」非「已成交」,limit close 挂激进价**立即成交**则照常落 `close.filled/partial`;真正的后续成交是 WS `userFills` 独立通知,不属此 loading toast。

## Addendum（2026-08-11）：无 HTTP ack 时按原 cloid 恢复提交结果

本 Addendum supersede「决定 2」的 `usePlaceOrder`/future `useSubmitTwap` 分流与上文的 TWAP stub 现状：所有确认订单类型统一经 application `OrderSubmitter`，壳只消费 `accepted / rejected / unknown`。

HTTP `/exchange` ack 仍是正常路径的提交反馈边界；但请求已发出后发生 timeout、断网或响应丢失时，客户端进入「提交结果未知」，**不得**把 transport error 当成 HL 明确拒单，也不得生成新 cloid 自动或引导用户盲目重下。普通单、条件单、attached TP/SL 与 scale 必须在发送前固定各自 cloid，且只写入一次；未收到 ack 时，通过 HL [`orderStatus`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid) 按原 cloid 查询权威状态。查询确认订单曾存在（包括 `open`、`filled`、`triggered`、已取消等终态）即归为受理；确认 placement rejected 才归为拒单；`unknownOid` 只表示当前未查到，不能证明订单未提交。多腿订单逐 cloid 恢复，部分受理属于终结结果，禁止整组重放。

application 对壳只发布三种提交结果：`accepted`（含直接 ack、恢复成功和部分受理）、`rejected`（HL 权威明确拒单）与 `unknown`（有界恢复后仍无法确认）。确认弹窗在 `accepted` 后关闭，在 `rejected` 后保留并允许重新提交，在 `unknown` 后保留、禁止直接重试并提示用户检查权威订单视图。提交中及恢复中均保持 loading，且锁住关闭入口；进入 `unknown` 后恢复主动关闭能力。TWAP action 没有 cloid，`twapId` 又只存在于 ack，因此 transport failure 后无法权威恢复，必须落 `unknown`，不得用时间、方向、数量等 fingerprint 猜测匹配。

该恢复仍绑定提交写入与 HTTP info 查询，**不等待 WS 成交**，不改变本 ADR 的 ack vs fill 边界。拒绝「任意 promise settle 即关闭」是为了避免失败时丢失订单上下文；拒绝「transport error 后直接重试」是因为新的 cloid 会形成第二笔真实订单；拒绝「等 WS 推送判断」是因为限价单受理不等于成交，且 WS 不是提交结果的完备回执。
