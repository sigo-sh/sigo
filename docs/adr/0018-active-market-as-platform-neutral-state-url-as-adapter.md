---
status: accepted
date: 2026-06-12
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 当前交易对升级为平台中立的「活跃市场」状态，URL 降级为 web adapter

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-11，`/grill-me` 会话产出）

**Supersedes**：[ADR-0015](./0015-state-management-layering.md) 状态归属表的 **URL 行**（「当前交易对 pair → 路由参数，store 不复制一份，避免双源」）。0015 其余各层归属不变；本 ADR 只改「当前交易对」这一项的真值归属。

## 决策

把**「当前交易对」从「URL 路由参数当真值」改为「perps context 自己的 application 状态当真值」**，URL 从 master 降级为 **web 端的双向 adapter**（深链入口 + 出口反射），不删除。

判据：**「当前交易对」本质是领域/应用层的「活跃市场」选择，不是 web 路由细节。** 呈现/投递机制（web 的 URL、未来 native 的导航栈）应是 canonical 状态之上的 adapter，而非 canonical 本身。

- **canonical 真值** = `perps/application/` 的 `activeMarket` store（平台中立，只存 coin 字符串）。
- **web adapter** = 把 `activeMarket` 双向同步进/出 URL；URL 仍承载深链/分享/刷新/前进后退。
- **native（未来）** = 同一 store 当真值，不挂 URL adapter 即可，零业务改动。
- **per-context，不是 app 全局**：perps 的活跃市场与 spot 的活跃市场是两个独立选择（分属两个 bounded context、形状都不同：perps `ETH-USDC` vs spot `PURR/USDC`）。各 context 各持一份，**禁**做成 app 全局单例（否则把两 context 焊死，违反 ADR-0007 边界铁律）。

### 落地形态

| 件 | 落点 | 职责 |
|---|---|---|
| `activeMarket` store | `perps/application/`，vanilla zustand `createStore`（React-free 守三层铁律） | 只存 canonical coin 字符串；初值 `null` |
| `selectMarket(coin)` | `perps/application/` 动作 | **唯一写入口**，带等值 guard（已是该 coin → no-op） |
| `DEFAULT_TRADE_COIN` | 从 app `tradePairUrl.ts` **搬进 perps** | 「默认活跃市场」是 perps 领域不变量，非 web 概念 |
| `useActiveMarket(): PerpMarket` | `perps/ui/` | 拿 universe 把 coin 解析成实体（收编今天散在 TradePage 的解析） |
| `useActiveMarketReconciler()` | `perps/ui/`，挂交易子树根（或 TradePage） | **单点自愈**：watch `universe + activeMarket`，非法 coin → `selectMarket(default)`（平台中立，取代今天 TradePage 的 `<Navigate replace>`） |
| `useTradePairUrlSync()` | `apps/web/src/app/trade/`（住 TradePage，**client-only** 防 SSR 跨请求泄漏） | URL↔store 双向 adapter |

### URL adapter 同步语义（`useTradePairUrlSync`）

- **入向**：进入 / param 变化（含深链首次进入、浏览器前进后退）→ `selectMarket(parsePair(pair))`。param 变化本身兼任「URL→store」入向，不另写 popstate 监听。
- **出向**：`activeMarket` 变化 → `navigate`。来源分流：
  - **用户主动切币**（FavoriteBar / SymbolSelector / **持仓行点 coin**）→ **`push`**：进浏览器历史，back 可退回上一个 pair（对齐 HL 官方 + web 直觉）。
  - **自愈纠正**（非法 coin → default）→ **`replace`**：不给垃圾 coin 留历史条目（沿用今天 `<Navigate replace>` 语义）。
- **防回环**：两侧均等值 guard no-op（store 已是该 coin 不 set，URL 已是该 pair 不 navigate）。
- **perps 永不碰 `navigate`** —— 切币只调 `selectMarket`，web 路由行为全由 app 壳 adapter 兜。彻底平台中立。

### 全量去 drilling

所有 perps 面板 + FavoriteBar + SymbolSelector **改读 `useActiveMarket()` / 调 `selectMarket`**；删除 `onSelectCoin` / `currentCoin` / `market` 这些透传 prop。TradePage 瘦成：layout 拼装 + `useTradePairUrlSync()` + `useActiveMarketReconciler()`。`activeMarket` 初值 `null`，TradePage 在 `useActiveMarket()` 解析出合法 `PerpMarket` 前继续返回 `<Loading>`，故**面板子树内 `useActiveMarket()` 恒返回非空 `PerpMarket`**，面板无需处理 null。

## 背景与依据

- **原始需求**：点击持仓行的 coin，若与当前交易对不一致则切换过去。grill 把它推成架构级决策——因为 perps 是 bounded context，拿不到 app 路由（`useNavigate`/`buildPairUrl` 在 app 层），「切币能力怎么跨过 context 边界进 perps」是真问题。
- **现状**：当前交易对唯一真值是 URL（`/trade/$pair`，`coinFromUrl = parsePair(pair)`），切币 = `navigate(buildPairUrl(coin))`；perps 面板经 `currentCoin`/`market` prop 被动接收（drilling）。`perpsRuntime` 是 perps 自建的 HL 数据层单例（transport/repo/feeds），**不是** app 注入 seam——app→perps 给能力的唯一既有范式是 callback prop。
- **决定性新维度（推翻 0015 的唯一理由）**：**平台中立 / 未来 native App 无 URL 概念。** ADR-0015 整篇是 web 应用的状态分层，把「当前交易对」判给 URL、明令「store 不复制一份避免双源」——但它**没有把 native（无 URL）纳入权衡**。一旦 native 是真实路线方向，把页面主身份焊死在 web URL 上就是错的：URL 该是 canonical 状态的一个 adapter，而非 canonical 本身。本 ADR 据此显式修订 0015 的该行。
- **spot 是已规划 context**（`features/spot` 有 domain + index，UI 待建），其活跃市场与 perps 独立——印证「per-context，非 app 全局」。

## 考虑过的方案

- **维持 ADR-0015（URL 当真值 + 在 perps 边界用 IoC 注入解 drilling：单跳 callback 或 TradePair Context）**：拒绝——它假定 web 是唯一投递平台。在确认 native 为真实方向后，把页面主身份绑死 URL 不可接受。注：若 native 仅为设想，这版反而更守 YAGNI，是本决策成立的前提分支（见 Status：本 ADR 以 native 真实为前提）。
- **app 全局单例 `selectedPair` store**：拒绝——「当前交易对」不是一个全局原子，perps/spot 各有独立选择且形状不同；app 全局会把两 context 横向焊死，违反 ADR-0007。
- **zustand 存交易对、再双向同步到 URL，但当 web 唯一真值**：这正是 0015 想避免的双源。本 ADR 接受双向同步，但**明确 store 是 master、URL 是派生投影**（不是两个对等真值互相追平），且其存在理由是平台中立而非 web 内部便利——与 0015 拒绝的「为 web 内部便利复制一份」语义不同。
- **把切币能力塞进 `perpsRuntime`**：拒绝——它是数据层单例、非注入 seam，且导航是页面装配关注点，塞进领域 runtime 语义错位。
- **校验/重定向留 TradePage（web）而非 application 自愈**：拒绝——「市场合法性 / 默认市场回落」是平台中立的领域不变量，留 web 则 native 要重写一遍，与平台中立目标相悖。

## Consequences

- **ADR-0015 的 URL 行被本 ADR supersede**；0015 其余分层（行情层 ②、RQ ①、UI store ③④、OrderSession 事务态）全部不变。已在 0015 该行加交叉引用指向本 ADR。
- 本 ADR 是 **ADR-0013（read-identity vs write-capability）** 的实例化：`useActiveMarket()` = read（派生自 canonical 选择），`selectMarket()` = write-capability。
- **迁移工作（另行排期，scratch 设计稿拆 issue）**：
  - 新建 `perps/application/` 的 `activeMarket` store + `selectMarket` + 搬 `DEFAULT_TRADE_COIN`；
  - 新建 `perps/ui/` 的 `useActiveMarket` / `useActiveMarketReconciler`；
  - 新建 app `useTradePairUrlSync`；TradePage 拆掉 parse/validate/redirect 的 prop 下传，瘦成 layout + 两 hook；
  - 全量迁移 perps 面板 + FavoriteBar + SymbolSelector 去 prop drilling；
  - PositionsView coin 单元格接点击（见下「UI 落点」）。
- **UI 落点**：PositionsView Coin 列 cell-only 点击（非整行，避开行内 Close/Adjust/Reverse/TP-SL 冲突），uikit `Button variant="ghost"` + `className="h-auto p-0 font-medium hover:underline {text-long/short}"` 包 coin 文字 + `aria-label`（守 `no-restricted-syntax` 不手搓 `<button>`、白拿键盘可达）；同币由中央 `selectMarket` guard no-op，行内不比对、不置灰。
- `activeMarket` store 落 `application/` 受三层 React-free lint 约束；`useActiveMarket`/reconciler 落 `ui/`。
- spot context 起 UI 时**同构**自建一份 `activeMarket` + 各自 URL adapter，不复用 perps 的、也不合并为全局。
- ⚠️ 需覆盖：深链直接进入合法/非法 coin、浏览器前进后退、切币 push 历史、自愈 replace 不留垃圾历史四条路径。

### 落地修订（Slice 01 实现时发现）

- **`DEFAULT_PERP_COIN` 的「搬进 perps」打折**：canonical 值在 perps（`application/market/activeMarketStore.ts`，store/reconciler/adapter 用），但 app 的纯 URL util `tradePairUrl.ts` **刻意不从 `@sigla/perps` import**，保留本地字面量 `"ETH"` + 注释约束一致。原因：funnel 进纯 util 会把整个 perps UI barrel（含 Lingui macro）拖进 **server-safe 路由重定向文件**（`routes/*` 从该 util 取 `DEFAULT_TRADE_COIN`/`QUOTE`），破坏 `$pair` 路由「server-safe 不加载重模块图」的设计、并崩纯 util 单测。取「canonical 在 perps + url 层字面量注释约束」的折中，而非字面意义的单一常量。
- **URL adapter 出向必须命令式订阅 store，不能用 render-effect**：出向若也 key 在 `pair` 上，浏览器后退时会读到 render 闭包里 stale 的 `coin`，把刚后退到的 URL 又 navigate 回旧 coin → URL 反复横跳。落地为 `subscribeActiveMarket` 命令式订阅（只对 store 变化事件反应）+ 入向 effect 内先刷 `pairRef` 再 `selectMarket`（保序）。**入向只对 URL 变、出向只对 store 变，两方向各管各的源**——这是 store↔URL 双向 adapter 不回环的关键纪律。
- **malformed URL 的自愈纠正不能只靠出向**（code review 补修）：出向只在 store *变化* 时触发，但 malformed `$pair`（`parsePair`=null）落到 `urlCoin` 恰好已是 store 当前 coin（如已在 default 市场）时，`selectMarket` 等值 guard 短路、store 不变 → 出向不触发 → 垃圾 URL 不被纠正（页面显示 default、地址栏却是 `XXX-USDT`）。修法：入向 effect 遇 `parsed===null` 时**无条件** `navigate(buildPairUrl(urlCoin),{replace:true})`，不依赖 store 变化。well-formed-但不在-universe 的 coin 仍由 reconciler 自愈（store 必变、出向正常 replace），不受此影响。
