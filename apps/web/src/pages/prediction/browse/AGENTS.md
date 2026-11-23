# prediction/browse — 浏览面（`/prediction` · `/$category` · `/$category/$facet`）

区块规则与「新文件落哪」见 [`pages/prediction/AGENTS.md`](../AGENTS.md)。行式赛事面那一族见 [`facet/game/AGENTS.md`](./facet/game/AGENTS.md)。

```
browse/
├── PredictionPage.tsx     # 路由 component：category → surface 分发（三条路由共用）
├── search/                 # 搜索结果面：结果行、URL 筛选侧栏、结果页格式化与浮层文案
│   ├── PredictionSearchResultsPage.tsx
│   ├── PredictionSearchResultRow.tsx
│   ├── PredictionSearchFilterRail.tsx
│   ├── predictionSearchOptions.ts
│   └── predictionSearchFormat.ts
├── PredictionGridCard.tsx # kind dispatcher，被 PredictionPage 与 facet/ 各 surface 消费
├── categoryCopy · predictionSearch（分类清单 `predictionCategories` 已下沉 `@sigla/prediction/shell`）（CategoryNav 已上提到根）
├── HeadlineBanner · HeadlineChart · useLiveBinaryView
├── HotTopicsRail          # Trending 头条右侧的热门主题排行（ADR-0086）：名次 / 火苗前三 /
│                          #   `24h` 徽标，整行是 typed Link——**两种落点粒度**：一级分类面，
│                          #   或某面下的一个档（`LoL` → esports/league-of-legends），故两支
│                          #   `<Link>` 分开写（typed router 只认字面量 `to`）。🔴 排序 / 去重 /
│                          #   归属 / 成员判据全在内核（`projectHotTopics`），壳只做 label +
│                          #   格式化；`lg` 以下整栏不渲
├── hotTopicCopy           # 上面那栏的落点 → 显示名：**不新增文案**，把 categoryCopy 与三份
│                          #   facet 侧栏字典并成一个问法（∴ 榜上的名字与落地页的档名同源）。
│                          #   🔴 缺文案返 undefined 而非回落 slug（回落出来就是读不懂的裸串），
│                          #   配 parity 单测当闸：registry 加档忘配文案即红——那条闸只能长在壳里
├── leagueCopy             # 赛事卡 footer 那格「联赛 / 项目」的显示名（PRD D13）：**不新增文案**，
│                          #   把 sports/esports 侧栏那份字典换成「卡上该印什么」的问法。🔴 缺文案
│                          #   返 undefined 而非回落 slug（`mobile-legends-bang-bang` 那种裸串），
│                          #   配 parity 单测当闸：registry 加档忘配文案即红——同 hotTopicCopy
├── FavoriteStar · TeamLogo # 网格卡与横幅共用的两个展示原语（**住 browse/ 根不住 card/**）：
│                          #   收藏星被四张卡 + HeadlineBanner 消费；队标只被 game 卡消费，
│                          #   上提是为**行式赛事卡**（PRD A1）解开「兄弟面禁互引」——行式件
│                          #   落在 card/ 的兄弟面上，引不到 card/ 里的东西，不上提就得复制第二份
├── facet/                 # facet 脊柱 19 文件：surface 变体（通用 / crypto / weather）+ 响应式侧栏
│                          #   （desktop sidebar + compact rail / More）+ tag 配置（ADR-0075~0078）。
│                          #   ⚠️ **行式赛事面那一族已下沉 `game/`**
│                          #   ——本层曾恰好卡在 `arch:dir-shape` 的单层 20 上限，票 11 加两个文件时
│                          #   顶出去了；判据是「同一族 14 个文件只服务一个面」，不是纯数数
└── card/                  # 卡片 8 文件：4 个 kind 叶子渲染器 + 3 个展示原语
                           #   + predictionCardShell：4 张卡共用的外壳类串（定高 186 + 面色
                           #   + hover `bg-fill-3`/`shadow-card-hover`）。抽一处是因为
                           #   那串类此前逐字重复 4 份，加 hover 时必漂。
                           #   🔴 **GameCard 是分派壳的例外**：它照官方紧凑档自带三个 `<Link>`
                           #   （行区 + 两个按钮）⇒ `PredictionGridCard` 不给它包外层 Link
                           #   （`<a>` 不能嵌 `<a>`），`prediction-card` testid 落在卡自己的
                           #   `<article>` 上；卡内三块写死 `shrink-0`，塞不下时才会被 e2e
                           #   溢出闸抓到（压扁没有红灯）
```

> 加了新文件就同步更新这张表——它是本面「新文件落哪」的判据本身。
