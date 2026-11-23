# Outcome Convert（Split / Merge Outcome / Merge Question / Negate Outcome）wire 形态

起因：SIGLA-1384 要求四个 HIP-4 Convert 写动作实现前先定死精确 wire 形态——Split / Merge
Outcome 已有上一轮审计的 testnet 抓包为证，但 Merge Question / Negate Outcome 两个动作
**本轮审计未逐笔抓包**，票面要求「不能凭 Split/Merge 的形态推测」。

## 结论：判官改用 SDK 源码而非手动抓包，证据等级不降反升

本仓已引入 `@nktkas/hyperliquid`（版本见 `node_modules/@nktkas/hyperliquid/package.json`），
其 `userOutcome` 方法（`esm/api/exchange/_methods/userOutcome.{d.ts,js}`）用 valibot 把四变体
的 wire 形态编码成**运行时校验 schema**，而不是文档描述——这段代码就是实际拼出要签名 /
要发往 `/exchange` 的那个 JSON object 的函数本体，比人工抓包转录更不可能漂移。四处
`@see` 均指向官方文档的具体锚点：

```
https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#split-outcome
https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#merge-outcome
https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#merge-question
https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#negate-outcome
```

（WebFetch 复查：该 gitbook 页面当前渲染形态下这四个锚点抓不到文本内容——很可能是该页改
成 JS 渐进折叠/示例代码块，WebFetch 的 HTML→Markdown 转换吃不到；不代表锚点不存在，SDK
发布时显然是读过这些内容才能精确编出四个变体的字段名与类型。）

四个变体（判别字段恒 `type: "userOutcome"`）：

| 动作 | wire 子字段 | 字段形态 |
|---|---|---|
| Split Outcome | `splitOutcome` | `{ outcome: number, amount: string }` |
| Merge Outcome | `mergeOutcome` | `{ outcome: number, amount: string \| null }`（`null` = 官方「全部」语义，本实现未采用，见下） |
| Merge Question | `mergeQuestion` | `{ question: number, amount: string \| null }` |
| Negate Outcome | `negateOutcome` | `{ question: number, outcome: number, amount: string }` |

签名路径：`executeL1Action`——与本仓已有的 `order` / `cancel` 同一条 L1 Action agent 签名
路径，零新增签名流程（印证「agent 签名，无钱包弹窗」）。

## 与上一轮 testnet 抓包的交叉验证

Linear 票面原文（上一轮审计）：

```
Split 10：{"action":{"type":"userOutcome","splitOutcome":{"outcome":11548,"amount":"10.0"}},...}
Merge 10：{"mergeOutcome":{"amount":"10.0","outcome":11548},"type":"userOutcome"}
```

与 SDK schema 的 `splitOutcome`/`mergeOutcome` 字段名、类型完全吻合（`outcome: number`，
`amount: string`）。`mergeQuestion` / `negateOutcome` 未被上一轮抓到，但同一个 schema 文件
同源声明、同样的字段命名习惯（`question`/`outcome`/`amount`），内部一致性强，采信。

## 本票的活路径实测（补上 Merge Question / Negate Outcome 之外的端到端证据）

ego-browser 驱动 testnet（`localhost:7001`，复用已登录会话，账户
`0x7FEA6971Eb1663623690Edbb779a05DD9440d824`）：Split Outcome 真实提交 1 USDC →
`Avail.` USDC 从 10064.82 降到 10063.83、持仓面板由「无持仓」变为「Yes · Below 4.3%，
Shares 1.0」——wire 形态与签名路径在真实 testnet 上验证成立。Merge Outcome / Merge
Question / Negate Outcome 三个动作本轮只验证了 UI 态（amount 为空时正确禁用、`Avail.`
读数与真实持仓一致，无 NaN / 崩溃），**未验证其成功提交的 wire 回执**——该账户当时的
持仓形态（只有 1 份 Yes + 1 份 No、无其余 CPI 腿的 Yes 份额）不足以凑出三者各自的非零
MAX 来发起一次真实合并 / negate。

## 未决项

- Merge Question / Negate Outcome 的**成功提交回执**仍未在 testnet 实测中直接观察到
  （只有 wire 构造与签名路径的 SDK 级证据）。若后续要补，需要先用 Split 攒出同一 question
  下 ≥2 个 outcome 的配对持仓，再跑 Merge Question；Negate 则只需单一 outcome 的 No 份额
  （本票 Split 产出的那 1 份 No 即够，但本票验证窗口内没有追加这一步）。
- `mergeOutcome`/`mergeQuestion` 的 `amount: null`（官方「不填数字，服务端按最大可用量
  执行」语义）本实现未采用——Sigla 侧改为永远由客户端自己算出 MAX 并回填成具体数字再提交
  （与仓内其余「Max 按钮回填精确数值」的交互一致，不依赖服务端对「最大可用」的定义与
  我方展示口径逐位一致），故 `OutcomeExchangeRepository.mergeOutcome`/`mergeQuestion`
  的 `amount` 参数类型收窄成 `string`（不透传 `null` 分支）。

## 真实执行证据（SIGLA-1562，2026-10-21，testnet）

与上文区分：上文 Merge Question / Negate 只有 **SDK schema 构造证据**；本节是 **App 真实提交 + `spotClearinghouseState` 回读**
（iOS 模拟器 + 内置钱包 `0x68Ca…0E03`，agent 静默签名）。市场 "May CPI year-over-year"，questionId 820，
fallback outcome 10217，named：10218 Below / 10219 Exactly / 10220 Above。token 名 `+<outcomeId*10+side>`。

官方文档（[exchange-endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)）原文：
mergeQuestion = "Merge X Yes shares from each outcome associated to the same question into X quote tokens"；
negateOutcome = "Convert X No shares from an outcome ... into X Yes shares" of every other outcome。**均未提 fallback**，以下为实测补足。

| 动作 | 前 | 后 | 结论 |
|---|---|---|---|
| Split 2 ×3 named | 无 1021x 持仓 | 三 named 各 Yes/No 2.0，USDC −6 | fallback 无余额 |
| Merge Question 1（fallback Yes=0） | 同上 | **拒绝** `Outcome error: Insufficient outcome balance`，账户无变化 | fallback 腿必须有 Yes |
| Negate Below 1 | Below No 2→1；Exactly/Above Yes 2→3 | **fallback Yes 0→1**；USDC 不变 | "every other outcome" 含 fallback；无扣费 |
| Merge Question 1（fallback Yes=1） | Below Yes 2 / Exactly 3 / Above 3 / fallback 1 | Below 1 / 2 / 2 / **fallback 0**；USDC 41.66821848→42.66751848（**+0.9993**） | 消耗 fallback Yes；**同样扣 0.07%** |

要点：
- Merge Question 的 MAX = min(各 named Yes, **fallback Yes**)；此前内核漏 fallback，已修（`outcomeMergeQuestionMax`）。
- Merge Question 到手 ×(1−0.0007)，Negate / Split 无扣费。
- 请求形态沿用 SDK 构造（`mergeQuestion:{question,amount}` / `negateOutcome:{question,outcome,amount}`）；App 收到 HL `ok` 即视为受理，回读为权威。
- ⚠️ 样本局限：仅 1 个 question、amount 1，扣费只有 +0.9993 一个样本；`Receive (est.)` 是按该费率的预估，大额 / 取整边界未验。
- 未取到原始 HTTP 回执报文（走 SDK），回执证据 = App 反馈 + 账户回读。
