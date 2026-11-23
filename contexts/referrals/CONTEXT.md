# Referrals Context

推荐返佣 context（`@sigla/referrals`）：Hyperliquid 推荐码 / 归因 / 返佣的只读投影。与 [account](../account/CONTEXT.md)（身份 / 签名 / Enable Trading）disjoint——referral 不是账户就绪的一部分，是用户自愿参与的独立产品面。见 [CONTEXT-MAP.md](../../CONTEXT-MAP.md)、[ADR-0172](../../docs/adr/0172-referrals-context-and-read-model.md)。

🔴 读模型见 SIGLA-1364；三条写动作（Enter Code / Create Code / Claim Rewards）见 SIGLA-1388（web）；mobile 单列屏 + sheet + `sigla://join/<code>` 见 SIGLA-1390；`/join/<code>` 深链见 SIGLA-1389。

## Ownership

Referrals 拥有当前用户的推荐返佣只读模型：`referredBy`（已绑定的推荐人与所用码）、累计成交量 `cumVlm`、推荐人建码状态机 `referrerState`（`needToCreateCode` / `needToTrade` / `ready`）、Referrals 表（`ready` 阶段下每个被推荐人的成交量/手续费/返佣）、Legacy Reward History（历史遗留返佣流水）、以及派生的三张统计卡与 Enter Code 可用性三态。它不拥有账户是否就绪、是否能签名（那是 account），也不拥有 builder fee 收入归属（那是本仓自己的 builder code 模式，与 HL referral 是两条独立轴，见 ADR-0099 附录）。

## Published Language

- `ReferralOverview`：聚合读模型，`referral()` 单次 `/info` 响应的完整投影。
- `ReferrerState`：三态判别联合，1:1 镜像官方 wire 字段，不做额外合并。
- `ReferralRow` / `LegacyRewardRow`：两张表各自的只读行，金额字段全 BigNumber。
- `ReferralStatCards`：三张统计卡——`tradersReferred`（仅 `ready` 阶段有值）、`rewardsEarned`（`claimedRewards + unclaimedRewards`，生涯累计）、`claimableRewards`（= `unclaimedRewards`，Claim 按钮清空的口径）。`rewardsEarned` 的公式是本仓对官方两个独立字段的组合推断（wire 本身没有「历史累计」字段），**非官方逐字字段**——若后续官方口径与此不符，改这一处推导，不动 Published Language 形状。
- `EnterCodeAvailability` / `resolveEnterCodeAvailability` / `REFERRAL_CODE_VOLUME_THRESHOLD_USD`：Enter Code 弹窗三态（`bound` / `volumeLocked` / `enterable`），判据「`cumVlm` 严格大于 $10,000 后锁定，恰为 $10,000 仍可绑」——供 SIGLA-1388 的写动作弹窗直接复用，本票只读消费。
- `useReferral` / `useRefreshReferral`：两壳共用的 React Query owner；`useRefreshReferral` 是写路径落地后的回读入口。
- `useEnterCodeAction` / `useCreateCodeAction` / `useClaimRewardsAction`：三个写按钮的成品 `TradingWriteAction`（ADR-0108，`headless/actions/`）。**HL L1 action、agent 钱包签**（SDK `setReferrer` / `registerReferrer` / `claimRewards`），与其它交易写同一个门。`registerReferrer` 永久不可逆，二次确认由壳用 `useRequiredWriteConfirmationAction` 包 Create Code 动作（无条件闸）。Claim 不在客户端预拦 $0（对齐官方入口可点，HL 拒绝原文透传）；成功后回读 referral 概览，spot 余额由壳注入 `refreshSpotBalances`（奖励入 spot）。
- `useReferralCodeInput`（公式 `nextReferralCodeInput` / `isSubmittableReferralCode`）：Enter / Create 输入归一化（仅 `[A-Za-z0-9]`、≤20、转大写，非法输入整体拒绝）。
- `resolveReferralBenefits`（经 `/shell`）/ `ReferralBenefits`：Create Code 文案的分成百分数（BigNumber，10 = 10%）。🔴 wire `benefits` **只在 `ready` 阶段且可选**出现；`needToCreateCode`（Create 弹窗实际开启的阶段）取不到，回落官方前端同款默认 10% / 4%（`DEFAULT_REFERRAL_BENEFITS`，2026-10-13 取证官方 EnterModal bundle）。
- `ReferralCommandRepository`：三个写命令的薄 ACL，HL 拒绝（`ApiRequestError`）归一成 `{status:"error", error}` 原文透传，不抛。
- `useReferralTables`（公式 `sortReferralRows` / `sortLegacyRewardRows` / `nextReferralSort`）：两张表的排序态与排好的行，金融值走 BigNumber 比较，不裸算。
- `normalizeJoinCode` / `resolveJoinInviteView` / `classifySetReferrerError`（均经 `/shell`）：`/join` 落地页的码归一、展示态判定与 `setReferrer` 拒绝分类（渲染期与提交回调同一份）。
- `.` 门只出类型、`use*` hook、Provider 与装配（ADR-0323 §5）；纯函数留在 domain / application，测试摆设（`createTestReferralRuntime`）走 `/testing`。
- USD 聚合值 / 分成百分数的展示格式化已下沉 kernel（`formatOfficialUsd` / `formatTrimmedPercent`，同 leaderboard）。
- `ReferralInfoRepository` / `ReferralInfoClient`：对 HL `/info type:referral` 的薄 ACL，raw DTO 透传，投影交给 `application/referralMappers`。

## Upstream ACL

数据来自 HL 官方 `/info {type:"referral", user}`，经 `@nktkas/hyperliquid`（0.33.1）`InfoClient.referral()` 消费，见 [HL info endpoint 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-referral-information)。建码所需最低成交量 / 返佣分成比例 / 折扣比例的产品规则见 [HL referrals 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/referrals)。

**有意不消费的字段**：`tokenToState`（按 token 维度的返佣细分）本轮同样不投影，当前所有展示面只需跨 token 的总量。

无 referral 专属 WS；每次打开页面 / 写动作成功后按 `staleTime: 0` 现读 HTTP。

## Boundary with Account

`account` 拥有身份、签名器契约（`TradingSigner`）与 Enable Trading 状态机；Referrals 读面不依赖它判断「能不能看这页」（写面才依赖 account 为 Supplier，方向 `account ← referrals`）——推荐返佣只读面对任何已连接地址都可见，写动作（SIGLA-1388）走 account 的交易写门（Enable Trading 就绪的 agent 钱包签 L1 action）——**与 staking 的 user-signed EIP-712 三写不同构**。两者不共享 repository，不互相导出 Published Language。
