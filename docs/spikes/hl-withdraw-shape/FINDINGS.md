# Spike：CCTP / Legacy 提现在 HL 账本与 Arbitrum 上的形态

**票**：SIGLA-935（父票 SIGLA-934，决策 ADR-0156「前置条件」；对称 SIGLA-927 / `docs/spikes/hl-deposit-ledger-shape/`）
**日期**：2026-09-30 · **网络**：testnet（HyperCore testnet → Arbitrum Sepolia 421614）
**账户**：web testnet 账户 `0x7fea6971eb1663623690edbb779a05dd9440d824`（`DEV_WALLET_PK`），unified 账户模式
**当时的路由**：`/info usdcRouting` = `{"depositRoute":"cctp","withdrawalRoute":"cctp"}`（testnet 产品默认提现路线是 CCTP；mainnet 当前是 `"bridge"` 即 Legacy，见 `contexts/funds/src/domain/usdcRouting.ts`）
**方法**：`probe.mts` 直接调生产 `executeWithdraw`（`contexts/funds/src/infrastructure/withdraw/WithdrawExecutor.ts`）+ `createFundsExchange`，签名方是 viem 私钥 shim。先开 WS 订阅 `userNonFundingLedgerUpdates`，每笔提交后扫 Arbitrum Sepolia 上两种 USDC 对 master 的 `Transfer`，命中即存 tx / receipt / block。第 2 轮另加每 3 s 一次的 HTTP 轮询（账本 + spot 余额），因为第 1 轮 WS 中途静默断了（见第 5 节）。
**样本**：共 4 笔，每条路线 2 笔。

| 轮次 | 路线 | 提交额 | 原始数据 |
|---|---|---|---|
| run1 | CCTP | 7 | `raw-2026-09-30-run1.json` · `circle-message-cctp-withdraw-2026-09-30-run1.json` |
| run1 | Legacy | 6 | `raw-2026-09-30-run1.json`（HTTP 回填在 probe 内 `fetch failed`，事后手动补查同一 `startTime`，已写回 `httpBackfill`） |
| run2 | Legacy | 4 | `raw-2026-09-30-run2.json`（含 HTTP 轮询 `withdrawals[].polls`） |
| run2 | CCTP | 5 | `raw-2026-09-30-run2.json` · `circle-message-cctp-withdraw-2026-09-30-run2.json` |

官方文档：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#initiate-a-withdrawal-request>（`withdraw3`：「$1 fee」「approximately 5 minutes to finalize」，action 的 `time` 必须等于外层 `nonce`；`sendToEvmWithData` 的 `nonce` 同样必须等于外层 `nonce`）。文档没有写提现在账本里长什么样，也没有写 Arbitrum 上怎么入账，下文全部是实测。

## 结论速览

| | CCTP（`sendToEvmWithData`） | Legacy（`withdraw3`） |
|---|---|---|
| 账本 delta | `send` → `destination: 0x2000…0000` | `withdraw` |
| 账本何时出现 | **HyperCore 接受后约 1–2 s** | **Arbitrum 上 finalize 之后才出现**（提交后约 226–234 s），接受时没有任何条目 |
| 账本金额 | `amount` = **提交额**（扣费前），`fee: "0.0"` | `usdc` = **实到额**（提交额 − 1），`fee: "1.0"` |
| 账本 `hash` | HyperCore tx hash | **= Arbitrum finalize tx hash** |
| 账本 `nonce` | = 签名 action 的 nonce（ms） | = 签名 action 的 nonce（ms）**× 1000** |
| Arbitrum 入账 | Circle USDC **mint**（`from = 0x0`），tx 是中继者调 MessageTransmitterV2 `receiveMessage` | USDC2（mainnet 为 Circle USDC）由 bridge 合约 `transfer`，tx 是验证者调 `batchedFinalizeWithdrawals` |
| 链上精确关联键 | `MessageReceived.messageBody` 的 hookData 末 8 字节 = 签名 nonce | bridge `FinalizedWithdrawal.nonce` = 签名 nonce × 1000 |
| 到账额 | = 提交额 − `feeExecuted`（两笔都是 0.2，= `calculateCrossChainWithdrawalFee`） | = 提交额 − 1 |
| 提交 → Arbitrum 出块 | 10.1 s / 22.7 s | 215.8 s / 225.7 s |

⚠️ **与 ADR-0156 假设不符的地方**（详见第 6 节）：Legacy 路线在 HyperCore 接受时**账本没有任何条目**，条目直到 Arbitrum 上 finalize 后才出现。所以「用账本核实 HyperCore 是否已接受」对 Legacy 只能在大约 4–6 分钟后才有结论，而那时钱已经到账。mainnet 当前的产品提现路线正是 Legacy，这是主路径，不是边角情况。

## 1. CCTP 提现（`sendToEvmWithData`）

提交：unified 账户 → `sendToEvmWithData({ token: "USDC", sourceDex: "spot", destinationRecipient: master, destinationChainId: 3, gasLimit: 200000, data: "0x" })`，HL 回 `{"status":"ok","response":{"type":"default"}}`（响应里**没有** hash，也没有 nonce）。

### 1.1 HL 账本条目（WS 推送与 HTTP 回填 / 轮询逐字节一致）

```json
{"time":1790749557533,"hash":"0x3edb0fce9644dbd04054042a8d391201020027b43147faa2e2a3bb215548b5ba","delta":{"type":"send","user":"0x7fea6971eb1663623690edbb779a05dd9440d824","destination":"0x2000000000000000000000000000000000000000","sourceDex":"spot","destinationDex":"spot","token":"USDC","amount":"7.0","usdcValue":"7.0","fee":"0.0","nativeTokenFee":"0.00002","nonce":1790749555912,"feeToken":""}}
{"time":1790750523278,"hash":"0xa2580510e0a4d10ca3d1042a8d73ed0111001cf67ba7efde4620b0639fa8aaf7","delta":{"type":"send","user":"0x7fea6971eb1663623690edbb779a05dd9440d824","destination":"0x2000000000000000000000000000000000000000","sourceDex":"spot","destinationDex":"spot","token":"USDC","amount":"5.0","usdcValue":"5.0","fee":"0.0","nativeTokenFee":"0.00002","nonce":1790750522296,"feeToken":""}}
```

- `user` = master，`destination` = 系统地址 `0x2000000000000000000000000000000000000000`（USDC 的 Core↔EVM 系统地址），`token: "USDC"`，`sourceDex: "spot"` / `destinationDex: "spot"`。
- **`nonce` 就是客户端签名时用的 nonce**（`createFundsExchange` 的 `nonceManager` 产出，比 `submittedAt` 晚几毫秒）。账本里这是唯一能和「本次提交」精确对上的字段。
- `amount` 是**提交额**（扣桥费前），和充值方向相反（CCTP 充值的 `send` 是扣费后）。桥费（0.2）在账本里**不体现**，`fee` 恒为 `"0.0"`。
- `nativeTokenFee: "0.00002"` + `feeToken: ""`：HYPE spot 余额每笔 CCTP 提现正好少 0.00002（`2.667336 → 2.667316 → 2.667296`），是 HyperCore 侧另收的一笔 HYPE 费，不从 USDC 扣。快照里 2026-06-05 有一条同形态条目是 `fee: "0.00062", feeToken: "USDC", nativeTokenFee: "0.0"`，推测没有 HYPE 或早期规则下改从 USDC 收；**未验证**，不影响匹配（匹配不看 fee 字段）。
- `hash` 是 HyperCore 自己的 tx hash，不等于 Arbitrum tx hash，也不在 Circle message 里。它只能用作「HL 交易」回执的链接。
- 历史快照里同形态的 `send → 0x2000…0000` 共 11 条，说明这不是偶发形态。

### 1.2 HyperCore 何时扣款

run2 的轮询里，spot USDC 的 `total − hold`（unified 账户下 isolated 仓位的浮盈亏同时计入 `total` 和 `hold`，差值不受 PnL 影响）在 CCTP 提交后的第一次轮询里正好少了 5（`227.485956 → 222.485956`），与账本条目同时出现。**CCTP 的账本条目就是「HyperCore 已接受并扣款」的信号**。

### 1.3 Arbitrum 入账

两笔都是同一形态（`raw-*.json` 的 `arbitrumTransfers[].receiptLogs` 有完整 receipt）：

- tx `to` = **MessageTransmitterV2** `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275`，selector `0x57ecfd28` = `receiveMessage(bytes,bytes)`。
- tx `from` 是 Circle forwarding 中继者，**两笔不同**（`0x95c725aa…9ec7`、`0x4d520548…065e`），不能按调用方过滤。
- 同一 tx 里有两条 Circle USDC `Transfer`，都是 **mint（`from = 0x0`）**：一条给 master（到账额），一条给手续费接收者 `0xc17d06b6…63a2`（0.2）。过滤必须带 `to = master`。
- TokenMessengerV2 `0x8fe6b999…2daa` 发 `MintAndWithdraw(mintRecipient = master, amount = 6.8, mintToken = USDC, feeCollected = 0.2)`。
- MessageTransmitterV2 发 `MessageReceived(caller, sourceDomain = 19, nonce, sender, finalityThresholdExecuted = 2000, messageBody)`。`messageBody` 里的 hookData：

```
bytes24  "cctp-forward"（右补零）
uint32   version  = 0
uint32   length   = 28
address  recipient = master          ← 实为 HyperCore 发送方，不是收款人（见下方补记）
uint64   nonce     = 1790749555912   ← 等于 HL 账本条目的 nonce，也就是客户端签名的 nonce
```

> **补记（2026-10-03，SIGLA-960）**：本 spike 两轮的目的地都 = master，hookData 的地址字段与 mint `to` 恰好相等。目的地 ≠ master 实测（Arbitrum Sepolia tx `0x9577f168…190c`）：mint `to` = 目的地址，hookData 地址字段 = **HyperCore 发送方（master）**。收款人以 mint `to` 为准，hookData 地址只能用来核对发起方。

  run2 同样验证：hookData 末 8 字节 = `1790750522296` = 该笔账本 `nonce`。**这是 HL 账本条目与 Arbitrum 入账之间的精确关联键**，而且客户端签名前就知道它。

- Circle iris（`GET https://iris-api-sandbox.circle.com/v2/messages/19?nonce=<MessageReceived.nonce>`）：`sourceDomain 19`（HyperEVM）→ `destinationDomain 3`（Arbitrum），`messageSender` = CoreDepositWallet `0x0b80659a…c206`，`amount 7000000`、`maxFee 200000`、`feeExecuted 200000`，`forwardState CONFIRMED`，`forwardTxHash` = `destinationMintTxHash` = Arbitrum tx。

### 1.4 金额（BigNumber 口径）

| 笔 | 提交额 | `calculateCrossChainWithdrawalFee` | iris `maxFee` / `feeExecuted` | Arbitrum 到账（raw → human） | 提交额 − feeExecuted |
|---|---|---|---|---|---|
| run1 | 7 | 0.2 | 0.2 / 0.2 | `6800000` → 6.8 | 6.8 ✅ |
| run2 | 5 | 0.2 | 0.2 / 0.2 | `4800000` → 4.8 | 4.8 ✅ |

到账额**精确等于**「提交额 − `feeExecuted`」。按 CCTP v2 语义 `feeExecuted ≤ maxFee`，这次恰好相等；匹配时不能假定二者恒等，只能用区间。

## 2. Legacy 提现（`withdraw3`）

提交：`withdraw3({ destination: master, amount })`，HL 回 `{"status":"ok","response":{"type":"default"}}`。

### 2.1 HL 账本条目

```json
{"time":1790749815327,"hash":"0x59ac7c7e29fa3584bca15d3a44c8fce20b080cff6bcc9c1c5f64f2550b33c372","delta":{"type":"withdraw","usdc":"5.0","nonce":1790749589243000,"fee":"1.0"}}
{"time":1790750501726,"hash":"0x3c1c8e8b653970847a00e3ba0f1c9ca08340d1d5ba006b5182f3632ead439eea","delta":{"type":"withdraw","usdc":"3.0","nonce":1790750267316000,"fee":"1.0"}}
```

- `usdc` = **实到额**（6 − 1 = 5、4 − 1 = 3），`fee: "1.0"` 单列，与文档的 $1 一致。
- `nonce` = 签名 nonce（ms）**× 1000**（`1790749589243` → `1790749589243000`）。快照里 7 条历史 `withdraw` 都是 `…000` 结尾。
- `hash` **就是 Arbitrum 上 finalize 那笔 tx 的 hash**（两笔都核对过）。
- **出现时刻**：两笔账本 `time` 分别比 Arbitrum 出块晚 10.3 s / 8.7 s，比提交晚 226.1 s / 234.4 s。run2 的 HTTP 轮询（每 3 s）从提交后第 1 秒起一直到 Arbitrum 出块后都查不到任何对应条目。WS 同样只在 finalize 之后推送。

### 2.2 HyperCore 何时扣款

run2：提交前 `total − hold` = `231.485956`，提交后第一次轮询（HL 回包当刻）= `227.485956`，**提交当下就扣了 4**（与 run1 的「前后差 13 = 7 + 6」一致）。账本条目出现时余额不再变化。

**结论：Legacy 在 HyperCore 接受时就扣款，但账本在约 4 分钟后才写条目。账本没法及时回答「HyperCore 是否已接受」。**余额差可以作为旁证，但一般账户在同一时间窗里有 PnL / funding 在变（SIGLA-927 第 3 节复现过），不能当判据。

### 2.3 Arbitrum 入账

- tx `to` = bridge `0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89`，selector `0xc5bdf3ca` = `batchedFinalizeWithdrawals(bytes32[])`，`from` 是验证者（两笔不同：`0xc25c4a1e…ce56`、`0xe92d5afe…2c5c`）。一个 batch 可能装多个用户的提现。
- USDC2 `0x1baAbB04…34d5`（testnet 的 legacy 资产；mainnet 的 bridge 发 Circle USDC）`Transfer(from = bridge, to = master, value = 实到额)`。
- bridge 发 `FinalizedWithdrawal(address indexed user, address destination, uint64 usd, uint64 nonce, bytes32 message)`（topic0 `0xe5c7fe3a…1978`）：`user = master`、`usd = 5000000`、**`nonce = 1790749589243000`**（= 账本 nonce = 签名 nonce × 1000）。这是 Legacy 的链上精确关联键。

## 3. 端到端耗时

| 笔 | 客户端 `submittedAt` | HL 回包 | 账本 `time` | Arbitrum 出块 | 提交→账本 | 提交→Arbitrum |
|---|---|---|---|---|---|---|
| CCTP run1 | 1790749555907 | +1.6 s | 1790749557533 | 1790749566000 | **1.6 s** | **10.1 s** |
| CCTP run2 | 1790750522292 | +0.9 s | 1790750523278 | 1790750545000 | **1.0 s** | **22.7 s** |
| Legacy run1 | 1790749589242 | +1.5 s | 1790749815327 | 1790749805000 | 226.1 s | **215.8 s** |
| Legacy run2 | 1790750267314 | +1.0 s | 1790750501726 | 1790750493000 | 234.4 s | **225.7 s** |

补充样本：账本快照里 7 条历史 Legacy `withdraw` 的「账本 `time` − 签名 nonce」分别是 271.7 / 231.9 / 366.1 / 226.1 / 234.7 / 294.2 / 216.0 s（中位约 4 分钟，最长 6.1 分钟），与官方「approximately 5 minutes」一致。历史 CCTP `send` 的「账本 − nonce」在 7–57 s 之间，但包含用户在钱包里点签名的时间（nonce 在签名前生成），不能当桥耗时用。

## 4. 对匹配器的判据（给 SIGLA-934 的后续子票）

### 前提：执行器必须把签名 nonce 交出来

两条路线的精确关联键都是**客户端签名时的 action nonce**，但现在 `executeWithdraw` 的返回值（`WithdrawResult`）不带它，`createFundsExchange` 的 `nonceManager` 也是模块内部状态。实现票要让执行器在调用 wire 之前拿到本次 nonce（注入 `nonceManager` 并记录产出值），写进 Withdrawal Flow 的持久状态。**在签名之前就要落盘**：`unknown` 场景下正是靠它核实。

### A. 「HyperCore 已接受」的账本核实判据

| 路线 | 判据 | 结果未知（`confirming`）时的核实窗口 |
|---|---|---|
| CCTP | `delta.type === "send"`、`delta.user === master`、`delta.destination === "0x2000000000000000000000000000000000000000"`、`delta.token === "USDC"`、**`delta.nonce === signedNonce`** | 实测接受后 1–2 s 入账本。建议从 `submittedAt` 起 **60 s** 内每 3 s 用 HTTP `userNonFundingLedgerUpdates`（`startTime = submittedAt − 60 s`）查一次，同时听 WS。命中转 `processing`，60 s 窗口结束仍未命中则判「确认没发出」，允许重试 |
| Legacy | 账本**不会**在接受时出现条目。可用的判据只有 `delta.type === "withdraw"` 且 **`delta.nonce === signedNonce × 1000`**，但它在 finalize 后才出现，命中时钱已经在 Arbitrum 上 | 窗口至少覆盖 finalize 耗时：建议 **15 分钟**（历史最长 6.1 分钟，官方约 5 分钟，留 2 倍余量加 mainnet 拥堵）。窗口内命中，直接按 C 节核对 Arbitrum 后转 `arrived`（`processing` 只是瞬时经过）；窗口结束仍未命中才判「没发出」 |

- 账本 nonce 用数字比较：wire 上是 JSON number，两个值都小于 2^53（`1790750267316000 < 9007199254740992`），可以精确表示，不经 BigNumber 也不丢精度。
- 解码对未知 delta type 要容忍（SIGLA-927 第 5 节）。`send` 分入站（充值：`user` = CoreDepositWallet、`destination` = master）和出站（提现：`user` = master、`destination` = `0x2000…0000`）两种，按 `user` / `destination` 区分方向，不能只看 `type`。
- 回执里的「HL 交易」：CCTP 用账本 `hash`；Legacy 的账本 `hash` 与 Arbitrum tx 相同，回执只需展示一个。

### B. 「提现到账检测」：CCTP 的 Arbitrum 入账判据

- **过滤**：Circle USDC（`NetworkConfig.getCircleUsdcAddress()`）`Transfer(from = 0x0, to = master)`，同一 tx 的 receipt 里有 MessageTransmitterV2 的 `MessageReceived`，其 `sourceDomain === 19`、hookData 以 `"cctp-forward"` 开头、hookData 地址字段 `=== master`（发送方，非收款人；收款人看 mint `to`）、**末 8 字节 uint64 === signedNonce**。不按 tx `from`（中继者会换）过滤。
- **金额**：`value` 落在 `[提交额 − maxFee, 提交额]`（BigNumber，按 6 位小数 `shiftedBy(-6)`），`maxFee` 取提交时 `readCctpWithdrawFee` 读到的值。展示用链上实到额（`value`），不要用「提交额 − 预估费」。
- **时间容差**：只扫 `blockTimestamp ≥ submittedAt − 60 s` 的区块（吸收时钟偏差，SIGLA-927 第 4 节）。nonce 已经精确，时间只用来缩小扫描范围，不参与判定。
- **去重键**：CCTP message nonce（`MessageReceived` 的 `nonce` topic，bytes32），或者 `(txHash, logIndex)`。有 hookData nonce 精确匹配时，实际不会串单。
- 退路：不能读 receipt 的环境，可以用 iris `GET /v2/messages/19?nonce=…` 反查，但要先有 message nonce。从账本走不到 message nonce，所以链上 `MessageReceived` 仍是主路径。

### C. 「提现到账检测」：Legacy 的 Arbitrum 入账判据

- **捷径**：账本 `withdraw` 条目（`nonce === signedNonce × 1000`）的 `hash` 就是 Arbitrum tx。拿到后直接 `eth_getTransactionReceipt(hash)` 核对，不用扫日志。
- **过滤**（不依赖账本，或者核对 receipt 时）：bridge 合约（`NetworkConfig.getLegacyBridgeAddress()`）发出的 `FinalizedWithdrawal`，`user === master` 且 **`nonce === signedNonce × 1000`**；同一 tx 里 `route.balance.tokenAddress` 有 `Transfer(from = bridge, to = master)`。
- **金额**：`usd`（6 位小数）=== 提交额 − 1（BigNumber 精确相等，fee 按 `route.withdraw.feeUsdc`）。
- **时间容差**：扫描下限同 B 节。
- **去重键**：`FinalizedWithdrawal.nonce`（在每个 user 内唯一）。

### D. 「较慢」阈值与预计到账文案

| 路线 | 实测 | 建议 `slow` 阈值 | 建议预计到账文案 |
|---|---|---|---|
| CCTP | 提交 → Arbitrum 10–23 s | **5 分钟** | 「通常 1 分钟内到账」（"usually within a minute"） |
| Legacy | 提交 → Arbitrum 216–226 s；历史最长 366 s | **10 分钟** | 「通常约 5 分钟到账」（"usually about 5 minutes"，与官方文档一致） |

- 阈值取常规耗时的 2–10 倍，只在真的异常时才出「较慢」，避免 Legacy 的正常 4–6 分钟被误标。
- 两个都是 testnet 样本；mainnet CCTP 的 Circle attestation 与中继耗时可能不同。mainnet 上线前应当用首批真实流量校正（本 spike 没有 mainnet 样本，签名活路径按 ADR-0106 另验）。
- 阈值应当**按 route 取**，不是一个全局常量；时间线第二步的文案同理。

## 5. WS 推送 vs HTTP 回填

- run2 的两条增量推送与 HTTP 轮询拿到的条目逐字节相同（同一 decoder 可以复用，结论同 SIGLA-927）。
- **run1 的 WS 在 CCTP 条目推送后静默断开**：没有 close 事件，之后再也没有帧（`wsFrames` 只有 3 帧，最后一帧在 `1790749557561`），而 Legacy 条目出现在 4 分钟后，只有 HTTP 回填能拿到。同一时段 probe 的 HTTP 回填也遇到 `fetch failed`，看起来是本机网络抖动。匹配器不能只靠 WS：Withdrawal Flow 在 `confirming` / `processing` 期间要用 HTTP 兜底轮询（Legacy 要等好几分钟，这一点更重要）。

## 6. 与 ADR-0156 假设不符的地方与处理

1. **Legacy 账本不反映「HyperCore 已接受」**（决策 3、4 的前提）。按 ADR 自己的条款（决策 3「具体匹配规则由 FINDINGS 决定」，决策 7「Legacy 在其作为提现路线可用时同理」）**按 route 分支处理，不需要新 ADR**：
   - 提交成功（HL `ok`）→ 直接 `processing`，不要求账本确认（HL 的 `ok` 已经是确定信号）。
   - `unknown` → `confirming`，核实窗口按 route 取（CCTP 60 s / Legacy 15 min）。Legacy 在窗口内命中就意味着已经到账。UI 上 Legacy 的 `confirming` 会比 CCTP 长得多，文案要避免「正在确认是否提交」让用户等几分钟后误以为失败（交给实现票定稿）。
   - 回执里的「HL 交易 hash」：Legacy 在 finalize 前没有，finalize 后与 Arbitrum tx 相同。回执对 Legacy 只展示 Arbitrum tx。
2. **ADR 没有提到关联键**：实测两条路线都能用签名 nonce 精确关联，前提是执行器把 nonce 交出来并在提交前落盘（见「前提」一节）。这是对 ADR 的补充，不是冲突；实现票里 `WithdrawResult` / Withdrawal Flow 状态要加这个字段。
3. **CCTP 账本金额是扣费前**（与充值方向相反），桥费不在账本里。回执里的「手续费」和「到账额」只能从 Arbitrum 入账（或提交时读到的 `maxFee`）得到，不能从账本得到。
4. 已确认与 ADR 一致的地方：出站 CCTP 确实是发往 `0x2000…0000` 的 `send`；到账确实需要看 Arbitrum，账本出账不等于到账（CCTP 从出账到到账相差 8–22 s，Legacy 的账本条目反而晚于到账）。

## 未覆盖

- 只测了 unified 账户（`sourceDex: "spot"`）。分离账户下 CCTP 用 `sourceDex: ""`，账本 `sourceDex` 应当是 `""`；没有样本，匹配器不要按 `sourceDex` 过滤。
- 只测了 testnet。mainnet Legacy 发的是 Circle USDC 而不是 USDC2，合约地址不同，事件签名应当相同（同一套 Bridge2）；没有 mainnet 样本。
- 没有测「用同一 nonce 重发」能否作为 Legacy 的即时接受探针。它没有文档依据，还有重复提现的风险，不建议采用。
- `nativeTokenFee` / `feeToken: "USDC"` 的取费规则没有验证。
- HyperEVM（Core→EVM）路线不在 ADR-0156 范围内（决策 7），没有测。
