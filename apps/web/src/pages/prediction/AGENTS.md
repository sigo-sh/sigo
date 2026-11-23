# pages/prediction — 预测市场页装配 + 渲染层

## 定位

apps/web 的预测市场页装配 + 渲染层。数据源是 Polymarket 而非 Hyperliquid——本仓唯一的非-HL 集成，判官是 [docs.polymarket.com](https://docs.polymarket.com)（ADR-0065）。消费 `@sigla/prediction` 的 `.` 门 headless 内核（hook / entity / 投影 / calculator），按 ADR-0049 自行渲染 JSX。业务逻辑 / 公式 / 校验 / 投影在 `contexts/prediction`，不在这里。

## 新文件落哪

先问「哪个路由面」：

- 只服务一个面 → 落该面目录（默认选项）。
- 被两个面消费 → 上提到最近共同祖先（多数情况是本目录根）。兄弟面互不 import：`browse/` · `detail/` · `mine/` · `deposit/` 之间、`browse/facet/` 与 `browse/card/` 之间都如此；区块根件引任意后代不受此限。
- 「看起来像通用原语」不是上提理由——投机上提是本区块上一次退化成 53 文件平铺的直接原因。
- 机器闸：`package-by-feature/no-sibling-face-import`（lint error，含动态 import）· `no-type-bucket-dir`（禁 `components/` `hooks/` `utils/` 目录）· `pnpm arch:dir-shape`（单面件别放根、单层文件数）。
- 两处落点例外：`deposit/` 不是路由面（见 [`deposit/AGENTS.md`](./deposit/AGENTS.md)）；提现弹窗住 `mine/withdraw/` 不住根（判据 = 扇入面数，见 [`mine/AGENTS.md`](./mine/AGENTS.md)）。

## 目录（按路由面分域）

顶层子目录 = 路由面。各面内部的文件职责与坑写在该面的 `AGENTS.md`，改哪个面读哪份；区块根件写在这里。

```
pages/prediction/
├── PredThumb.tsx  # 事件缩略图，4 面共用
├── outcomePalette.ts  # 候选项配色，browse 与 detail 的图共用
├── gameOddsCopy.ts  # 三档档名词表（`Moneyline`/`Spread`/`Total`），**browse 行式面与 detail
│  # 三档行共用**（PRD #54 H4）：行卡点哪一档、详情页就认哪个名。
│  # 🔴 三条都带 `context: "sports odds column"`——`Spread`/`Total` 在本仓
│  # 已各有主人（盘口买卖价差 / 票据总计），不带 context 中文当场串味。
│  # ⚠️ 取**单数**（官网详情页用复数），两处同源优先于跟官网
├── useCountdown.ts  # 倒计时，browse/card 与 detail 共用
├── useNowMs.ts  # 每秒一跳的 ticker（**全区块唯一那一份**）：useCountdown / detail/InstanceStrip
│  # / browse/card/GameCard（footer 的 live↔开赛时间翻面）/ Activity 相对时间共用
├── useUpDownTitle.ts  # Up/Down 标题解析，同上
├── PredictionNav.tsx  # **三面共享的固定顶部 chrome**：标题块（恒「Prediction Markets」+ 统计
│  # + 搜索 + Deposit + 账户下拉）+ CategoryNav。browse/detail/mine
│  # 都挂它。🔴 文案固定、自带内部 gap = 导航条不跳的**结构性**保证；
│  # 改它前先读 ADR-0065 A-15（有 e2e 闸盯着各面 y 相等）
├── PredictionSearchBox.tsx  # 顶栏搜索浮层：sort/topics 入口、键盘快捷键、搜索结果预览；结果页下沉 browse/search/
├── PredictionAccountMenu.tsx  # 上面那颗 `My Predictions ▾` 账户下拉（ADR-0065 A-19）：余额头
│  # + 两个去处（mine / settings）。🔴 **取数只在打开时发生且是结构性的**
│  # ——三个 hook 全关在 `DropdownMenuContent` 里，Radix 关闭即卸载
│  # （不是给 hook 传 `enabled`，那种写法忘得掉）。身份与格式化复用
│  # `mine/` 那几份：本文件是**区块根件**，引后代是规则明文放行的
├── PredictionAccountBalances.tsx # 上面那块余额的**纯展示件**（零 hook）：未登录整块不渲 / 在途骨架 /
│  # 缺数 `—`。拆开是为了这三条能用组件测钉死——确定性层 e2e 没有
│  # 未登录缝（`DEV_AUTO_AUTH` 是构建期 env），那条判据只能在这一层守
├── CategoryNav.tsx  # 一级分类导航条，被 PredictionNav 组合（判据/坑见 ADR-0065 A-14）
├── PredictionDepositDialog.tsx # 充值弹窗入口件，mine 与 detail/trading 共用（内部件在 deposit/）
├── AssetCombobox · CoinDisc · assetBrandColors · bridgePickerOptions
│  # 桥的展示原语（可搜索选择器 / 币标圆盘 / 品牌色 / 两列清单），
│  # deposit/ 与 mine/withdraw/ 共用 ⇒ 上提到根（ADR-0082 D15）
│
├── browse/  # /prediction · /$category · /$category/$facet → browse/AGENTS.md
│   ├── facet/  # facet 脊柱：surface 变体 + 响应式侧栏 + tag 配置（ADR-0075~0078）
│   │   └── game/  # 行式赛事面（sports/esports 共用 GameSurface）→ browse/facet/game/AGENTS.md
│   ├── card/  # 4 个 kind 叶子渲染器 + 展示原语 + 共用外壳
│   └── search/  # 搜索结果面
├── detail/  # /prediction/markets/$eventSlug → detail/AGENTS.md
│   ├── chart/  # 概率图 + 标的价图 + 恒高图区
│   ├── discussion/  # 评论流 / 持仓榜 / Activity → detail/discussion/AGENTS.md
│   └── trading/  # 下单票据 + 授权门 + 盘口
├── mine/  # /prediction/mine：MyPredictionsPage + 三个 tab
│   ├── （Positions / Orders / History + ProfileHeader / SummaryCards / OtherAccountsNotice + 身份 hook）
│   └── withdraw/  # 提现弹窗（ADR-0082）：入口件 + body + 进度卡 + 报价摘要 + 关窗清理 hook
│  # ⚠️ 住这里不住根：只有 mine 一个入口（判据 = 扇入面数）
└── deposit/  # ⚠️ 非路由面：PredictionDepositDialog 的私有内部件
    └── （DepositDialogBody = 全部数据 hook 的落点 + 地址面板/details/进度卡）
```

> 加了新文件就同步更新对应那张表（根件改这里，面内件改该面 `AGENTS.md`）——表是「新文件落哪」的判据本身。

## 规则

**业务逻辑委托 `@sigla/prediction`**：投影 / 分类 / 概率派生 / 金额计算一律调包的 `.` 门出口，本目录不写业务公式。格式化与布局决策两壳共用，落在 `@sigla/prediction/shell` 的 `predictionFormat`（SIG-160 自本目录下沉，mobile 同源）：**纯格式化**（`toFixed` / 单位切换 / 文案）与**布局决策**（top-N 截断 + "+N more"、多序列合表、标题搜索过滤）。后者是「壳决定展示多少」，不是领域规则——领域侧 `predictionCard.ts` 的注释也显式把它划归壳。

## 坑

- **两侧不是 Yes/No 的盘**（updown 的 `Up`/`Down`、赛事盘的两支队名）→ `PredictionEvent.kind` 恒 `unsupported`，通用投影一律返 null。这条已复发四次（通用面丢卡、updown 详情 not found、game 卡、game 详情 not found），症状都是「卡片能点，点进去 Market not found.」。现有编译期闸：`eventDetail.ts` 的 `DETAIL_BY_CARD_KIND`（`Record<PredictionCardView["kind"], …>`）——**新增 card kind 没接详情面就编译红**。
- **Polymarket `active: false` 占位 market**：negRisk 事件的 gamma markets 混有未激活占位（有合法 clobTokenId 但 price 0.5 / vol 0），ACL 层已丢弃；区分信号只有 `active`，且 `active` 与 `closed` 正交。
- **概率图的 `p` 是裸中价非成交价**——禁 WS append，走定时重拉。
- **动态 import 不进静态依赖图**：`PredictionPage` 用 `lazy(() => import(...))` 引三个 surface，重构搬文件时 grep `from "..."` 抓不到，只有 tsc 会报。
