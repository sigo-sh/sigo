# Outcome 浏览与交易入口设计（mobile 为主，web 对齐）

状态：方向已认可（大佬授权按最佳实践决策，2026-11-08）。线框 v2 仅作示意，**判官是将在 design canvas 上出的稿**；未拆票、未实现。

## 1. 问题

- 交易页「结果」tab 未选市场时只有一句提示和「选择市场」按钮，是死胡同。
- Outcome 是**发现型**产品（先看有什么事件可押），Perps / Spot 是已知 symbol 型。
- mobile 没有 outcome 卡片浏览；web 有（`MarketsOutcomes`）。
- 官方 `app.hyperliquid.xyz/outcomes`：浏览与交易分离；卡片网格；分类 tab + Deployer 下拉；类内按 24h 成交量降序。毛病：空分类显示「No outcomes yet」、$0 成交空盘堆末尾、无即将到期、列表与详情倍数不一致。

## 2. 决策

1. **tab 根页面 = Browse**，不再是交易面，不记住上次市场，空态取消。
2. **点卡片 push `OutcomeDetailScreen`**；下单走**全屏下单页**（见 §6）；现有双栏交易面降为详情页「Pro」入口。
3. **卡片**：大圆角、大图标、粗标题；每个选项一枚右对齐**胶囊概率按钮**（Yes/No 用涨跌色，多选项用分类序列色淡底 + 同色字）；底部 chips = 24h 成交量 / 分类 / deployer / 到期倒计时。倍数不上卡片。
4. **All 视图按分类分段**（段头带「See all」），顶部 Hero 轮播（即将到期 / 成交量最高，单张大概率卡 + 迷你阶梯线，只用真实数据）；选中某分类后不再分段，直接成交量降序。**空分类隐藏。**
5. **默认隐藏零成交空盘**，筛选 sheet 可开；排序：成交量 / 即将到期 / 概率；筛选含 Deployer。
6. **到期只用 `settlesAt`（recurring，官方定义）**，不折 sports / economics 的 deadline（语义文档未定义，见 CONTEXT.md「到期」）。无 `settlesAt` 不显示倒计时，也不进「即将到期」。
7. **tab 名保持「结果」**（prediction ⊥ outcome，Polymarket 回归后不撞名）。
8. **详情页顶部 `Market | Ask Bot` 分段**：Ask Bot 把本市场带进聊天（聊天是主入口，ADR-0232）。
9. **不做**：漂浮「某人刚买入」成交条（后续再议）、活动 banner、组合 parlay。

## 3. Browse 页

1. 顶部：现有 Perps / Spot / Outcome 分段 + 搜索图标 + 筛选图标。
2. 分类胶囊（带小图标）：All / Crypto / Economics / TradFi / Sports / Other；空分类不显示。
3. Hero 轮播（仅 All 视图）。
4. 持仓摘要条：仅有持仓 / 挂单时出现。
5. All：「即将到期」横滑（仅有 `settlesAt`）+ 按分类分段列表（每段前 3 张）；单分类：成交量降序全量。

## 4. 卡片

- 头部：46px 圆角方图标 + 标题（≤2 行）+ 次行（Live 红点 / 结算倒计时）。
- 二元：Yes / No 两行，各一枚胶囊。多选项：前 3 项按概率降序，每项一枚胶囊，余项「+N」。
- 底部 chips：`$ 成交量`、分类、deployer、有 `settlesAt` 时的倒计时。
- 点胶囊 → 详情并预选该方向（复用 `outcomeTradeIntent`）；点卡片其余区域 → 详情。
- 图标：数据层只有 crypto / category / hash 三种，**没有队徽 / 人像**；图标方案需设计补。

## 5. 详情页

- 顶部 `Market | Ask Bot` 分段 + 返回 + 分享。
- 标题区：图标 + 标题；次行「分类 · deployer · 结算日」。
- 整幅阶梯折线图：终点圆点 + 百分比标签；多结果同图，色与列表胶囊一致。时间窗：沿用 `OUTCOME_PROBABILITY_WINDOWS`。
- Outcomes 列表（多选项）：每行名称 + 胶囊，点选切换图上高亮。
- About：规则（`OutcomeDetailRules`）、结算说明。
- 底部固定 Buy Yes / Buy No（倍数在这里才出现）。
- HIP-4 deployer 免责声明保留，首次进入某 deployer 市场时弹一次。
- 官方详情页（下单面板交互、Details 浮层、结算规则展示）未能核对：被免责声明挡住，待补看。

## 6. 下单（全屏）

- 顶栏：设置图标（开「交易模式」sheet）+ 市场 / 选项名 + 关闭。
- `Buy Yes | Buy No` 分段。
- 巨大金额；其下一行「If Yes, you receive $X」。
- chips：「N% chance」「Order Book」。快捷金额：+$10 / +$25 / +$50 / Max。
- 自定义数字键盘（不弹系统键盘）；金额全程 BigNumber，键盘写入字符串，挡 NaN。
- Available 行 + **滑动确认**。
- 交易模式 sheet：Market（默认）/ Limit / Order Book，对应现有 `OutcomeOrderForm` 的市价、限价与盘口入口。

## 7. 落点

- 共用纯函数：`contexts/outcome/src/application/browse/` 扩 `filterOutcomeCards({ query, category, venue, hideEmpty })`、`rankOutcomeCards(by)`；两壳共用。
- mobile JSX：`apps/mobile/src/screens/trade/outcome/`；数据 `useOutcomeUniverse` + `projectOutcomeCard`。
- web 补：隐藏零成交开关、即将到期排序、倒计时。CONTEXT.md 写 web browse 卡片「对齐官方，不显示倒计时」：此处为有意偏离，落地时同步改该词条。
- mobile 首页 Outcomes 横排（SIGLA-1408）已有结算倒计时，Browse 复用其口径。
- 既有设计稿：`design/project/mobile-trade-outcome.dc.html`、`mobile-markets-outcome.dc.html`，出稿时在 canvas 上改，不手改 `design/`。

## 8. 待展开

筛选 sheet 细节、结算后与 claim 展示、加载 / 空 / 错误态、动效、web 对齐程度、图标方案、拆票顺序。
