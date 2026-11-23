# Spike：起步额度「入金翻倍」用哪个 HL 信号判定「有过入金」

**票**：SIGLA-1943（父票 SIGLA-1939，ADR-0239 待裁决 2）· 结论回写 SIGLA-1947
**日期**：2026-11-04 · **网络**：testnet + mainnet，只读 `info`，无签名、不动钱
**方法**：`scripts/probe-ledger.mjs` 对 10 个仓库里出现过的测试地址拉 `userNonFundingLedgerUpdates`（`startTime: 0`），两网各一遍，统计 delta 类型并按时间排出所有「转入」行。原始返回在 `raw/<net>-<addr>.json`。
**判官**：HL 官方文档 > 本次实测 > 仓库既有 spike [`hl-deposit-ledger-shape`](../hl-deposit-ledger-shape/FINDINGS.md)（SIGLA-927，CCTP / Legacy 入账形态）。

## 结论速览

| 问题 | 结论 | 证据 |
|---|---|---|
| 用哪个 info 查询 | `{"type":"userNonFundingLedgerUpdates","user":<master 小写>,"startTime":0}`。文档：「Non-funding ledger updates include deposits, transfers, and withdrawals.」 | [info-endpoint/perpetuals](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals) |
| 文档列了 delta 类型吗 | **没有**（只给了 funding 的示例）。下表全部来自实测 | 同上 |
| 单页多少条、怎么排 | 文档没写。仓库既有实测：单次至多 2000 条，从 `startTime` 起**升序**截断 → 判「有过」只看首页就够（最早的行就是第一笔资金进来） | `contexts/vaults/src/infrastructure/VaultAccountActivityRepository.ts` `HL_LEDGER_PAGE_LIMIT` 注释（2026-10-05 mainnet 实测） |
| 请求权重 | 文档：未单列的 info 请求权重 20，REST 每 IP 1200/min；`userNonFundingLedgerUpdates` 有没有按条数加权，文档没写 → 按「至少 20」估 | [rate-limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits) |
| 各入金渠道在账本里长什么样 | 见 §1：桥 = `deposit`；CCTP / HyperEVM USDC = 从 CoreDepositWallet 来的 `send`；HyperEVM 其他资产 = 从 system address 来的 `spotTransfer`；别人转入 = `send` / `spotTransfer` / `internalTransfer` | 实测 + SIGLA-927 |
| 新地址第一次收钱要付钱吗 | **要，1 USDC**（文档没写，实测 6/6）：一个地址第一笔转入的 `fee` 恒为 `"1.0"`，之后的转入恒为 `"0.0"`。桥入金没有 `fee` 字段 | §2 |
| 提现费 | 文档：「There is a $1 fee for withdrawing at the time of this writing」。实测 `withdraw` 行 `fee: "1.0"` 一致 | [exchange-endpoint · withdraw3](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint) |
| 桥最低入金 | 文档：「The minimum deposit amount is 5 USDC.」 | [bridge2](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/bridge2) |

## 1. 入金渠道 × 账本形态

| 渠道 | delta | 识别 | 样本 |
|---|---|---|---|
| Arbitrum 桥（legacy） | `{"type":"deposit","usdc":"5.0"}` | `type === "deposit"` | mainnet / testnet `0x7fea…d824` 多笔 |
| CCTP、HyperEVM USDC → Core | `send`，`user` = CoreDepositWallet（testnet `0x0b80659a…c206`，mainnet `0x6b9e7731…0a24`），`destination` = 本账户 | 来源地址 = CoreDepositWallet | testnet `0x7fea` 多笔；mainnet `0x7fea` #7（`3.8` USDC） |
| HyperEVM 其他资产 → Core | `spotTransfer`，`user` = system address（`0x20…<index>`；HYPE 为 `0x2222…2222`），`fee "0.0"` | 来源地址以 `0x20` 开头或 = `0x2222…` | testnet `0x7fea` #30/#84/#395 |
| 别的 HL 账户转入（含 CEX 提到 HL、朋友转账） | `send` / `spotTransfer` / `internalTransfer`，`destination` = 本账户 | `destination === me && user !== me` | 各地址 #0 |
| Unit（BTC / ETH / SOL） | **未采样**：样本地址都没走过 Unit。按 HL 资产模型，它应当也是一笔 `destination` = 本账户的转入 | — | 待第一笔 Unit 入金补样本 |

不算入金的行：`user === me` 的转出、`accountClassTransfer`（perp ↔ spot）、`vaultDeposit` / `vaultWithdraw`、`cStakingTransfer`、`borrowLend`、`withdraw`、`liquidation`。这些都是已有资金在账户内部挪动。

system address 格式：「first byte `0x20` and the remaining bytes all zeros, except for the token index encoded in big-endian format」；HYPE 是 `0x2222…2222`（[HyperCore ↔ HyperEVM transfers](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers)）。

## 2. 新账户激活费 1 USDC（文档没写，实测）

按时间排序后，每个地址的**第一笔转入**：

| 网络 | 地址 | #0 delta | 金额 | fee | 之后的转入 |
|---|---|---|---|---|---|
| mainnet | `0x7fea…d824` | `send` | 10.7916 | **1.0** | `send` 3.8 → fee 0.0 |
| testnet | `0x7fea…d824` | `internalTransfer` | 1000.0 | **1.0** | 百余笔，全部 0.0 |
| testnet | `0x6098…4012` | `send` | 6.0 | **1.0** | 13 笔，全部 0.0 |
| testnet | `0x1baa…34d5` | `spotTransfer` | 1.0 | **1.0** | `send` 10.0 → 0.0 |
| testnet | `0x08cf…6f89` | `spotTransfer` | 6.0 (USDC2) | **1.0** | `send` 100.0 → 0.0 |
| testnet | `0x75fa…AA4d` | `send` | 998.0 | **1.0** | 无 |

`0x75fa` 收到 998、同一批里别的地址收到 999，看起来 1 USDC 是从这笔转账里扣的。谁付其实不影响结论：**每多激活一个新地址，就多花 1 USDC**。

## 3. 对刷号成本的含义

| 刷号路线 | 每个新地址的成本 |
|---|---|
| HL 内部转账铺开（一笔本金转给 N 个新地址） | 激活费 1 USDC（§2）；本金还能继续转走 |
| 每个地址各走一次桥（5U 起），再提现把本金收回来循环用 | 提现费 $1 + Arbitrum gas；本金可以循环 |
| CCTP | Circle fee（testnet 实测 0.2）+ 激活费 / 提现费 |

结论：**不管认哪种入金，每个刷号地址的成本都在 ~$1 这个量级**。把判据收窄成「只认桥 `deposit`」并不会让刷号更贵，反而会漏掉 CCTP、HyperEVM、Unit、从 CEX 提过来的真实用户。

## 4. 推荐判据（供 SIGLA-1947 实现）

- **「有过入金」=** 所有者 master 地址的 `userNonFundingLedgerUpdates`（`startTime: 0`，首页）里至少有一行满足下面任一条件：
  - `delta.type === "deposit"`；或
  - `delta.type ∈ {send, spotTransfer, internalTransfer}` 且 `destination === master` 且 `user !== master`。
- 新类型 fail-closed：不在上面清单里的 delta 类型一律不算。
- 结果单调（有过就永远有过）：正结果可以永久缓存；负结果短 TTL。
- **金额不变量**：翻倍部分（= 基础起步额度）应 **≤ ~$1**（单个刷号地址的成本），这样刷号就不赚。SIGLA-1942 定数额时要一并检查；超过 $1 时由 ADR-0239 §8 的平台日预算熔断兜底。
- 网络：生产查 mainnet，testnet 环境查 testnet（跟所在环境的 `NetworkConfig` 走）。

## 5. 未覆盖 / 待补

- Unit 入金样本（§1 最后一行）。判据不依赖来源地址，只要 Unit 入账是一笔 `destination === me` 的转入就能命中；第一笔 Unit 入金之后补一行证据。
- `userNonFundingLedgerUpdates` 是否按返回条数加权：文档没写。只影响限流预算，不影响判据。
