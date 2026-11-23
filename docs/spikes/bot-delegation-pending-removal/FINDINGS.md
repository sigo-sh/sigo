# FINDINGS：HL `User has pending agent removal` 的时长与 nonce（SIGLA-1829）

> 2026-10-31 · HL testnet · 脚本 [`spike.mjs`](./spike.mjs)（仓根 `DEV_WALLET_PK=… node docs/spikes/bot-delegation-pending-removal/spike.mjs`）。
> 官方文档没写这条拒绝的语义（[Nonces and API wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets) 只说 named agent 按名字顶替、旧地址被注销），故实测。

## 实测（一次性 master，资金钱包 Core `sendAsset` 入 2 USDC）

| 时刻 | 动作 | HL 回答 |
|---|---|---|
| +3.3 s | `approveAgent sigla-bot` → A | ok |
| +4.2 s | `approveAgent sigla-bot` → B（顶替 A） | ok |
| +5.1 s | 立即 `approveAgent sigla-bot` → C | `err: User has pending agent removal` |
| +5.3 s | **原样重发**同一份 C 签名 | `err: Invalid nonce: duplicate nonce 1793417522234` |
| +11.9 s | `userRole(A)` | `missing`（顶替后 7.7 s） |
| +13.2 s | C（新 nonce） | ok（顶替后 8.9 s） |

## 结论

1. **被拒也吃 nonce**：`pending agent removal` 拒掉的那份签名不能重发。「服务端扣着签名、拒了再原样重提」走不通。
2. 被顶替的旧地址异步注销 ≈ 8 s；**`userRole(旧地址)` 变 `missing` 的时刻 = 注销完成**，此后同账户再顶替即收下。
3. 故 DO 顶替前先核「本所有者上一次被顶下来的那个地址」已 `missing`：没完就把手机交回的签名扣着不发（nonce 未用），
   提交当场最多等 20 s，再不行交巡检退避；只有别处的顶替（DO 看不见的）才会让 HL 仍回 pending——那时 nonce 已没，
   请求挡到退避点再收手机重签同一份请求。实现见 `contexts/bot/src/application/delegation/DelegationService.ts`。
4. 回归：`DelegationService.testnet.test.ts`「续签换 key → 立即撤销 → 立即重新激活」在真 testnet 上撤销 / 重新激活
   各等约 8.5–8.9 s 后一次收下，全程零 pending 拒绝、零被吃 nonce。
