---
status: accepted
date: 2026-10-05
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Vault Account State 聚合 Component Vault（复刻官方前端未文档化行为）

Status: accepted（2026-10-05，SIGLA-985；父票 SIGLA-983，口径 spike SIGLA-990）。

## 背景

vault 详情底部要让存款人看到 vault 在跑什么。HLP（`0xdfc2…f303`，流量最大的 vault）是 **Parent Vault**：自身零持仓，仓位全在 7 个 **Component Vault** 上（`vaultDetails.relationship.data.childAddresses`，[info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)）。Sigla 原先只查 parent 地址，HLP 显示 Balances (0) / Positions (0)；官方显示 `USDC (Perps) 81.2M` / `Positions (177)`。

HL 文档没有描述 parent / component 的展示聚合。官方前端的口径由 SIGLA-990 实测：[`docs/spikes/hl-parent-vault-account-state/FINDINGS.md`](../spikes/hl-parent-vault-account-state/FINDINGS.md)。实测里有两处不能照抄：

- **Liq. Price**：官方拿 parent 自身账户价值套单账户强平公式（l = 0.01，净多头恒 `N/A`），ETH mark 2,730 印出 `76,167,516`，跟 component 上真实的强平价（ETH C2 腿 `276,048`）没有关系。
- **实时性**：官方只有 Mark 列实时，其余 7 列冻结在页面加载那一刻。

## 决策

1. **Vault Account State = 被观察地址集合的合并视图**。地址集合 = vault 自身 + 全部 Component Vault；普通 vault 只有自身，走同一条路径，不写特判。投影在 `@sigla/vaults`（`application/vaultAccountState.ts` + `domain/calculators/`），全程 BigNumber。
2. **Parent Vault 的按币种合并口径**（被观察地址集合不止自身时，每一行都走它，FINDINGS「Positions」）：
   - Size = `Σszi`，净额为零的币种不出行；
   - Entry = `Σ|szi|·entryPx / Σ|szi|`（gross 加权；SIGLA-983 原候选 `mark − ΣuPnL/Σszi` 作废）；
   - PNL = `Σszi × (mark − Entry)`，ROE 分母 = `|Σszi| × Entry / leverage`：由共享持仓表用实时 mark 经 `MarginService` 重算，与单账户行同一公式；
   - Margin = `|Σszi| × mark / leverage`（mark 取主腿快照的 `positionValue / |szi|`），不是 `ΣmarginUsed`；
   - Funding = 三窗口逐腿求和，展示取负（收为正）；
   - 杠杆 / 保证金模式取主腿（`|szi|` 最大的那条）。
3. **普通 vault 就是 HL 快照原样**：地址集合只有自身时，Entry / `liquidationPx` / `marginUsed`（逐仓含未实现盈亏）都采信 HL，不套合并口径。口径按地址集合分而不按腿数分：Parent Vault 里某币只在一个 component 上有仓，照样按合并口径算、强平价照样 `N/A`（编排决策 2 的字面要求；实测 HLP 的 177 个币都是两条腿，单 component 持仓的币种官方怎么显示未观测到）。
4. **Parent Vault 的行强平价一律 `N/A`，有意偏离官方**（SIGLA-983 编排决策 2）。跨 component 轧差后的净仓位不存在单一强平价；印一个看起来像真的错数，比不印更糟。
5. **Balances**：`USDC (Perps)` 行 Total = `Σ marginSummary.accountValue`，Available = `Total − Σ 持仓行 Margin`（不是 `Σwithdrawable`）；spot 余额按 token 跨地址求和，与 perp 行并列；合计为零不出行。
6. **实时更新保留，有意偏离官方的冻结快照**（编排决策 3）。HTTP 并发读全部地址作首帧，之后在壳注入的共享 `HyperliquidTransport` 上按地址订阅 `clearinghouseState` / `spotState`（key 与 perps 的账户订阅同形，同一地址两处观察时复用一份底层订阅），不新开连接。任一地址首帧读取失败则整体报错，不拿缺腿的合并数字冒充。
7. **渲染复用共享账户活动表的只读视角**（SIGLA-984）：vault 页把 Vault Account State 映射成 `AccountActivityData`（`Position` / `AccountSummary` / `SpotBalance` 只做字段映射），默认 tab Positions，Positions 挂 Side + Market、Balances 挂 Asset。

## 考虑过的替代

- **单地址视图（只看 parent）**：现状。HLP 永远显示空表，跟官方数字对不上，而 HLP 是主流量 vault。否决。
- **Component 切换器（逐个 component 看）**：数字是真的，但每个 component 只是对冲的一条腿，存款人看不到 vault 的整体净敞口，也跟官方不一致。否决。
- **聚合（采纳）**：与官方数字一致；存款人看到的是净敞口。代价是复刻一个未文档化的前端行为，见「后果」。
- **照抄官方 Liq. Price**：数字一致，但它是误导性的金融信息。否决，见决策 4。
- **跟官方一样冻结快照**：对账方便，但用户看到的是过期数据。否决；验收对账改用同帧 HL API 全精度。

## 后果

- HLP 夹具（parent + 7 component，`contexts/vaults/src/infrastructure/__fixtures__/mainnet-hlp-account-state.2026-10-05.json`）上投影出 177 行；GRIFFAIN 净 size 594,266、Funding `-$323.31` 与官方一致，Entry `0.0109987` 与官方 `0.010998` 的末位差来自采样与页面加载间 40s 的成交漂移（FINDINGS「Entry Price」）。
- Margin 取快照 mark（约 5s 随 WS 推送刷新），Position Value / PNL 取逐 tick 的实时 mark；两帧之间 Margin 与「仓位价值 / 杠杆」会有小幅漂移。
- 合并出来的 PNL 不是两条腿真实未实现盈亏之和：它把两条腿当成一笔「均价开在 gross 均价的净仓位」，对冲腿之间的价差损益被抹掉。这是官方的显示口径，Sigla 照此显示。
- **这是对官方前端行为的观察，不是协议不变量。** HL 改版时以 FINDINGS 的方法复核，只动 `@sigla/vaults` 的 `domain/calculators/` 一处。
- 混杠杆 / 逐仓腿、component 持有非零 spot、净额为零的币种在实测中都没有出现，按决策 2 / 5 的规则处理，未经官方对照。
- 共享账户活动表新增 Positions 的 Side / Market 筛选与只读列排序（`AccountActivityTabControlMap.positions`、偏好表 `positions`），以及 Balances 的可选 `USDC (Perps)` 行（`AccountActivityData.perpUsdcBalance`）。交易页 / Portfolio 不挂这些控件、不给 perp 行，行为不变。
