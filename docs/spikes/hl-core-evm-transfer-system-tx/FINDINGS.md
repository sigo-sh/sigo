# Spike：账户内划转（Core ↔ EVM）非 USDC 资产的到账形态与执行状态可观测性

**日期**：2026-11-03 · **网络**：testnet（HL testnet ↔ HyperEVM 998）· **票**：SIGLA-952
**账户**：`0x7fea6971eb1663623690edbb779a05dd9440d824`（`DEV_WALLET_PK`，unified 模式）
**方法**：[`probe.mts`](./probe.mts)。agent 用测试账户签 4 笔：Spot→EVM 的 PURR（token index 1，普通 linked ERC-20 `0xa905…fd57`）1.0 与 HYPE（index 1105，native）0.01；EVM→Spot 的 PURR 0.5（ERC-20 `transfer(0x2000…0001, …)`）与 HYPE 0.002（原生 value → `0x2222…`）。之后用 `eth_getSystemTxsByBlockNumber` 逐块扫、对命中 hash 试 receipt / trace 各接口、拉 `userNonFundingLedgerUpdates`。原始输出未入库（含 bigint 的 viem receipt），关键字段抄在下表。
**为什么做**：USDC 的形态已在 [hl-hyperevm-withdraw-shape](../hl-hyperevm-withdraw-shape/FINDINGS.md) 测过；本票要把 `CoreEvmTransferDialog` 的到账判据从「轮询目的地余额」统一成「匹配 system tx」，另两种 Spot→EVM 形态没有样本。

## 样本

| | PURR Spot→EVM | HYPE Spot→EVM |
|---|---|---|
| 账本出账 | `send`，`user` = master，`destination` = `0x2000…0001`，`token "PURR"`，`amount "1.0"`，`nativeTokenFee "0.00002"`，`nonce 1793686853993`（= 签名 nonce），`time 1793686854753` | `send`，`destination` = `0x2222…2222`，`token "HYPE"`，`amount "0.01"`，`nativeTokenFee "0.0"`，`nonce 1793686854988`，`time 1793686856142` |
| system tx | block `68613244`（ts `1793686855`），hash `0x7bc205f4…97fe`，`from` = `0x2000…0001`，`to` = PURR 合约 `0xa905…fd57`，`value 0x0`，`input` = `transfer(0x7fea…d824, 1000000000000000000)`（`0xa9059cbb…`，18 位 = 5 + `evm_extra_wei_decimals 13`），`gas 0x30d40` | block `68613246`，hash `0x902f0461…1daf`，`from` = `0x2222…2222`，**`to` = 收款人 master**，**`value` = `0x2386f26fc10000`（0.01 × 10¹⁸）**，**`input "0x"`**，`gas 0x7530` |

| | PURR EVM→Spot | HYPE EVM→Spot |
|---|---|---|
| 用户 tx | `0xb67b31e0…0337`，receipt `status: success`，PURR `Transfer(master → 0x2000…0001, 0.5e18)` | `0xa814459d…4fb7`，receipt `status: success`，`0x2222…` 合约 emit `Received(master, 0.002e18)`（topic `0x88a5966d…5874`） |
| 账本入账 | `spotTransfer`，`user` = `0x2000…0001`，`destination` = master，`token "PURR"`，`amount "0.5"`，`fee "0.0"`，`time 1793686867403`（块 ts `1793686867`） | `spotTransfer`，`user` = `0x2222…2222`，`destination` = master，`token "HYPE"`，`amount "0.002"`，`time 1793686870423`（块 ts `1793686870`） |

## 结论

1. **普通 linked ERC-20 的 Spot→EVM 与 USDC 同形**：system tx `from` = 该 token 的 system address（`0x20` + index），`to` = linked contract，calldata = `transfer(recipient, amount)`，金额是 EVM 单位（`coreWeiDecimals + evm_extra_wei_decimals`）。与 HL 文档一致：「The tokens are credited by a system transaction that calls `transfer(recipient, amount)` on the linked contract as the system address」（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers>）。USDC 不同处只在 linked contract 是 CoreDepositWallet。
2. **HYPE native 的 Spot→EVM 是原生转账**：`from` = `0x2222…2222`，`to` = 收款人本身，`value` = 金额（18 位 wei），`input` 空。文档只写「received on the EVM side … as the native gas token」，没写 system tx 形态，以本样本为准。判据 = `from`、`to`、`value` 三项，不看 calldata。
3. **两种都约 1 s 内到账**：账本 `time` 到 system tx 所在块 ts 的差 < 1 s，与 USDC 一致（hl-hyperevm-withdraw-shape 结论 5）。
4. **system tx 的执行状态仍然观测不到**（复测 hl-hyperevm-withdraw-shape 结论 10，结论不变）：对两条 system tx，`eth_getTransactionReceipt` 与 `eth_getTransactionByHash` 都返回 `null`；`eth_getBlockReceipts` 不含它们（block 68613244 返回 0 条）；`eth_getLogs` 按 Transfer topic 扫 PURR 合约同窗口为空；`debug_traceTransaction` / `trace_transaction` 回 `-32601 Method not found`。HL 文档 JSON-RPC 页也没提 system tx 的 receipt（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/json-rpc>）。**⇒「匹配到 system tx 后读 receipt status」不可行**。
5. **可行的替代：用 `eth_call` 以 system address 为 `from` 模拟同一笔调用**（`latest` 状态）。实测 `eth_call({from: 0x2000…0001, to: PURR, data: transfer(master, 1e18)})` 回 `true`；同调用金额改成 `1e40` 回 `{"code":3,"message":"execution reverted: ERC20: transfer amount exceeds balance"}`，revert 原因原样带回。这是 HL Caveats「no guarantees about what the `transfer` call does」唯一能落地的判定：**提交前模拟**（会 revert 就不让签）+ **匹配到 system tx 后再模拟一次**（翻转则不宣称到账）。默认 RPC 不支持历史状态，模拟只能对 `latest`，所以它是对 revert 的预测而非事后证明，判定结论要按「未核实」而非「已失败」呈现。
6. **EVM→Spot 的用户 tx 有正常 receipt**（`status` 可读），revert 是确定性的失败判据；HyperCore 侧入账 = 账本 `spotTransfer`、`user` = 该 token 的 system address、`destination` = master、`token` = L1 名、金额 = 提交额、无费用。与 USDC 入金（hl-hyperevm-deposit-ledger-shape 结论 1–2）同构，**判据可以统一成「system address → master 的 `spotTransfer`」**，不必再轮询 Core 余额。
7. **账本出账 nonce = 签名 nonce**（PURR / HYPE 都是），Spot→EVM 的「是否已发出」可以和提现一样用账本核实；但到账判据只看 system tx。

## 未覆盖

- 没有 ERC-20 system tx 真 revert 的样本（testnet 上造不出会 revert 的 linked token）；结论 5 的模拟判据只验证了「会 revert 时 `eth_call` 带回原因」。
- mainnet、分离账户模式、WS 推送帧均未录。
