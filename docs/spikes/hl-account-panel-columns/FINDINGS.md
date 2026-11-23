# 官方 HL 交易页账户面板：列 / 排序 / 筛选 / 导出实测

起因：对齐 web 交易页底部账户活动面板（`AccountActivityView`）各 tab 的列集、列序、排序与筛选。
官方文档不描述前端表格形态，按根 `CLAUDE.md`「文档没写明的边界 → 写 spike 实测」处理，本文是列口径的终审依据。

## 取证条件

| 项 | 值 |
|---|---|
| 站点 | 官方 testnet `https://app.hyperliquid-testnet.xyz/trade/ETH`（登录态）；未登录表头另采自 mainnet `app.hyperliquid.xyz/trade/BTC`、`/trade/HYPE/USDC` |
| 账户 | `0xf702…a25e`（本地 Sigla :7001 同账户，逐格对照） |
| 时间 | 2026-10-05 19:30（未登录）、20:14–20:25 UTC+8（登录态） |
| 方法 | ego-browser 只读读 DOM；未下单（自动权限检查拦了测试下单，见「未验证」） |
| 账户已有数据 | ETH 多仓 0.0742（10/4 开）、PURR 现货余额与成交、10/4 撤掉的 Limit / TP Market / Stop Market 历史单、9/17 的 TWAP 历史与子单成交 |

## 结论

### tab

`Balances (2) | Positions (1) | Outcomes | Open Orders | TWAP | Chase | Trade History | Funding History | Order History`

- 永续页与现货页面板**完全同一套**，不按市场类型分 tab / 分列。
- 登录态 testnet 有 **Outcomes** tab，位置同我们（Positions 与 Open Orders 之间）；未登录 mainnet 不出现。
- 计数徽标形如 `Balances (2)`，只在有数时出现；本次只观测到 Balances / Positions 带数（Open Orders 为空，带单时形态未观测）。
- 表头**无数据时也渲染**，空态文案在表头下方。

### 排序

- 可排序列的表头带 chevron；当前排序列的 chevron 全不透明，其余透明。
- **点击只在 升 / 降 两态间切换，没有「取消排序」态**；首次点一个新列从升序开始。
- **每张表都有默认排序列（降序）**：

| 表 | 默认排序 |
|---|---|
| Balances | USDC Value ↓ |
| Positions | Position Value ↓ |
| Open Orders | Order Value ↓（表空，未验证） |
| TWAP Active | Size ↓ |
| TWAP History / Fill History | Time ↓ |
| Chase | Creation Time ↓ |
| Trade History / Funding History / Order History | Time ↓ |

- 不可排序列：Send / Transfer / Repay（Balances）、Reduce Only / Trigger Conditions / TP/SL（Open Orders、Order History）、Reduce Only / Terminate（TWAP Active）、Terminate（Chase Active）。

### 各 tab 列（按顺序）与单元格形态

**Balances**：`Asset | Total Balance | Available Balance | USDC Value | PNL (ROE %) | Send | Transfer | Repay | Contract`
- 样例：`USDC | 875.85922400 USDC | 855.75250800 USDC | $875.85 | (空) | Send | Transfer to/from EVM | (空) | (空)`；`PURR | 2.99790 PURR | 2.99790 PURR | $13.86 | -$0.01 (-0.1%) | Send | Transfer to/from EVM | | 0xc4bf...96c2`。
- 列头叫 `Transfer`，单元格按钮文案才是 `Transfer to/from EVM`；Send 在 Transfer 之前。
- 筛选：Asset 下拉 + `Hide Small Balances` 勾选框。

**Positions**：`Market | Size | Position Value | Entry Price | Mark Price | PNL (ROE %) | Liq. Price | Margin | Funding | Close All | TP/SL`
- 样例：`ETH  14x | 0.0742 ETH | 201.07 USDC | 2,694.5 | 2,709.8 | +$1.14 (+7.9%) | N/A | $14.36 (Cross) | $1.18 | Limit / Market / Trailing / Reverse | -- / --`。
- **Close All 在 TP/SL 之前**；Market 格是 `ETH`（不带 `-USDC`）+ 杠杆。
- 筛选：Side（All / Long / Short）+ Market（All / Active）。

**Open Orders**：`Time | Type | Market | Direction | Size | Original Size | Order Value | Price | Reduce Only | Trigger Conditions | TP/SL | Cancel All`
- 筛选：Type（All / Spot / Perps）、Side（All / Long·Buy / Short·Sell）、Market（All / Active）。
- 单一表格；现货行在表中的各格形态未观测（见「未验证」）。

**TWAP**（子 tab `Active | History | Fill History`，无筛选栏）
- Active：`Market | Size | Executed Size | Average Price | Running Time / Total | Trigger Price | Max/Min Price | Reduce Only | Creation Time | Terminate`。
- History：`Time | Market | Total Size | Executed Size | Average Price | Total Runtime | Trigger Price | Max/Min Price | Reduce Only | Randomize | Status`；样例 `9/17/2026 - 10:40:11 | ETH | 0.3000 ETH | 0.0818 ETH | 2,433.0 | 00:01:08 | -- | -- | No | No | Terminated`。**Total Runtime 是 `HH:MM:SS`，终止单取实际运行时长**。
- Fill History：`Time | Market | Direction | Price | Size | Trade Value | Fee | Closed PNL`。

**Chase**（子 tab `Active | History`）
- Active：`Market | Size | Executed Size | Average Price | Max Distance | % Completed | Reduce Only | Creation Time | Terminate`。
- History：`Time | Market | Total Size | Executed Size | Average Price | Total Runtime | Reduce Only | Status`。

**Trade History**：`Time | Market | Direction | Price | Size | Trade Value | Fee | Closed PNL`
- **无 Role 列**（Role 只作筛选）。
- 样例：`10/4/2026 - 20:30:18 | ETH | Open Long | 2,694.5 | 0.0742 ETH | 199.93 USDC | 0.19 USDC | -0.19 USDC`；现货 `PURR/USDC | Buy | 4.6252 | 3 PURR | 13.88 USDC | 0.00210 PURR | -0.01 USDC`。
- 永续 Direction 为 `Open Long` / `Close Long` 等，现货为 `Buy` / `Sell`。
- 筛选：Type、Side、Role（All / Maker / Taker）、Market、`Aggregate` 勾选框。底部 `View All` + `Export as CSV` + `Export More`。

**Funding History**：`Time | Market | Size | Side | Payment | Rate`
- 样例：`10/5/2026 - 20:00:00 | ETH | 0.0742 ETH | Long | 0.0400 USDC | -0.0198%`。
- 筛选：Side（All / Long / Short）+ Market。底部 `View All` + `Export as CSV`（无 Export More）。

**Order History**：`Time | Type | Market | Direction | Size | Filled Size | Order Value | Price | Reduce Only | Trigger Conditions | TP/SL | Status | Order ID`
- 样例：`10/4/2026 - 20:31:31 | Limit | ETH | Short | 0.4257 | -- | 1,191.96 USDC | 2,800.0 | No | N/A | -- | Canceled | 60739873769`；`Take Profit Market | ETH | Close Long | -- | -- | -- | Market | Yes | Price above 2744.6 | -- | Canceled`；`Stop Market | ETH | Close Long | -- | -- | -- | Market | Yes | Price below 2582.9 | -- | Canceled`。
- Direction 区分 `Short` 与 `Close Long`（reduce-only 平仓方向）；整仓 TP/SL 的 Size 是 `--`；非触发单 Trigger Conditions 是 `N/A`；观测到的 TP/SL 格全是 `--`。
- 筛选：Type、Side、Market；底部 `View All`。

### 小数位

| 字段 | 官方 |
|---|---|
| Trade History Fee（USDC） | 2dp（`0.19` / `0.29` / `0.00`）；现货按 base token 收费时随 token 精度（`0.00210 PURR`） |
| Trade History Closed PNL | 2dp（`-0.19` / `8.00` / `-0.00`） |
| Funding Payment | 4dp（`0.0400`）；Rate 4dp + `%` |
| Balances Total / Available | 按 token 精度（USDC 8dp、PURR 5dp） |
| Balances USDC Value | 2dp + `$` |
| Positions PNL / Margin / Funding | 2dp |

⇒ 代码注释「Fee / Closed PNL 按官方 4dp（SIGLA-726）」与官方不符；[`hl-display-rounding`](../hl-display-rounding/FINDINGS.md) 的 2dp 结论成立。

### 导出

- `Export as CSV`：直接下载、无弹窗、无时间范围，toast `Exported to CSV`。
- `Export More`：`<a target=_blank>` 指向 `https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data`，不是弹窗。

### 展示约定

- 空值 `--`；不适用 `N/A`（Liq. Price、非触发单的 Trigger Conditions）。
- 时间 `M/D/YYYY - HH:mm:ss`（`10/4/2026 - 20:30:18`）。
- 价格保留官方尾零（`2,800.0`、`2,694.5`）。
- 数与单位之间有空格（`201.07 USDC`）。

## 本地 Sigla 同账户差异（2026-10-05 develop 工作区）

| 项 | 官方 | Sigla |
|---|---|---|
| Balances 首列 | `Asset` | `Coin` |
| Balances 操作列 | `Send \| Transfer` | `Transfer to/from EVM \| Send`（顺序反、列头用了按钮文案） |
| Balances Transfer 格 | `Transfer to/from EVM` 按钮 | `HyperEVM HYPE gas balance is unavailable`（待查：testnet 是否误判不可用） |
| Positions 末两列 | `Close All \| TP/SL` | `TP/SL \| Close All` |
| Positions 筛选 | Side + Market | 仅 `Current market` 勾选（perp 页） |
| Market 列名 / 值 | `Market` / `ETH` | `Coin` / `ETH-USDC`（Trade / Funding / Order History） |
| Trade History | 无 Role 列 | 多 `Role` 列 |
| Fee / Closed PNL | 2dp | 4dp |
| 价格尾零 | `2,800.0` | `2,800` |
| 时间格式 | `10/4/2026 - 20:30:18` | `10/04/2026, 20:30:18` |
| 空值 | `--` / `N/A` | `—` |
| Trade History 成交 | 同时刻 `0.0050` 一行 | 拆成 `0.0044` + `0.0006` 两行（待查聚合口径） |
| Funding 列名 | `Side` | `Position Side` |
| Order History | 有 `Trigger Conditions` | 缺该列 |
| Order History Direction | `Short` / `Close Long` | 卖单一律 `Sell` |
| Order History 整仓 TP/SL Size | `--` | `Close Position` |
| TWAP History | 有 `Trigger Price`、`Max/Min Price`；Runtime `00:01:08` | 两列缺失；Runtime `5 minutes` |
| 默认排序 | 每表一个默认列（降序） | 无默认高亮列 |
| 排序循环 | 升 ↔ 降 | 升 → 降 → 无 |
| 历史 tab 底部 | `View All` + `Export as CSV`（+ Trade History 的 `Export More`） | 无 |

## 卡片断点（SIGLA-1230）

官方账户表在窄屏切成**可折叠卡片**，判据是**视口宽度**而不是面板宽度。取证（2026-10-12，`curl` 直取 `https://app.hyperliquid-testnet.xyz/` 的 `assets/index-*.js`，零 `/info` 请求）：

- 屏幕尺寸 provider：`{mobile:480, tablet:1e3, desktop:1200}`，`isMobileOrTablet = innerWidth <= 1000`（`<=`，1000 本身算卡片）。
- 交易页 `Ow` 按 `isMobileOrTablet` 整页切 compact 布局，compact 布局里的账户活动是卡片版（`HC` → Positions `EC` / Open Orders / Balances / 历史表）；桌面布局走另一套表格。
- 卡片版 Positions：折叠露 **Market / Size / PNL (ROE %)**（`alwaysVisible`），展开才有 Entry / Mark / Liq / Position Value / Margin / TP/SL / Funding 与行动作；`actions` 只放该行动作。
- 工具条（`Bl` 的 `actions`）：`Expand All` ↔ `Collapse All` 切换 + `Close All`，批量动作**只在工具条**，不在单卡里。

Sigla 取舍：断点取官方同值 `max-width: 1000px` 视口（`useAccountActivityCardLayout`），**不用容器查询**——官方没有面板宽度判据，取证过的只有视口 1000，自拍面板宽度阈值无依据。桌面表 `>1000px` 不变。

## 未验证

本次自动权限检查拦下了在官方下单表单里输入，未能造数据，以下待补：

- Open Orders 有单时：现货行的 Direction / Reduce Only / Trigger Conditions / TP/SL 格形态；带 TP/SL 的永续单 TP/SL 格形态；默认排序是否 Order Value；计数徽标。
- TWAP Active 的 Trigger Price、Max/Min Price 单元格形态（需一笔带触发价与价格边界的未触发 TWAP）。
- Chase 有数据时的单元格。

## 本轮未对齐 / 待办

面板重做（`1cda3f9fc..b1eb6df45`）review 后仍与官方有差、或口径未取证的项。原因分两类：**两壳共用层本轮不改**（改了要连带 mobile，单独开票）与**官方未取证**（需带数据实测，见上「未验证」）。

| 项 | 现状 | 原因 |
|---|---|---|
| Market 显示值 | 官方 `ETH`，Sigla 各表仍印 `ETH-USDC` | 取 `PerpMarket.displayName`（两壳共用的商业展示规范），本轮不改 |
| 时间格式 | 官方 `10/4/2026 - 20:30:18`，Sigla `10/04/2026, 20:30:18` | 时间只走 `LocalDateTime` 门面（SIGLA-656），改它是全站口径，本轮不改 |
| Trade History Fee / Closed PNL 小数位 | 官方 2dp，Sigla 4dp | SIGLA-726 裁决保留 4dp，`@sigla/portfolio` 投影两壳同口径；与本文「小数位」结论冲突，待重新裁决 |
| Order History 整仓 TP/SL 的 Size | 官方 `--`，Sigla `Close Position` | 与 Open Orders、mobile 同一文案口径，改 `--` 需两壳一起定 |
| 现货挂单 Reduce Only / Trigger Conditions / TP/SL | 合表里一律印 `--` | `SpotOpenOrder`（两壳共用实体）未解码这三项；官方现货行形态也未取证 |
| outcome 价格尾零 | outcome 行价格不补官方尾零 | outcome 市场实体没有「补尾零」展示方法，加方法要改共用实体 |
| web / mobile 口径分叉：价格尾零 | web 在 `accountActivityTableFormatting` 覆写成补尾零（perps / spot），mobile 仍走 `@sigla/portfolio` 投影 | 本轮只动 web，共用投影不改（mobile 零变化）；收敛要把尾零下沉到投影 |
| web / mobile 口径分叉：TWAP History Total Runtime | web 印 `HH:MM:SS` 且已结束单取实际运行时长，mobile 走 portfolio 投影 | 同上，本轮只动 web |
| vault TWAP 子表门控 | History 与 Fill History 共用一个 `historyEnabled` 开关，停在其中一张也会拉另一张 | `useVaultTwapActivity` 签名两壳共用，分开门控要改签名 |
| Open Orders 默认排序 | 按 Order Value ↓ 实现 | 官方取证时表空，未经有数据实测 |
| TWAP Active 单元格形态 | Trigger Price / Max/Min Price 取 perps 读模型的触发价 / 止价（spot 印 `--`），与 History 同形 | 官方未取证（需一笔带触发价与价格边界的未触发 TWAP） |
