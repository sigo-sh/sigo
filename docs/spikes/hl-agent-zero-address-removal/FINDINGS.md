# FINDINGS：named agent 撤销写法——零地址 vs 无人持有地址（SIGLA-1394）

testnet 实测，2026-11-03 06:21–06:27Z，master `0x7FEA6971Eb1663623690Edbb779a05DD9440d824`（DEV 钱包），脚本 [`probe.mts`](./probe.mts)。
只碰 `spk1394-*` 名字，既有 agent 只读。

## 官方口径

- [exchange-endpoint「Approve an API wallet」](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet)：只写 `valid_until` 后缀与 180 天上限，**没写** remove 语义。
- [nonces-and-api-wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets)：同名 ApproveAgent 会顶替（prune）旧 agent。
- 官方前端 Remove（SIGLA-1394 票面 wire）：`approveAgent` + `agentAddress = 0x0…0` + 同名、**不带**后缀。

## 结果

| 组 | 写法 | HL 回包 | 回读（≤ 1.5 s 内第一次 `extraAgents`） |
|---|---|---|---|
| A | 零地址 + `spk1394-a valid_until <now+1h>` | `{"status":"ok","response":{"type":"default"}}` | 名字消失，**总数回到基线 4**，列表里没有零地址行 |
| B | 零地址 + `spk1394-b`（无后缀，官方写法） | 同上 | 同上：名字消失、总数回到 4 |
| C | 随机地址 + `spk1394-c valid_until <now+2min>`（`computerLogout.ts` 现行写法） | 同上 | 旧地址消失，但 **`spk1394-c` 换成新地址仍在列表里，总数 5**——名额照占，直到到期再等剪枝（SIGLA-1700：约半小时） |

A 组两次运行结果一致（06:21Z、06:25Z）。C 组的新 agent 无人持有、2 分钟后到期，留待 HL 剪枝，未另行清理。

## 结论

1. **同名 approveAgent 指向零地址 = 当场移除该名字，并立即释放名额。** 带不带 `valid_until` 后缀都行。
2. **指向无人持有的随机地址不是移除，是顶替**：名额被新 agent 占到它到期 + 剪枝（实测剪枝滞后约 36 min，SIGLA-1700）。
3. 零地址无人能签，这一步不授予任何交易权限。故 API Wallets 撤销（SIGLA-1394）统一用「零地址 + 同名 + 短效后缀」：
   - 带后缀：守住金库「approveAgent 一律带 `valid_until`」的纪律（无后缀 HL 默认给 90 天，SIGLA-1700）；
   - 零地址：金库可以不设名字白名单（任何名字都能撤），因为签出去的东西不给任何人交易权。

## 未覆盖

- mainnet 未测（撤销行为预期一致；mainnet 首次使用时回读 `extraAgents` 确认）。
- 已过期未剪枝的 agent 用零地址撤销是否同样当场释放名额：未单独构造（预期一致，API Wallets 允许撤它们）。

## 落地

- API Wallets 撤销（mobile 金库直签 / Web `revokeAgent` 手机待签）与电脑登出（`computerLogout.ts`、Web `revokeTypedData`）统一改用零地址写法；
  电脑登出的撤销中继按 `userRole(旧地址) = missing` 判完成，换零地址后同样成立。
- 金库策略：零地址 + 短效后缀放行任意名字（`sigla-bot` 除外，仍走 attestation），原生确认面据 `PreviewNote::AgentRemoval` 显示「移除」而不是「授权外部设备」。
