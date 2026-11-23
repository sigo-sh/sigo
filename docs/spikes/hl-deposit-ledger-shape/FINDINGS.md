# Spike：CCTP / Legacy 充值在 HL 账本（`userNonFundingLedgerUpdates`）里的入账形态

**票**：SIGLA-927（父票 SIGLA-926，决策 ADR-0155「前置条件」）
**日期**：2026-09-29 · **网络**：testnet（Arbitrum Sepolia 421614 → HL testnet）
**账户**：web testnet 账户 `0x7fea6971eb1663623690edbb779a05dd9440d824`（`DEV_WALLET_PK`），unified 账户模式
**方法**：`probe.mts` 直接调生产 `executeDeposit`（`contexts/funds/src/infrastructure/deposit/DepositExecutor.ts`），provider 是 viem 私钥 shim。先开 WS 订阅 `userNonFundingLedgerUpdates`，再依次跑 Legacy 5 USDC、CCTP 6 USDC，最后用 HTTP `info` 回填同一时间窗。
**原始数据**：`raw-2026-09-29.json`（全部 WS 帧、HTTP 回填、前后余额）· `circle-message-cctp-2026-09-29.json`（Circle iris 对 CCTP 那笔 burn 的 message）

官方文档：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions>（`WsDeposit = { type: "deposit"; usdc: number }`；文档的 `WsLedgerUpdate` 联合里**没有** `send` 类型）

## 结论速览

| | Legacy Bridge | CCTP |
|---|---|---|
| delta `type` | `deposit` ✅ 与文档一致 | **`send`** ❌ 不是 `deposit` |
| 金额字段 | `usdc: "5.0"` | `amount: "5.8"`（另有 `usdcValue: "5.8"`） |
| 金额口径 | = 提交额（legacy 无手续费） | = 提交额 − Circle `feeExecuted`（扣费**后**） |
| 账本 `hash` | **= Arbitrum tx hash** | HyperCore 自己的 tx hash，与 Arbitrum tx、Circle `forwardTxHash` 都不相等 |
| 账本 `time` − Arbitrum 出块时间 | 2.4 s | 19.5 s |
| WS 推送 vs HTTP 回填 | 逐字节一致 | 逐字节一致 |

⚠️ **与 ADR-0155「匹配 `delta.type === "deposit"` 条目」的假设不符**：CCTP 路线完全匹配不到。按 ADR 自己的兜底条款（「如果 CCTP 入账形态不同，在第 2 条的匹配器里按 route 分支处理」）处理，见文末「对匹配器的判据」。

## 1. Legacy Bridge 入账

提交：`transfer(0x08cfc1B6…6f89, 5_000000)`，legacy USDC2 `0x1baAbB04…34d5`。

- Arbitrum tx：`0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f`（block 313913990，出块时间 `1790676223000`）
- 账本条目（WS 推送与 HTTP 回填相同）：

```json
{"time":1790676225382,"hash":"0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f","delta":{"type":"deposit","usdc":"5.0"}}
```

- **`hash` 就是 Arbitrum tx hash**。又用一条历史 `deposit` 条目核对了一次：`0x74820ba9…e9d6`（2026-08-19）在 Arbitrum Sepolia 上 `eth_getTransactionReceipt` 查得到，`from` 是本账户、`to` 是 legacy USDC 合约。所以 Legacy 可以直接按 hash 精确匹配，金额和时间都不用比。
- `usdc` 在 wire 上是**字符串**（`"5.0"`），文档写的是 `number`。解码时按字符串进 BigNumber，不经 `Number`。
- 金额与提交额相等（legacy 路线无手续费）。

## 2. CCTP 入账

提交：`batchDepositForBurnWithAuth`，amount 6 USDC，`maxFee` = Circle fee API 的 `minimumFee + forwardFee.high` = 0 + 0.2 = 0.2 USDC，hookData `cctp-forward` → 本账户、`destinationDex` 0。

- Arbitrum tx：`0x785a8ad18ef09c1400c5cc9df21119922eb5ab165a61e97f14b6a3d88fded0ff`（block 313914009，出块时间 `1790676228000`）
- Circle iris message：`amount 6000000`、`maxFee 200000`、`feeExecuted 200000`，`forwardState COMPLETE`，`forwardTxHash` = `0x6a6696017650d373e904c79bceed72c471adc7ca8afba2b692946c373ae52660`（HyperEVM 上的 forward tx）
- 账本条目（WS 推送与 HTTP 回填相同）：

```json
{"time":1790676247499,"hash":"0x6d87531e9e9aef076f01042a7be3950000c26b04399e0dd9114ffe715d9ec8f2","delta":{"type":"send","user":"0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206","destination":"0x7fea6971eb1663623690edbb779a05dd9440d824","sourceDex":"spot","destinationDex":"","token":"USDC","amount":"5.8","usdcValue":"5.8","fee":"0.0","nativeTokenFee":"0.0","nonce":545273,"feeToken":""}}
```

- 形态是一次 HyperCore `send`：`user` 是 **CoreDepositWallet**（testnet `0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206`，即 `NetworkConfig` 里的 `CORE_DEPOSIT_WALLET_ADDRESS`，wire 为小写），`destination` 是本账户，`token: "USDC"`，`sourceDex: "spot"` → `destinationDex: ""`（perp dex，对应 hookData 的 `destinationDex` 0）。
- 历史快照里有同形态的一条（2026-06-27，`amount "49.8"`，对应当时一笔 50 USDC 的 CCTP 充值），说明这不是偶发形态。
- `hash` 是 HyperCore 自己的 tx hash，与 Arbitrum tx hash、Circle `forwardTxHash` 都不相等。客户端只拿得到 Arbitrum tx hash，**没有可用的 hash 关联**，只能按「来源地址 + 金额 + 时间」匹配。

## 3. 金额口径（扣费前还是扣费后）

| 路线 | 提交额 | 手续费 | 账本金额 | 结论 |
|---|---|---|---|---|
| Legacy | 5 | 0 | `usdc "5.0"` | 等于提交额 |
| CCTP | 6 | `feeExecuted` 0.2（= `maxFee`；protocol fee 0 + forward fee 0.2） | `amount "5.8"` | **扣费后**，= 提交额 − `feeExecuted` |

对账：账户 spot USDC `total` 从 `286.395894` 变为 `297.160404`，增加 `10.76451`。两笔入账合计 5 + 5.8 = 10.8，差额 −0.03549 与同期 perp `accountValue` 的变化（`54.909939` → `54.874449`，浮亏）完全吻合。这也正好在实测中复现了 ADR-0155 否决 equity 判据的理由：同一时间窗里，未实现 PnL 在和入账金额混在一起变动。

CCTP 的 `feeExecuted` 按 CCTP v2 语义是 `≤ maxFee`。本次二者相等（sandbox fee 是固定值 `low = med = high = 200000`），但不能假定恒等。

## 4. 时间间隔（各 1 笔样本）

| 路线 | 客户端 `submittedAt` | Arbitrum 出块 | 账本 `time` | 账本 − 出块 | 账本 − 提交 |
|---|---|---|---|---|---|
| Legacy | 1790676221168 | 1790676223000 | 1790676225382 | **2.4 s** | 4.2 s |
| CCTP | 1790676226446 | 1790676228000 | 1790676247499 | **19.5 s** | 21.1 s |

- 两笔都远低于 ADR-0155 的 `slow` 阈值（3 分钟）。testnet 只是单样本，mainnet 的 CCTP fast transfer 还取决于 Circle attestation 与 forward 耗时。
- WS 帧本地接收时间比账本 `time` **早** 56–76 ms，说明本机时钟比 HL 慢约 0.1 s。客户端时钟与 HL 时钟存在偏差，用 `time ≥ submittedAt` 做硬门槛时要留容差。

## 5. WS 推送 vs HTTP 回填

- 两条增量推送（非 snapshot 帧）与 `info {type:"userNonFundingLedgerUpdates", user, startTime}` 的返回**逐字节相同**（`JSON.stringify` 全等，字段顺序也一致）。刷新后可以用 HTTP 按 `startTime = submittedAt − 容差` 补查，结果与 WS 同构，可以共用同一个 decoder。
- 订阅首帧是 `isSnapshot: true` 的历史快照（本次 53 条，按 `time` 升序）。快照里有旧的 `deposit` / CCTP `send`，所以匹配器必须带时间下限，不能「看到 deposit 就算到账」。
- 快照中出现过的 delta type：`internalTransfer` `borrowLend` `send` `withdraw` `deposit` `vaultDeposit` `vaultWithdraw` `spotTransfer` `cStakingTransfer`。其中 `send`、`borrowLend`、`cStakingTransfer` 官方文档的联合类型里都没有，decoder 对未知 type 要容忍（跳过），不能抛错。

## 对匹配器的判据（给 SIGLA-928）

按 route 分支，不回退 equity（ADR-0155 前置条件条款）：

1. **Legacy**：`delta.type === "deposit"` 且 `hash`（小写）等于提交的 Arbitrum `txHash`（小写）。精确匹配，不需要金额和时间，快照里的历史条目也不会误中。
2. **CCTP**：`delta.type === "send"`，`user` 等于当前网络的 CoreDepositWallet，`destination` 等于本账户，`token === "USDC"`，`time ≥ submittedAt − 容差`（建议 60 s，吸收时钟偏差），`amount` 落在 `[提交额 − maxFee, 提交额]`（BigNumber 比较，`feeExecuted ≤ maxFee`）。已匹配过的账本 `hash` 要去重，不能被第二条 Flow 复用。
3. 金额字段都是字符串，直接进 BigNumber。CCTP 的到账金额应展示账本 `amount`（实际到账），而不是提交额。
4. 「已到账」汇总里的入账凭证：Legacy 的账本 hash 与 Arbitrum tx hash 相同；CCTP 的账本 hash 只用于内部去重，向用户展示的仍是 Arbitrum tx（父票 Further Notes 已有此约定）。

## 未覆盖

- 只测了 testnet。mainnet CCTP 的 `send` 形态应当一致（同一套 CoreDepositWallet 机制），但本 spike 没有 mainnet 样本；mainnet 签名活路径按 ADR-0106 另验。
- 只测了 `destinationDex` 0（perp）。hookData 改成 spot dex 后的形态没有测，当前 `DepositExecutor` 固定写 0。
- 非 unified 账户模式下的入账形态没有测。账本条目本身与账户模式无关（`destinationDex` 由 hookData 决定），但没有样本。
- embedded B1 自动桥和 USDT 兑换路线的 deposit 腿都走「当前默认 USDC deposit route」（`useEmbeddedAutoDeposit` / `UsdtSwapDepositRunner`），默认 route 可能是 CCTP，也可能是 Legacy。两者复用同一个 `executeDeposit`，入账形态按实际 route 取第 1 节或第 2 节，匹配器按 `routeId` 分支即可覆盖。
