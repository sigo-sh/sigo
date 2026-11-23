# Spike：加密预付 `usdSend` 的金额精度与收款方账本形态

**票**：SIGLA-1932（ADR-0236 修订 2026-11-03「待 spike」两项）· **日期**：2026-11-17 · **网络**：testnet
**方法**：`scripts/spike-usdsend.mjs`。`DEV_WALLET_PK`（只按变量名读、不打印）给一次性付款地址 A `sendAsset` 12 USDC（spot），
A 划 9 USDC 到 perp，再向一次性收款地址 B 依次发 `usdSend` 与 `sendAsset`，最后读 B 的 `userNonFundingLedgerUpdates`。
原始返回在 `raw/testnet-run.json`（只有地址、hash、金额，无密钥）。
**判官**：HL 官方文档 > 本次实测 > SDK 类型（`@nktkas/hyperliquid` 0.33.1）。

## 文档写了什么

- `usdSend`（「Core USDC transfer」）：user-signed，字段 `hyperliquidChain` / `signatureChainId` / `destination` / `amount`（字符串，例 `"1"`）/ `time`（= 外层 nonce）。**没写金额精度、没写手续费**。
  <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>
- `userNonFundingLedgerUpdates`：「Non-funding ledger updates include deposits, transfers, and withdrawals.」**没列 delta 变体**。
  <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals>
- 时间范围响应分页：每页上限 500，用末条 `time` 作下一页 `startTime`（「Pagination」）。
  <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint>

## 实测结论

| 问题 | 结论 | 证据（raw/testnet-run.json） |
|---|---|---|
| `usdSend` 小数位上限 | **6 位**。7 位、8 位不报错，**静默截断**：送 `1.0000001` / `1.00000001` 都回 `ok`，账本记 `"usdc": "1.0"` | steps 5–6 与 ledgerB[1]、[2] |
| `CRYPTO_AMOUNT_DECIMALS` | 保持 6；标价 > 6 位小数时 `cryptoExpectedAmount` 直接拒（照抄必少付） | 同上 |
| `usdSend` 在收款方账本的变体 | `internalTransfer`：`{ usdc, user（付款人）, destination（收款人）, fee }`，行上有 `time`（ms）与 `hash`（0x+64 hex），与 SDK 类型一致 | ledgerB[0..2] |
| `sendAsset` 在收款方账本的变体 | `send`：`{ user, destination, sourceDex, destinationDex, token: "USDC", amount, usdcValue, fee, nativeTokenFee, nonce, feeToken }`；perp→perp `destinationDex: ""`，spot→spot `"spot"` | ledgerB[3]、[4] |
| 新地址收第一笔要付费吗 | **要，1 USDC，从转账额里扣**：首笔 `usdSend 1` 被拒 `Usd transfer is smaller than fee.`；首笔成功的 `1.000001` 行 `fee: "1.0"`，B 最终 perp 可提 `3.000002` = 4.000002 − 1。之后 `fee: "0.0"` | step 3、ledgerB[0]、stateB |
| 账本金额是到账额吗 | **不是，是转出额**；到账额 = `usdc − fee`（`send` 同理 `amount − fee`）| 同上 |
| 同一笔转账的 `hash` | 每行唯一，可作 `provider_events.event_id` / `crypto_orders.paid_tx_hash` | ledgerB |

## 对实现的影响（已落 SIGLA-1932）

1. 收款账本解码（`contexts/billing/src/infrastructure/hl/hlPaymentLedger.ts`）同时认 `internalTransfer` 与 `send`（`token === "USDC"`，`destinationDex` 为 `""` 或 `"spot"`）：HL 官方 App / 外部钱包都可能走 `sendAsset`，只认 `internalTransfer` 会把真钱当无匹配。
2. 实收一律 `金额 − fee`。收款地址上线前须先收过一笔（激活），否则第一位付款用户会被扣 1 USDC、落成少付。
3. `usdSend` 必须 master 签（ADR-0236 修订 23，`.scratch/sigla-bot/FINDINGS-S1-authorized-agent-boundary.md`），本 spike 未重测。

## testnet 预付闭环（2026-11-17）

`scripts/closed-loop.mjs`：本地 `wrangler dev`（本检出代码、独立 `--persist-to`，`BILLING_CRYPTO_PAY_TO` = 一次性收款地址 R，账本读真 HL testnet）+
一次性付款人 P（`DEV_WALLET_PK` 入金 40 USDC）。R 先由 DEV 钱包 `sendAsset 2` 激活（账本 `send`、`fee 1.0`、`feeToken USDC`）。

1. P 以 SIWE 登录本地 server（200），`POST /me/billing/crypto-orders`（价格 `qa-crypto-pro-month` = pro / 1 月 / 3.5 USDC / sandbox）→ **201**，应付 `3.5`、收款 R、30 分钟过期；同一 `operationId` 重放 → **200 同一 orderId**。
2. P `usdSend 3.5` → R（`ok`；账本 `internalTransfer`，hash `0xa3a3…ff8e`，`fee 0.0`）。
3. 触发 `*/5` cron：`{"credited":1,"unknown_payer":1}`——P 的转账入账；DEV 的激活转账付款人不是用户，记 `unknown_payer / ignored`。
4. BILLING_DB：`crypto_orders` → `credited`（实收 3.5、tx hash、paid_at）；`plan_subscriptions` 新建 pro，时段 = paid_at 起 1 个月；`transactions` 一笔 purchase 3.5 USDC；`entitlements` = **pro**、`version 1`；`provider_sync_cursors` 推到末条 time。
5. 再触发 cron：`{"replayed":1}`，`transactions` 仍 1 行（不重复入账）。

原始输出：`raw/closed-loop-order.json`（下单 / 重放 / usdSend 回执）、`raw/closed-loop-billing-db.txt`（入账后各表）。
**未覆盖**：远端 staging（`sigla-billing-testnet` 应用 0007 + 部署 + 收款地址配置）——本会话对远端 D1 的 wrangler 调用被权限拦截，见票评论。
