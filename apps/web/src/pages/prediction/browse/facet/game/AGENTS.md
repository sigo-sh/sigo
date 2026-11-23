# prediction/browse/facet/game — 行式赛事面

区块规则见 [`pages/prediction/AGENTS.md`](../../../AGENTS.md)；浏览面其余件见 [`browse/AGENTS.md`](../../AGENTS.md)。

```
└── game/              # **行式赛事面**（sports/esports 共用一个 `GameSurface`，PRD #54 A1）
                       #   14 文件（含 6 份 colocate 测试）：
                       #   GameSurface（分叉自 FacetBrowseSurface：同侧栏同两条 query，主栏换成
                       #     行 + 分组；**同页两区**——行式区恒在上，下面是带标题的 `Futures &
                       #     props` 区（复用既有方卡网格，不截断不折叠）。🔴 分流判据 = **投影后**
                       #     `card.kind === "game"`：⛔ 不用 `event.kind`（跨 event 归组后足球主行
                       #     是 unsupported 但卡仍是 game）、⛔ 不用 `teams.length === 2`
                       #     （`ucl-cel1-a-a` 是 game 行却 teams=0）。丢弃非-game 卡 = 常年空页
                       #     （实测 nba 0/20 · nhl 0/4 · golf 0/18 是 game 行）；**某区 0 卡整块
                       #     不渲**（含区标题），两区皆 0 才走空态。
                       #     🔴 主栏挂 **`@container/board`**（本仓首个容器查询，票 10）——窄屏
                       #     逐档退化的量就是它；⛔ 窄屏**不回落方卡**（真回落两区就同形了））
                       #   + GameRowCard（一行一场：meta 行 + 两队块 + 赔率栅格。🔴 **另起
                       #     testid `game-row-card`**，不复用网格那套 186 定高外壳约定——判据是
                       #     容器不是 kind，混合网格里的 game 事件仍渲方卡，两份渲染器有意共存）
                       #     一行 = 7 个 `<a>`（左块 + 六格）+ 1 个收藏星 button，链接**恒指向
                       #     本行 event**；缺档格印 `—` 且不是链接。带插值的串一律走
                       #     `i18n._(msg`…`)` 的组件外纯函数——组件里的 t`…${}` 会让 React
                       #     Compiler 整个组件掉出记忆化。
                       #     🔴 **三向盘（足球）ML 列三格**（`card.draw !== null`）：`DRAW` 居中、
                       #     中性无队标，一行变 8 个 `<a>`；格高经 `--odds-cell-h` 从 34 压到 30
                       #     （稿 `OddsGrid`），SPREAD/TOTAL 仍各两格、`justify-between` 与队名两行
                       #     齐平——⛔ 不补第三个 `—`）
                       #   + GameRowSection（组头：标题 + ICU plural 件数 + 三档列名。列名与行
                       #     共用 `GAME_ODDS_GRID_SHELL` + `GAME_ODDS_COLUMNS` 的列宽比例 ⇒ 列名
                       #     恰落在自己那列上方）
                       #   + gameOddsColumns（三档列的名册 / 几何 / **组级缺档置灰**判据；表头文案
                       #     取区块根的 `gameOddsCopy`（与详情页三档行同源），列 key 直接**是**
                       #     domain 的 `GameOddsTier`，本面不另立同值联合。
                       #     🔴 **窄屏丢列也在这份名册里**（`drop` 字段 + 栅格几何的 `@max-*`，
                       #     票 10）：board ≥620 三档 / ≥470 两档 / 其余只剩 MONEYLINE，战绩与
                       #     SPREAD 同档掉（`GAME_ROW_RECORD_DROP`）。表头与格子照同一个字段丢 ⇒
                       #     对不上是结构性不可能；⛔ 不用 ResizeObserver（prerender 会抖一次
                       #     列数）、⛔ 不用视口断点（侧栏一改即失效）。**闸只能在 e2e**——jsdom
                       #     不实现 `@container`，写进组件测是恒绿假闸）
                       #   + gameRowGroups（分组维度随档变：联赛档按日期 / All 与 Live 按联赛；
                       #     组内按开赛时刻升序、缺时刻落尾。纯函数、domain 零改动）
                       #   + gameSurfaceSections（两区分流 + **行式区的已完赛过滤**，票 09）：
                       #     🔴 两步有先后——先分流、再只滤 game 那一半 ⇒「方卡区不受影响」是
                       #     结构保证。判据 `card.finished`（`ended || 全部 moneyline 腿 closed`）
                       #     在 domain（`isFinishedGame`），⛔ 组件里不 `markets.every(...)`；
                       #     滤后**不补拉**（已知取舍：侧栏计数 > 面上行数）
                       #   + gameRowShell（行外壳几何常量：外壳 / meta 行 / 左块宽 / 队名行高）
                       #     — 真行、组头与骨架**共用这一份**。🔴 抽出来只为让「骨架行高 = 真
                       #     行高」是结构保证；⚠️ meta 行 `min-h` 是 **26 不是稿上的 22**（收藏星
                       #     `icon-sm` = 26 恒撑着，22 从没生效过；不写实高骨架就矮 4px 且无红灯）
                       #   + GameRowSkeleton（首次加载态，票 11）：**6 条**与真行同形同高的骨架行，
                       #     取代此前那颗居中 `LogoLoading`（**只在行式面**，其余 8 面不动）。
                       #     三档表头**印真字**（跨项目恒定 chrome）、组头**只画灰条**（标题是数据
                       #     派生的，造假名等于在加载态撒谎）。🔴 **testid 另起 `game-row-skeleton*`**
                       #     ——确定性层 e2e 大量拿 `waitFor(game-row-card)` 当「数据到了」的信号，
                       #     复用即整组假绿（组件测锁死这条）。⚠️「不跳」只对**两向盘**成立：
                       #     三向盘真行更高（体 106 vs 76）/ 某档 0 条 game 行 / 组头缺标题三档
                       #     照样跳——⛔ 不承诺逐像素
```

> 加了新文件就同步更新这张表——它是本面「新文件落哪」的判据本身。
