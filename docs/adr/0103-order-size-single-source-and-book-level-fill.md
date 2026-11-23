---
status: accepted
date: 2026-08-18
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0103: 下单数量以 size 为唯一真值（百分比降级为派生），盘口档位回填镜像官方逐列语义

- 状态：Accepted
- 日期：2026-08-18
- 修订：2026-08-27（SIGLA-375：盘口普通单回填改为原始服务端 `maxTradeSzs`，收窄决策 3）；2026-10-10（SIGLA-1112：Reduce Only / spot 盘口回填夹取明文为刻意偏离官方）；2026-10-10（SIGLA-1113：outcome（HIP-4）盘口逐列回填收编，夹取沿 spot 口径）；2026-10-10（SIGLA-1114：compact 布局盘口与下单表单不同屏时只读，决策 9）
- 决策者：founder / perps context
- 关联 grill：本次 grill-with-docs 会话（SIGLA-75「盘口点击只回填价格，官方同时回填累计数量与百分比」）
- 关联：[ADR-0009](./0009-downstream-client-tactical-ddd.md)（Order Draft 是 ui 视图模型、不是 domain 实体——本决策收紧它内部字段之间的真值关系）、[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)（回填的计算落 `contexts/perps`，两壳只接线）、[ADR-0051](./0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)（产出是纯函数 + 一层 jsdom 接线闸）、[ADR-0101](./0101-estimated-liquidation-price-mirrors-official-net-position-solver.md)（判官 = 官方前端 bundle，本决策延续同一条原则）

## 背景

SIGLA-75 报的现象：点盘口档位，官方同时回填价格 + 该档累计数量 + 百分比，我们只回填价格（`apps/web/src/pages/trade/market-data/OrderBookView.tsx` 与 mobile `OrderBookPanel.tsx` 都是 `setDraft({ price, tab: "limit" })`）。

判官仍是官方前端 bundle（mainnet `main.fb3f17b1.js` / testnet `main.804cf997.js`，**两网在这条路径上逐字相同**）。反混淆后的盘口行组件（module `77948`）：

```js
const { setSz: L, isNtl: B } = useTradingInputs();
const F = globalValues["hyperliquid.order_book_set_sz_on_click"];   // default: true
const maxTradeSz = activeAssetData.maxTradeSzs[side];               // side = 下单区当前买/卖 tab
let H;
F && (H = () => L(B ? Math.min(cumNtl, maxTradeSz * px) : Math.min(cumSz, maxTradeSz)));

// 行 onClick（整行，冒泡）：
onClick: () => {
  "market" === q ? setTab("limit") : "stopMarket" === q && setTab("stopLimit");
  setLimitPx(fmtPx(px));
}
// Size 单元格 onClick: H     Total 单元格 onClick: H     Price 单元格：无 onClick
```

`setSz` 内部（module `56947`）：

```js
setSz = (v) => { const pct = toPct(v, maxTradeSz, markPx, limitPx, isNtl);
                 setSzState(floor(v, szDecimals)); setPercentage(pct); }
toPct = (sz, max, markPx, limitPx, isNtl) =>
  clamp(-100, 100, sz / (max + 1e-7) * 100 / (isNtl ? (limitPx ?? markPx) : 1));
```

三条票面前提被这份证据推翻：

1. **官方不是「点档位就回填数量」。** 点 **Price 列只回价格**；只有点 **Size / Total 列**才回填累计量。审计当时点在了 size 列，把两种语义读成了一种。官方留 Price 列不动量，是「只想改价、不想动量」这个高频动作的逃生口。
2. **AC「按点击瞬间的盘口重算，不是渲染时快照」不存在。** `H` 闭包捕获的就是该次 render 的 props——与「渲染时快照」是同一个东西。审计看到 `4.4412 ≠ 显示 4.4087`，只是两次 render 之间盘口动了。
3. **百分比不是第二次写入，是 size 的派生值。** 官方 `sz` 是唯一真值，`percentage` 由 `toPct` 从 sz 反算；滑杆那一侧则由 `percentage → sz` 正算。

第 3 条正撞上我们的模型：`OrderDraft.sizeRatio` 是**独立字段**，且与手填量**互斥**——`OrderBasisInput.tsx:60` 手填 ⇒ `sizeRatio: 0`，`:105` 拖滑杆 ⇒ 清空三个手填框；`OrderSubmission.computeSizeBN` 里 `sizeRatio > 0` 的分支**优先级高于**手填值。**在互斥模型下「同时回填数量与百分比」物理上写不出来**：写了两者就造出第三态（两边都非空），而该状态下 `resolveSize` 会拿 ratio × Max 顶掉刚回填的精确累计量——发出去的是错误下单量。

所以本票的成本不在「回填」，在草稿模型本身。

## 决策

**1. 下单数量以 size 为唯一真值，`sizeRatio` 从 `OrderDraft` 字段降级为派生 selector。**

- 字段从 `OrderDraft` 删除；滑杆的 `value` 来自派生 selector（`size / maxSize × 100`，夹 `[0, 100]`），`onChange` 反算 base size 并写回**当前 basis 的手填框**。
- `OrderSubmission.computeSizeBN` 去掉 `sizeRatio > 0` 分支，`hasSizeInput` 随之简化；`BuySellQuantityDisplay`（只在 `sizeRatio > 0` 时显示）成为死码，删除。
- 截断规则跟官方一致：`ROUND_FLOOR` 到 `szDecimals`（`PerpMarket.formatSize` 已是此规则，等价于官方 `QVi(..., "floor")`）。
- 范围：perps + spot + outcome 三个 context、web + mobile 两个壳。outcome 是 HL 原生 HIP-4（<https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets>），判官 = HL 官方前端，实测逐列语义与 perps 一致，已由 SIGLA-1113 收编：Price 列只回价，Size / Total 列回价 + 该档累计份额（限价恒按份额，quote 单位亦回 shares），夹到被点档位价下的可下量（买 = 可用报价 ÷ 档位价，卖 = 可用份额，floor 到 szDecimals），沿 spot 口径刻意偏离官方。mobile 尚无 outcome 盘口面板。**prediction（Polymarket）不动**——判官是 docs.polymarket.com，另裁。

**2. 盘口档位回填按列分语义，逐条镜像官方。**

- **Price 列** → 只回填价格。
- **Size 列 / Total 列** → 回填价格 + 该档累计量。
- 不做官方那个 `order_book_set_sz_on_click` 设置开关（官方默认开；我们不提供关的入口，YAGNI）。
- widget 的行此前是单个 `<button>`，塞不进三个子按钮（嵌套 button 非法）。行改为 `role="row"` 容器 + 三个 cell 各一个 `<button>`——逐列语义与 a11y 在这里是同一件事。

**3. 普通 perps 盘口回填夹原始服务端 `maxTradeSzs`；不复用 `resolveMaxOrderSize`。**

SIGLA-375 线上实测证明旧决策的偏差并不小：复用 `resolveMaxOrderSize` 会把点击前的 `OrderDraft.price` 带进被动侧换算，使同一 capacity / 同一档位的回填量随旧 Price 漂移，最高可达官方的 2.45 倍。普通单因此逐字镜像官方，直接取 `activeAssetData.maxTradeSzs[currentOrderSide]`；该 cap 与点击前 Price、被点档位价格均无关（quote 单位只在最后乘被点档位价格）。Reduce Only 仍按当前方向可减仓量截断。

**Reduce Only 与 spot 的刻意偏离（SIGLA-1112）。** 官方只对普通 perps 单取 `Math.min(cumSz, maxTradeSz)`；Reduce Only 与 spot 下点 Size / Total 列，官方回填该档**全量累计**，超额交给提交按钮态（`Reduce Only Too Large` / `Insufficient Balance`）拦。Sigla 不镜像这一点：

- **Reduce Only**：夹到当前下单方向的可减仓量——反向持仓 ⇒ `min(累计, |持仓|)`；同向或无仓 ⇒ 可减量 0，Size 留空。
- **spot**：sell 夹到可卖 base（`availableBase`）；buy 夹到可用 quote ÷ **被点档位价**（`availableQuote / level.px`），再 `ROUND_FLOOR` 到 `szDecimals`。
- quote 单位：RO 与 spot 均同普通单，`min(累计 quote, cap × 被点档位价)`（spot 盘口 intent 已补上逐档累计 quote `totalQuote` 字段，SIGLA-1352）。

理由：一、官方的设计意图本就是「回填 = min(累计量, 可下量)」——普通单它就夹 `maxTradeSzs`；RO 与 spot 没夹，是因为 `activeAssetData.maxTradeSzs` 不覆盖这两种口径（不知道 RO、spot 无此字段），属于实现覆盖缺口而非交互决策，Sigla 把同一语义推广过去是把意图做完整，不是另立口径。二、镜像「不夹」会让点 RO / spot 档位常态性填出不可提交的量（SIGLA-1112 实测 6 个场景全部被按钮拦），用户还得手改；夹后的量 HL 照收（实测 PURR/USDC `2759 PURR` 在簿），不会下错单。单测钉住于 `reduceOnlyCap.test.ts`「reduce-only 盘口累计量回填」与 `SpotOrderAssessment.test.ts`「spotOrderDraftPatchForBookLevel」，parity 审计不应再把它报成差异。

`resolveMaxOrderSize` 继续作为 footer、滑杆分母与提交前超量门控的单一口径，保留限价挂被动侧时的换算。两者是两个有意分开的消费契约：前者镜像盘口点击，后者服务下单区容量展示与门控。由此也**不声明“盘口回填在所有方向都不超过点击后 footer Max”**：卖单限价高于 mark 时，原始服务端 cap 可以大于限价换算后的 footer Max；这是两个官方口径的自然结果，不得为追求同屏相等再次把旧 Price 或被点档位 Price 混入盘口 cap。

**4. 夹在哪个单位，跟盘口当前显示单位走。**

```
base 单位：size  = min(level.total,      maxSize)          → sizeInput  + orderBasis "size"
quote 单位：value = min(level.totalQuote, maxSize × level.px) → valueInput + orderBasis "value"
```

quote 侧的乘数取**被点档位的价**（不是累计均价），逐字镜像官方 `Math.min(cumNtl, maxTradeSz * px)`。`margin` basis 无盘口对应物，遇到时退回 `"size"`。

> **SIGLA-377（2026-08-27）已收口这笔挂账**：持久化真值统一为 `tradeSettingsStore.orderSizeUnit`，盘口 widget 改为受控组件，perps / spot 的 `orderBasis` 只保留为当前草稿的瞬态投影。切换先按 canonical base size 原子换算草稿，成功后才发布全局偏好；旧 `sigla-order-book-size-unit-v1` 在 hydration 时迁入统一 store 并删除。

**5. 点击不翻转买/卖侧；Max 夹的是下单区当前 side 的额度。**

官方逐字如此：点 bid 行不会把下单区切到卖侧，`maxTradeSzs[L]` 的 `L` 取自下单区 tab 而非被点的行。按行推断意图看着聪明，但会把「挂被动买单时看 ask 侧价位」这个动作的 side 翻掉。

**6. tab 切换镜像官方：`market → limit`、`stopMarket → stopLimit`，其余 tab 不动。**

我们此前无条件 `tab: "limit"`，会把用户的 TWAP / Scale 草稿踢回限价。

**7. 计算落 `contexts/perps` application 层的纯函数，widget 保持零领域知识。**

widget 回调改形为 `onLevelClick(level, { side, fill: "price" | "price+size", unit })`——它只说「哪一档、点了哪列、当前什么单位」，不知道 Max、reduce-only、basis 为何物。夹 Max 与 basis 落点由 perps 的纯函数决定，两壳共用（mobile 同一条 `setDraft`）。

**8. 闸按 ADR-0051 选层。** 纯函数 unit（两单位 × 夹/不夹 Max × reduce-only × 无 capacity + 点击前 Price 不变量）+ 派生 ratio selector unit（含 `maxSize = 0` 不炸）+ widget 逐列 intent + 一条 jsdom 接线闸（点 size 列 → draft 同时拿到 price / size / 派生 ratio）。**接线闸不许 `vi.mock` 掉回填 hook**——SIGLA-97 的失败模式正是「假空态」：接线断了只表现为一个规规矩矩的空值，不崩不报错。

**9. 盘口回填只在下单表单与盘口同屏时启用；compact 布局的 Order Book 页签只读（SIGLA-1114）。**

官方窄视口有两套盘口：`Trade` 视角里紧挨下单表单的 mini 盘口（无 Total 列）照决策 2 回填；`Markets` 视角 `Order Book` 子页签的满版盘口**点击不回填**，也不切回 Trade——2026-10-10 testnet 实测 perps ETH 740px、spot HYPE/USDC 740px 两处满版盘口均如此，Trade mini 盘口在 740 / 1000px 均回填（证据见 SIGLA-1114 comment）。HL 文档只定义 L2 档位（[L2 book snapshot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot)），不规定客户端交互，判官是官方客户端实测行为。

Sigla compact（perps ≤1000px、spot ≤767px）没有「表单 + 小盘口同屏」形态：perps 下单表单在底部抽屉，spot 下单表单在另一个 `Trade` 页签。此时点盘口等于静默改写看不见的草稿（Size / Total 列还会填入累计量），用户之后打开表单才发现价格与数量已变，故镜像官方满版盘口只读：

- 回填开关由**壳按布局**决定：compact perps adapter（`market-data/OrderBook.tsx`）与 compact spot（`<SpotOrderBookView readOnly />`）不注入 `onLevelClick`；desktop 照旧注入，决策 1–8 不变。
- widget 不读视口，只看 `onLevelClick` 有无：缺省时行单元格渲染为纯文本（非 `button`、无 hover 底色），不给「可点但无效」的按钮语义；hover 累计浮层照常。
- 不发明「点盘口 = 回填并弹出下单抽屉」；不为 compact 补官方 Trade 视角的 mini 盘口（布局差异归 Order Book 面，SIGLA-1171）。outcome compact 与 mobile 壳不在本决策内。

## 后果

- **正向**：`sizeRatio` 与手填量「谁覆盖谁」这条隐式优先级消失，草稿里不再存在「两个数量来源同时非空」的第三态——那正是本票唯一能发出错单量的状态。回填、滑杆、手填三条写通道从此坍缩到同一个真值上。

- **代价一：改动面比票面大一档。** SIGLA-75 是 Low 优先级、读起来像「加个回填」，实际扫 perps + spot 两个 context、web + mobile 两个壳，约 10 个文件。**刻意不切成「先回填、后改模型」两步**：中间态恰好是上面那个会发错单量的第三态，不该在树上过夜。

- **代价二：派生 ratio 依赖 `maxSize` 可得性。** 未连钱包 / capacity 未到时 `maxSize` 缺失，滑杆退化为 0；官方在同一处是 `sz / (0 + 1e-7)` 直接夹到 100。我们取 0（空态）而非 100（满仓），与「客户端推不出来就不臆造」保持一致。

- **代价三：盘口回填与下单区 Max 是两个显式口径。** 普通单盘口回填读原始服务端 `maxTradeSzs`；footer / 滑杆 / 提交门控继续读 `resolveMaxOrderSize`。调用点必须按消费语义选契约，不能因都叫 Max 再次合并。

- **RO / spot 回填夹取与按钮态正交。** 决策 3 的刻意偏离只管盘口回填这一条写通道；手填 / 滑杆仍能越量，`Reduce Only Too Large`（SIGLA-1091）与 spot `Insufficient Balance` 余额预校验（SIGLA-1092）是手填 / 滑杆路径的兜底（均已落地），不因回填已夹取而可删。

- **代价四：判官仍是会变的产物。** 沿用 ADR-0101 的缓解手法——本 ADR 保留反混淆后的伪码而非 URL 引用，伪码可离线复查，hash 一变 URL 就取不回。

- **未收编：两套单位 state 未合并**（决策 4 的注），以及 prediction 盘口点击（决策 1 的范围）。两条各自开票，不埋在本决策里。
