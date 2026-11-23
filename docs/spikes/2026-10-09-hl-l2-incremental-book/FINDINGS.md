# SIGLA-1166 · HL l2 增量盘口只读 spike

日期：2026-10-09。固定代码基线：`5418850215a3d1c38f472315d25351765f7ef0a6`。需求以 Linear 最新 triage `ff55c352-8cfe-4772-b316-baa7015aeeb5` 为准。**Phase 1 研究完成；大佬已批准约0.5s默认l2、故障full慢源降级，Phase 2 正在完成正式实现与验收。本票须等父最终review和全部证据完成。**

结论：公开 testnet `api` 单连接支持官网同款 `l2`，28 个组合、1139 帧中，1111 个 delta 均按官网算法还原；624 次 REST 同权威时间逐档对照全部一致。各组合 20 秒采样间隔中位数 513–536ms。39 个压缩帧同时通过 Node zlib、fflate 和实际 iOS Hermes 解压。需要新增共享的 raw book 深模块，处理同 coin 排他切档、重连首快照和降级；不能只把现有 SDK 方法名替换成 l2。

## 官方文档与当前部署证据

- [WebSocket subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)：`l2Book` 的 fast 给 5 档、slow 给最多 20 档；泛用 `WsBook` 的 0.5s 注释不能推断 slow 频率。该页 `fastAssetCtxs` 说明 base64 → raw DEFLATE RFC1951 → UTF-8 JSON，但**没有定义 l2 差分协议**。
- [Info endpoint / L2 book snapshot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot)：最多 20 档/侧；nSigFigs 为 2/3/4/5/null，mantissa 只与 s5 搭配。
- [Rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)：REST 1200 weight/min、l2Book weight 2；当前取证约 500 weight/min，只读，无账户/签名/下单。

协议补证来自[当前 testnet 官方页面](https://app.hyperliquid-testnet.xyz/trade/ETH)的 [config-B9nbF9py.js](https://app.hyperliquid-testnet.xyz/assets/config-B9nbF9py.js)，SHA256 `c3423553d98bbd38583acacaf2984817e0c0d60b42595b537dab57a4d4fb261c`，2146028 bytes。与此前取证同 hash，但本轮重新下载核验。定位见 [source-evidence.json](./source-evidence.json)，offset 为从 0 开始的 Unicode code-point 位置（Python str，非 UTF-16 / byte offset）。这里的差分解释是**当前部署源码 + live API 实证**，不冒充成文协议保证。

| 位置 | 职责 | 当前证据 |
| --- | --- | --- |
| Foe · 743748 | wire 请求 | `{type:"l2",c:coin}`，非 full 附 s，mantissa=1 省略 m |
| Loe · 743935 | 首帧与差分入口 | 首 `{s:book}`，后 `{u:delta}`；首增量无 prior 不应用 |
| Roe · 744075 | 两侧归约 | l[0]/r[0] bids，l[1]/r[1] asks；delta.s 是可选 spread |
| tM · 744270 | 删与 upsert | r 删除**更新前**侧内 0-based 索引；按价格 Map 替换/插入，bids 降序、asks 升序 |
| Rb · 599963 / Sb · 589469 | 压缩入口 | `{c:base64}` 解成 delta 后变 `{u:delta}`，raw inflate |
| X3 · 1978461 | 官网串归一化 | 官网转金融串为 JS number；Sigla 只用 canonical 十进制串 + BigNumber |
| Ib · 597548 / Lb · 598304 | request/event 路由 | 只按 `l2:coin`，响应不含 grouping descriptor |
| Noe · 741385 / Z9 · 2116279 | 通用市场与默认 | perps/spot/outcome 走同机制；outcome 专门默认与候选仍归 context |

首帧形状为 `{s:{coin,time,levels:[[{px,sz,n}],...],spread?}}`。delta 为 `{u:{c:coin,t,l:[[{p,s}],...],r:[[index],...],s?:spread}}`；压缩外壳为 `{c:base64(raw-deflate(JSON(delta)))}`。full 帧没有 spread，分组帧有 spread；不能把 delta 的 s 当价格 step，不能把 outer.c 与 delta.c 混淆。

r 先删旧索引，再按 canonical price upsert，最后排序。新价格进入头部时，服务端通过 r 显式删除尾档；**官网函数没有客户端 slice 截断**。本轮全链最长 20/侧；有 167 次插入、198 次替换、167 次删除、56 次删除旧尾档。没有观察到零 size tombstone；源码把零 size 仍当 upsert，不能凭 CEX 经验擅自按零删。新 codec 只输出上下文已有 decoder 使用的 coin/time/px/sz，delta 无 n，不能伪造订单数 n。金融值不经 Number。

## grouping wire 映射

| descriptor | l2 wire 增量字段 | REST / slow l2Book |
| --- | --- | --- |
| full | 无 s / m | 无 nSigFigs / mantissa |
| sig:5:m:1 | s:5，无 m | nSigFigs:5，无 mantissa |
| sig:5:m:2 | s:5,m:2 | nSigFigs:5,mantissa:2 |
| sig:5:m:5 | s:5,m:5 | nSigFigs:5,mantissa:5 |
| sig:4 / sig:3 / sig:2 | s:4 / 3 / 2，无 m | nSigFigs:4 / 3 / 2 |

coin 原样传递：ETH、BTC、spot `@1035`（live spot metadata index）、outcome `#230880`（live outcome metadata 中有挂单的市场）。旧审计 outcome 在本轮已无盘口，不能用空盘宣称 20/20 验收。当前 outcome 只有 7/5 档；s2 的 ETH 与 spot 也可能不足 20 个分组价位。需求中的“≥20 档/侧”应理解为保持**20 档上限且不人为降成 5**，不能要求稀疏盘口制造 20 档。

## 独立 differential

`capture.mjs` 使用安装的 SDK 0.33.1：一个 `WebSocketTransport + SubscriptionClient`，通过公开 `client.config_.transport.subscribe("l2",payload,listener)`，与命名 channel 同一底层连接。每轮 4 coins 并行、每个 grouping 至少 20 秒，逐轮等待 unsubscribe。REST 并行请求同 grouping；以 authority `time` 相等为严格匹配边界。没有把异步市场自然变化算作 codec 失败。

采样 2026-10-09，首帧 receivedAt `1791534985889`，末帧 `1791535136004`。1139 个原始 s/u/c 帧完整保存在 [wire-fixtures.json](../../../packages/shared-kernel/src/testing/fixtures/l2-incremental/wire-fixtures.json)，624 个同时 REST 响应保存在 [differential-rest.json](../../../packages/shared-kernel/src/testing/fixtures/l2-incremental/differential-rest.json)，无账户信息。结果见 [differential-summary.json](./differential-summary.json)。

| grouping | coin | 帧 | 压缩 | interval 中位 ms | 同 time 全盘口一致 / REST | 末帧档数 bid / ask |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| full | ETH | 41 | 3 | 520 | 21/21 | 20 / 20 |
| full | BTC | 41 | 3 | 520 | 21/21 | 20 / 20 |
| full | @1035 | 41 | 0 | 520 | 21/21 | 20 / 20 |
| full | #230880 | 40 | 0 | 517 | 21/21 | 7 / 5 |
| sig:5:m:1 | ETH | 41 | 0 | 522 | 23/23 | 20 / 20 |
| sig:5:m:1 | BTC | 41 | 0 | 521 | 23/23 | 20 / 20 |
| sig:5:m:1 | @1035 | 41 | 0 | 520 | 23/23 | 20 / 20 |
| sig:5:m:1 | #230880 | 41 | 0 | 519 | 23/23 | 7 / 5 |
| sig:5:m:2 | ETH | 40 | 4 | 531 | 23/23 | 20 / 20 |
| sig:5:m:2 | BTC | 40 | 8 | 531 | 23/23 | 20 / 20 |
| sig:5:m:2 | @1035 | 39 | 0 | 530 | 23/23 | 20 / 20 |
| sig:5:m:2 | #230880 | 40 | 0 | 527 | 23/23 | 7 / 5 |
| sig:5:m:5 | ETH | 41 | 2 | 528 | 24/24 | 20 / 20 |
| sig:5:m:5 | BTC | 41 | 12 | 529 | 24/24 | 20 / 20 |
| sig:5:m:5 | @1035 | 41 | 0 | 530 | 24/24 | 20 / 20 |
| sig:5:m:5 | #230880 | 41 | 0 | 529 | 24/24 | 7 / 5 |
| sig:4 | ETH | 41 | 0 | 535 | 23/23 | 20 / 20 |
| sig:4 | BTC | 41 | 2 | 536 | 23/23 | 20 / 20 |
| sig:4 | @1035 | 41 | 0 | 536 | 23/23 | 20 / 20 |
| sig:4 | #230880 | 41 | 0 | 536 | 23/23 | 7 / 5 |
| sig:3 | ETH | 41 | 0 | 513 | 21/21 | 20 / 20 |
| sig:3 | BTC | 40 | 4 | 513 | 21/21 | 20 / 20 |
| sig:3 | @1035 | 40 | 0 | 513 | 21/21 | 20 / 20 |
| sig:3 | #230880 | 40 | 0 | 513 | 21/21 | 7 / 5 |
| sig:2 | ETH | 41 | 0 | 519 | 21/21 | 19 / 20 |
| sig:2 | BTC | 41 | 1 | 517 | 21/21 | 20 / 20 |
| sig:2 | @1035 | 41 | 0 | 516 | 21/21 | 15 / 20 |
| sig:2 | #230880 | 41 | 0 | 517 | 21/21 | 7 / 5 |

624/624 REST 均找到同 authority time 的 WS 状态，全部现存档位 px/sz 完全一致；全部同时也找到接收时间 ±1s 内的前三档和全盘口匹配。这是 Node 协议/传输证据，**不替代 web/mobile 渲染 lag AC**。只保留近 1s 窗口不会把稀疏、长期不变盘口当成很快的 UI；后续两壳需独立记录实际 view 投影时间。

三角核验：只读原型差分 → 同时 REST 真值；官网 tM 原函数 → 同时 REST 真值；压缩帧 fflate → Node zlib。官网下载函数经固定 hash 校验后仅执行纯归约函数。price key 先 canonicalize，模拟官网 X3 的“同价同 Map key”，不复制 JS 浮点金融运算。离线可复读自检覆盖全部 624 REST、1111 delta、39 compressed、13 类故障/reset 断言；全套无网络的 `replay.mjs` 通过。

## 同 coin 切档与降级的真实限制

[routing-fixture.json](./routing-fixture.json) 是同 SDK 单连接真实抓帧，不是模拟：ETH s5 与 s3 重叠期间两个订阅都 ack、两个首 s 的梯度不同；随后同 authority time 到达两份不同 u，只有 c/t/l/r/s，没有 request id / grouping。完整 descriptor 做 refcount key **仍不能识别响应属于哪档**。因此单 raw coin 只允许一个 active l2 descriptor；跨 coin 可并行。

串行实证：旧 s5 unsubscribe ack / close-confirmed 后发新 s3 subscribe，收到新 s；主动 SDK socket.reconnect 后首 l2 帧仍是 s。拒绝实证：非法 s5,m3 请求使连接关闭，SDK open reject 为 `WebSocket connection closed`；不能假定所有拒绝都来自 `channel:error`。非法 descriptor 必须本地验证，不能用它作为生产降级探针。

应用的 retain-new → release-old 保持：new 是立即获得的逻辑租约；底层 lane 把它排队，待 old release + unsubscribe ack 后再发新 wire。切档途中撤回的 queued lease 不上线路；旧 generation 帧不进新 book。若两份独立 consumer 持续要求同 coin 不同 descriptor，不能双开，也不能永远挂起；建议在同一 turn 的 release 窗口后报告明确 grouping conflict。当前 registry 每 coin 只有一个选档，因此正常两壳流程不会触发冲突。

追加 [slow-routing-fixture.json](./slow-routing-fixture.json)：full l2Book 与 s3 l2Book 同 coin 并存，收到同 time 的 full 与 grouped 两套快照，没有 descriptor。安装 SDK `esm/api/subscription/_methods/l2Book.js` listener **只按 coin 过滤**，精确版本/路径/hash/行号见 [sdk-filter-evidence.json](./sdk-filter-evidence.json)。这个结论仅指固定 SDK 和本轮 ETH full/s3 抓帧，不泛化所有未来协议/主机。所以默认 grouped l2 视图 + full l2Book 金融输入可以并存；分组视图降到 slow l2Book 不能直接与现有 full feed 双开，否则两者回调混入不同梯度。

**大佬已批准的降级行为**：l2 不可用时，视图会话降到 full slow l2Book，复用既有 `l2Book:coin` 20 档输入，实际 grouping 与控件一起切到 full，降级期间只提供 full option，不改已有持久化偏好。源通过内部 metadata 告知 Module 实际 grouping/mode，context 对外 Interface 形状保持。离场后重新进入可重新尝试 l2。不能把 full 快照贴上原分组标签；不能暂停金融 full feed；不能客户端二次分桶。详见 [已批准的ADR refinement方案](./ADR-0098-REFINEMENT.md)。如必须在降级时仍保留分组，需另选已明确的只读 REST l2Book 轮询或扩大所有 slow consumers 的协调范围；不能默默双订。

## Hermes 与平台兼容性

复用已有 fflate 0.8.3，`apps/mobile/package.json` 已直接依赖 `^0.8.3`，lock 已有 resolver。iPhone 17 simulator `52C9248B-FE16-424D-9AB8-AFE0CBDBAE73` / pro.sigla.mobile / 实际 Hermes，通过 agent-device 的当前 CDP target 回放全部 39 c 帧，与 Node zlib 解出文本逐字相等。结果 [hermes-inflate-result.json](./hermes-inflate-result.json)：Hermes true，DecompressionStream undefined，39/39。局部 IIFE 加载已安装 fflate，不触碰账户、App store 或存储；这是解压能力证据，非 UI freshness 证据。

kernel 正式 import fflate 时必须自己声明 `^0.8.3` direct dependency，不能靠 mobile 的依赖穿透。lock 仅新增 kernel importer 指向既有版本，不新增库/版本或手写解压器。使用 atob → Uint8Array → inflateSync → strFromU8，web/RN 均已有 atob 实测；不依赖 Buffer 或平台 DecompressionStream。生产须给 compressed input / inflated output 设有界限制；上限是客户端保护政策，不冒充 HL 协议保证。

## 复跑

仓库 Node >=22.12，命令从根运行：

```sh
node docs/spikes/2026-10-09-hl-l2-incremental-book/replay.mjs
node docs/spikes/2026-10-09-hl-l2-incremental-book/official-oracle.mjs /path/to/config-B9nbF9py.js
node docs/spikes/2026-10-09-hl-l2-incremental-book/capture.mjs
node docs/spikes/2026-10-09-hl-l2-incremental-book/routing-probe.mjs
node docs/spikes/2026-10-09-hl-l2-incremental-book/slow-routing-probe.mjs
```

`official-oracle.mjs` 不传路径会拉 pinned URL；hash 不同必须失败并重新研究，不能静默换 oracle。capture 会在本目录生成 capture.ndjson；routing 会生成 routing-probe.json；slow-routing 会生成 slow-routing-probe.json，保留冻结的 slow-routing-fixture.json。复跑新证据不要覆盖固化 fixtures，市场生命周期已变化时先从 live metadata 选非空 outcome/spot，记录新 coin，不强求旧快照一致。

Hermes 复跑需 Metro 8081 和同 simulator 的已运行 dev client，按 verify-mobile 接管现有 `default` session：

```sh
pnpm exec agent-device --session default cdp target list --url http://127.0.0.1:8081
pnpm exec agent-device --session default cdp target select <真实 target-id>
node docs/spikes/2026-10-09-hl-l2-incremental-book/hermes-probe.mjs default
```

Phase 1 结果：replay cases28/delta1111/compressed39/REST624/fault13/routing passed；official oracle delta1111/REST624；Hermes39。Phase 2 的生产实现、public-seam TDD、完整测试和实际两壳取证见 [REPORT](./REPORT.md)。

## 研究失败与尚未验证

- 最初直接把官网 tM 应用到 raw 字符串时，“2480”与“2480.0”成为不同 Map key；定位 X3 后修正 canonical 输入，重新执行全部 oracle 和 REST 通过。这是原型对照输入问题，不是服务端 codec 漂移。
- 自检最初要求 delta.s 必填；full 159 个 delta 都省略 spread，改成 optional 后 28 组合全通过。Phase 2 fixture 必须保留此区别。
- Metro 8081 起初未运行，已恢复本仓 Metro；首次 agent-device open 报 DEVICE_IN_USE，复用 default 成功；CDP target 连接后再做 Hermes。CLI 所指 core.md 安装包缺失，使用自身 help 的 runtime eval 合同完成有界局部探针。
- 冻结 PRD（mobile-trade-tab/outcome-order-panel/native-mobile-app）与 GitHub issue archive 按内容检索均已核对；未找到旧档案中的 l2 增量实现要求。旧慢档/本地分组方向不覆盖最新 triage 与 ADR0098。GitHub129 是旧 order-submit 票，不能混作本票 spec。
- 没有 sequence/checksum。可以发现未知 shape、坏压缩、越界、时间回退、首增量无快照；**无法检测未断连接时悄悄遗漏一个仍合法 delta**。依赖 WebSocket 有序可靠交付，close 后清状态、重新首 s；不要宣称 checksum 级完整性。
- 故障自检是注入边界，不是声称线上自然出现；连续失败预算、保护上限、fallback 产品行为是本地政策，已批准并由正式public-seam测试约束。
- Phase 2 已验 testnet 两壳实际视图、iOS Hermes 编译与默认源。父另补 mainnet ETH sig5 Node 只读 smoke（38frames /37compressed /23同time REST，全盘口 canonical 一致）；没有 mainnet UI 或 Android 实机验证。
