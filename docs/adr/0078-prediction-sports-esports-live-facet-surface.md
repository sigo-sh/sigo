---
status: accepted
date: 2026-07-19
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0089-prediction-game-card-official-compact-tier
codified_in: []
---

# Prediction sports/esports — 降维进 facet 脊柱：predicate facet「Live」+ moneyline game 卡（第十~十一实例）

## Status

accepted（2026-07-19，prediction-home-polish sports/esports grill）。**推翻 [ADR-0077](./0077-prediction-facet-surface-registry-root-universe-and-union.md) D5**（原判 sports/esports 是 bespoke 联赛树 / 游戏导航、defer 下轮）。承 [ADR-0075](./0075-prediction-facet-surface-generic-spine-weather.md)（通用脊柱）/ [ADR-0074](./0074-prediction-crypto-live-window-counting-model.md)（crypto live 计数）之上。

> ⚠️ **D4 部分 superseded by [ADR-0089](./0089-prediction-game-card-official-compact-tier.md)**（2026-08-05）：被推翻的只是 D4 defer 七项里的**三项**——team logo、实时比分、BOx「Game N」赛程进度（0089 实测这三项数据早就在同一发 event 响应里、零额外请求，D4 那句「贵的是记分牌 theater」说的不是它们）。**D4 的落点与其余部分全部继续成立**：只投影 `moneyline` 决胜盘（`child_moneyline` / `totals` / `map_handicap` 不取）、比赛时钟 / 每队 map W/L 点阵 / spread / total 继续 defer、「不做高保真体育产品」的总判断不变。D1 / D2 / D3 / D5 / D6 与 0089 无关，一条不受影响（D5 的 `isLiveGame` 反被 0089 直接复用）。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 对 `/sports/live`、`/esports/live` 的 agent-browser recon + 裸 gamma 实测（`.scratch/prediction-category-batch/RECON-sports-esports-live.md`）。

## 背景

大佬要求补 sports / esports 两个 category 的左侧导航，「设计效果参考之前的实现」（现有 9 面的 [[Facet surface]]）。ADR-0077 D5 曾判它们 bespoke（联赛层级树 + 逐场 + futures/props/live 比分）defer。本轮 grill **主动降维**：砍掉高保真体育产品（实时比分 / 比赛时钟 / games·futures·props 模式 tab / 两层 sport→league 树），只做「参考之前的实现」那套单层 facet 侧栏 + 网格。降维后两面塌缩成和 tech/culture/iran **同形态的 union 面**，收进 [[Surface Registry]]。

但 recon + 代码坐实两个降维也躲不掉的硬事实：

1. **卡片躲不掉**：league 底下的盘**本质是 moneyline**（`outcomes = ["England","India"]`，非 Yes/No）。`PredictionEvent.kind` 派生把「任意非-Yes/No market 的异构体育/电竞事件」归 `unsupported` → `projectPredictionCard` 返回 `null` → **静默丢卡 → 空网格**。∴ 降维复用现有卡不成立，**必须新增 `game` 卡 kind**。
2. **Live 是廉价真数据不是 Tier-2**：`live` 是 Gamma 一等布尔字段，`?closed=false&live=true` 一把过滤（+ 时间窗剔僵尸）。贵的是比分/时钟/BOx 记分牌 theater，不是 live 过滤本身。大佬两次贴 `/live` ⇒ Live 该作为一个侧栏档进面。

## 决策

### D1 · sports/esports 降维成 union facet 面，收进 Surface Registry（推翻 0077 D5）

不做高保真体育产品。两面 = 单层 facet 侧栏（`Live` / `All` / 各联赛·游戏）+ 网格，走 [ADR-0077](./0077-prediction-facet-surface-registry-root-universe-and-union.md) 的 registry union 条目 + 通用机器（`fetchSurface`/`useSurface`/`handleSurface`/`<FacetBrowseSurface>`）。

- **工作集绕开父 `sports`(2102 > 分页顶)**：union 按 league tag **分别拉再去重**（mlb 202 / mls 207 / ucl 157 / nfl 98…各自 < 2000），天然不撞 20×100 分页上限。**禁把 `soccer` 大类（2.7K）当单档**——放具体联赛。
- **esports** = `union([counter-strike-2, league-of-legends, valorant, dota-2, mobile-legends-bang-bang, overwatch, honor-of-kings, rainbow-six-siege, call-of-duty, starcraft-2])`（用**主 tag**，弃小别名 `cs2`(32)/`lol`(36)/`dota2`(10) 和 0 条的 Rocket League / Brood War）。
- **sports** = `union([策展具体联赛 tags])`，清单在实现票里按「照官网侧栏顶层 + 每 slug curl」定（策展快照可漂移，同 politics）。

### D2 · Live = predicate facet，在 **registry 层**组合（脊柱无需改——`FacetDef.matches` 本就是任意谓词）

`Live` 不是 tag，是跨 tag 谓词。**实现时坐实脊柱早已泛化**：`projectFacetSurface` 的 `FacetDef = { slug, matches: (event) => boolean }`，`matches` 本就吃任意谓词（weather 的 `Global` 余项档自 ADR-0075 起就是非-tag 谓词档）。故**脊柱零改**——真正要加能力的是 registry 层：

- domain `SurfaceSpec` 加 `liveFacet?: boolean`；`surfaceFacetDefs(key, now)` 在 `liveFacet` 面前置一个 `liveFacetDef(now) = { slug: "live", matches: e => isLiveGame(e, now) }`（`now` 闭包进 `matches`，故脊柱 `FacetDef` 签名不动）。
- `now` 顺着 `projectSurface` / `fetchFacetSurface.config.project(events, now)` / `fetchSurface` 注入（供时间相关谓词档；无需者忽略入参，TS 允许少参回调）。

**其他面仍全 tag、行为逐字不变。**（grill 阶段 Q4 曾拟「扩脊柱 FacetDef 成 `tag|pred` 判别联合」，实现发现那是多余的——`matches` 谓词已够，故落在 registry 层组合，比原提案更省。ADR-0075「脊柱零改」在此仍成立。）

### D3 · `game` 卡 kind：moneyline 2-outcome，收进通用 `projectPredictionCard`

新增 `GamePredictionCardView`（`kind: 'game'`）= 两队行 `{ title, tokenId, cents, chance } × 2`。**收进通用 `projectPredictionCard`**（同 updown 收编先例——防「别的面偶有 game 盘被静默丢」复发），非 sports/esports 专属。

- **识别判据 = event 挂 `games` tag（id `100639`）** → `projectGameCard`（单 market 2-outcome team 盘；tag id 实现时 curl 复核）。
- **HeadlineCardView 排除 game**（同 updown——featured 头条只从 binary/multi 挑）。

### D4 · Tier-2 边界：只 moneyline，记分牌 theater 全 defer

> 🔴 **本条已被 [ADR-0089](./0089-prediction-game-card-official-compact-tier.md) 部分 supersede**（2026-08-05）：下面 defer 清单里的 **team logo / 实时比分 / BOx「Game N」进度**三项已兑现（照官方紧凑档重做 game 卡）。**其余一律仍然有效**——只投影 moneyline、比赛时钟 / 每队 map W/L 点阵 / spread / total 继续 defer。末句「game 卡 = 两队名 + 两侧赔率，仅此」**已作废**，今天的 game 卡还有队标 / 比分 / 赛程进度 / 队色按钮 / 联赛名。

一个 game event 可能带 moneyline + spread + total 三 market（esports）——**只投影 moneyline 那个**。**明确 defer**：实时比分 / 比赛时钟 / BOx「Game N • Best of M」进度 / 每队 map W/L 点阵 / spread / total / team logo。game 卡 = 两队名 + 两侧赔率，仅此。

### D5 · Live 判据 + 独立数据源

- **判据** = `live === true && !ended && startTime <= now && endDate > now`（domain `isLiveGame(event, now)`，`now` 注入，同 crypto `selectLiveMarkets`）。`live=true` 集**不纯**——混僵尸（endDate 早于 startTime 的 stale MLB）+ 预开赛单，官网亦额外套时间窗闸。
- ~~**Live 档过 union 工作集得出（R7 修订）**~~ → 🔴 **本条已被 [ADR-0084](./0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) D7 反转（2026-07-26，票 08）：`Live` 档改走独立 `live=true` 窄查询**（`tag_id=<该面 union> & closed=false & live=true`，keyset 翻到底，再本地过 `isLiveGame`）。本条当初的两个否决理由今天都不成立：① 「union 是 top-N 会截断」的**反面**前提（`fetchAllPagesForTag` 翻页到底）随网格改窄查询而消失——工作集不再是全集；② 「`sports&live` 会把 esports 泄漏进 sports」说的是**父 tag** 混装，D7 用的是**该面 union 的 `tag_id` OR** AND `live=true`，泄漏无从发生。**补齐了当初没做的核对**：两面并集全量爬（sports 1093 / esports 629）后，`live===true` 的行没有一条落在 `live=true` 查询之外，本地 `isLiveGame` 集合逐 id 相等。**判据本身（`isLiveGame` 谓词、`Live ⊂ 展示的 league/游戏`、非 curated league 不进 Live）一行未动**，换的只是候选集怎么取。

### D6 · All 口径 / 计数自洽（承 0077 D3）

`All` = 抓到的工作集去重条数，**不特判**官网侧栏计数（recon 坐实官网 per-league 计数是 games-only、单 tag closed=false 不可复现：MLB 侧栏 149 vs tag 202）。内部自洽（侧栏 count === 网格卡片数）优先。0 计数档显 0（ADR-0075 D5）。

## 后果

- **通用投影加 `game` kind** + registry 层加 `liveFacet`/`liveFacetDef`（+ 注入 `now`）——有粘性的结构变更集中在这两处；**脊柱（`projectFacetSurface`/`FacetDef`）零改**（`matches` 谓词本就够表达 Live，`Live` 档复用现有 union 工作集、无新数据源）。
- sports/esports 各 = 1 条 registry union + presentation（icons/labels/顺序）+ Live predicate facet 配置。nav 已注册（`predictionCategories.ts`）。
- **别名坑**（实测勿猜）：`crint`(URL)=`international-cricket`(tag) · `cs2`(URL/label)=`counter-strike-2`(tag) · `lol`=`league-of-legends` · `ucl`(非 `champions-league`) · `mls`(非 `major-league-soccer`)。
- **未消/defer**：高保真体育产品（两层树 / 模式 tab / 实时比分 theater）——真要做另开 Tier-2 PRD。
- **推翻 0077 D5**：sports/esports 从「bespoke defer」改判「降维 union 面 + 两个脊柱扩展（predicate facet / game 卡）」。
