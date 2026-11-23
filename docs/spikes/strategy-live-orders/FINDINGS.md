# HL 实盘订单 testnet 实测（SIGLA-2040）

日期：2026-11-06，UTC 12:21–13:01。**三组订单实验与逐仓开仓费 / 整点资金费观察完成：trailing 约 10% 保护、普通 oid 撤单、激活与 reduceOnly 全平成立；positionTpsl 用零大小 sentinel；IOC 零成交返回订单级 error，裁剪成交返回 filled。手续费和资金费都影响 BTC 逐仓保证金，统一现货 USDC 同时反映同一笔费用。** BTC 无残留，原 ETH 保留；盘口不足的部分成交按协调者批准保留未复现边界。

## 环境、授权与偏差

- endpoint：`https://api.hyperliquid-testnet.xyz`；SDK `@nktkas/hyperliquid@0.33.1`，与 shared-kernel 相同；Node / 仓库 tsx / viem / BigNumber。复跑命令见 [README](./README.md)。
- 原计划 API wallet、空账户；协调者提供凭据后明确变更：使用 testnet 开发主钱包签名，账户模式 `unifiedAccount`，仅测 BTC，保留既有 ETH `0.01`、cross 20x 多仓，最终只清理本实验 BTC。账户地址与签名均不写入报告。
- `userRole` 实测为 `{"role":"user"}`，signer 与指定 master 一致；未 approveAgent，未切账户模式，未碰 ETH。所有实际下单名义按 mark 落在 $10–$30，BTC 逐仓 5x。
- 直接用 SDK 发 action，没有跑 Bot 写管线；本次不带 builder fee，不覆盖 builder fee 扣费位置，也不把 unified 的结果直接当作 standard 模式实测。
- IOC 盘口深度不足的部分成交在预算内未复现；协调者同意用 reduceOnly 裁剪验证 caller 看到「成交量小于请求量」时的格式，必须保留这个偏差。

## 0. 只读链路与市场索引

做了什么：读 `meta`、`metaAndAssetCtxs`，按 coin 找 universe index；核验 signer/master、账户模式及 BTC 清洁基线。

回执摘录（[公共只读](./results/2026-11-06T12-21-02.981Z-read.jsonl)、[账户基线](./results/2026-11-06T12-27-53.840Z-account.jsonl)）：

```json
{"BTC":{"szDecimals":5,"maxLeverage":40},"ETH":{"szDecimals":4,"maxLeverage":25}}
{"coin":"BTC","asset":3,"mark":"76729.4"}
{"accountAbstraction":"unifiedAccount","perpWithdrawable":"0.0","spotUSDC":{"total":"1007.911654","hold":"2.257"},"openOrders":[]}
```

结论：本次 testnet BTC asset 为 **3**，ETH 为 **4**，不能硬编码 mainnet 索引。unified 的余额、hold 应从 spot state 读，`clearinghouseState.withdrawable=0` 不等于不能交易。官方依据：[exchange asset](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#asset)、[perpetuals info](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals)、[account abstraction modes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes)。

## 1. trailingStop

完整证据：[trailing JSONL](./results/2026-11-06T12-30-12.138Z-trailing.jsonl)，UTC 12:30:12–12:30:56；成交和历史订单仅保留本轮 BTC oid，账户快照保留 ETH 供前后核对。

### 1.1 怎么撤、查询里是什么

做了什么：开 BTC `0.00016` 多仓，发独立 trailing action，`reduceOnly:true`；用普通 `cancel` 的 `{a:3,o:oid}`，没有 fast flag。

原始回执摘录：

```json
{"status":"ok","response":{"type":"trailingStop","data":{"oid":64674551842}}}
{"status":"ok","response":{"type":"cancel","data":{"statuses":["success"]}}}
```

`openOrders` 对应记录：

```json
{"coin":"BTC","side":"A","limitPx":"68378.0","sz":"0.00016","oid":64674551842,"timestamp":1793968219442,"origSz":"0.00016","reduceOnly":true}
```

`frontendOpenOrders` / `orderStatus.order.order` 在上述字段之外包含：

```json
{"triggerCondition":"Activation immediate, retracement 767.4, best 76742","isTrigger":true,"triggerPx":"75974.6","isPositionTpsl":false,"orderType":"Trailing Stop Market","reduceOnly":true,"tif":null,"cloid":null}
```

撤后 `orderStatus.order.status="canceled"`，两种 open orders 均为空。

结论：**普通 oid cancel 可撤**；trailing 是独立 action / response，不是普通 `order` 的 statuses 回执。读简单 `openOrders` 不能区分 trailing 与普通订单；需 frontend / status 的 `orderType` 等字段。依据：[trailing action](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order)、[cancel](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-order-s)、[info](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)。

### 1.2 activationPx 空、未达到、已达到

做了什么：同一个多仓依次挂三种 sell trailing，分别观察后撤掉；回撤距离约 1%，避免观察时自然成交。

原始 action / 查询字段摘录：

| action.activationPx | oid | orderStatus 里的 triggerCondition | triggerPx |
| --- | --- | --- | --- |
| `null` | 64674551842 | `Activation immediate, retracement 767.4, best 76742` | `75974.6` |
| `"79041"`，高于当时 mark | 64674562754 | `Activation above 79041, retracement 767.3, best waiting` | `0.0` |
| `"76732"`，低于当时 mark 76740 | 64674570277 | `Activation above 76732, retracement 767.4, best 76740` | `75972.6` |

结论：null **立即跟踪 mark**；未达到时 best 为 waiting、triggerPx 为 0；已达到的非空激活价也立即产生 watermark / trigger。这里实测 sell 方向，没有把它外推成 buy 方向规则。官方依据：[trailing stops](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/trailing-stops)。

### 1.3 触发保护价与 reduceOnly 全平

做了什么：对全仓 `0.00016` 发 `reduceOnly:true`、`retracement:{px:"0.1"}`、`activationPx:null`，等待自然回撤；没有推价格或自成交。

原始回执 / 历史字段摘录：

```json
{"status":"ok","response":{"type":"trailingStop","data":{"oid":64674578438}}}
{"order":{"oid":64674578438,"orderType":"Trailing Stop Market","triggerPx":"76725.9","limitPx":"69054.0","origSz":"0.00016","reduceOnly":true},"status":"triggered"}
{"order":{"oid":64674578438,"triggerCondition":"Triggered","triggerPx":"0.0","limitPx":"69054.0","sz":"0.0","origSz":"0.00016","reduceOnly":true,"tif":"Gtc"},"status":"filled"}
{"coin":"BTC","oid":64674578438,"side":"A","dir":"Close Long","startPosition":"0.00016","sz":"0.00016","px":"76736.0","fee":"0.005524","feeToken":"USDC"}
```

结论：本次 **sell / 平多**保护价为 `76725.9 × 0.9 = 69053.31`，向上取到有效 tick 后为 **69054**，约 **10%**；此前其他 trailing 订单的保护价也满足同一关系。结论来自保护价字段，实际成交价 76736 不能单独证明上限。触发后订单沿用同一 oid，历史 `tif` 显示 Gtc，不能把它当成收盘市价路径的 IOC。`reduceOnly` 成交量恰好等于原全仓、BTC 仓位归零，两种 open orders 均空；可以用实际仓位数量只减仓平多。**买入平空、扩大仓位后 trailing 固定 sz 的行为未测**，不能声称 trailing 会像 positionTpsl 一样自动扩容。官方动作和跟踪依据同上；trailing 的 10% 是此处 testnet 实测，TP/SL 的 10% 则由 [TP/SL 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl) 单独规定。

## 2. positionTpsl：加仓、减仓、清零

做了什么：先开 `0.00016` BTC，`grouping:"positionTpsl"` 同挂市价 SL/TP，两单均 `s:"0",r:true`；再加 `0.00016`；平掉 `0.00016`；最后手动平余仓。

原始回执摘录（[tpsl JSONL](./results/2026-11-06T12-29-46.391Z-tpsl.jsonl)）：

```json
{"status":"ok","response":{"type":"order","data":{"statuses":["waitingForTrigger","waitingForTrigger"]}}}
{"coin":"BTC","oid":64674526257,"sz":"0.0","origSz":"0.0","isPositionTpsl":true,"reduceOnly":true,"orderType":"Stop Market","triggerPx":"72885.0"}
{"coin":"BTC","oid":64674526258,"sz":"0.0","origSz":"0.0","isPositionTpsl":true,"reduceOnly":true,"orderType":"Take Profit Market","triggerPx":"80558.0"}
```

| 阶段 | 实际 BTC szi | SL / TP 查询里的 sz | oid 与标记 |
| --- | --- | --- | --- |
| 初始 | `0.00016` | `0.0` / `0.0` | 以上两个 oid，isPositionTpsl=true |
| 加仓后 | `0.00032` | `0.0` / `0.0` | 不变 |
| 部分平仓后 | `0.00016` | `0.0` / `0.0` | 不变 |
| 全平后 | 无 BTC position | 两单消失 | 历史状态均 `reduceOnlyCanceled` |

全平后的历史状态原文见 [后续只读历史查询](./results/2026-11-06T12-41-57.091Z-account.jsonl) 的 `account.historicalOrders`；tpsl 原始证据直接记录两种 open orders 归空。

结论：**动态全仓用 s=0，不是把某个固定 s 重新发一遍**；加减仓时读模型始终用零作为 sentinel，不能指望 openOrders.sz 跟着实际数量更新。以 `isPositionTpsl` 标识动态仓位单，实际仓位从 clearinghouseState 取；清零会自动撤单。下单回执仅含 `waitingForTrigger`、没有 oid，oid 来自后续挂单查询；不能把该字符串当成拒单。本轮直接实测了加减仓时 sentinel 保留与清零撤单，未等这两张远端 SL/TP 触发；触发时覆盖全仓的语义同时依据 [TP/SL associated with a position](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl#tp-sl-associated-with-a-position)。固定非零 s 的对照未测，不能将 grouping 字面值一概视作动态大小。动作依据：[exchange grouping](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)。

## 3. IOC：零成交、裁剪成交与未复现边界

### 3.1 零成交

做了什么：BTC 买 IOC，数量 `0.00016`，limit 不穿卖价；确认 BTC 无仓位/挂单。

原始回执（[IOC JSONL](./results/2026-11-06T12-32-16.842Z-ioc.jsonl)）：

```json
{"status":"ok","response":{"type":"order","data":{"statuses":[{"error":"Order could not immediately match against any resting orders. asset=3"}]}}}
```

结论：HTTP / 顶层 ok 不表示这笔订单成交；**零成交是订单级 error**，没有 `filled` 或 oid。SDK 的成功分支可能直接抛错，所以 spike 用 SDK transport 保存 raw response。依据：[exchange IOC](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)、[error responses](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses)。

### 3.2 小于请求量的回执

做了什么：协调者批准替代实验；开约 $12 BTC，再以激进限价请求卖出 `0.00032`（约 $24）、reduceOnly IOC，实际仓位仅 `0.00016`。

原始 action / 回执摘录（[ioc-cap JSONL](./results/2026-11-06T13-00-52.486Z-ioc-cap.jsonl)）：

```json
{"type":"order","orders":[{"a":3,"b":false,"p":"74134","s":"0.00032","r":true,"t":{"limit":{"tif":"Ioc"}}}],"grouping":"na"}
{"status":"ok","response":{"type":"order","data":{"statuses":[{"filled":{"totalSz":"0.00016","avgPx":"76447.0","oid":64676314721}}]}}}
```

结论：请求 `0.00032`、返回 `totalSz=0.00016`；**成交量小于请求量时仍是普通 filled 对象，没有 partial 标记、没有额外 error 描述未成交余量**。调用方必须用 BigNumber 比较 totalSz 与原请求量，按实际 totalSz 记仓位，不能把出现 filled 等同于请求全成。这笔成交源于 reduceOnly 裁剪；该边界和薄盘口不是同一实验，二者不能混写。订单历史最终 filled，BTC 清零，没有反向开空。依据同本节的 exchange / error 文档；本格式以实测为准。

### 3.3 盘口不足边界

做了什么：连续 30 次观察最优卖档，不超预算、不换币、不用另一个账户造盘口。

原始盘口摘录：

```json
{"px":"76689.0","sz":"0.30272","n":2}
{"px":"76689.0","sz":"0.3","n":1}
```

结论：最优一档约 $23,000，$10–$30 预算内无法吃穿；**盘口深度不足导致的部分成交未复现**。裁剪成交只验证「filled.totalSz 小于请求量」的格式，不证明 Bot 价格保护或薄盘口边界。此偏差已由协调者接受。

## 4. 追加项：unified 逐仓手续费与资金费

### 4.1 开仓手续费

做了什么：保留既有 ETH，多头 BTC `0.00016`、逐仓 5x；开仓前后采 clearinghouseState、spot state 与实际 userFills。

原始回执摘录（[funding JSONL](./results/2026-11-06T12-34-13.327Z-funding.jsonl)，UTC 12:34:16–12:34:19）：

```json
{"before":{"spotUSDC":{"total":"1007.851790","hold":"2.2549"},"withdrawable":"0.0","perpAccountValue":"2.2549","ETH_unrealizedPnl":"7.057","BTC":null}}
{"fill":{"coin":"BTC","oid":64674792846,"px":"76656.0","sz":"0.00016","fee":"0.005519","feeToken":"USDC"}}
{"after":{"spotUSDC":{"total":"1007.844031","hold":"4.701925"},"withdrawable":"0.0","perpAccountValue":"4.701925","ETH_unrealizedPnl":"7.057","BTC":{"szi":"0.00016","positionValue":"12.26272","marginUsed":"2.447025","unrealizedPnl":"-0.00224","leverage":{"type":"isolated","value":5,"rawUsd":"-9.815695"}}}}
```

前后对照（全程 BigNumber 复算）：

- BTC 的 `positionValue / 5 = 2.452544`，减成交费 `0.005519` 正好等于 **marginUsed 2.447025**。
- USDC total 变化 `-0.007759 = -0.002240（新增 BTC 未实现 PnL） - 0.005519（fee）`。
- `spotUSDC.total - Σ全账户 unrealizedPnl`：开仓前 **1000.794790**，开仓后 **1000.789271**，只减少 **0.005519**，与成交费完全一致。

结论：**这笔开仓费减少了逐仓 marginUsed；unified 的现货 USDC 总额也反映同一笔费用和未实现 PnL，不是两个独立余额各扣一遍。** M2 逐仓账本应计入手续费对逐仓保证金的影响；同时不能仅看 spot total 原始差值就断言扣费位置或算实际费用。该结论仅覆盖这笔无 builder 的 BTC 开仓。unified 各 perp state 的 accountValue / withdrawable 不能当作整账户可用资金，官方明确要求从 spot state 看统一余额：[account abstraction modes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes)、[margining](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining)。

### 4.2 整点资金费

做了什么：BTC `0.00016` 逐仓多仓跨过 UTC 13:00，期间不交易，每 20 秒同时采样账户和 userFunding；使用最后一组整点前快照与首组整点后快照，随后才平仓。

原始 userFunding 摘录（同一 [funding JSONL](./results/2026-11-06T12-34-13.327Z-funding.jsonl)，结算时间 `1793970000040`）：

```json
{"delta":{"type":"funding","coin":"BTC","usdc":"-0.006012","szi":"0.00016","fundingRate":"0.0004941972"}}
{"delta":{"type":"funding","coin":"ETH","usdc":"-0.00857","szi":"0.01","fundingRate":"0.000382795"}}
```

账户回执前后对照：

| 字段 | UTC 12:59:49.086 | UTC 13:00:10.302 |
| --- | --- | --- |
| BTC szi / entryPx | 0.00016 / 76656 | 不变 |
| BTC leverage.rawUsd | -9.815695 | -9.821707 |
| BTC marginUsed | 2.415825 | 2.410933 |
| BTC unrealizedPnl | -0.033440 | -0.032320 |
| BTC cumFunding.sinceOpen | 0.0 | +0.006012 |
| ETH unrealizedPnl | 6.992000 | 7.006100 |
| spot USDC total | 1007.747831 | 1007.748469 |
| spot USDC hold | 4.664225 | 4.660743 |
| USDC total − Σ unrealizedPnl | 1000.789271 | 1000.774689 |

BigNumber 复算：

- `ΔrawUsd = -0.006012`，与 BTC funding 的 `delta.usdc` 完全一致。
- `ΔmarginUsed − ΔunrealizedPnl = -0.004892 − 0.001120 = -0.006012`。逐仓余额剔除行情后减少 **0.006012**，与直接看 rawUsd 一致。
- 统一现货扣除全账户 PnL 后减少 **0.014582**，恰好是 BTC `0.006012` + ETH `0.008570`；两条等式均用实际回执做 assert 验证通过。
- 本次 USDC **原始 total 反而增加 0.000638**，因为 BTC/ETH 的 PnL 合计上升 0.015220，大于支付的 funding。不能以 total 增加就判断没有扣资金费。

结论：**这笔 BTC 资金费减少了逐仓保证金，同时在 unified 的统一现货总额中反映；不是只从逐仓之外的现货余额扣、让逐仓保证金不受影响，也不是从两个独立余额各额外扣一遍。** 与手续费的观测一致，M2 逐仓账本计入手续费、资金费对逐仓余额的影响有实测支持；现金余额投影应避免重复扣账。

另一个实测符号差异：`cumFunding.sinceOpen=+0.006012`，而本次 `userFunding.delta.usdc=-0.006012`；该字段正数不能直接当作正的现金入账。官方公式按 oracle price 计算 funding，不可拿 mark price 替代复算：[funding](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding)、[perpetuals state](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals)。结论只覆盖本次 unified BTC 逐仓付费方向，standard、收取 funding、builder fee 均未实测。

## 5. 环境干扰与签名细节

1. 第一次开仓被升级窗口拒绝，未成交（[原始回执](./results/2026-11-06T12-28-08.454Z-tpsl.jsonl)）：`Only post-only orders allowed immediately after network upgrade`。复查 BTC 无残留，稍后重跑成功；没有为绕窗口改交易方式。依据：[order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)。
2. 只读探针两次遇到 testnet 502，未做写重试；最终脚本仅对幂等 info 重试三次。
3. 用盘口原样 `p:"76717.0"` 签名曾返回 `User or API Wallet <address> does not exist.`（[回执](./results/2026-11-06T12-31-00.390Z-ioc.jsonl)），改为 SDK 规范要求的无尾零字符串后同一路径成功。是签名 canonicalization 问题，不能当作账户授权失效。SDK 低层 canonicalize 不等同于高层 order 方法的 parse；我们保持 SDK schema 键顺序，并用 BigNumber 去尾零。依据：[signing](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing)、[tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)。

## 6. spec 回写与最终清理

- 只改 spec §11.3、§13.5：补 trailing 卖出保护价、positionTpsl 的 s=0 / isPositionTpsl 读模型和归零撤单，链接本报告并注明 IOC 盘口未复现边界；已获协调者同意。
- 原票的「账户全部清空」按后续明确授权改为「本实验 BTC 无残留，既有 ETH 保持」。目前每轮 tpsl / trailing / ioc 后 BTC 均归零，ETH 数量、开仓价、cross 20x 均保留。
- **最终只读快照 UTC 13:01:19.154**：[完整账户回执](./results/2026-11-06T13-01-14.878Z-account.jsonl)。`clearinghouseState.assetPositions` 只剩原 ETH；`openOrders=[]`，`frontendOpenOrders=[]`，BTC 无仓位、无挂单。ioc-cap 和 funding 各自也有 `cleanup.verified`。

```json
{"clearinghouseState":{"assetPositions":[{"position":{"coin":"ETH","szi":"0.01","entryPx":"1549.2","leverage":{"type":"cross","value":20}}}],"marginSummary":{"accountValue":"2.2407","totalMarginUsed":"1.1235"},"withdrawable":"0.0"},"openOrders":[],"frontendOpenOrders":[],"spotUSDC":{"total":"1007.705456","hold":"2.247"}}
```

与初始账户相比，ETH 的 szi、entryPx、杠杆完全相同；ETH 的 PnL / funding 随行情和整点自然变化，不属于本实验主动交易。
- BTC 实验设置为逐仓 5x，未推断或恢复未记录的原 BTC 杠杆偏好；这不是残仓。

## 7. 检查与私钥防泄漏

- self-test：通过，含 BigNumber 浮点漂移 / 预算边界 / NaN / 去尾零 / hex 脱敏 / 只读瞬态重试。
- 严格 TypeScript 检查（本目录独立 tsconfig）：通过；三个脚本定向 ESLint 0 error / 0 warning（仅项目服务提示多个 project），命令见 README。本目录 package.json 只声明仓库已安装的依赖版本，不改全仓配置或 lock。
- `pnpm -F @sigla/strategy test`：41 文件、401 测试通过。
- `pnpm -F @sigla/strategy check-types`：通过。
- `pnpm -F @sigla/strategy lint`：通过，0 error；仅原有两条 warning（collector.test.ts 的 DAY、exitsAndLimits.test.ts 行数）。
- `pnpm react-doctor --scope changed`：由于本次仅 docs 脚本/文档、没有 React 变更，工具退回全仓扫描并退出 1，报告 9 条既有 error / 1207 总问题（含 apps/web 的 TryStatement、tooling 的元数据执行、原依赖供应链诊断）；未改这些范围外文件。本次没有 React 新诊断可比较，分数 unavailable；三个任务要求的 strategy 闸均绿。
- `.env.local` 由根 `.gitignore:15` 忽略，已 `git check-ignore -v` 验证；未改重复规则。
- 从未把私钥或签名打印到工具输出；日志只存 action、nonce、expiresAfter 和脱敏响应，地址 / 64 位 hex 均替换。提交前用实际私钥的带前缀 / 去前缀字节扫描可提交文件与 git index，0 命中；凭据文件不在 index 中。

## 8. AC 对照与交接边界

| AC | 结果 / 证据 |
| --- | --- |
| trailing 触发后滑点保护 | §1.3：sell 平多保护价为 triggerPx×0.9，向上到有效 tick；买入方向未测 |
| oid cancel / 三个查询入口 | §1.1：普通 cancel success；status canceled；前后两种 open orders 已留 |
| activationPx 空 / 非空 | §1.2：immediate、waiting、已到激活价均有状态回执 |
| reduceOnly 全仓 | §1.3：0.00016 全平，BTC 归零 |
| positionTpsl 加减仓 / 清零 | §2：零大小 sentinel 保留；清零后 reduceOnlyCanceled；未等待远端 TP/SL 触发，触发全仓语义另引官方文档 |
| IOC 零成交 / 小于请求量 | §3：零成交 error；裁剪成交 filled.totalSz 小于原请求，协调者接受替代；薄盘口边界未复现 |
| 新增逐仓费用 / 整点 funding | §4：费用与 funding 对逐仓及统一 USDC 的前后算式，均有实测与 assert |
| spec 回写 | 仅 §11.3、§13.5，含证据链接与未复现边界 |
| 无实验残仓 / 单 | §6：最终 BTC 空、全账户无挂单，原 ETH 保留（按后续授权） |
| 私钥不进提交 | §7：gitignore + 实际字节扫描可提交文件与 index，0 命中 |

未做：mainnet、产品代码 / Bot 写管线、买入 trailing、非零固定数量 TP/SL、standard 模式、builder fee 和收取 funding。未 push，未改 Linear；由协调者审核、合并及更新 tracker。

## 9. 追加（SIGLA-2048）：本账户被强平的成交怎么认（mainnet 只读，2026-11-08）

**文档**：info endpoint 的 `userFills` / `userFillsByTime` 示例里没有 `liquidation` 字段（[info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)）；WebSocket 文档的 `WsFill` 定义了 `liquidation?: FillLiquidation`，`FillLiquidation { liquidatedUser?: string; markPx: number; method: "market" | "backstop" }`，字段都没有说明（[subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)）。文档没说本账户被强平时自己的成交长什么样、对手方的成交带不带，所以实测。

**做法**：只读 mainnet `/info`，不下单、不签名。先读 HLP 子金库（`vaultDetails` 的 `childAddresses`，强平的接盘方）最近的 `userFillsByTime`，找带 `liquidation` 的成交；再按 `liquidatedUser` 与成交时刻读被强平账户自己的 `userFillsByTime` 与 `userNonFundingLedgerUpdates`。样本已脱敏存为 [fixture](../../../apps/strategy/src/platform/__fixtures__/liveAccount/mainnet.liquidation.userFillsByTime.json)（地址、hash 已替换，其余原样）。

**结论**：

1. **被强平账户自己的成交带 `liquidation`，`liquidatedUser` 是自己**。盘口强平（`method: "market"`）：`dir: "Close Long"`，照收手续费（样本 `fee: "0.224991"`），`oid` 是 HL 的强平单、不是本账户挂的单；一次强平拆成多笔成交（同一个 oid、同一个 hash）。backstop（`method: "backstop"`）：`dir: "Liquidated Isolated Short"`，`fee: "0.0"`，`crossed: false`。
2. **接盘方的成交也带 `liquidation`，`liquidatedUser` 写的是被强平的那个人**，而且 backstop 时双方的 `dir` 都写成被强平那边的方向（HLP 那笔同样是 `Liquidated Isolated Short` / `Liquidated Cross Long`）。所以不能看「有没有 `liquidation`」或 `dir`，必须比对 `liquidatedUser` 是不是本账户（地址按小写比）。
3. wire 上的 `markPx` 是字符串（文档类型写 number）；我们只认 `liquidatedUser`，不解析它。
4. 同一时刻、同一 hash，被强平账户的 `userNonFundingLedgerUpdates` 有一条 `{ type: "liquidation", liquidatedNtlPos, accountValue, leverageType, liquidatedPositions: [{ coin, szi }] }`（样本 backstop：`liquidatedNtlPos: "45.85645"`、`accountValue: "0.143677"`、`leverageType: "Isolated"`）。逐仓时 `accountValue` 是逐仓账户价值（`WsLedgerLiquidation` 注释：「for isolated positions this is the isolated account value」）。

**产品口径**（spec §11.5）：本币成交上 `liquidatedUser` 等于委托绑定的主账户 → 按强平记账并停止部署。backstop 没收的逐仓剩余价值只在 ledger 记录里，按成交价算的盈亏不含它；M2 暂不另读 `userNonFundingLedgerUpdates`，部署页权益在 backstop 时会多出这一笔（不超过维持保证金的 2/3，[liquidations](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations)）。testnet 上没有造强平（要真被强平），staging 链路验收（SIGLA-2046）时补一次实测。
