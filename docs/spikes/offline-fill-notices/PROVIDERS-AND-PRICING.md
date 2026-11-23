# HyperCore 成交数据服务：超额费用与供应商选型

调研日期：2026-10-14。适用：Sigla 离线成交提醒，SIGLA-721 / SIGLA-722。金额均为 USD；采用月付标价，不含税、Cloudflare 后端和原生构建费用。只使用供应商官方定价、文档与条款；未开通付费账号、未购买服务、未联系销售。

本次是资料调研与费用测算。实施边界见 [ADR-0174](../../adr/0174-offline-fill-notices-product-scope-and-authority-boundary.md)，当前方案见 [实施计划](./IMPLEMENTATION.md)。付费服务尚未实测，不能把厂商文档支持等同于我们的 1000 钱包方案已通过验收。

## 结论先读

1. **Quicknode Build 超额按 US$0.62 / 100 万 credits 计费，通常继续服务、累计账单。** US$49 是含 8000 万 credits 的月费，不是月消费上限。整月 1 亿 / 1.5 亿 / 2 亿 credits，分别约 US$61.40 / 92.40 / 123.40。[定价](https://www.quicknode.com/pricing)、[自动超额条款](https://www.quicknode.com/terms)。
2. **额度不足和功能限额不足是两回事。** 多买 credits 不会自动增加并发流、钱包过滤数或 RPS；这些需要升级套餐或更改接入方式。[HyperCore 专用限额](https://www.quicknode.com/docs/hyperliquid/pricing)。
3. **继续先免费、小范围实施。** 当前 testnet 整个部署最多 5 个主钱包；该值是我们设的保守准入值。将来付费先验证 Quicknode Build；它是否适合 1000 钱包，取决于全量成交流带宽、恢复与实际账单，不能仅凭 US$49 下结论。
4. **存在真实替代，价格和商业条件差异很大。** 下文重点比较 GoldRush、Dwellir、HyperliquidRPC、Hydromancer，并说明 Chainstack、Alchemy 当前的缺口。免费扶持或低价开发档不能直接算成可持续商业生产成本。

## 1. 我们真正要买的能力

所需能力是 **HyperCore 账户成交事件 + 断线区间补查**：保留主钱包、coin、事件时间及可跨源去重的身份；普通 Perp、Spot、HIP-3、Outcome、TP/SL 实际成交、TWAP 子单与特殊成交需分别验证。HyperEVM 的 `eth_*` RPC、EVM 日志 Webhook 或只有市场价格的接口不能代替账户 fills。HL 原生接口与语义以 [WS subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[Info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) 为准。

| 阶段 | 已定目标 | 采购判断 |
| --- | --- | --- |
| 当前受限版 | testnet、部署总计最多 5 个主钱包；同钱包多设备共享监听 | HL 公共接口继续使用；不为实施先买付费源 |
| 后续扩容 | 1000 钱包、2000 设备；恢复仅处理仍在 5 分钟窗口内的事件 | 必须同时证明流配额、数据覆盖、补查时延和费用 |
| 成本目标 | 本功能所有环境的数据源与后端合计约 US$100/月 | 数据源 US$100/月已经没有后端余量；不能视为总预算达标 |

免费公共 HL 的限额按 IP：用户专用订阅最多 10 个不同地址、REST 每分钟 1200 权重；`userFillsByTime` 基础权重 20，另计返回条数。它适合当前受限验证，不能用 DO 实例数冒充独立出口配额。[HL 官方限流](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)。

## 2. Quicknode 不够用时怎么算钱

### 2.1 月套餐与超额单价

| 月付套餐 | 基础月费 | 每月包含 credits | 超额每 100 万 credits | HTTP / RPC RPS |
| --- | ---: | ---: | ---: | ---: |
| Build | $49 | 80M（8000 万） | $0.62 | 50 |
| Accelerate | $249 | 450M（4.5 亿） | $0.56 | 125 |
| Scale | $499 | 950M（9.5 亿） | $0.53 | 250 |

来源：[当前完整定价表](https://www.quicknode.com/pricing)。页面同时展示年付折算价（如 Build $34/月）；本报告统一使用月付 $49。卡片上的 `$0.43/M` 是年付包含额度的折合展示，**计算超额应看 Additional API Credits 行的 $0.62/M**。

**官方页面有不一致**：2025-08-28 的 [Monthly Usage Limits](https://support.quicknode.com/articles/5364861616-monthly-usage-limits) 写 Accelerate 超额 $0.55/M，当前定价表为 $0.56/M；高档套餐的立即扣款门槛也分别写 $500 与 $200。本报告按当前定价表估算，开通时核对 checkout / 合同。Build 的 $0.62/M 与超额 $200 立即计费门槛，两页一致。

以 `C` 表示整个计费周期的总 credits、`M = 1,000,000`：

```text
Build 月费 = 49 + max(0, C − 80M) / M × 0.62
```

这是按公开单价计算的未税估算；不预设未公开的结算进位或其他产品附加费。月度 credits 不结转；条款规定耗尽后自动产生超额费用。**自动超额计费不等于自动升级到最便宜套餐。** [条款 §7–9](https://www.quicknode.com/terms)。

| 整月使用 credits | 留在 Build | 使用 Accelerate | 使用 Scale |
| --- | ---: | ---: | ---: |
| 80M | $49.00 | $249.00 | $499.00 |
| 100M | $61.40 | $249.00 | $499.00 |
| 150M | $92.40 | $249.00 | $499.00 |
| 200M | $123.40 | $249.00 | $499.00 |
| 400M | $247.40 | $249.00 | $499.00 |
| 450M | $278.40 | $249.00 | $499.00 |
| 500M | $309.40 | $277.00 | $499.00 |
| 1000M | $619.40 | $557.00 | $525.50 |

以上是**我们用 Decimal 按表价复算的场景**，不是实际流量预测，也不是月中升级后的发票。只比较同一完整月、忽略功能限额时，Build 与 Accelerate 在约 **402.58M credits/月** 相交；Accelerate 与 Scale 在约 **896.43M** 相交。因此刚超过 80M 不必为了 credits 立刻升 $249，但碰到硬限额可能必须更早升级。

升级即时生效并收套餐差额，降级在下一计费周期生效。Build 超额费用超过 $200 会立即结算，低于门槛在周期末结算；**$200 是扣款触发点，不是免费额度或费用封顶**。[定价页 FAQ](https://www.quicknode.com/pricing)。

### 2.2 成交订阅和补查怎样消耗 credits

| 操作 | HyperCore 专用计费口径 |
| --- | --- |
| `/info`，包括 `userFillsByTime` | 20 credits / 请求 |
| WebSocket `hl_subscribe` | 0 credits，但管理请求计入 RPS |
| WebSocket `hl_unsubscribe` | 20 credits，管理请求计入 RPS |
| WebSocket 接收数据 | 10 credits / 0.1 MB |
| 标准 gRPC 数据流，如 `StreamData` | 10 credits / 0.1 MB；按过滤后接收量计 |

来源：[HyperCore Pricing & Plans](https://www.quicknode.com/docs/hyperliquid/pricing)。这里讨论成交标准流；更贵的订单簿流不混入。Quicknode credits 与 HL 公共接口的 rate-limit 权重是两套单位。

按该费率**线性估算**：1M credits 对应 50,000 次 `/info` 请求，或约 10 GB 成交流（十进制单位）。超过套餐后，额外 100,000 次查询约 $1.24；额外 100 GB 成交流约 $6.20。两者消耗同一套餐额度，不能各自再拿完整 80M。

举例：1000 钱包各补查一次，单页共 1000 请求、20,000 credits；若全落入超额区间约 $0.0124。实际可能需要分页；50 RPS 下仅请求发起就至少约 20 秒量级，另有请求耗时、并发及竞争。反之，若对 1000 钱包每 5 分钟固定轮询、整月 30 天不停，每次一页也达到 **172.8M credits、约 $106.54/月，仅查询本身就超过目标总预算**。因此采用事件订阅、断线按需补查，不能以高频全量轮询代替数据流。

为理解全量成交流风险，假设每月另留 10M credits 给 500,000 次查询，30 天持续接收：

| 假设平均接收速率 | 30 天数据量（十进制 GB） | 流量 + 查询额度 | Build 月费估算 |
| --- | ---: | ---: | ---: |
| 0.10 MB/s | 259.2 GB | 35.92M | $49.00 |
| 0.25 MB/s | 648 GB | 74.80M | $49.00 |
| 0.50 MB/s | 1296 GB | 139.60M | $85.95 |
| 1.00 MB/s | 2592 GB | 269.20M | $166.30 |

这是**敏感性分析，不是已经测得的 Hyperliquid 全量流速**。约 700 GB 流量 + 10M 查询预算在线性模型里刚好用完 Build 80M。文档未充分说明逐消息最低计费、取整粒度及所有压缩情形；应以供应商用量计数校准。重连重放、空区块包装、多连接重复接收、两套环境均可能增加消耗，本地筛掉的数据也已经接收并计费。

### 2.3 credits 之外的硬限额

| HyperCore 套餐 | 并发流 | 每流 named filters | 每个 filter 的 `user` 值上限 |
| --- | ---: | ---: | ---: |
| Build | 5 | 5 | 5 |
| Accelerate | 10 | 10 | 10 |
| Scale | 15 | 25 | 25 |

这些是 [HyperCore 专用限额](https://www.quicknode.com/docs/hyperliquid/pricing)，不应套用总价页另一款 Streams 产品的 active streams 数。WS / gRPC 共用相同档位规则；超过字段或 filter 上限会报错，额外付 credits 不会放开这些上限。活跃订阅推送的数据帧不占 HTTP / RPC RPS。

**Build 不能直接在一个钱包过滤器里填 1000 个地址。** 可以评估订阅不带过滤器的全量 `trades`，在我们的后端匹配已授权钱包；官方给出的事件格式是 `[user_address, fill_data]`，和 HL 公共市场 `WsTrade` 不同，需要适配。[Filtering guide](https://www.quicknode.com/docs/hyperliquid/filtering)。这条路径绕开钱包列表长度问题，但把压力转移到全量流的流量、CPU、恢复和费用；不能由 5×5×5 等乘法宣布生产容量达标。

### 2.4 网络、补查与预算控制

- 官方列 HyperCore Info、WS、gRPC 均支持 mainnet / testnet，试用档不开放 HyperCore WS/gRPC，Build 起开放。[产品与网络矩阵](https://www.quicknode.com/docs/hyperliquid)、[访问权限](https://www.quicknode.com/docs/hyperliquid/pricing)。
- `userFillsByTime` 文档仍明确单页最多 2000、最近 10000 笔；更长历史另走 SQL Explorer，**SQL 价格不在这份 HyperCore credits 表中**。付费不能据此当作无限补查。[方法说明](https://www.quicknode.com/docs/hyperliquid/info-endpoints/userFillsByTime)、[定价边界](https://www.quicknode.com/docs/hyperliquid/pricing)。
- Quicknode 的 Flat Rate RPS 虽提供固定费率，公开支持列表为指定 EVM 链与 Solana；**本次没找到 HyperCore 成交流适用承诺，不用它当作本方案的封顶套餐**。[Flat Rate RPS](https://support.quicknode.com/articles/7155954804-flat-rate-rps-billing)。
- 官方提供用量告警和 Admin API 查询；未从公开文档确认 Build 有可靠的用户自设月度账单硬封顶。应在自己的后端设置预警与停止新注册/停止付费流的预算策略，并留监控延迟余量；这会牺牲提醒连续性，需要明确状态，不能静默停推。[Usage monitoring](https://www.quicknode.com/guides/quicknode-products/admin-api/how-to-manage-your-rpc-infrastructure-with-admin-api)、[超额条款](https://www.quicknode.com/terms)。

建议将数据源费用与 Cloudflare 费用分开记账。若数据服务已到 $92.40/月，若另计 Workers Paid 最低 $5 基础费，就只剩 $2.60 余量；DO / D1 / Queues 超额、税或其他账户用量会让总额超 $100，不能把这当成安全预算。若现有账户已付 Workers 基础费，应区分新增成本与分摊成本，避免重复计算。[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)。

## 3. 其他厂商比较

“可进入验证”表示官方已给出所需接口，不代表本项目已验证覆盖、稳定性或 1,000 钱包负载。未知不视为支持。

| 厂商 | 实时账户成交 / 补查 | 月费与超额 | 网络与规模 | 判断 |
| --- | --- | --- | --- | --- |
| **GoldRush** | `userFills`，1,000 地址/连接/channel；`userFillsByTime` 自有历史库 | Professional **$250 / 300k credits**；超额 **$0.00077/credit**；成交 WS 1 credit/分钟，补查 1 credit/次 | 主网明确；testnet 未确认；1,000 钱包可共享账户流 | 可进入验证；标准商用超 $100；有申请制免费扶持 |
| **Dwellir** | gRPC `StreamUserFills` / `StreamAllFills`；Index `userFillsByTime` | gRPC **$299 + API plan + 用量**；Developer **$49 / 25M credits**，超额 **$5/M** | 主网明确；testnet 未确认；账户共享吞吐 | 可进入验证；基础费超预算，gRPC 适配成本较高 |
| **Hydromancer** | `userFills` 最多 1,000 地址；30 秒会话重放；REST `userFillsByTime` | Starter **$300 / 500k tokens**；超额 **$60/100k tokens** | 每档含 testnet；具体 WS 套餐限制待确认 | 可进入验证；超预算；有申请制早期扶持 |
| **HyperliquidRPC** | gRPC 账户 fill；Ultra 最多 6 小时区块重放；具体 fills REST 未确认 | Pro **$100**；Ultra **$200**；超额 **$0.25/M 请求、$0.06/GB 流量** | Pro 25 钱包过滤；Ultra 不限；testnet 未确认 | 条件候选；1,000 钱包与恢复按 Ultra 评估 |
| **Chainstack** | 方法表把 `userFills` / `userFillsByTime` 标为仅 HL 公共 RPC | Growth **$49 / 20M RUs**；超额 **$15/M RUs** | 付费 RPC 额度不代表解除上述公共限制 | 当前不满足此次替代条件 |
| **Alchemy** | HyperCore WS 是 private preview；专用 fills REST 标为尚不可调用 | 通用 Free 30M CU；PAYG **$0.525/M CU**；HyperCore 流价格未确认 | 可用性、网络、账户数、历史窗口待确认 | 观察名单，不作为当前可采购替代 |

表中依据与限制逐项见下文。没有将其他厂商的比较文章当成被比较厂商的能力或报价依据。

### 3.1 GoldRush：账户流契合需求，注意商业套餐

- `userFills` 最多 1,000 地址，数据为 `[address, fill]`，按区块成批，无订阅历史快照。虽然宣传兼容 HL，**消息外层与公共 HL `data.user/data.fills` 不同**，需改后端解码。[账户流](https://goldrush.dev/docs/api-reference/hyperliquid-websocket/user-fills)
- 按 **连接 × channel × 开始的整分钟**计费；该连接/channel 增减地址不增加计费订阅，1–1,000 地址均 1 credit/分钟。重连重新收至少 1 分钟。30 天持续一条流为 **43,200 credits**，计算不含 REST、重连额外分钟和其他流。[计费规则](https://goldrush.dev/docs/goldrush-hyperliquid/websocket-api/limits)
- `userFillsByTime` 明确来自专用 HyperCore 历史存储，可超过 HL 最近 10,000 fills 的限制；1 credit/调用，最多 2,000/页。**未找到最早日期或保留年限承诺**。同页正文写 `[startTime,endTime)`，参数表却写 endTime inclusive；需实测边界并重叠去重。[历史接口](https://goldrush.dev/docs/api-reference/hyperliquid-info/user-fills-by-time)
- Professional $250/月，300k credits，Flex 超额 $0.00077/credit。$10 Vibe 含 10k credits，超额 $0.001/credit，但官方该档 “Do not use this when” 下写 **“Running a commercial business application”**；这是产品定位文案，本次没有审查合同条款，因此不把它升级为法律禁令，也不把 $10 档当 Sigla 商业预算依据，需先取得明确许可。14 天试用含 25k credits，不是永久免费。[定价及适用范围](https://goldrush.dev/pricing/)
- **Early Builders Program** 需申请，最多 12 个月 / 1M credits，名额有限；builder-code 应用可申请，builder 钱包开始从用户产生收入时开始收费。Sigla 资格、获批额度及之后套餐均未知，未申请。[扶持条件](https://goldrush.dev/docs/goldrush-hyperliquid/early-builders-program)
- **待核实**：testnet、特殊成交覆盖、1,000 地址实测、恢复尾延迟。通用套餐页列 4/50 RPS，HyperCore 专页却称无 per-IP/per-key/per-address 限流，两者适用关系需确认，不能把“无限”当吞吐保证。[HyperCore 限流](https://goldrush.dev/docs/goldrush-hyperliquid/info-api/limits)

### 3.2 Dwellir：成交流与历史索引清楚，基础费较高

- gRPC V3 有 `StreamUserFills`、`StreamAllFills`，typed fill 流仅实时。raw feed 可按游标重放，但保留范围随 feed/endpoint 变化，越界 `NOT_FOUND`；不能假设统一 24 小时回放。[gRPC 与恢复](https://www.dwellir.com/docs/hyperliquid/grpc)
- Index `userFillsByTime` 支持 `(time,txIndex)` cursor，最多 2,000/页，endTime exclusive。按**返回 fill 条数**计 credits；100 fills = 100 credits，空数组与错误不收费。该接口页未承诺最早日期/长期保留期限。[历史接口](https://www.dwellir.com/docs/hyperliquid/hyperliquid-index/fills/user-fills-by-time)
- gRPC $299/月，另需 API plan，逐消息计量。Order Book $199 是另一个产品，不能直接当账户 fill 方案；Dedicated Cluster 从 $4,000/月、2 节点起，相关流不计用量。[Hyperliquid 定价](https://www.dwellir.com/docs/hyperliquid/pricing)
- Developer $49/月含 25M credits，**选择该档配套 gRPC 时，基础费合计 $348/月**。Growth $299 / 150M、Scale $999 / 500M；超额分别 $5/$3/$2 每百万 credits。[官方 API 套餐](https://www.dwellir.com/)。gRPC 页写可加在任意 API plan 上，官网也有免费 API 档；本次未验证免费档的开通组合与日配额，因此 $348 是 Developer 组合示例，不能称为最低可购价。即使只付 $299 add-on，也已超过当前预算。
- Developer 100 responses/s（burst 500），所有 key 共享账户速率。可设置 key 日/月配额，达到后 429；gRPC 每条交付消息计量，不能按订阅数量估账。[限流](https://www.dwellir.com/docs/getting-started/rate-limits)。定价 FAQ 另称可设 dashboard spending limits；其对全部流与 Index 的覆盖、停止时机需在开通时验证。[账单保护](https://www.dwellir.com/docs/hyperliquid/pricing)
- **适配代价/未知**：testnet 未确认；gRPC 与现有 Workers WS 路径需单独适配验证。1,000 用户选择逐用户流还是全量流本地筛选，要按消息速率测量；25M credits 不等于固定钱包容量。

### 3.3 Hydromancer：测试网明确，有申请制早期支持

- `userFills` 每订阅最多 1,000 地址，含 TWAP fills；会话保留 30 秒重放，超出后 REST `userFillsByTime` 补查。`allFills` 是单独 premium add-on，账户流与全量流不能混为基本费包含项。[流与恢复](https://hydromancer.xyz/data-streaming)
- Starter $300/月 / 500k tokens，超额 $60/100k；Growth $1,200 / 3M，超额 $25/100k；Scale $2,500 / 15M，超额 $10/100k。超额继续服务并收费，大多数 REST 请求 1 token。每档包含 WebSocket 与 **testnet**，连接/订阅/吞吐随档位不同；当前不能确认 Starter 所有场景都承载 1,000 钱包。[定价 FAQ](https://hydromancer.xyz/pricing)
- 免费早期计划由厂商裁量，每月最多 3 个申请；builder-code 项目需提供团队、产品、builder 地址，开始从用户获得 builder 收入后收费。这是可申请优惠，不是已取得的免费层。[早期扶持](https://docs.hydromancer.xyz/readme/hydromancer-for-early-stage-teams)
- **适配代价/未知**：处理 session/cursor、重放与 REST 去重；钱包级计费权重、套餐吞吐、历史保留窗口与分页上限未核实。没有联系厂商，不把订单簿并发额度当成交额度。

### 3.4 HyperliquidRPC：1,000 钱包与恢复应看 Ultra

- 当天直接读取定价页的 Feature matrix / Base price 与官网首页，均为 **Pro $100、Ultra $200/月**；搜索缓存仍出现 $49/$199。本报告采用当天页面标价，不采用首月促销，**未进入 checkout，购买前仍需核对订单**。该次打开结果还列 Pro 25 streams、25 钱包过滤、50 GB/日；Ultra 过滤不限、500 GB/日、最多 6 小时回放。额外请求 $0.25/M、流量 $0.06/GB，超量继续服务计费。月度包含请求数未充分核实。[套餐与超额](https://hyperliquidrpc.com/pricing)
- `StreamSwaps` 带账户地址，服务端钱包过滤后计流量；Ultra 可从最近区块高度回放后继续实时。Quicknode/Dwellir 兼容 gRPC 外形不意味着公共 HL WS SDK 无需改动。[流与重放](https://hyperliquidrpc.com/streams)
- **适配代价/未知**：testnet、独立 `userFillsByTime`、Outcome 完整性、长期历史费用未确认；可能需要区块游标恢复。未来 1,000 钱包过滤与 5 分钟恢复按 Ultra 待验证，已超 $100 总预算，不拿 Pro 标价冒充完整方案成本。

### 3.5 Chainstack：便宜 RPC 不能替代此次 fills

- 官方方法表将 `userFills`、`userFillsByTime`、`userTwapSliceFills` 标为 **Hyperliquid public RPC**，说明这些方法仅能在 HL 公共设施使用。市场文章笼统的 HyperCore 支持不能覆盖这一限制。[方法可用性](https://docs.chainstack.com/docs/hyperliquid-methods)
- Growth $49/月，20M RUs、250 RPS，超额 $15/M RUs。这是其支持的方法额度，不能挪给不支持的 fills；一般主网/测试网 RPC 支持也不能证明专有 fills 可用。[套餐](https://chainstack.com/pricing/)
- 若以后发布自有账户 fills 实时与历史服务，再重新评估；当前无需为本功能购买。

### 3.6 Alchemy：HyperCore 仍有预览与不可调用标记

- HyperCore `trades` WS 标 **private preview**；专用 `user-fills`、`user-fills-by-time` REST 标尚不可调用。`/info` 有 native-compatible 示例，也不能证明专用历史服务和账户限制已解决。[WS 状态](https://www.alchemy.com/docs/chains/websockets/hypercore/streams/trades)、[fills](https://www.alchemy.com/docs/data/hypercore/rest-api/hyper-core-data-api-endpoints/get-user-fills)、[时间补查](https://www.alchemy.com/docs/data/hypercore/rest-api/hyper-core-data-api-endpoints/get-user-fills-by-time)
- 通用 Free 30M CU/月、PAYG $0.525/M CU。HyperCore 成交流适用 method 权重、带宽计费与账户限额未核实，不套用 HyperEVM 便宜报价。[通用价格](https://www.alchemy.com/pricing)
- 待正式开放并明确网络、历史窗口与账单规则后再验证。

## 4. 对 Sigla 的建议

**现在继续免费源受限版；需要扩容时先用真实流量验证 Quicknode Build，再决定是否购买或升级。** 以下是本次调研判断，不代表已采购或承诺这些套餐通过验收。

| 情况 | 建议动作 | 原因 |
| --- | --- | --- |
| 当前 testnet 5 钱包 | 继续 HL 公共接口 | 已有受限验证证据，先完成产品链路 |
| Build 仅超过 80M credits | 按表计算超额，不急着升档 | 例如 100M 只需 $61.40；比 $249 升档便宜 |
| 命中 RPS、并发流或钱包过滤上限 | 对照专用限额升级，或验证全量流后本地筛选 | 多付 credits 无法解除功能上限 |
| 未来 1,000 钱包且坚持总额约 $100/月 | 优先验证 Quicknode Build 的全量流方案 | 标价有余量，但带宽、Workers CPU 与恢复尚无规模实测，不能承诺预算达标 |
| 可接受数据源 $250/月 | 将 GoldRush Professional 列为重点对照 | 1,000 地址共享连接、按连接分钟收费，受全市场成交量影响较小；testnet 与覆盖仍需核实 |
| 想争取免费商业试运行 | 可评估 GoldRush / Hydromancer 的申请制扶持 | 要获批，且 builder 收入可能触发收费，不算永久免费方案 |
| 有更高预算或特殊基础设施要求 | 再比较 Hydromancer、Dwellir；HyperliquidRPC Ultra 条件候选 | 按接口完整性、测试网、恢复与账单实测选择，不能只比较月费 |

作为费用量级对照：GoldRush 单条账户流 30 天 43,200 credits；若每天另对 1,000 钱包各查询一页，合计约 73,200 credits，落在 Professional 的 300k 内，仍付基础费 $250。总用量若达 400k，按超额单价估算为 $327。Hydromancer Starter 若用到 600k tokens，则约 $360。**各家的 credit/token 单位完全不同，不能拿额度数字直接比大小**；这些算例也不证明查询频率或套餐容量适合我们的恢复目标。

这些都是供应商托管的数据 API 服务，可以按 SaaS / 基础设施订阅理解；我们仍要运行自己的鉴权、事件去重、聚合与手机通知后端。当前无须自建 HL 节点，也无须因买数据 API 同时购买 Peering。Quicknode 对 Peering 的定义是为**自己运行的节点**提供稳定的对等节点连接，公开价另为 $500/月且需活跃套餐，自有机器费用也另算，属于另一类需求。[Peering 文档](https://www.quicknode.com/docs/hyperliquid/peering)。

## 5. 切换与采购前的验证


验证账户 fills 与 REST/重放能够对齐，且同 master 钱包从其他客户端成交也收到。仅 Sigla builder 事件不能替代全部本人账户事件。覆盖 perp、spot、HIP-3、Outcome、已执行 TP/SL 和 TWAP slices，以稳定事件键处理两源交叠，以事件发生时间计算 5 分钟 TTL。

记录实际 credits、返回 fill 数、消息数、接收字节、峰值速率、重连次数、补查耗时，采样后再推算 1,000 钱包成本。2,000 台设备主要增加自身投递成本，同钱包应共享数据订阅。

切换集中在服务端数据入口：不同厂商的 WS/gRPC 外层、分页、游标与错误码需适配，再输出相同的成交提醒输入。设备注册、钱包归属校验、聚合、去重、TTL 和 Expo/APNs/FCM 投递不应随着数据供应商重写。保持一个清楚的输入边界即可，当前不预先实现所有厂商或自动切换框架。

采购前应拿一次代表性采样同时回答三件事：所需账户成交能否完整获得；断线恢复后是否赶得上 5 分钟窗口；账单、后端资源和全部环境加起来是否符合预算。尤其要验证两源事件键、重复/乱序、窗口边界、过期丢弃、配额耗尽时的行为。厂商报价相近时，再用这些结果选型。

未验证付费端点、合同 SLA、1,000 钱包负载或真机链路；免费扶持需要获批，标准套餐可能因超额、附加服务及税费增加账单。
