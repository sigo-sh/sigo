# HL Fee Schedule：判档口径 / spot 加权 / 折扣叠加（SIGLA-1158 spike）

起因：SIGLA-1158 要从 HL `userFees` 投影「档位表 + 当前档 + 升档距离 + staking / referral 折扣」。票面点名三个文档没写明的边界，
本 spike 用官方前端 bundle + testnet `userFees` 实测定下来。判官顺序：官方文档 > 官方前端 bundle > testnet 实测。

- 文档：<https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees>（14d weighted volume = perps + 2 × spot；maker rebate 按 14d weighted maker volume share；referral 折扣仅覆盖首 $25M；折扣之间乘法叠加）、
  <https://hyperliquid.gitbook.io/hyperliquid-docs/referrals>。
- bundle 原文摘录：[`raw/official-bundle-excerpt.md`](./raw/official-bundle-excerpt.md)；testnet 响应样本：[`raw/testnet-userFees-0x7FEA.json`](./raw/testnet-userFees-0x7FEA.json)。

## 结论

| 问题 | 结论 | 证据强度 |
|---|---|---|
| `dailyUserVlm` 里 spot 是否已 2× 加权 | **已加权。客户端不再乘 2**：官方 `L8` 直接 `Σ(userCross + userAdd)`，无任何 spot 系数 | bundle（强）；testnet 无 spot 成交账户可对账（见下「未实测」） |
| 判档边界 `>` 还是 `>=` | **严格 `>`**：进入 Tier n 须 14D 加权量 `> ntlCutoff`；恰好等于 cutoff 仍在低一档（Tier 0 = `≤ vip[0].ntlCutoff`） | bundle（强）：高亮谓词 `ee > cutoff && ee <= nextCutoff` |
| 14D 窗口取哪几行 | 官方 `dailyUserVlm.slice(0,-1)`（去最后一行 = 当日）；Sigla 沿用 `projectDailyUserVolumeHistory` 的「`date < 拉取时刻 UTC 日` 取最近 14 天」，两者在 HL 回 15 行（含当日）时等价 | bundle + testnet 响应 15 行 |
| `userCrossRate` 是否已含 staking 折扣 | **含**（现有 ACL 注释的口径）。官方档位表每格 = 牌价 × (1 − staking 折扣)，与「用户费率 = 所在档牌价 × staking 折扣，referral 另乘」一致 | bundle（间接）；⚠️ **未实测**：手头 testnet 账户 `activeStakingDiscount.discount = 0`，没法做 `userCrossRate ≟ vip[tier].cross × (1−d)` 的等式对账 |
| 原价（划线）取什么 | 当前 vip 档的 `cross/add/spotCross/spotAdd`（**未叠** staking / referral） | 由上两行推出 |
| staking 档怎么定 | `stakingDiscountTiers` 中 `bpsOfMaxSupply <= active.bpsOfMaxSupply` 的**最高**一档；API 给 `bpsOfMaxSupply` 不给 HYPE 数，**以 API 为准**（官方展示的「N HYPE」是 `bps × 1e5` 的前端常量，Sigla 不抄） | bundle |
| maker rebate 返佣是否叠 staking 折扣 | **不叠**（官方 `staking.discounts.do.not.apply.to.maker.rebates`，rebate 表直接印 `add × 100`） | bundle |
| `feeSchedule` 结构 | `cross/add/spotCross/spotAdd`（Tier 0）+ `tiers.vip[]{ntlCutoff,cross,add,spotCross,spotAdd}`（Tier 1..N，**testnet 6 档**：5M/25M/100M/500M/2B/7B）+ `tiers.mm[]{makerFractionCutoff,add}`（3 档）+ `referralDiscount` + `stakingDiscountTiers[]`（7 档，0→0.4） | testnet 实测 |

## 与 SIGLA-1158 triage 结论的出入（必读）

1. **maker rebate 当前档其实算得出来**：官方高亮 mm 档用的 `A = Σ userAdd / Σ exchange`，`exchange` 列就在 `dailyUserVlm` 里（本仓
   `calculateMakerVolumeShare` 已有同口径）。triage 说「`userFees` 里没有全网 maker 量」不准确。**本票仍按票面 Out of scope 不判 mm 当前档、不高亮**；
   要补是后续小票（`makerShareAbove` 已在 `MakerRebateTierRow` 里，加一个 `isCurrent` 即可）。
2. 官方弹窗的 staking 行是**下拉**（可选任一档看对应折扣后的费率）、选项文案 `N HYPE` 用 `bps × 1e5` 前端常量；Sigla 本票只显示**当前生效档**
   （折扣 % + 用户真实已委托 HYPE，取 `useStakingSummary.delegatedHype`），不做下拉、不抄 1e5 常量。

## 未实测 / 移交

- 「spot 已 2× 加权」与「`userCrossRate` 已含 staking」两条的**账户级等式对账**需要一个有 spot 成交 + ≥10 HYPE 质押的 testnet 账户；当前可用账户 `0x7FEA…d824`
  只有 perps 成交且 `activeStakingDiscount.discount = 0`。结论以官方 bundle 为准，对账移交有该条件的账户出现时补。
