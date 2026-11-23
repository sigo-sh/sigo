# prediction/detail — 详情面（`/prediction/markets/$eventSlug`）

区块规则与「新文件落哪」见 [`pages/prediction/AGENTS.md`](../AGENTS.md)。Discussion 块见 [`discussion/AGENTS.md`](./discussion/AGENTS.md)。

```
detail/
├── PredictionDetailPage   # 路由 component：按 kind 分派两个 body
├── UpDownDetailBody       # crypto up/down 专属主体（取数 + 装配 + 侧栏）
├── UpDownChartCard        # 上面那块图表卡（照稿重排，ADR-0065 A-18）：标题行 + 四态徽标
│                          #   + 窗口区间副标题 / hairline / 读数（Price to Beat + 30px 主角价）
│                          #   + 行尾大时钟（live）或 Go to live（其余，两者天然互斥）+ 图/占位
│                          #   + 图下方那一行 = instanceStrip 插槽（节点由 UpDownDetailBody 传入）
│                          #     与 Price|Prob 切换同排（窄屏切换自动换行到下一行）
├── InstanceStrip          # 窗口切换条：`Past▾` + `-6..-3` 四个胜负 pill + `-2 · -1 · 原点 · +1`
│                          #   四个时间 chip + `More▾`（四段不相交、并起来 = 端点返回集，
│                          #   同向 oldest→newest），点一格 = 导航到兄弟 slug；
│                          #   🔴 四段切基准是 **Viewport origin 不是锚**（ADR-0065 A-10.3）：
│                          #   点一格只移高亮、行零位移；高亮 = 逐格比锚 slug（不是「第 3 格」）。
│                          #   原点何时换由域层 `stripViewport.resolveStripViewportOrigin` 一处答完
│                          #   （三分支 + 尽头不推），原点存本组件 state ⇒ 别给它加 Suspense
│                          #   pill+chip 合成可横滚的带（两端渐隐），下拉留在带外；自动滚动**两档**：
│                          #   视口重算才居中，普通点击/边缘推进只做最小滚动（A-10.4）
├── UpDownClosedCard       # 已结算 updown 盘的**侧栏**卡（A-18 D8）：↑/↓ 淡色圆盘 + 按涨跌
│                          #   上色的 Outcome + 窗口区间 + 整宽 Go to live。awaiting 态仍走
│                          #   三 kind 通用的 MarketClosedCard（那一态没有结论）
├── countdownParts         # 大时钟分段（≥1h 多出 HRS）+ Closing 警示条该不该出。
│                          #   🔴 时钟转红 30s 与警示条 20s 是**两个**阈值，别合并
├── UpDownOutcomeCard      # 已结算窗**冷加载**时 Price 档的落地物（票 06 / PRD D3）：
│                          #   Outcome 大箭头 + Price to Beat / Final Price / 差值 + 窗口区间。
│                          #   🔴 刻意不画曲线——唯一可得的历史是异源（ADR-0065 A-9.2）
├── updownChartView        # `?view=price|prob` 的词汇表 + URL 归一（**server-safe**：路由
│                          #   `validateSearch` 直接 import；切窗的每个 Link 原样转发它，票 07）
├── windowChipLabel        # 上面那行 chip 的标签格式化（daily 出日期、其余出时刻；本地时区）
├── windowRangeLabel       # Outcome 卡的窗口区间（`Intl.formatRange`，同页同时区口径）
├── beatTone               # 涨跌方向 → 语义色类，图表卡与 Outcome 卡共用
├── predictionDetailViewModel  # 纯格式化 helper + **三档行名拼装**（`outcomeRowLabel` /
│                          #   `outcomeSideLabel`，PRD #54 H4）：档名取 `gameOddsCopy`、线值符号
│                          #   由 domain 算完。⚠️ 线值印法**按档分**——SPREAD 带符号（换侧的唯一
│                          #   信号）、TOTAL 是总分线不带符号（`Total +7.5` 会读成让分）
├── OutcomeList · OutcomePanel  # game 详情的 `outcomes` 是**三档分组**（`Moneyline → Spread →
│                          #   Total`，每档全部候选、主线置顶、组内按线值升序）——分组与序全在
│                          #   domain 投影，列表照序渲；足球三向 ML 三条腿照印腿名（不拼档名，会撞名）
├── chart/                 # 概率图 7 文件（visx 多线组图）
│                          #   + ChartBox（**恒高图区** + ChartPending/ChartEmpty 两个占位）：
│                          #     图/加载/空/Outcome 卡全塞进同一个定高框，高度不随内容走
│                          #     ——「加载完不跳」是结构性的，不是把占位调到恰好等高；
│                          #     两个 body 共用，改它前先读 ADR-0065 A-17（有两条 e2e 闸盯着）
│                          #   + UnderlyingPriceChart（updown 标的价单线 + beat 参考线
│                          #     + 价格/时间刻度，刻意与概率图分开：形态不同，不堆 variant
│                          #     开关；ADR-0065 A-9 / A-13）
│                          #   + underlyingChartFormat（价格轴专属纯格式化：小数位跟**步长**
│                          #     不跟量级；X 轴带秒档——概率图那个最细只到 HH:mm，5m 窗会把
│                          #     四个刻度全印成同一个 `15:40`；ADR-0065 A-13.3/A-13.4）
├── discussion/            # Discussion 块（评论流 / 持仓榜 / Activity），见 discussion/AGENTS.md
└── trading/               # 下单票据 + 授权门 + 盘口 10 文件
                           #   盘口 = 哑 ladder（OrderBookLadder）+ 两个卡壳：
                           #   BinaryOrderBook（切侧钮）/ UpDownOrderBookCard（双 tab）
```

> 加了新文件就同步更新这张表——它是本面「新文件落哪」的判据本身。
