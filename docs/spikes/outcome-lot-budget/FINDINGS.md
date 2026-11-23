# Outcome lot 与金额预算（SIGLA-1381）

2026-10-21，develop；实现基线 `97b582746c02d7d7cb2baf2b2cd132d60f211590`。

## 用户裁决与协议边界

旧 triage 的「必须不是全市场统一常量、逐市场不同精度」没有协议依据。用户本轮明确授权以官方文档与多市场实测修订，交付当前整数 lot 契约；保留未来真实逐市场 metadata 的扩展能力，不编造数据源。最新票面已显著记录此修订，旧评论作为历史保留。

- [Tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)：size 必须对齐 asset 的 szDecimals；通用文档指向 meta，但未给出 Outcome 的发现字段。
- [Asset IDs](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids)：Outcome 有独立编码；`+encoding` 不是 spotMeta token-index 的证明。旧索引假设已证伪，本轮未重复实现。
- [Outcome metadata](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot#retrieve-outcome-metadata-testnet-only)：2026-10-21 原始 testnet 响应有 663 个 outcome，没有 szDecimals，sideSpecs 也没有精度字段。不能宣称实现了自动发现接口。
- [HIP-4](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets) / [Place an order](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)：沿用既有订单与两侧资产编码。
- [Fees / Outcome tokens](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees#outcome-tokens)：买入开仓不收费；[builder codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) 与 HIP-4 规定 builder 在卖出侧计费。本票预算包含当前买入费 0 与现有 800bps 滑点限价；不预扣不适用的卖出费用，也不改卖出费用实现。

## 多市场真实签名探针

testnet，master `0x7fea6971eb1663623690edbb779a05dd9440d824`；使用授权本地 key，未记录私钥、签名或签名请求全文。SDK 向 `/exchange` 发真实 Alo buy，价格 0.1。逐笔发送并立即清理每笔成功挂单。

| 市场 | 两侧 | 接受数量 | 拒绝数量 |
| --- | --- | --- | --- |
| 24845：BTC recurring | Yes / No | 20、21 | 20.1、20.01、20.001、20.00000001 |
| 24846：ETH recurring | Yes / No | 20、21 | 同上 |
| 24901：omen 独立部署 | Yes / No | 20、21 | 同上 |

共 36 笔下单：12 笔 resting，24 笔明确拒绝 `Order has invalid size.`；12 笔均撤销成功，逐笔 orderStatus 回读 canceled，见 [lot-evidence.json](./lot-evidence.json)。相邻整数接受支持步长 1，多个小数边界拒绝支持当前整数契约。这是有限样本，不能证明未来所有部署永远不变。

当前 `OUTCOME_SZ_DECIMALS=0` 已由 SIGLA-1386 校准，本票补充跨市场证据，不把它伪装成 metadata。`OutcomeMarket` 实例继续携自身 szDecimals，订单评估 / 输入 / wire 都消费实例；测试注入 0、1、2 验证扩展能力。未来出现可信字段，应在 Outcome ACL / 投影接入该字段，不能照搬本票测试夹具作为生产数据。

## 预算修复

旧实现按 mid 折金额，再用带滑点的限价执行，导致 10.22 / 0.70 → 14 份、最大成本 10.584 > 预算。修复后按实际量化 IOC 限价 0.756 折算并 floor 到 lot：13 份、最大成本 9.828。容量、比例、footer 和提交均遵守该价格边界。买入手续费当前为零；未来费契约变化时必须同步修正预算公式。

Web 市价买补充 Total cost，与票据成本同源；金额展示使用镜像门 HALF_UP（9.828 → 9.83），提交预算比较仍为 BigNumber 原值。该行是滑点限价下的成本上限，成交可更便宜，或因流动性不足部分成交。

## 验证

### Web testnet 活路径

本检出 dev-slot：7001 / API 8787，autoAuth=true，head `97b5827`；ego-browser space 10，钱包 Local / 上述 master，市场 `zec-above-13865-yes-oct-21-0300`（coin #248490）。只通过现有表单真实签名；browser fetch 包装器仅保存 action + 回执，不修改请求、不保存签名。

| 场景 | 真实结果 |
| --- | --- |
| Limit 小数输入 | 键入 20.5 得 205（点号被阻止，与官方行为一致），本步骤不提交；改为 3 份继续合法单验证 |
| Limit Buy Yes 3 @0.53 | oid 63269397856，filled 3，花费 1.59，fee 0；orderStatus 与 userFills 确认 |
| Market Buy 金额 10.22 | mid 0.50，上限 0.54，界面 18 份 / Total cost 9.72；wire s=18 / p=0.54 / FrontendMarket；oid 63269475341，**仅成交 4** @0.53，实付 2.12 + fee 0，剩余 IOC 取消，无挂单 |
| 测试仓位清理 | Web Market Sell 7，oid 63269547235，filled 7 @0.47；fee 0.003948，其中 builderFee 0.001645（不是再额外叠加）；未平其他仓位 |
| 权威回读 | 本次三笔 orderStatus 均 filled，userFills 有 3 / 4 / 7 明细；最终 +248490 balance 不存在，当前市场 openOrders=[] |

脱敏证据：[browser-orders.json](./browser-orders.json)（市价买与清理卖）、[trade-evidence.json](./trade-evidence.json)（三笔成交、订单状态与账户）。Limit wire 的 action 在浏览器 HMR 重载中丢失，但其 cloid/oid、限价、数量和成交可由权威回读验证，未将缺失的抓包冒充已保存。

截图：本机 `.scratch/sigla-1381/01-limit-before.png`、`02-market-budget.png`、`03-filled.png`、`04-cleanup.png`、`05-final-cleanup.png`。02 已视觉检查，份额/成本/预算可见；源码格式化曾触发 HMR 重载，按钮未点成的轮次未计交易成功。最终有效验证 console error=0、Runtime exception=0；allMids/l2Book/trades/userFills 等均有真实 WS 帧。

### 自动化结果

- 红绿：10.22 / mid .70 的旧预算产生 14 份（新断言期望 13，红）；原可买量 14（新断言 13，红）；Web 原缺少市价 Total cost 行（红）。修复后定向通过。
- Outcome 全量：68 files / 578 tests 通过（含 SIGLA-1555 unknown/recovery）。
- Web 全量：359 files / 3268 tests 通过；随后仅提取金额展示叶组件以修复新增 react-doctor 行数告警，定向再验 3 files / 12 tests，通过，Web tsc 再次通过。
- 全仓 typecheck：56 项目零错误；改动源码 ESLint 0 error；测试文件 2 条既有 no-empty-function warning（connect / release 与 HEAD 相同），未新增。
- 架构审计 12/12 绿；order-ticket 四类违规均 0。
- react-doctor 初轮报告 ReadyOutcomeOrderForm=303 行的新 warning；已提取相关金额展示为同文件叶组件。最终固定基线 `97b5827`、scope changed、web + @sigla/outcome：0 issues。默认自动 base 选 develop/main 会扫到其他 workspace 存量差异，最终以本轮固定基线报告定位变更。
- 用户级 code-review：Standards 0 / Spec 0；叶组件和真实交易证据增量复审仍为 0。Spec 审查明确强调部分成交，本文保留 18 请求 / 4 成交 / 14 未成交。
- 最终浏览器对叶组件提取后的页面再次核对 10.22 → 18 份 / 9.72 成本，未再次提交；console error / Runtime exception=0。space 已关闭，dev-slot 随后释放。

### 偏差与未执行范围

- 用户授权修订精度AC；未实现没有协议依据的逐市场发现接口，未来字段必须由真实 metadata 注入，不用测试夹具模拟上线。
- 当前市价盘口仅剩 4 份，验证的是正常部分成交，不能声称 18 份全额成交。实际支出低于预算，非无成交绕过验收。
- 原 20.5 输入被输入层拦精度，不把它自动解释为 20；程序化非法草稿由票据 blocker 拦。正确输入合法 lot 可成交。
- 本票只改 Web 呈现与共享预算，不新增 Mobile 接线；未执行 verify-mobile，不宣称原生交易通过。
- 无 push / 发布 / 下一票实现。
