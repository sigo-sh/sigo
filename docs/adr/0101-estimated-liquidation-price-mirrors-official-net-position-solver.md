---
status: accepted
date: 2026-08-17
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0101: 预估强平价镜像官方前端求解器，按「下单后净持仓」算

- 状态：Accepted
- 日期：2026-08-17
- 决策者：founder / perps context
- 关联 grill：本次 grill-with-docs 会话（SIGLA-66「减仓方向的预估强平价没扣掉已有持仓」triage）
- 关联：[ADR-0009](./0009-downstream-client-tactical-ddd.md)（纯 Calculator 镜像 HL 公式——本决策把「镜像什么」的判官从 gitbook 收紧到官方前端实现）、[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)（求解器落 `contexts/perps`，footer 渲染在 `apps/web`）、[ADR-0051](./0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)（本决策产出的是纯函数，全部由 unit 层兜）

## 背景

下单面板底部那个 `Est. liquidation price`，此前是拿「本单 size + 当前杠杆」当**全新仓位**独立算的，完全不知道用户在该 coin 上已有持仓。SIGLA-66 报的现象：持有 ETH short 0.1、下 buy 0.1（成交后净持仓为 0），官方显示 `N/A`，我们显示 `1,823.2`——把减仓那一侧当成了一笔全新多头。

票面同时给出一条「卖侧 `1,936.5` 与官方 `1,936.2` 一致 ✅，只有减仓那一侧错」的观察。**这条观察是错的，而且它错得很有教育意义**，见下。

定这件事时撞上三层判官问题：

1. **HL gitbook 只给了裸公式**（`liq_price = price - side * margin_available / position_size / (1 - l * side)`），**没有定义 `price` 是 entry 还是 mark，也没有任何关于「已有持仓 + 新单」怎么合并的语义**。文档自己还声明这个预估「may be inaccurate compared to the position's estimated liquidation price due to changing liquidity on the book」。照文档写，写不出可对账的实现。
2. **拿官方屏幕数字当判官，只能拿到样本、拿不到判据。** 一组数字能被多种算法解释——本 ADR 起因的那条误判正是这么来的。
3. **官方前端 bundle 是可读的第一等证据。** `app.hyperliquid-testnet.xyz/static/js/main.<hash>.js` 里那个估算函数（求解器 + cross / isolated 两条分支）可完整反混淆出来，它给的是**判据本身**。

### 那条「卖侧一致」为什么是假绿

官方求解器里有一道此前我们完全没有的**初始保证金地板**：

```
av = max(liveAccountValue, totalNtlPos / min(userLeverage, tier.maxLeverage))
```

当地板 binding 时，`av ∝ size`、`mm ∝ size`，于是 `(av - mm) / absPosition` **与 size 无关**——强平价对 size 免疫。所以把净仓 0.2 错算成 0.1，答案照样落在同一个数上。拿票面三个数反推（mark≈1880、`accountValue - crossMaintenanceMarginUsed`≈9.52、mmr=0.02、L=20）：官方 `av = max(13.28, 376/20) = 18.8` → `1880 + (18.8-7.52)/0.204 = 1935.3`，对上 1936.2；我们 `1880 + 5.76/0.102 = 1936.5`。

**账户一变大（`liveAccountValue` 顶穿地板）这个巧合立刻消失，加仓侧会跟着一起错。** 所以本决策必须把加仓侧一起修，不能只修「减仓」那一侧——票面标题描述的是症状，不是缺陷边界。

## 决策

**预估强平价的判官 = 官方前端 bundle 的估算器实现；我们逐条镜像它的结构，而不是照 gitbook 公式自行推导。**

1. **入参从「本单」升级为「下单后净持仓」。** `netSigned = position.signedSize + sideSign × effectiveSize`，方向与绝对值都取净仓。`reduceOnly` 勾选时官方会把有效 size 钳到 `min(|szi|, sz)`，且同向下单直接归零（此时估算 = 现有仓）——一并镜像。

2. **锚点价 = `markPx`，不是 entry price、不是加权均价、不是我们此前用的 mid/限价。** 唯一例外：限价挂在**被动侧**时用限价顶替 mark（`limitPx !== null && (limitPx > markPx) !== isBuy`）。这一条最反直觉——三态（减仓 / 加仓 / 翻转）之间没有 entry 口径差异，全部差异只体现在 `liveAccountValue` 怎么推。

3. **保留官方的初始保证金地板** `max(liveAccountValue, totalNtlPos / min(leverage, tier.maxLeverage))`。它不是可选的数值修饰——它决定了整个估算在小账户区间的形态，也是上面那条假绿的成因。

4. **cross 的可用保证金 = `(accountValue - crossMaintenanceMarginUsed) + mm(现有仓)`**，再由求解器对净仓减一次 `mm`。把现有仓的维持保证金**加回去**是必要的：`crossMaintenanceMarginUsed` 是账户级、已含本 coin 现有仓那一份，不加回去就会被算两遍。

5. **isolated 走官方的 `rawUsd` 现金腿推演**：反向腿按 `(rawUsd + markPx × szi) × (重叠量 / |szi|)` **按比例释放，且释放额含未实现盈亏**；同向腿加本单 IM。净仓归零时现金腿清零。

6. **净持仓为 0 → 返回 `null` → UI 印 `N/A`。** 官方格式化就是 `null ? "N/A" : fmt(...)`。`SideEstimate.liquidationPrice` 类型改 `BigNumber | null`；`--` 继续留给「未连钱包 / 无估算」，两种空态语义不许混。此前靠 `liquidationPrice.gt(0)` 兜住这一态是巧合不是设计——`0` 是个合法价格。

7. **求解器按 tier 自洽循环写**：遍历 tiers，取「解出的 `liq × absPosition` 落回该 tier 区间」的那一档。现状只接了单 tier、与「按当前 notional 定档」等价，但结构先摆对，接真实 margin tables 时不必重写。

8. **两个权威输入从 HL 快照直取，不用推导值凑**（延续 CONTEXT.md「持仓行数值口径」既有规则：客户端推不出来的一律采信 HL）：
   - `assetPositions[*].position.leverage.rawUsd` → isolated 分支的现金腿起点
   - `spotClearinghouseState.tokenToAvailableAfterMaintenance` → unified / portfolio margin 模式下的 cross 抵押

   后者尤其要点名：它是**服务端算好的**（同对象里的邻居是 `portfolioMarginRatio` / `tokenToPortfolioBorrowRatio` / `supplied` / `borrowed` / `ltv`），有借贷或 portfolio margin 时**不等于** `spotUsdcTotal - maintenanceMarginUsed`。两个字段都在我们**已经在拉**的响应里，此前被 mapper 丢弃。

9. **（SIGLA-97 补充）`totalNtlPos` 取盘口 walk 的 clearing price；没有盘口就没有强平价。** 官方 walk 的规格（`main.804cf997.js` 复核）：吃单侧 = buy 吃 asks / sell 吃 bids，边界 `bound = 用户限价 ?? mid × (1 ± maxSlippage)`（卖侧滑点另夹 `min(rate, 70%)`），越过边界即停，吃满则取**最后成交那一档**的价，吃不满则剩余量按 `bound` 计价。三处订正：① walk 传的是**钳过 reduce-only 的 effSize**，不是原始 size；② `maxSlippage` 只在**下单区市价单**传用户设置，条件单一律走默认 8%；③ 无 `book` 时官方整条返回 `null`——我们同样返回 `null`（UI 印 `N/A`），**不回退成交参考价**：静默的近似值比空态更坏，它看起来像真的。walk 是纯函数 `walkClearingPrice`（`domain/calculators/BookWalkCalculator.ts`），盘口复用行情层 `useOrderBook` 的 refcount 订阅，不为 footer 新开连接（ADR-0008）。

## 后果

- **正向**：三种模式（逐仓 / 全仓分离账户 / 全仓 unified）的估算器结构与官方一致，「这个数该怎么算」不必每次重新猜；判官从「记忆 + 类比」换成了一份可复查的产物；求解器是纯函数，全部可由 unit 层的 worked example 兜住。

- **代价一（已消解）：数值 parity 原本差两条取数缺口，两条均已落地。** ① ~~官方 `totalNtlPos` 用盘口 walk 的 clearing price，我们用 mid / 限价~~ → **SIGLA-97**（见「补充决策 9」）；② ~~真实 margin tiers 从未接过，全仓退化 `singleTier(maxLeverage)`~~ → **SIGLA-98**：`meta.marginTables` + `universe[*].marginTableId` 经 `buildMarginTiers` 解析进 `PerpMarket.marginTiers`，`MarginService` 四个入口默认取它（`≤ 50` 退化分支与查表偏移各有断言）。

  > **2026-08-17 收口验证**：新 hash bundle（`main.804cf997.js`）复核求解器 `Lt` / `Yt` / `Jt` / `gn`，与我方 `solveLiquidationPrice` 逐行同构（`gn(L) = 2L` 确认）。现场对拍 app.hyperliquid-testnet.xyz（testnet BTC、isolated 17x、市价多，卖档总深度 0.12 BTC ⇒ 吃穿盘口 ⇒ `clearingPx` = 滑点保护价 `fmt(mid × 1.08)` = 68,392）：0.9 张官方 `57,885` / 我方 `57,885.3`；0.3 张官方 `60,361` / 我方 `60,362.5`。
  >
  > 🔴 **两条缺口是耦合的，不是可分别验收的独立项**：`clearingPx` 把名义价值推进更高档，进而改变 `max(liveAccountValue, ntl / min(leverage, tier.maxLeverage))` 这道地板。实测只落 SIGLA-98 时 0.3 张反而从差 6 退到差 201，两条齐活才收到 1.5。**以后动其中任一条，都要拿两条一起对账**（现场读数已固化为 `marginTiers.integration.test.ts` 的回归用例）。
  >
  > ⚠️ 反解官方数字时别拿页面 `Order Value` 当 `totalNtlPos`——它印的是 `size × mid`，不是 `clearingPx × size`。

- **代价二：判官是一份会变的产物。** bundle 无版本承诺、随时可能重构，hash 一变旧引证就取不回。缓解：本 ADR 与实现注释里保留**反混淆后的算法伪码**而非 URL 引用——伪码是可离线复查的，URL 不是。

- **代价三：`Cost` / `Max` 两列仍未扣持仓**（减仓侧 `Cost` 印的是「新开等量仓要多少钱」，实际是退钱；`Max` 只看 `availableToTrade`）。本轮把 position 收进 `estimateForOrder` 签名，后续票只改公式不改接线。

- **代价四**：`MarginService.estimateForOrder` 从「算新仓」变成「算净仓」，语义扩张。它此前的三个调用点里，只有 footer 需要合并语义；逐仓加减保证金预览（`previewIsolatedMarginAdjustment`）走的是另一条锚定 HL 权威 liq 的路径，不受影响。
