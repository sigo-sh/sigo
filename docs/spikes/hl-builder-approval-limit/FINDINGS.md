# HL builder 授权上限：满额报错原文 / 下单侧行为 / builder 资格（spike）

起因：Enable Trading 连签里 `approveBuilderFee` 失败时，两壳只认拒签 / 链缺失 / 未入金，其余落通用兜底「请重试」。
要给「授权满额」配可行动文案，先得拿到 HL 的报错原文——官方文档只写了上限，没写报错。

- 文档：<https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes>
  原文：「Each user can have a maximum of 10 active builder code approvals at a time.」
  「The builder must have at least 100 USDC in perps account value and must use standard as the account abstraction mode.」
- 脚本：[`probe.mts`](./probe.mts)；最后一轮原始日志：[`result.json`](./result.json)（只含地址，不含私钥）。
- 环境：testnet，2026-10-16。用户侧每轮新生成一次性钱包，不占共享测试账户的名额；builder 侧生成 12 把一次性钱包，
  各由 0x7FEA 注资 101 USDC 并划入 perp，跑完全额退回（12/12 退款成功）。

## 结论

| 问题 | 结论 | 证据 |
|---|---|---|
| 满额后再授权的报错原文 | `Too many builders approved. Remove a builder by calling approve with max fee of 0.`（`/exchange` 回 `status: "err"`，SDK 抛 `ApiRequestError`，message 即该串） | testnet 实测 |
| 实际上限 | ⚠️ **11 个授权成功，第 12 个被拒**，与文档写的「10」差 1。是否属于 testnet 特有、mainnet 是否同样如此：**未验证** | testnet 实测（两轮一致：11 个均成功，count=11） |
| 撤销能否腾出名额 | 能：`approveBuilderFee({ maxFeeRate: "0%" })` 后 `approvedBuilders` 从 11 降到 10。对从未授权过的地址撤销也返回 ok | testnet 实测 |
| 下单带未授权 builder 码 | 整批 `status: "ok"`，单笔 `statuses[0].error = "Builder fee has not been approved."`（SDK 抛 `ApiRequestError`，message 为 `order 0: Builder fee has not been approved.`） | testnet 实测 |
| 撤销后再下单 | 同上，被拒 `Builder fee has not been approved.` | testnet 实测 |
| builder 余额不足 | `Builder has insufficient balance to be approved.`。只计 perps account value：一个 standard 模式的 builder 地址只有 spot 101 USDC 时仍报这个错，划进 perp 后才通过 | testnet 实测 |
| 用户未入金 | `Must deposit before performing actions. User: 0x…`（Sigla 现有的 `deposit` 关键字已能匹配） | testnet 实测 |

## 顺带发现

- **unified account 禁用 `usdSend` 和 `spotSend`**，报 `Action disabled when unified account is active`；`sendAsset`（spot→spot）可用。
  `contexts/funds/CONTEXT.md` 只记录了 `usdClassTransfer` 被禁用，这里补上另外两个 action。
- Sigla builder `0x1924…80e5` 当前状态：testnet perps accountValue 144.51、`userAbstraction = "default"`；mainnet 446,848.77、`userAbstraction = "disabled"`。
  testnet 只比 100 的门槛高 44.5——**一旦跌破 100，所有新用户的 Enable Trading 都会失败**，并落进通用兜底文案。
  `"disabled"` 是否等同于文档里的「standard」：**未验证**（mainnet 现网能正常授权，间接说明满足要求）。

## 对 Sigla 的影响

1. `classifyWalletError`（`contexts/account/src/domain/walletError.ts`）应新增 `builderApprovalLimit`，匹配 `too many builders approved`；
   两壳各配一条文案：「已授权的 builder 达到上限，请先在 app.hyperliquid.xyz 撤销一个」。
2. 文案里不要写死数字「10」——实测上限是 11，与文档不一致。
3. 可以考虑把 `builder has insufficient balance` 也单独分类，并给运维告警：这是 Sigla 自己账户的问题，不是用户能处理的。
