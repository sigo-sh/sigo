---
status: accepted
date: 2026-09-19
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0137: 隐私遮罩收敛为单一 `hideBalances` 开关，`hidePnl` 退役

状态：Accepted（2026-09-19，`/grill-with-docs` 会话产出）。大佬裁决：不考虑历史负担、按最佳实践、不留技术债，实现细节由我决策。

**推翻 SIGLA-505 的「两个开关各写各的字段、互不串扰」裁决**。该裁决没有 ADR，只活在票面与两处代码注释里（`apps/mobile/src/screens/home/TotalEquityRegion.tsx` 文件头的 🔒 段、`apps/mobile/src/screens/home/Trading24hPnlRegion.tsx` 文件头的 🔒 段），本 ADR 是它的正式墓碑。

本决策只管**隐私遮罩这一个用户偏好的辖域与载体**。遮什么数字由各屏自己列，金额格式化、PnL 口径、账户权益口径都不在范围内（后者见 ADR-0138）。

## 背景

### 现状是一个 App 里两只眼睛，遮的范围不同

`packages/trade-settings/src/store/tradeSettingsSchema.ts` 里是两个独立 boolean 字段：

| 字段 | 辖域（SIGLA-505 定义） | 消费点 |
| --- | --- | --- |
| `hidePnl` | 只遮 PnL / ROE | web 5 处（Trade `AccountSummaryView` / `PositionsView`、Prediction `PredictionAccountMenu` / `SummaryCards` / `MyPredictionsPage`）+ mobile 4 处（Home `Trading24hPnlRegion`、Trade `PositionsOrdersPanel`、Portfolio `AccountModeSummaryCard` / `AccountValueRegion`）+ `packages/trade-settings/src/ui/InterfaceSettingsField.tsx` 的设置项 |
| `hideBalances` | 账户价值类数字 | mobile 1 处（Home `TotalEquityRegion`，SIGLA-782 新增） |

mobile Home 屏上这两只眼睛**上下相邻**：`TotalEquityRegion` 的眼睛遮大字，`Trading24hPnlRegion` 的眼睛遮它正下方那行。点上面那只，下面那行不动；点下面那只，上面不动。

### 设计稿只画了一只眼睛，且它遮一切

`docs/design-system/Sigla/src/screen-portfolio.jsx` 的 Account 屏：眼睛挂在 `Account Value` 标题旁，`mask()` 罩住 equity 大字、Unified 摘要五行、Spot 余额两列、Allocation 金额列——**整屏所有金额**。稿里不存在「只遮盈亏」这个概念。

### 两只眼睛是无法解释给用户的区分

「PnL 是不是余额」这个问题，只有读过 SIGLA-505 的人答得上来。用户在地铁上翻开 App 想遮住屏幕时，看到的是两个一模一样的 👁 图标，点一个遮一半——这在缺陷报告里的形状是「隐私开关失灵」。

而**双开关的收益为零**：找不到「想遮盈亏但要露出余额」或反向的真实场景。SIGLA-505 当时分开，是因为它只解决 PnL 一面、`hideBalances` 还不存在；`hideBalances` 出现的那一刻（SIGLA-782），分离就从「未遇到的问题」变成了「已在屏上的缺陷」。

## 决策

### 1. 收敛成单一字段 `hideBalances`，`hidePnl` 从 schema 与 `.` 门一并删除

不保留、不标 deprecated、不做 re-export 别名。留一个转发别名等于把同一个判断题推给下一任，而它的复活成本只是加回一个 boolean 字段——**重建比保管便宜**（同 ADR-0136 落地补记对 `Stepper` 的处置口径）。

### 2. 辖域 = 一切金额类数字，两壳同辖域

罩面：账户权益 / 余额 / 持仓名义价值 / 保证金 / PnL / ROE / 分配金额。**不罩**：价格、数量、百分比之外的比率（杠杆倍数、账户风险率）、市场行情——那些不是「我有多少钱」，遮了只会让页面读不懂。

九个消费点（web 5 + mobile 4）全部切到 `useHideBalances` / `setHideBalances`，`InterfaceSettingsField` 的两条设置项合成一条。**两壳一起改**：隐私语义在两壳分叉，只是把「两只眼睛」的毛病换了个轴，不是改进。

### 3. 「打码时一并中性化方向色」保留为遮罩的一部分

`AccountValueRegion` 现有的处理（遮罩时徽标底色与权益曲线色一起转中性）是对的——颜色由涨跌方向派生，留着等于把遮掉的信息又说了一遍。此规则随辖域扩大照样适用于全部新罩面。绝对值类数字（Total Equity）本就无方向色，N/A。

### 4. 存量偏好一次性继承：`hideBalances ||= hidePnl`

已持久化 `hidePnl: true` 的用户，升级后应当仍处于遮罩态——他显式表达过「别在屏上显示我的钱」，升级把它悄悄关掉是隐私方向的退步。迁移写在 `tradeSettings` 的 schema 版本迁移里，跑一次后 `hidePnl` 字段丢弃。

反向不做（`hidePnl` 不继承 `hideBalances` 的 false）：或的语义就是「任一开过就继续开」。

## 后果

- 用户侧：一只眼睛，遮一切金额，两壳一致、跨屏同步、持久化。
- 代码侧：`trade-settings` 少一个字段、少一个 hook 对、少一条设置项；九个消费点各改一行 import。
- 🔴 **行为变更波及 web**：web Trade 持仓列与 Prediction 三处的眼睛，遮罩范围从「只有 PnL 列」扩到「全部金额列」。这是有意的，不是副作用。
- 迁移代码（决策 4 的 `||=`）是一次性的，在 schema 版本推进后可删——**它是唯一允许存在的 `hidePnl` 残留**，且必须带注释写明何时可删。
- 两处 🔒 注释（`TotalEquityRegion` / `Trading24hPnlRegion`）随实现改写，引用本 ADR 而不是 SIGLA-505。

## 备选方案（否决）

- **只并 mobile，web 留 `hidePnl`**：两壳隐私语义分叉。否决理由见决策 2。
- **只把 Account 屏那只眼睛改挂 `hideBalances`，`hidePnl` 留给 Trade/Prediction 的 PnL 列**：Home 屏上下相邻两只眼睛的问题原样留着，只是 Account 屏不再添第三只。这是「在实现里绕过去」，正是根宪法点名不许的做法。
- **两个开关都留，但让 `hideBalances` 蕴含 `hidePnl`**（主从关系）：用户仍看到两只眼睛，且多出一条「主开关开着时从开关点了没反应」的交互，比现状更糟。
