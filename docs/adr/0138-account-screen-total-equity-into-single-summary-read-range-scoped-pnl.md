---
status: accepted
date: 2026-09-19
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0138: Account 屏大数归一为 Total Equity 并进单一摘要读契约，涨跌徽标随档位走

状态：Accepted（2026-09-19，`/grill-with-docs` 会话产出）。**Total Equity 的组成（Trading + Vault + Earn）已被 [ADR-0170](./0170-staking-counts-toward-total-equity.md) 取代为四项（+ Staking）**，本 ADR 其余决策不变。大佬裁决：不考虑历史负担、按最佳实践、不留技术债，实现细节由我决策。

本决策管三件事：**Account 屏顶部大数的权益口径**、**它走哪条读契约**、**它下方涨跌徽标的时间窗**。隐私遮罩归 [ADR-0137](./0137-privacy-mask-single-hide-balances-toggle-across-both-shells.md)；`apps/server` 永不是金融权威源那条（ADR-0083）在本 ADR 全程生效，未被触碰。

关联：
- **受 [ADR-0130](./0130-shell-wide-screen-demand-boundary-screens-stay-mounted-data-detaches.md) 约束**：新增来源同样要收 demand，不得绕过屏级闸自取。
- **受 [ADR-0131](./0131-headless-layer-bans-render-path-derivation-complexity-guardrail-shape.md) 约束**：合成仍在 `application/` 纯投影里做，不在 render 期派生。
- 不动 [ADR-0129](./0129-account-frame-and-spot-frame-into-feed-store-fine-grained-selectors.md) 的帧下沉与 selector 粒度。

## 背景

### Home 与 Account 两屏的顶部大数是两个口径

| 屏 | 组件 | 取数 | 口径 |
| --- | --- | --- | --- |
| Home | `TotalEquityRegion`（SIGLA-782） | `PortfolioOverview.totalEquityUsdc` | [[Total Equity]] = Trading + Vault + Earn |
| Account | `AccountValueRegion` | `AccountSummarySnapshot.balances.equityUsdc` ← `useAccountSummaryRead.ts` 的 `currentAccount.equity` | [[Trading Equity]]（契约里那一片就叫 `tradingBalances`） |

两个大字号数字，两个 tab，一个账户。用户切 tab 就能对上，对不上就是缺陷报告。差额 = Vault 权益 + Earn Balance，对有金库仓位的账户不是零头。

设计稿（`docs/design-system/Sigla/src/screen-portfolio.jsx`）在 Account 屏顶把它叫 `Account Value`——**这是个可见标题，不是第三个口径**；稿的 mock 数据里不存在 Vault/Earn 的区分。

### 徽标锁死在 `day` 档，档位切了它不动

`AccountValueRegion` 恒取 `day` 快照、右侧恒印 `Today`；切 1W / 1M / All 只换曲线。稿是徽标随 `range` 走，右侧文案跟着变（`Today` / `Past week` / `Past month` / `All time`）。现状在用户眼里是「切了档但数字没反应」。

### 两条候选读契约的失败语义不同

- `useAccountSummaryRead`：**逐切片降级**（`loading` / `ready` / `unavailable` 三态 × 三片），degraded 态还带 retry。`AccountSummarySection.tsx` 文件头把「屏级**唯一**消费聚合读契约」写成不变量，理由是一次失败被各处分别解释成 `--` / `$0.00` / `Low risk` 会拼出「账户健康且为空」这句假话。
- `usePortfolioOverview` / `buildPortfolioOverview`：**任一切片未知则 `totalEquityUsdc` 置 undefined**，不吐部分合计。

## 决策

### 1. Account 屏顶部大数改印 [[Total Equity]]，与 Home 同一个数

可见标题保留稿的 `Account Value`（Account 屏语境下它读着比 `Total Equity` 自然），但**术语表里它不是独立术语**，glossary 的 `Total Equity` 条目已写明两屏同指此数。

### 2. `totalEquityUsdc` 并进 `accountSummaryRead` 契约，屏仍只读一处

不在屏里并行挂第二条 `usePortfolioOverview`。并行两条读直接破 `AccountSummarySection` 那条不变量：两条读各有各的失败态，正是它要消灭的东西。

合成在 `contexts/portfolio/src/application/accountSummaryRead.ts` 做（React-free、可测），Vault 权益与 Earn Balance 成为该读的两条新来源。

### 3. 新来源的失败语义并进逐切片模型，不继承 `PortfolioOverview` 的「一票未知即全未知」

`totalEquityUsdc` 落在 `balances` 切片里，跟着该片的三态走：Vault 或 Earn 任一未知 ⇒ 该片 `unavailable`（屏上印 `Unavailable`，不印部分合计、不印 `0`），而 `history` / `modeSummary` 两片照常各自呈现。

这与 `buildPortfolioOverview` 的「不吐部分合计」是同一条原则的两种投影形状，不冲突：**都不允许部分合计冒充总数**，区别只在「未知」被报告的粒度。粒度必须是切片级——摘要屏本来就是多片拼的，整屏一刀切会把可用的另两片一起吞掉。

### 4. 手势刷新的来源集同步扩张

glossary 的 [[账户摘要手势刷新]] 锁死「刷的来源集与合成快照的那一份同一份」。Vault + Earn 进快照 ⇒ 必须进 `useAccountSummaryRefresh`，否则下拉一次出现「大字旧、曲线新」的部分快照。CONTEXT.md 该条已同步。

### 5. 涨跌徽标改取**当前档位**的 [[Range PnL]]，档位文案四条独立 message

徽标金额 / 百分比取所选档快照的 `pnlChangeUsdc` / `pnlChangePct`（`summarizePortfolioHistory` 已能对任意 snapshot 出这两个字段）。`day` 档因此与 Home 屏的 24h PnL 逐位相等——两处同一口径是 SIGLA-783 已立的规矩，本决策只是让它在其余档位也说得通。

🔴 **文案写四条独立 `t\`\``（`Today` / `Past week` / `Past month` / `All time`），不拼插值**。稿的 `` `Past ${range.replace(…)}` `` 在本仓是双重禁忌：Lingui 的 t`` tagged template 插值会让 React Compiler bailout（`react-doctor` 报 error，见 `apps/mobile/AGENTS.md`），且 "Past week" 在 17 种语言里不是「Past + 名词」的可拼接结构。

### 6. 百分比分母不可用时，只出金额、不出百分比

`calculateChangeRatioPct` 现在在 `base <= 0` 时返回 `"0"`——对 `allTime` 档从零起步的账户，这会印出 `+$3,082.46 (+0.00%)` 这种**假数字**。改成分母不可用时 `pnlChangePct` 为 `undefined`，壳按 undefined 隐去括号那一段。

这是 domain 契约收紧（`PortfolioHistorySummary.pnlChangePct: string | undefined`），不是壳里判空——把「未知」编码成 `"0"` 是把无信息伪装成信息，属同一类缺陷（glossary `Current Equity Snapshot` 的 _Avoid_「把未知当零」）。

### 7. 大数与曲线末点对不上，接受，不加提示

glossary 已裁决 [[Total Equity]] ≠ [[Account Value History]] 末点。换口径后大字与它正下方曲线的末点必然有差额（Vault/Earn 的估值时点差 + 15 分钟采样）。加「两个数字含义不同」的提示等于把内部口径泄给用户。

🔒 **但徽标必须口径自洽**：分子与分母都留在 history 序列内（`pnlChange` / 区间起点账户价值），**不准拿 Total Equity 当分母**。此条写进代码注释锁住，否则下一任「顺手统一分母」就错了。

### 8. 时间档维持四档，不补 3M

稿有 `1D / 1W / 1M / 3M / All` 五档。HL `portfolio` 端点只发 `day` / `week` / `month` / `allTime` 四个窗口（及各自 `*Pnl` 变体）。要给 3M 只能从 `allTime` 序列自切窗口，那是客户端二次派生一条 HL 没有的曲线，与其余四档不同源——自造金融权威源，撞 ADR-0083。稿的 3M 归为「mock 数据未受协议约束」。

> 📌 落笔实现前需以 <https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-graphs> 复核窗口枚举（根宪法：HL 业务事实以官方文档为最终判官，不凭印象）。复核结论若与此处不符，以文档为准并回补本节。

## 后果

- 两屏顶部大数从此是同一个数，可跨 tab 对账。
- `accountSummaryRead` 的来源数从 5 涨到 7，刷新通道同步；该读的 fan-in 变宽是它作为「屏级唯一契约」的应付代价，不是新增债。
- `PortfolioHistorySummary.pnlChangePct` 变 `string | undefined`，是 `.` 门的**破坏性签名变更**——现有两个消费点（`AccountValueRegion` / `Trading24hPnlRegion`）各改一处，tsc 会逐个点名，不会漏。
- Account 屏切档位后徽标随之变化；`day` 档与 Home 的 24h PnL 恒相等，其余档 Home 没有对应物，不存在第二处对账压力。

## 备选方案（否决）

- **屏内并行两条读**（`AccountSummarySection` 之外再挂 `usePortfolioOverview`）：最省事，直接破屏级唯一契约的不变量。见决策 2。
- **Home 改印 Trading Equity**：回退刚合入的 SIGLA-782 AC，且 Home 作为「一眼看全部身家」的屏，印不含 Vault/Earn 的数才是错的那一边。
- **徽标维持锁 `day` 档，只让曲线跟档位变**：保留「切了档数字不动」的缺陷，与稿相悖（ADR-0117：判官是设计稿）。
- **`pnlChangePct` 在分母不可用时继续返回 `"0"`**：见决策 6，印假数字。
