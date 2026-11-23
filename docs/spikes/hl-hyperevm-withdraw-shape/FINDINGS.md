# Spike：HyperCore → HyperEVM USDC 提现的出账与到账形态

**日期**：2026-10-02 · **网络**：testnet（HL testnet → HyperEVM 998）
**账户**：`0x7fea6971eb1663623690edbb779a05dd9440d824`（`DEV_WALLET_PK`，unified 模式）
**方法**：只读。大佬在 web 上先用 CCTP route 提现 1 USDC 到 Arbitrum Sepolia，再用 HyperEVM route 提现 1 USDC。之后用 `info {type:"userNonFundingLedgerUpdates"}` 拉同一时间窗，在 HyperEVM RPC 上用 `eth_getLogs` 和 `eth_getSystemTxsByBlockNumber` 找到账，按时间和金额对齐。
**为什么做**：ADR-0156 决策 7 把 HyperEVM route 排除在 Withdrawal Flow 之外，理由是「到账形态不同」（[hl-withdraw-shape FINDINGS](../hl-withdraw-shape/FINDINGS.md) 末尾注明没测）。本 spike 测出具体形态，作为 ADR-0159 的判据依据。

## 样本（1 笔 HyperEVM 提现 + 1 笔同窗口 CCTP 提现作对照）

| | CCTP 提现（截图 1，对照组） | HyperEVM 提现（截图 2） |
|---|---|---|
| 账本 `time` | `1790919964581`（13:46:04） | `1790920033530`（13:47:13） |
| 账本 `hash` | `0x134243ec…c23b1a`（= 回执里的「Hyperliquid transaction」） | `0x562c0e50…cc29d93` |
| 账本 `delta` | `send`，`user` = master，`destination` = `0x2000…0000`，`sourceDex` = `destinationDex` = `"spot"`，`token "USDC"`，`amount "1.0"`，`fee "0.0"`，`nativeTokenFee "0.00002"`，`nonce 1790919962173` | **字段与左列完全同形**：`send`，同样的 user / destination / dex / token / amount / fee，`nativeTokenFee "0.00002"`，`nonce 1790920031230` |
| 目标链入账 | Arbitrum：Circle forwarder mint（见 hl-withdraw-shape） | HyperEVM block `65804213`（ts `1790920034`）里的 **system tx** `0xbaaecd42…574e7b0`：`from` = `0x2000…0000`，`to` = CoreDepositWallet `0x0b80…c206`，`input` = `transfer(0x7fea…d824, 1000000)` |

## 结论

1. **账本出账与 CCTP 提现完全同形**，都是 master → `0x2000…0000` 的 USDC `send`（CCTP 的 `sendToEvmWithData` 附带的 data 在账本里看不到）。**唯一能区分两条路线的是 `nonce`**：两者的 `nonce` 都等于签名 nonce（HyperEVM：签名 nonce `1790920031230` 到账本 `time` `…33530` 相隔 2.3 s）。所以账本匹配必须用签名 nonce 精确关联，不能只看形态。
2. **到账 = HyperCore 发起的 system tx**，与 HL 文档一致：「The tokens are credited by a system transaction that calls `transfer(recipient, amount)` on the linked contract as the system address」（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers>）。USDC 的 linked contract 是 CoreDepositWallet（ADR-0158 / bd9fc41cf）。
3. **system tx 在标准 RPC 里是隐形的**：`eth_getLogs`（不限合约，只按 `Transfer` topic 加收款人 = master 过滤，block 65803000 起扫到当前块）**一条都没有**；`eth_getTransactionReceipt(system tx hash)` 返回 `null`。只有 `eth_getSystemTxsByBlockNumber` / `ByBlockHash` 能看到它（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/json-rpc>）。所以照搬 Arbitrum 的「按 Transfer log 找到账」行不通，读源必须按块扫 system tx。
4. **到账额 = 提交额**（`1000000` 即 6 位小数的 1.0 USDC），路线本身不扣 USDC。手续费是 HyperCore 侧的 **`nativeTokenFee 0.00002`（HYPE）**，记在账本出账条目上。
5. **几乎即时**：账本 `time` 13:47:13.530，system tx 所在块 ts 13:47:14，约 1 s。
6. **默认 RPC 不支持历史状态**（文档原文「Requests that require historical state are not supported」）：`eth_call balanceOf` 带历史块号会返回当前值，所以「按块二分余额变化」这条取证路不通，也不能拿来当判据。
7. **限流**：testnet RPC 频繁返回 `-32005 rate limited`，`eth_getLogs` 单次最多 1000 块。按块扫 system tx 必须有上界：从接受时刻所在块起扫一个小窗口，不能全链回扫。

## 追加：system tx 失败语义（2026-10-02，只读）

8. **CoreDepositWallet `transfer()` 有三处会 revert**（[源码](https://github.com/circlefin/hyperevm-circle-contracts/blob/master/src/CoreDepositWallet.sol) L424–431）：`whenNotPaused`（Circle 暂停了 CoreDepositWallet）、`require(msg.sender == tokenSystemAddress)`（只有 HyperCore 能调，正常路径恒满足）、`require(token.transfer(to, amount))`（原生 USDC 自己 revert，即 USDC 合约 paused 或收款人被 Circle 拉黑）。成功时 emit `Withdraw(to, amount)`，但这个 log 和 system tx 的其他 log 一样，在 `eth_getLogs` 里看不到。
9. **HL 文档没写 revert 后 HyperCore 会退款**。唯一相关的原文是 Caveats：「There are no guarantees about what the `transfer` call does on the EVM, so make sure to verify the source code and total balance of the linked EVM contract」（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers>）。按 CLAUDE.md「文档没写明 ⇒ 默认不成立」，应当视为 **revert 时 Core 已扣款、EVM 未到账、不退款**。
10. **system tx 的执行状态从标准 RPC 观测不到**：`eth_getTransactionReceipt` 返回 `null`；`eth_getBlockReceipts(65804213)` 只含普通 tx 的 receipt，不含两条 system tx。唯一的完整来源是 S3 raw block data（`s3://hl-testnet-evm-blocks/`，requester pays，MessagePack + LZ4，<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/raw-hyperevm-block-data>），浏览器和 Workers 都不适合直接用。所以「到账后判失败」这条路走不通，不能把状态机建在一个观测不到的信号上。
11. **三个 revert 条件都能提前用 `eth_call`（`latest`）读到**：testnet 实测 `CoreDepositWallet.paused()` = false、`USDC.paused()` = false、`USDC.isBlacklisted(master)` = false，`CoreDepositWallet.token()` = `0x2B33…D8Ab`（与 NetworkConfig 一致）。失败风险只能在提交前挡掉，提交后再复查一次能缩小竞态窗口。
12. 旁证：同一块里排在前面的另一条 system tx（`from 0xf9b1…e535`，`to` = 原生 USDC，`transfer(CoreDepositWallet, 1000000)`）先给 CoreDepositWallet 补了同额 USDC，然后才是 `0x2000…` → CoreDepositWallet `transfer(master, …)`。这说明 Core→EVM 的 USDC 是「先注入 CoreDepositWallet，再转给用户」，判据只认后一条。

## 追加：mainnet 浏览器与 system tx 形态（2026-10-03，只读，SIGLA-949）

方法：mainnet RPC `https://rpc.hyperliquid.xyz/evm` 对链头附近的块调 `eth_getSystemTxsByBlockNumber`，挑 `from = 0x2000…0000`、`to` = mainnet CoreDepositWallet `0x6B9E…0A24` 的 system tx，再用浏览器 UA 抓 `https://hyperevmscan.io/tx/<hash>` 与 `/txs?block=<n>`。

13. **hyperevmscan 打不开 RPC 给出的 system tx hash**：block `47537419` 的 HyperEVM 提现 system tx（`0x80484bfe24f0414288d13322ecca9f6d9c30d162bdcadb27183188c4c48e837b`，`transfer(0x5a69…1039, …)`，出块约 1 小时后再查）页面是「Transaction Hash not found on HyperEVM」，与一个随便编的 hash（`0x1111…1111`）同一个页面。同一块的 `/txs?block=47537419` 却列出 3 笔交易，`eth_getBlockByNumber` 的 `transactions` 为空数组——三笔正是该块的三条 system tx，但浏览器用的是**另一套 hash**（例如 `0x2000…` → CoreDepositWallet 那条在浏览器上是 `0x10dc772f…c6b7`，RPC 给的是 `0x80484bfe…7b`）。浏览器 hash 的推导方式未查到文档，不去猜。**结论：按 ADR-0159 决策 10，HyperEVM 交易链接 mainnet / testnet 都给 `null`，回执不列这一行**（HL 交易链接照常）。
14. **CCTP 提现在 HyperEVM 上也有一条 `0x2000…` → CoreDepositWallet 的 system tx**，但调的不是 `transfer`：mainnet 同期样本（如 block `0x2d56b12` 的 `0xf6457cc0…c9f3`）selector 是 `0x6ddde35e`，HyperEVM 提现那条是 `transfer`（`0xa9059cbb`）。所以到账匹配除了 `from` / `to`，**必须校验 calldata 是 `transfer(recipient, amount)`**，否则同地址同额的 CCTP 提现会被误认成 HyperEVM 到账。读源按此实现（`decodeHyperEvmWithdrawalSystemTx`）。
15. HyperEVM RPC 支持 JSON-RPC batch（testnet 实测 20 个 `eth_getSystemTxsByBlockNumber` 一次请求全部返回）；`eth_getSystemTxsByBlockNumber` 不带区块时间，匹配到候选后再按块读 `eth_getBlockByNumber(…, false).timestamp`（秒）。读源每轮把一批块合成一次 batch。
16. batch **上限 20 条**（两网实测 2026-10-03：21 条回 `{"id":null,"error":{"code":-32010,"message":"The batch request was too large","data":"Exceeded max limit of 20"}}`）。整批被拒（含限流 `-32005`）时回的是**单个对象且 `id:null`**，不是数组——按 id 对回会误判成「缺响应」。官方限额 100 req/min/IP（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits），读源按 batch 每条计一次自限预算。

## 追加：普通 linked ERC-20 与 HYPE native 的 Spot→EVM（2026-11-03，testnet 实签，SIGLA-952）

样本、probe 与完整结论见 [hl-core-evm-transfer-system-tx/FINDINGS.md](../hl-core-evm-transfer-system-tx/FINDINGS.md)。要点：

17. **普通 linked ERC-20 与 USDC 同形**：`from` = `0x20` + token index，`to` = linked contract，calldata = `transfer(recipient, amount)`（PURR 样本 `0x7bc205f4…97fe`）。
18. **HYPE native 是原生转账**：`from` = `0x2222…2222`，`to` = 收款人，`value` = 金额（18 位），`input "0x"`（样本 `0x902f0461…1daf`）。
19. **system tx 执行状态依旧不可观测**（复测结论 10）：receipt / byHash 为 `null`、`eth_getBlockReceipts` 不含、`debug_traceTransaction` / `trace_transaction` 为 `-32601`。可落地的 revert 判定只有以 system address 为 `from` 的 `eth_call` 模拟（`latest`），revert 原因原样带回。

## 未覆盖（实现票的 AC 要补上）

- ~~mainnet 上 hyperevmscan 能否打开 system tx hash~~：已补（结论 13，打不开）。
- WS 推送帧录制（与 HTTP 回填对比）、分离账户模式各 1 笔。
