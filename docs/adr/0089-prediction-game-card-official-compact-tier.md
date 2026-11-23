---
status: accepted
date: 2026-08-05
supersedes: []
amends:
  - 0078-prediction-sports-esports-live-facet-surface
superseded_by: []
amended_by: []
codified_in: []
---

# prediction game 卡 —— 照官方紧凑档重做（去标题头 + 队标/比分/赛程 + 队色按钮 + 实时概率）

## Status

accepted（2026-08-05，`.scratch/prediction-game-card-official/` PRD + 票 01~06 全落地）。

⚠️ **编号是 0089 不是 PRD D15 写的 0088**：`.worktrees/feat-prediction-comments` 分支上有一份未 commit 的 `0088-prediction-comments-read-only-mirror.md`，且那边票 10~14 的几个 commit 已经在引 ADR-0088（develop 上看不见它，`ls docs/adr/` 的最大编号确实是 0087）。大佬拍板本票让号。⚠️ **开新 ADR 前记得连 `.worktrees/*` 一起扫编号**。**决策随后**：本 ADR 是票 07，前六票已逐票 commit（`3104f36d` 结构 + 溢出闸 / `e0962241` 线格式 / `a5561b55` 队标·比分·赛程 / `9a8a084a` 队色按钮 / `792d5a15` 实时概率 / `4acb7ed3` footer 联赛名）。

🔴 **部分 supersede [ADR-0078](./0078-prediction-sports-esports-live-facet-surface.md) D4 的三项**：team logo、实时比分、BOx「Game N」赛程进度。**D4 其余全部保留**——只投影 `moneyline` 决胜盘，spread / total / 分局盘（`child_moneyline`）/ 比赛时钟 / 每队 map W/L 点阵一律不做。边界与「当初 defer 的理由今天为什么不成立」见下方「与 ADR-0078 D4 的正面辨析」。

承 [ADR-0065](./0065-prediction-polymarket-context-integration.md)（Polymarket context 总纲）、[ADR-0078](./0078-prediction-sports-esports-live-facet-surface.md)（`game` 卡 kind 的出处 + `isLiveGame` 谓词）、[ADR-0085](./0085-prediction-browse-wire-format-and-trending-into-bff.md)（浏览面线格式收口——本 ADR 往里加三个字段）、[ADR-0009](./0009-downstream-client-tactical-ddd.md)（派生进读模型投影）。

判官 = **Polymarket 官网实测**（本仓唯一非-HL 集成，ADR-0065；[docs.polymarket.com](https://docs.polymarket.com) 对 `score` / `period` / `teams[]` 的语义与格式**一个字都没写**，故本 ADR 的协议事实全部来自 curl + agent-browser 实测）。

⚠️ **设计稿没有 game 卡**（`docs/design-system/mockups/Sigla/pc/prediction-pc.jsx` 对 `game` / `team` 零命中，本票复核）⇒ 这张卡**没有 mockup 视觉权威**，[ADR-0061](./0061-mockup-restoration-contract-tokens-over-pixels.md) 的「稿是视觉权威」在它身上不适用，视觉判官是官网实测。这条要记住：下一个照稿同步的人在稿里找不到这张卡，不代表它该被改回稿里那种卡。

## 背景

### 一、症状：网格里每一张 game 卡都画到卡片外面

实测 `localhost:7001/en-US/prediction` 99 张卡：**14 张溢出，全部是 game 卡**（`clientHeight 186 / scrollHeight 194`）。四种卡共用的外壳钉死 `h-[186px]` 且**没有 `overflow-hidden`** ⇒ 多出来的部分直接画在卡底色之外，用户看到「成交量那行掉到卡外、和下一行卡挤在一起」。

**不是偶发、不是长标题触发**：旧 game 卡 = 「binary 卡的结构 + 两队行」，内容高 = padding 30 + 缩略图标题头 40 + gap 12 + 两队行 78 + gap 12 + footer 37 = **209**，而卡高是常数 ⇒ 每一张都溢出。

⚠️ **溢出数字对不上是正常的**：`scrollHeight` 报 194 而算出来是 209——`scrollHeight` **不计下 padding**。真实缺口 23px 不是 8px，**别照着 8px 调尺寸**。（票 01 反证时把标题头加回新结构量到的是 214——那是**重建出来的对照组**，与线上旧卡的 194 不是同一次复现，别当成漂移。）

∴ 根因是结构不是尺寸：赛事标题（`Dota 2: BetBoom Team vs OG (BO3) - 1win Essence Playoffs`）两行截断后既读不完整也不提供信息，还把垂直空间吃光。

### 二、官方紧凑档（Polymarket 首页混合网格那一套，实测 180 高）

```
[队标] 1 │ BetBoom Team              89%      ← 队标 + 比分 + 竖线 + 队名 / 右侧实时概率
[队标] 1 │ OG                        11%
[  BetBoom  ] [     OG     ]                  ← 两个队品牌色按钮，各自进详情
● GAME 3   $2M Vol.  · Dota 2            ☆    ← live 时印赛程进度，否则印开赛时间
```

关键是**整张卡没有标题、没有缩略图**——两队行本身就是标题面。

### 三、本轮取证事实（写下来免得下次重测）

| 事实 | 实测判据 |
|---|---|
| 🔴 `score` / `period` 是**无契约的展示串、按 sport 异构** | esports `000-000\|2-1\|Bo3` + `3/3` · mlb `0-0` + `Top 1st` · 网球 `6-2, 5-7, 0-4` + `S3`。gamma 文档不描述其格式 |
| 🔴 `teams[].abbreviation` 是**小写代号不是展示短名** | `tl1` / `9ine` / `svitoli` / `costoul`——官网从不印它 |
| 官网印的短名 = `alias ?? name` | 网球 `E. Svitolina`（`name` = `Elina Svitolina`）；电竞 `alias` 恒 null 故落回 `Liquid` |
| 官网按钮另有**更短的第二档** | `S. Costoulas` → `S. Cost.` · `Moyuka Uchijima` → `Moyuka`。规则逆推不全 ⇒ 不复刻 |
| 🔴 官网 footer 的 `GAME n` **不是「live 就印」** | 网球 live 卡（`period="S1"`）官网既不印 `GAME n` 也不印比分；只有 `period` 为 `n/m` 的电竞卡才印 |
| 官方队色用法 = 队色作字色 + **同色遮罩** `opacity 10%（亮）/ 20%（暗）` | 原样用 gamma 的 hex、零校正 |
| 🔴 官方在野**撞色率 ≈33%** | 六张卡撞两次：`PlayTime` vs `Team Resilience` 双方都是 `#f54336`；`OG #134F89` vs `GamerLegion #364B88` 两个深蓝几乎同色 |
| `teams[].name` 与 moneyline outcome 字符串**逐字相同** | `"BetBoom Team"` / `"OG"`——这是字符串匹配不是 id 关联 |
| `teams[].record` 实测恒 `"0-0"`；上游每队 10~12 键 | 实测另有 PRD 没点名的 `alias`（38/100 非空）⇒ 「按列表逐条排除」会漏，只声明消费字段才挡得住 |
| 抓 gamma 要带浏览器 UA | 对 urllib 默认 UA 返 403 |

## 决策

### D1 · 目标形态 = 官方紧凑档，一档打通两个网格

通用网格与 sports/esports facet 网格**共用同一张卡**。官方实测另有两档，**都不做**：`/esports` 分类网格（268 高，联赛头 + `A vs B` 标题 + 小数赔率 `2.08x` + 概率条、无按钮）、`/sports/live` 记分板（每盘分列 + MONEYLINE/SPREAD/TOTAL 三列）。理由：那两档要连网格容器行高一起改，与「四 kind 同高」这个既有不变量冲突 ⇒ 属独立票。

### D2 · 删标题头是**结构性**修法，卡高常量不动

删掉缩略图 + 事件标题头（官方紧凑档没有这一块），省下的 40 头 + 12 gap 正好装下两队行与按钮。**卡高保持 186（不跟官方的 180）**——四 kind 同高比对齐官方像素重要。

🔴 **溢出由结构消失，不是把尺寸挤进去**。附带的两条实现约束：

- **三块（两队行区 / 按钮行 / footer）写死 `shrink-0`**：flex 会先把可压缩子块**压扁**再溢出，而压扁**不动 `scrollHeight`** ⇒ 不关掉压缩，溢出闸就是哑的。
- **`<a>` 不能嵌 `<a>`** ⇒ 网格分派壳对 game kind 不包外层 Link（见 D4）。

### D3 · 卡上口径从 `¢` 改 `%`

与 binary / multi 卡统一，也与官方紧凑档一致。

### D4 · 整卡单一 `<Link>` 拆成三个（行区 + 两个按钮），同一目的地

官方紧凑卡不是一个大 `<a>`。三个链接**都指向该事件详情页**——**不做**官方那个 `?outcomeIndex=` 预选侧（我们的 game 详情今天没有预选某队的入参，那是详情面改造）。

**已知取舍**：整卡 hover 仍来自共用外壳，但只有三个子区可点 ⇒ footer 那条带会亮 hover 却不导航。改成 stretched-link 能修，但那会把「行区可点」变成「整卡可点」——留给后续票拍板，**本 ADR 不定**。

### D5 · 线格式扩三项，`teams[]` 裁到 4 字段

浏览面事件线格式（ADR-0085 的收口，trending 与 facet 共用一处）新增：

- `teams[]` → 只留 `{ name, alias, logo, color }`。**丢掉** `ordering`（ADR-0078 D3 明文不假设 home/away，保 gamma token 顺序）、`record`（恒 `"0-0"`）、`abbreviation`（D9）、`league` / `id` / `providerId` / 时间戳。
- `score`、`period`：**原样字符串下发，解析在 domain**（ACL 不猜格式）。

`live` / `ended` / `startTime` 今天已在线格式内，未动。

🔒 **两个方向的闸不对称，两道都要**：漏下发有编译期闸（`TeamWireGate` / `MarketWireGate` 同族——DTO 声明了字段而 shape 函数忘映射即 `TS2344`）；**多下发没有红灯**（只会撑大 payload）⇒ 只能靠 wire 测钉住「`teams` 恰 4 键」。

### D6 · 队 ↔ 盘口两侧靠**队名字符串**对齐，逐项独立降级

`teams[].name` 与 moneyline outcome 逐字相同（背景三）。对不上时**逐项降级、彼此不牵连**：队标 → 中性占位盘；队色 → 该侧中性；短名 → 退回 outcome label。

🔴 **绝不因为对不上就不投影 game 卡**——「卡片静默消失」是本仓复发四次的陷阱（通用面丢卡 / updown 详情 not found / game 卡 / game 详情 not found）。

### D7 · `score` **白名单**解析，未知形态整列不渲

只解析已实测的两种形态：`a-b`（mlb / 网球当前盘）与 `x|a-b|BoN`（esports，🔴 取**中段**——首段是回合分 `000-000`、末段是赛制 `Bo3`）。未命中 ⇒ **比分列整列不渲**，卡照常出（不抛错、不落 0、不猜）。

**否决「取串里最后一组 `\d+-\d+`」的通用解析**：它在网球上是推测、在没见过的 sport 上是赌。**印错比分与印错价格同级**——白名单的降级是「少一列」，通用解析的降级是「印了个错数字且没有红灯」。

两条配套约束：

- 正则**整串锚定**（去掉锚定，网球 `"6-2, 5-7, 0-4"` 会被解成某一盘的分数）。
- 比分两位是**位置对位**（第一位属 `teams[0]`）⇒ 只在 `teams.length === 2` 时解析；**一侧解不出则两侧一起清空**（半列比分会让两行错位，而「缺的是谁的比分」卡上表达不出来）。

### D8 · 比分只在进行中印；`GAME {n}` 只在 `period` 是 `n/m` 时印

**这是两个判据，不是一个**（PRD D9 原文「live 就印」被官网实测改口，大佬拍板分开判）：

- **比分**：`live` 才印（非 live / `ended` 整列不渲）。live 判据**直接复用 domain 既有的 `isLiveGame(event, now)`**（ADR-0078 D5），不新造第二套 live 定义。⚠️ 我们对 mlb / 网球也印当前盘比分而官网不印——**这是刻意的**，不是漏改。
- **`GAME {n}`**：只在 `period` 解得成 `n/m` 时出，其余 live 态回落通用 `LIVE` 标记。这是**官网的判据不只是我们的**（背景三）。

⚠️ **投影里没有时钟**：`projectPredictionCard` **不加 `now` 参数**（那会逼六个调用点、含只想拿 `kind` 的 `projectDetailView` 全都持有时钟）。做法是把 `live`/`ended`/`startTime` 三分量**原样搬到卡视图上**，壳按渲染时刻喂给 `isLiveGame`——`isLiveGame` 的入参从 `PredictionEvent` 放宽成结构类型 `LiveGameFields`，event 与 card 共用同一份定义。

### D9 · 短名取 `alias` **不是** `abbreviation`（推翻 PRD D2 字面）

PRD D2 与票 02 原文写「按钮印 gamma `abbreviation`」，照字面实现会在按钮上印出 `svitoli`（背景三）。⇒ 线格式改下发 `alias`，展示名 = `alias ?? name`，行与按钮**印同一个名 + CSS 截断**（官网那档更短的形态规则逆推不全，不复刻）。

### D10 · 队色照官方用法，但**撞色时两侧一起回退中性**

**我们不照抄官方的失效态**（在野撞色率 ≈33%，背景三）。按钮上色的**唯一功能**就是区分两队，两队同色时它 100% 失效 ⇒ 此时上色不如不上；只退一侧还会把「有色 = 某种状态」这个错误暗示留在卡上。

- 判据 = 两队色转 **OKLab 算欧氏距离**，`< 0.1` ⇒ 两侧一起中性。
- **不用色相差**：`#f54336` 那对色相差是 0、两个深蓝差 ~16°，深浅撞色靠色相根本测不出。
- **阈值 0.1 由三对实测夹具夹出**：`#f54336`/`#f54336` = 0 · `#134F89`/`#364B88` = 0.031（都回退）· `#107040`/`#3e7fe0` = 0.250（保留）。距两档分别是 3.2× 与 2.5×——**不是一个数量级，但两侧余量同量级**，不偏袒任一边。这是夹具夹出来的工程取值，不是从感知实验推的。

### D11 · 只钳**字色**的 OKLCH 明度，遮罩底色不钳

暗色主题设下限 `0.68`（对齐 theme.css `.dark` 分类色 ramp 下沿——那批色就是为「在 L=0.10 背景 / L=0.19 卡面上分得开」调出来的）、亮色主题设上限 `0.62`（对齐 `:root` 那档）。**钳制是单向的**（已在限内的色一点不动）。

理由：深蓝当字色在黑底上实测不可读，这**与队色数据无关、是纯渲染问题** ⇒ 只该在字色那一路修；遮罩只有 10~20% 不透明度，深色在两个主题上都读得出来。

⚠️ **人工过目用的是代理样本**：PRD 点名的 `#134F89` 落地当天已不在盘上，实测换成**同明度**的 ZYB Esport `#484879`（OKLCH L=0.4248 vs `#134F89` 的 0.4230）——两个主题下各看过一眼。别把这条读成对 `#134F89` 本身的直接实测。

两条实现约束：

- **字色吐 `oklch()` 串不转回 hex**：抬明度会把色推出 sRGB 色域，色域映射交给浏览器做（CSS Color 4 原生行为），不自己写一套会把高彩度色 clip 成浑浊色的近似。
- **hover 那一档遮罩**（10→20 / 20→30）PRD 没点名，但它是**与中性档 hover 对齐**（中性档本就是 `bg-muted → bg-muted/70`）：两档按钮同在一张卡上，只有一档有反馈会读成「另一档不可点」。
- **两个主题各一个 CSS 变量 + `dark:` 变体**（inline style 里没有主题分支，这是唯一接法）。⚠️ 这是对 uikit「禁手写 `dark:` 覆盖」的**有意例外**：那条规则针对**语义色 token**（token 自己就是主题感知的），而队色是运行时 API 数据、没有 token 承载。同理，队色 hex 进 style **不违反**「禁写死 hex」——那条探针拦的是源码里的字面量，队色是**数据不是设计**。

### D12 · 两队概率**各订各的**实时价，🔴 **不取补数**

每队一个订阅，与多候选卡逐行订阅同一个 hook ⇒ 共享同一条 socket，网格里多张 game 卡同时在场也不多开连接。未到价（冷启动）回退 REST 快照。

**刻意不照二元卡 `useLiveBinaryView` 的先例**（那边 No 侧由 Yes 取补数）：两队虽是同一个 moneyline 盘的两侧，但**各有各的 book**，两边中价不保证互补 ⇒ 拿一侧取补数是在**编造另一侧的读数**。代价是冷启动那一瞬可能一侧实时、一侧快照（两数之和 ≠ 100%），这一态只活到对面第一帧到达为止——「印真实观测」比「印一个凑够 100% 的推算值」更接近这张卡的用途。

⚠️ 仓里这两个先例互相矛盾且**选错没有红灯**，故把判据写死在这里：**问的是「这两个读数是不是同一个 book 的两侧」**，不是「是不是同一个 market」。

### D13 · footer 的联赛 / 项目名走**已有的** curated 字典，不新增线格式字段

- **归属 slug 在域层**（`resolveGameLeagueSlug`）：名册 = 有赛事盘那两个面（esports / sports）的侧栏档，**转问 registry、不另抄一份**——这一格印的名字与「点进去落到哪张档页」必须同源。
- 🔴 **定序取名册序不取 `event.tags` 序**：gamma tag 顺序不保证稳定，跟着它挑 = 同一场比赛两次响应可能印不同联赛。
- **显示名在壳**（`leagueCopy`）：复用 facet 侧栏那份字典，**缺文案就整格不印**（不回落 `mobile-legends-bang-bang` 那种裸 slug）。配 parity 单测当闸——registry 加档忘配文案即红，**这条闸只能长在壳里**（名册在域、文案在壳）。

⚠️ **PRD 举的 `WTA Tour` 印不出来**，这是刻意的：curated 名册是**项目级**（`tennis`），没有 `wta-tour` 档 ⇒ 网球卡只会印 `Tennis`。要印联赛级就得新增线格式字段或新增一份文案表，两条都被 D13 明文排除。

### D14 · 派生全部收进 domain 投影，壳只剩「要 `now` 的那半条」

比分解析、赛程进度序号、撞色判定、明度钳制、联赛归属 slug、**「两侧比分同生共死」**——全在 domain 卡片投影里算完。壳只剩两件事：纯格式化，以及 `live`（那条要渲染时刻的 `now`，投影里没有时钟）。

判据是根宪法「派生别在组件/hook 里裸算」（ADR-0009）。⚠️ 分界线容易画歪：初版把「同生共死」写成壳里的 `live && a.score !== null && b.score !== null`——**只有 `live` 那一半真需要 `now`**，另一半是对投影自身输出的纯派生，留在壳里就违规了。

### D15 · i18n

`GAME {n}` / `LIVE` 走 Lingui（prediction catalog）。**队名 / 短名 / 联赛名 / 项目名一律不译**（它们是数据不是文案）。

## 与 ADR-0078 D4 的正面辨析（**部分 supersede**）

ADR-0078 D4 原文 defer 七项：**实时比分 / 比赛时钟 / BOx「Game N • Best of M」进度 / 每队 map W/L 点阵 / spread / total / team logo**，并钉死「game 卡 = 两队名 + 两侧赔率，仅此」。

本 ADR **兑现其中三项**（team logo、实时比分、BOx 赛程进度），**其余四项继续 defer**（比赛时钟、每队 map W/L 点阵、spread、total），**「只投影 `moneyline` 决胜盘」这条落点原封不动**——多-market 赛事的 `child_moneyline` / `totals` / `map_handicap` 一律不取，`isMoneyline` 那个定位器一行未改。

**当初 defer 的理由为什么今天不成立**：D4 的理由是「贵的是比分/时钟/BOx 记分牌 theater」。那个「贵」指的是 **Tier-2 体育产品形态**（每盘分列的记分板 + 比赛时钟 + 模式 tab），不是这三项数据本身——本轮实测它们**零额外请求**：`score` / `period` / `teams[]` 早就在同一发 event 响应里，只是被线格式裁掉了。⇒ 成本前提不成立的是「这三项贵」，而**「不做 Tier-2 记分板」那条判断今天仍然成立**（D1 明文不做官方那两档）。

∴ supersede 的边界钉死为：**D4 的「这三项 defer」作废；D4 的落点（只 moneyline）、其余四项 defer、以及「不做高保真体育产品」的总判断继续成立**。ADR-0078 的 D1 / D2 / D3 / D5 / D6 与本 ADR 无关，全部不受影响（D5 的 `isLiveGame` 反而被 D8 直接复用）。

## 已知代价（必须写下来，否则将来只看到好处）

1. **`score` / `period` 无契约** ⇒ 上游改格式我们**静默少印一列**，没有任何红灯，只有实测能发现。这是白名单换来的确定性的价格。
2. **白名单与官网在网球/mlb 上不一致是刻意的**（我们印当前盘比分、官网不印）——将来若有人「对齐官网」把这条改掉，请先回答 D7 那句「印错比分与印错价格同级」。
3. **联赛名只到项目级**（`Tennis` 不是 `WTA Tour`，D13）。
4. **官方按钮的更短第二档不复刻**（`S. Cost.`），长名靠 CSS 截断。
5. **撞色阈值 0.1 是三对夹具夹出来的工程取值**，不是感知实验结论。样本再多几对时该重夹。
6. **冷启动可能一侧实时一侧快照**（两数和 ≠ 100%，D12），只活到对面第一帧。
7. **footer 那条带亮 hover 却不导航**（D4 取舍）。
8. **组件测量不到布局** ⇒ 「不溢出」这条只能靠 e2e（缝 4），而 e2e 只跑确定性夹具那几张卡——真实数据下的新溢出形态仍要靠人眼。

## 后果

- **闸清单**（PRD 测试决策「缝越少越好、越高越好」，比分解析器 / 色差函数**各自不开测试文件**，行为由投影的输出观察）：
  - 缝 1 domain 投影 `predictionCard.test.ts`——三种 `score` 形态 / 未知形态为空 / 非 live / 三对撞色夹具 / 两个方向的明度钳制 / **队伍对不上仍出卡**。
  - 缝 2 线格式 `fetchFacetSurface.wire.test.ts` + 编译期漏裁闸（`TeamWireGate`）。
  - 缝 3 壳 `GameCard.test.tsx`——live/非 live 两态、队标占位、三个 CSS 变量逐侧不同值。🔴 **队标刻意不用 uikit `Avatar`**：Radix 的 `AvatarImage` 要等图真 resolve 才渲 `<img>`，jsdom 不加载图 ⇒ 有图与无图的 DOM 完全一样，那条占位闸会退化成**恒绿空断言** ⇒ 退回手写 `<img onError>`。判据是「闸还能不能红」，**换回 `Avatar` 之前先回答这一条**。
  - 缝 4 **e2e 溢出闸**（唯一新增的缝，挂 esports 面——确定性层 trending 夹具里没有 game 事件）：全部 game 卡 `scrollHeight <= clientHeight`，**同一次 evaluate 内量完**（分两帧量 = 假红）。同一个装配用例里另折进**队色两条**（遮罩 `background-color` + 按钮 `color` 的实测值）与线格式→复原→白名单解析→渲染那一串——**队色那两条是 D11 那个 `dark:` 例外唯一的端到端闸**：组件测停在 CSS 变量的值上，量不到 Tailwind 有没有真为 `bg-[var(--team-surface)]` / `dark:text-[var(--team-text-dark)]` 生成规则（漏生成时变量照样在 style 里、遮罩却透明）。
  - 壳 parity 单测 `leagueCopy.test.tsx`（registry 有档而字典缺文案即红）。
- **`contexts/prediction/CONTEXT.md` §Game 卡 的「Tier-2 全 defer」条已被本 ADR 部分作废**，随本票改写；`domain/predictionCard.ts` 的同款 docblock 一并改口（引证过期 = 让 reviewer 拿过期决策放行代码，ADR-0080 N2）。
- **明确不做**：官方另两档卡（`/esports` 268 档、`/sports/live` 记分板）、game 详情页（按钮不带预选侧 ⇒ 详情面无需接新入参）、binary / multi / updown 三种卡（一行不改）、`record` 与 home/away 语义、`/sports` `/esports` 网格容器行高。
- **未决 · 整卡可点**：D4 的 hover/可点范围取舍留给后续票。
- **未决 · 官方短名第二档**：规则逆推不全，样本够了再说。
