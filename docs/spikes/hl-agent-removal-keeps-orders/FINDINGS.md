# 撤销设备 agent 后挂单与仓位是否保留（SIGLA-1710）

## 问题

SIGLA-1710 要求「移除设备保留既有仓位、挂单及止盈止损」。Sigla 移除电脑 = 撤销它的设备 agent（同名 `approveAgent` 指向零地址、短效 `valid_until`，见 [hl-agent-zero-address-removal](../hl-agent-zero-address-removal/FINDINGS.md)）。要确认这把 agent 签过的挂单在它被注销后会不会被一起撤掉。

## 官方口径

[nonces-and-api-wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets)：

- 「A master account can approve API wallets to sign on behalf of the master account or any of the sub-accounts.」
- 「Note that API wallets are only used to sign.」
- 同名 ApproveAgent 会注销旧 named agent（「This also happens to an existing named API Wallet when an ApproveAgent action is sent with a matching name」），注销后它的 nonce 状态可能被剪枝。

文档**没写**注销后它签过的挂单 / 触发单怎么处理，故实测。

## 实测（testnet，2026-11-04）

脚本 [`probe.mts`](./probe.mts)：dev 账户批一把临时 agent `spk1710-x` → 用它在 ETH 永续挂一张远低于市价的限价买单（GTC）与一张远高于市价的止损触发单（Stop Market，不开仓）→ 按 Sigla 的写法撤销 → 轮询 `userRole` → 查 master 的 `frontendOpenOrders` 与仓位 → master 撤单清理。跑了两次，结论一致。

| 第二次运行（13:58Z） | 结果 |
|---|---|
| agent 挂单 | `resting` × 2（oid 64501371429 限价、64501371430 止损触发） |
| 撤销后 `userRole(agent)` | 约 9 秒内由 `agent` 变 `missing` |
| 撤销后 master 挂单 | 两张都在，字段不变 |
| 撤销前后仓位（币种:数量） | `ETH:0.01` → `ETH:0.01` |
| 清理 | master 撤两张单 `success`，之后挂单为空 |

第一次运行（13:57Z，oid 64501336667 / 64501336668）挂单同样保留；当时仓位比较带了随标记价变的字段（未实现盈亏等），判成「有变化」是比较口径的问题，第二次改成只比币种与数量。

## 结论

- 注销 agent 只让它不能再签名：它签过的挂单与触发单属于 master 账户，注销后原样保留，仓位不受影响。移除电脑因此不会动用户的仓位、挂单与止盈止损；需要撤单的由用户自己处理。
- Bot 用的是另一把 `sigla-bot` agent（SIGLA-1828），移除电脑不涉及它，云端 Routine 按原开关继续。

## 未覆盖

- 只测了不挂在仓位上的止损触发单；挂在仓位上的止盈止损（`positionTpsl`）是同一种触发单，未单独实测。
- 只测了 testnet。
