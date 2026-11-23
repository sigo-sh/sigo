# Spike：HyperEVM → HyperCore USDC 入金在 HL 账本里的入账形态

**日期**：2026-10-02 · **网络**：testnet（HyperEVM 998 → HL testnet）
**账户**：`0x7fea6971eb1663623690edbb779a05dd9440d824`（`DEV_WALLET_PK`，unified 模式）
**方法**：只读。大佬在 web 上用 HyperEVM route 实际充值后，用 HyperEVM RPC `eth_getLogs`（原生 USDC `0x2B33…D8Ab`）找到本账户的 approve / transfer 日志，再用 `info {type:"userNonFundingLedgerUpdates"}` 拉同一时间窗，按时间和金额对齐。
**为什么做**：ADR-0155 决策 6 把 HyperEVM route 排除在 Deposit Flow 之外，理由是「入账事件形态不同」。本 spike 测出具体是什么形态，作为 ADR-0158 的判据依据。

## 样本（1 笔，已逐项对齐）

| | 值 |
|---|---|
| 执行路径 | `approve(CoreDepositWallet, 1_000000)` → `CoreDepositWallet.deposit(1_000000, CORE_SPOT_DEX_ID)`（`CoreEvmTransferExecutor.buildEvmToCoreTransaction`） |
| approve tx | block 65799217，ts `1790915120` |
| deposit tx | `0xe32dde2da96950365d4984eb7d440abfc88053c15429797603bd09cc337991de`，block 65799223，ts `1790915126`。USDC `Transfer` 日志：本账户 → CoreDepositWallet `0x0b80…c206`，1 000000 |
| 账本条目 | `{"time":1790915126065,"hash":"0x7d0ae70db4f8e1057e84042ab3ccb2010500fef34ffbffd720d3926073fcbaf0","delta":{"type":"spotTransfer","token":"USDC","amount":"1.0","usdcValue":"1.0","user":"0x2000000000000000000000000000000000000000","destination":"0x7fea…d824","fee":"0.0","nativeTokenFee":"0.0","nonce":553713,"feeToken":""}}` |

## 结论

1. **delta `type` 是 `spotTransfer`**，不是 `deposit`，也不是 CCTP 的 `send`。`user` 是 USDC 的 **system address** `0x2000…0000`（token index 0），`destination` 是本账户。
2. **金额等于提交额**，没有手续费（`fee "0.0"`）。金额是字符串。
3. **账本 `hash` ≠ HyperEVM tx hash**（用 `eth_getTransactionByHash` 在 HyperEVM 上查账本 hash 返回 `null`）。所以不能按 hash 精确匹配，只能按「来源 system address + 目的本账户 + token + 金额 + 时间」匹配，并对账本 hash 去重。
4. **几乎即时到账**：账本 `time` 与 HyperEVM 出块在同一秒内（+65 ms）。
5. **跟 CCTP 的判据不会撞**：CCTP 入账是 `send` 且 `user = CoreDepositWallet`，HyperEVM 入账是 `spotTransfer` 且 `user = system address`，类型和来源地址都不一样。
6. **入账落在 Spot**（`deposit` 的 `destinationDex = CORE_SPOT_DEX_ID`）。Arbitrum 两条路线落在 Perps（CCTP hookData dex 0 / Legacy bridge）。分离账户模式下，「入账目的地」对两类 route **不一样**。

## 同一窗口里的旁证（没有逐笔对齐 EVM tx）

- `1790915273035` 又有一条同样形态的 `spotTransfer`（system address → 本账户，1.0 USDC），时间和截图里图一的「Deposit received」（12:28:10）吻合。
- `1790915231403` 有一条 CoreDepositWallet `send` 1.0 → 本账户，`destinationDex ""`。来源没确认（可能是一笔 CCTP 或其他路径），**不作为判据**。

## 未覆盖（实现票的 AC 要补上）

- 只有 1 笔逐项对齐的样本，而且只查了 HTTP 回填，没有录 WS 推送帧（SIGLA-927 已证明 WS 与 HTTP 逐字节一致，大概率同构，但要补录）。
- 没测 mainnet。没测分离账户模式。
- 没测 allowance 已经足够、跳过 approve 的单签路径（账本形态应该一样，只是签名步数不同）。
