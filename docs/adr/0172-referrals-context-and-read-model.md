---
status: accepted
date: 2026-10-12
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0172: 新建 `contexts/referrals`，读模型先行

- 状态：Accepted
- 日期：2026-10-12
- 决策者：triage agent（SIGLA-1364 agent brief）+ 实现 agent
- 关联：[ADR-0007](./0007-bounded-context-per-package-vertical-slice.md)（bounded context 垂直切片）、[ADR-0009](./0009-downstream-client-tactical-ddd.md)（下游读模型边界归一化）、[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)（`.` 单门）、[ADR-0102](./0102-directory-four-buckets-and-slicing-constitution.md)（四桶判据）、[ADR-0107](./0107-staking-standalone-surface-and-master-signed-writes.md)（staking 的 `/info` 读模型 + runtime 装配模式，本 ADR 结构上的最近邻）、[ADR-0099](./0099-position-share-card-as-outbound-artifact.md)（本 ADR 使其「我们没有 referral 系统」的现状描述成为历史）

## 背景

官方 HL 顶栏一级有 `/referrals`——推荐码、归因、返佣领取。本仓此前全仓零 referral 代码、零 `/join` 路由，是功能缺失（triage SIGLA-1364 定级 P2）。triage 已按风险面拆成四张票：读模型 + 页面（本票）、写动作（SIGLA-1388）、`/join/<code>` 深链（SIGLA-1389）、mobile 真屏（SIGLA-1390）。本 ADR 只覆盖第一张。

## 决策

### 1. 新建 `contexts/referrals`，与 `account` 并列、完全独立

按 ADR-0102 四桶判据：referral 拥有自己的不变量（推荐码格式、`referrerState` 三态状态机、cumVlm>$10k 禁绑边界、>$1 可领），不是横向复用包 → 新建业务 context `contexts/referrals`（`@sigla/referrals`），垂直切片 domain/application/infrastructure/headless + `.` 单门（ADR-0049）。不塞进 `account`——account 的边界是身份/签名/Enable Trading，塞进去就是上帝 context；与 `staking` / `leaderboard` 平级。

### 2. 读模型结构镜像 staking 的 `/info` 装配模式

HL SDK（`@nktkas/hyperliquid` 0.33.1）已有完整类型化的 `InfoClient.referral({user})`，故按 staking 的 `StakingInfoRepository` + `headless/providers/{runtime,slot,Provider}` 三件套装配：`ReferralInfoRepository` 构造注入一个结构满足 `ReferralInfoClient` 接口的 SDK `InfoClient` 实例（与其余 context 共享同一条 `SharedInfoTransport`）。raw DTO 在 infrastructure 透传，归一化投影在 `application/referralMappers.ts`（ADR-0009），金额字段全部 `safeBN` 转 BigNumber，不经 `number` 中转。

### 3. 三张统计卡的推导口径

官方 wire 没有「历史累计返佣」字段，只有 `claimedRewards`（已领）与 `unclaimedRewards`（未领）两个独立字段。本 ADR 钉死：

- **Traders Referred** = `referrerState.ready.data.nReferrals`（其余两态恒 0）
- **Rewards Earned** = `claimedRewards + unclaimedRewards`（生涯累计，本仓自己的组合推断）
- **Claimable Rewards** = `unclaimedRewards`（Claim 按钮清空的就是它）

若后续官方页面或文档给出与此不同的「Rewards Earned」定义，改 `referralMappers.mapReferralOverview` 这一处推导，不动 `ReferralStatCards` 的 Published Language 形状。

### 4. Enter Code 可用性判据，供写票直接复用

`resolveEnterCodeAvailability(referredBy, cumVlm)` 产出 `bound | volumeLocked | enterable` 三态，边界按官方文案「You cannot enter a code after >$10,000 in volume」取**严格大于**（`isGreaterThan`，恰为 $10,000 仍可绑）。这个纯函数现在只被读页消费（禁用态按钮留位），SIGLA-1388 的 Enter Code 弹窗直接复用它判定要不要渲染输入框。

### 5. 写路径不在本票范围内；按钮区留位不接写

页面渲染官方三按钮（Enter Code / Create Code / Claim Rewards）但全部 `disabled`，不接任何 mutation——`registerReferrer` / `setReferrer` / `claimRewards` 三个 L1 action（master 钱包直签，不经 agent、不注入 builder fee，同 staking 写 action 的签名类别）留给 SIGLA-1388。`useRefreshReferral` 这个回读入口现在就发布，避免写票落地时还要回来改本 context 的 Published Language。

### 6. 路由与导航

新增一级路由 `/$locale/referrals`，顶栏与 `MobileNavSheet` 均在 Leaderboard 之后插入 Referrals 入口（与官方顶栏相对位置一致）。不做本地化 SEO 文案表（leaderboard 同样从简，与 staking 的 17 语言 SEO 表不同——那是不同票的产物，本票不补）。

### 7. 本 ADR 修订 ADR-0099 的现状描述

ADR-0099「背景」第 1 点「我们没有 referral 系统」在本 ADR 生效后成为历史事实（2026-08-16 记录时为真，2026-10-12 后不再为真）。ADR-0099 本身不改写（ADR 是历史记录），只在文末追加 Addendum 注明 `contexts/referrals` 已存在、交叉链接本 ADR；分享卡的既有裁决（卡底只留品牌位，referral 真做出来后把品牌位换成带码链接）本票不动——换链接是 SIGLA-1389（`/join/<code>`）范围内的事，不是本票。

## Consequences

- ✅ referral 读面补齐，为 SIGLA-1388/1389/1390 提供稳定的 Published Language 地基。
- ✅ `tradersReferred`/`rewardsEarned`/`claimableRewards` 与 `EnterCodeAvailability` 对写票可直接复用，不必在那张票里重新建模型。
- ⚠️ `rewardsEarned` 是本仓推断口径，非官方逐字字段——testnet 实签 QA（`verify` 截图对账）只能验证数值与官方页面吻合，验证不了「官方内部是不是这么算的」，这条风险记在 CONTEXT.md。
- ⚠️ `benefits`（10%/4% 分成比例）与 `tokenToState`（按 token 细分）本轮不投影，SIGLA-1388 要用时需回到 `referralMappers.ts` 补字段——这是刻意的 YAGNI，不是遗漏。
- **测试**：domain（`enterCodeAvailability`）、application（mappers / sort / read projection）单测覆盖；infra 用注入 fake client 测；装配/路由/导航无 e2e 新增，`verify` skill 截图兜底（本票是只读页，无写路径需要红绿环）。
