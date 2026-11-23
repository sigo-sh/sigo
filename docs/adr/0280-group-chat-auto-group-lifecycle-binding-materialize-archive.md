---
status: accepted
date: 2026-11-10
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0280. 自动群生命周期：市场经粘性绑定归群、首次加入才落地、市场下架或结算后归档

Date: 2026-11-10

## Status

Accepted（2026-11-10，SIGLA-2281，群聊 v1 wayfinder map SIGLA-2272；大佬授权 agent 按最佳实践代拍）。在 [ADR-0278](./0278-group-chat-domain-model-groups-channels-members-roles.md) 的领域模型上展开 `origin = asset | outcome` 两类群；ADR-0278 §9「自动群何时创建、合并、归档归 SIGLA-2281」由本 ADR 回答。存储布局（绑定表、群目录放 D1 还是 DO、归档消息搬 R2）归 SIGLA-2280；审核默认规则的具体数值归 SIGLA-2282。

## Context

map 的范围决策：每个 token、每个 HL outcome 自动有一个公开群；token 按 base asset 合并（perp + spot + HIP-3 共用一群），outcome 只做 HL `contexts/outcome`，Polymarket 不进 v1；自动群由 Sigla 运营托管。落到 HL 的协议事实上，有四处不能凭直觉做：

1. **spot token 名不唯一**。HIP-1 规范对 `name` 写明「maximum 6 characters, no uniqueness constraints」（<https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-1-native-token-standard>）。官方前端靠一张按 token index 的硬编码显示名表区分（mainnet `197 UBTC → BTC`、`26 PUMP → PUMP-26`，见 `packages/shared-kernel/src/network/spotTokenDisplayName.ts`，ADR-0167）。按名字合并会让任何人花一次部署费就把假币挂进 `HYPE` 群。
2. **HIP-3 资产名与元数据由 deployer 自填、无审核**（`setPerpAnnotation` 只限长度，`docs/spikes/hl-asset-categories/FINDINGS.md` §6）。同一个 `TSLA` 可同时出现在 `xyz:TSLA` 与 `para:TSLA`；deployer 也能上一个 `evil:HYPE`。dex 会整批下架（mainnet `flx` / `vntl` / `km` / `cash` / `hyna` 已全部 delisted），`haltTrading` 还能把资产位「回收」后再开（<https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals>）。
3. **recurring outcome 按固定节奏由协议自动部署与结算**，同一 `(seriesType, underlying, period)` 至多一个系列，示例里有 `period:15m`（<https://hyperliquid.gitbook.io/hyperliquid-docs/trading/contract-specifications#recurring-outcomes>）。一期一群会每天生成上百个只活 15 分钟的群。
4. **HL 没有上架 / 下架 / 结算事件推送**，只能读 `meta` / `allPerpMetas`（`universe[].isDelisted`）、`spotMeta`、`outcomeMeta`（`settledNamedOutcomes` 等）的快照。

规模上：validator 主 dex 约 180 个 live perp、HIP-3 约 150 个、spot 上千个（多数零成交）、outcome 持续新增。成千上万个群里，绝大多数永远不会有人发言。

## Decision

### 1. 群的身份与市场的身份分开：市场经「绑定」归到群

- 自动群有自己不透明的 `groupId`，不拿任何 HL 字符串当群主键。
- **群键（Group Key）** 是自动群在领域里的业务身份，形如 `asset:BTC`、`outcome:question:<questionId>`、`outcome:standalone:<outcomeId>`、`outcome:recurring:<class>:<underlying>:<period>`。一个群键至多对应一个**活着的**群。
- **市场绑定（Market Binding）** 把一个可交易市场（main-dex perp coin、spot tokenId、HIP-3 `dex:COIN`、outcome id）指到一个群键。群页上的「本群对应市场」、持仓徽章只显示哪些资产（ADR-0278 §12）、交易页的「进群」入口，全部经绑定查，不在运行时按名字推断。

### 2. 绑定是粘性的：第一次解析后落库，之后只有运营能改

预览时按下面的规则现算；群落地时（见 §4）**解析结果持久化**；之后 HL 元数据怎么变，都不会静默改绑——只有运营能改绑、拆绑、合并。

asset 群的自动解析规则，按序取第一条命中：

1. **运营覆盖**：运营显式写过的绑定。
2. **validator 主 dex perp**：群键 = coin 名（`BTC` → `asset:BTC`）。主 dex 是**锚**：只有锚能定义一个 crypto 群键。
3. **spot token**：
   - 在官方显示名表里、且显示名等于某个锚 → 绑到该锚（`UBTC` → `asset:BTC`）；
   - 否则 L1 名等于某个锚、且**当前全网没有第二个同名 spot token** → 绑到该锚（`HYPE` spot → `asset:HYPE`）；
   - 其余（同名多个、或不对应任何锚）→ 独立群，群键 `asset:spot:<tokenId>`（tokenId 是部署交易的全局唯一 hash），展示名照官方加 index 后缀（`PUMP-26`）。
4. **HIP-3 perp**：去掉 dex 前缀得符号 `SYM`：
   - `SYM` 与某个锚同名 → **不自动合并**，独立群 `asset:hip3:<dex>:<SYM>`，等运营决定是否并入锚（防 deployer 借名挂进 `HYPE` 群）；
   - 否则绑到 `asset:<SYM>`——不同 dex 的同名 TradFi 资产（`xyz:TSLA`、`para:TSLA`）自然共用一群。

同名不同资产的区分因此只靠两点：锚优先、非锚的同名一律带限定（spot index、dex 前缀）独立成群；需要例外时运营改绑。

outcome 群的群键：

- 属于某个 question 的 outcome → `outcome:question:<questionId>`（一个问题的全部选项同一个群）；
- standalone outcome → `outcome:standalone:<outcomeId>`；
- recurring → `outcome:recurring:<class>:<underlying>:<period>`，**按系列一群**，不按期；每期新市场自动绑到所在系列的群。
- outcome 群不并入 asset 群（「BTC 明早 6 点高于 X」与 BTC 群是两个讨论场）；两者之间的互链属于发现与入口设计。

### 3. 合并 = 改绑，不搬历史

两个已有消息的群不合并消息流。运营「合并」A 到 B 的语义是：把 A 的全部绑定改指 B，A 进入**归档**（§5），A 的群头显示「已迁至 B」并链过去；A 的成员不自动转成 B 的成员（ADR-0278 §3「自动群从不拉人」）。拆分同理：把部分绑定改指一个新群键。

### 4. 只有「有资格」的市场才有群；有资格的群首次被加入才落地

- **资格**：该市场在 Sigla 交易页可交易（与交易页的市场全集同一判据，不另维护名单）。不可交易的市场没有群，也没有预览入口。
- **虚群（Virtual Group）**：有资格、但还没人加入过的自动群。它不占存储：预览时由群键与 HL 元数据现算出群名、图标、对应市场，频道为空，提示「成为第一个加入的人」。访客能看到的就是这个空壳。
- **落地（Materialize）**：第一个用户点「加入」（或运营对它做任何管理动作）时才持久化：分配 `groupId`、写绑定、按模板（§6）建默认频道、建运营身份。落地是幂等的：同一群键并发加入只落地一个群。
- 不在上架时批量建群。上架即建会产生上千个永远空的群，且每次 HL 元数据抖动都要对账；懒落地让对账只碰真正存在的群。

### 5. 下架与结算后归档；归档群保留一年后删除

**生命周期状态**：`virtual → active → archived → deleted`；asset 群另有 `archived → active`（复活）。

- **asset 群下架**：群的全部绑定市场都不可交易（perp `isDelisted`、spot 退出 `spotMeta`、HIP-3 dex 整体下架）且**连续 7 天**后归档。7 天宽限覆盖 HIP-3 `haltTrading` 后再开、临时下架。归档期内任一绑定市场重新可交易 → 同一个群复活为 active，历史与成员都在。
- **outcome 群结算**：question 全部选项结算、standalone 结算后，群进入**赛后期**：仍可发言 7 天（结算后正是讨论高峰），之后归档。recurring 系列群不随单期结算；系列连续 7 天没有在架的期才归档。
- **结算关闭绑定**：outcome 群归档时，它的 outcome 绑定一起关闭。若 HL 之后复用了同一个 questionId / outcomeId，新市场解析出新群，不会落进旧群。
- **归档语义**：只读（不能发言、表情、加入），退出发现与搜索，已加入的成员仍能在会话列表里看到并读历史，不计新未读、不推送。
- **保留**：自动群归档后保留 **1 年** 再删除（ADR-0278 的「30 天后删除」只适用于自建群被 owner 解散）。理由：结算后的市场讨论、分享出去的卡片与链接有长期参考价值，而归档消息搬冷存储后成本可忽略（存储形态归 SIGLA-2280）。
- **生命周期由对账驱动**：HL 没有事件推送，由服务端定时任务对**已落地**的自动群读 HL 元数据快照、推进状态。对账只推进状态、不改绑定（§2）。

### 6. 运营托管：平台级身份 + 一份引用式模板，不按群逐个配置

- **owner** 是系统身份 Sigla 运营（ADR-0278 §5）；**运营人员的 admin 权限是平台级角色**，对全部自动群生效，不在每个群插成员行（几千个群 × 几十个运营人员的成员行既无意义又会污染成员列表）。运营在群里发言时带官方标识。
- **moderator** 是运营在单个群里任命的社区用户，是真实成员行，权限按 ADR-0278 角色梯子。
- **自动群模板（Auto Group Template）**：asset 与 outcome 各一份，有版本。群**引用**模板而不是复制：模板改一次，所有未覆盖该项的自动群立即生效。模板内容：
  - 默认频道：受众全体成员、所有人可发言（ADR-0278 §6）；
  - 一个 staff 频道：受众与发言权都是 moderator 及以上，供该群 moderator 与运营协作；
  - 公告频道**不预建**，运营按需在单个群里加；
  - 群规文案、默认审核规则（慢速模式、外链 / 地址拦截、新号限速等的数值归 SIGLA-2282）；
  - 群资料（名称、图标、简介、对应市场）由群键与 HL 元数据**派生**，不存。
- **单群覆盖**：运营可在单个群上覆盖模板的任一项（如热门群开慢速、加公告频道），覆盖项不再跟随模板。
- 自动群默认挂 `official` 标识（ADR-0278 §2）；`asset:spot:*` 与 `asset:hip3:*` 这类非锚独立群**不默认挂** `official`——Sigla 不为一个任何人都能部署的同名资产背书，运营审核后可手动加。

## Considered Options

- **按名字运行时合并（显示名相同即同群）**：否决。HIP-1 名字不唯一、HIP-3 名字由 deployer 自填，名字合并等于把群入口交给付了部署费的任何人。
- **按 HL 市场一市场一群、不合并**：否决。违背 map 的「perp + spot + HIP-3 同一资产共用一个群」，BTC 讨论会被拆成 `BTC` / `UBTC` 两群。
- **合并时搬历史消息**：否决。两条消息流的序号、已读游标、回复引用都要重写，且合并后难以撤销；改绑 + 归档 + 跳转链接成本低且可逆。
- **上架即建群**：否决，见 §4。
- **一期 recurring 一群**：否决，15 分钟一期会产生大量瞬时群；系列才是讨论的稳定对象。
- **outcome 群并入标的 asset 群**：否决。只有 recurring 有结构化标的，sports / economics 无对应 asset；同一个群里混现货讨论与赔率讨论也不利于审核。
- **结算即归档**：否决。赛后 7 天是讨论高峰，立即只读会把这部分讨论赶走。
- **运营人员作为每个群的 admin 成员行**：否决，见 §6。
- **模板复制到每个群**：否决。改一项默认值要批量写几千个群，且无法区分「运营特意改过」与「旧默认」。

## Consequences

- 需要一份可持久化的**绑定表**（群键 ↔ groupId、市场 ↔ 群键、运营覆盖、关闭时间）和自动群目录，以及按群键幂等落地的写路径——形态由 SIGLA-2280 定。
- 资格判据复用交易页市场全集，意味着群聊要读 perps / spot / outcome 三个 context 的 universe；跨 context 只经各自包根（`/server` 门按需开）。
- 需要一个定时对账任务（读 HL 元数据、推进 active / archived / 复活），放在哪个 Worker 由 SIGLA-2280 定。
- 运营要能：查看与改绑定、合并 / 拆分、编辑模板、单群覆盖、任命 moderator、加标识。这些进 map「运营工具形态」那块 fog。
- 「虚群」的预览读路径不碰群存储；访客读路径设计（SIGLA-2280）要覆盖虚群与归档群。
- ADR-0278 §9 的「解散 = 归档、30 天后删除」只适用于自建群；自动群没有解散，只有本 ADR 的归档。
