# ADR0098 Refinement 已批准方案 · 默认增量盘口与可信降级

**状态：Accepted，2026-10-09。** 大佬已明确批准「按推荐方案实现（约0.5s，故障时未分组降级）」。最终决定已并入 `docs/adr/0098-hyperliquid-native-order-book-aggregation.md`。0098 有历史撞号，始终按完整文件名引用。

**实施状态：下列机制已落到 Phase2 本地候选。** 实际代码、测试、两壳 UI 修改与验收偏差见 [REPORT](./REPORT.md)；方案比较保留决策来源，不能当作尚待批准的状态。

问题：默认 `l2Book` slow 约 5s 一帧，盘口最多落后数秒。当前部署官网 `l2` 可在既有公开 API 单连接提供约 0.5s、最多 20 档的增量盘口；28 组合的同时间 REST 对照通过。但增量没有 descriptor 或 sequence，不能把多档位原始帧直接按 coin 混合归约。证据及局限见 [FINDINGS](./FINDINGS.md)。

## 批准决定

1. 盘口视图默认依赖未成文 `l2`，使用当前官网源码、真实 s/u/c fixture、同时间 REST differential、wire contract tests 和文档化 slow 降级共同约束。官网格式/hash 变化需重新研究；运行时未知 shape 进入恢复，不能默默猜字段。
2. 同一部署壳的 `createHyperliquidRealtime` 仍创建一份 SDK `SubscriptionClient + WebSocketTransport + HyperliquidTransport`，并额外创建一份 **HlRawBookSource 机制实例**。三个 context 通过现有 composition-root 对象 spread 注入同一个 raw source；各自 registry/市场政策/领域 decoder 不合并。该实例仅拥有连接级 wire lane 与差分链，不拥有 Market、金融权威状态或全局领域 store。
3. 原始 `l2` 通过安装 SDK 的公开 `config_.transport.subscribe` seam 订阅，复用原 socket，creator 注册 close 生命周期。kernel ACL 只做结构校验、base64/raw inflate、索引删除、canonical price Map upsert、排序和恢复；context 继续生成既有 entity/读投影。金融字符串全程保留、比较用 BigNumber。delta 无 n，不制造订单数。
4. logical channel identity 仍含 wire type + rawCoin + 完整 descriptor。**物理 l2 每 rawCoin 至多一个 descriptor**。retaining 新租约立即返回，协调器等同 turn 旧租约 release、旧 wire unsubscribe ack，再 subscribe 新 descriptor，必须等新首 s 才交付。queued 租约被撤销就不发送；same descriptor 多 consumer refcount；不同 coin 并行。持续冲突的不同 descriptor 给明确 error，不双订、不无限等待。
5. 非视图 full `l2Book` 金融输入仍沿原来的 `l2Book:coin`，不强制迁移。正常视图 l2 与它是两种实际不同 wire，不误共享 key，不更改订单计算、签名或 pending 独立输入租约。
6. 解压器复用 fflate 0.8.3；kernel 增直接 dependency 声明，lock importer 指向已有版本。实际 Hermes 没有 DecompressionStream，禁止依赖浏览器原生流或 Node Buffer；纯 JS 的 39 个真实压缩帧已通过 Hermes 实测。

### 异步关闭 seam

`HyperliquidTransport.shared()` 保留 void release；已增加 `sharedLease()` 的 `{release(): Promise<void>}` seam 来等待 SDK unsubscribe ack。`sharedLease()` 复用 `shared()` 实现，旧 caller 合同不变。release 非末消费者立即完成；末消费者等待 pending open 和 SDK unsubscribe 成功，错误 reject 并按现有 error handler 报告。不用定时 sleep 猜 ack。

HlRawBookSource 各 coin lane 只持一份 raw sharedLease，多份逻辑 consumer 归该 lane；新 descriptor 的 wire open 必须在该 lease 的 release promise 成功后发生。old key 与 new key 不同，不能依赖目前 transport 只保证“同 key closing”的屏障。同 turn 内 retain-new/release-old 收敛后才决定唯一新 descriptor，迅速取消的 queued demand 不触发 subscribe。关闭失败后等 SDK close/new epoch，禁止无 ack 继续同连接切档。transport 继续记录原始帧、做 fan-out，codec 在 ACL 的 raw source，不把重建快照冒充 wsTap 原帧。

## 恢复政策（客户端政策，非 HL 协议事实）

- 每 lane 每次打开有独立 generation。close 时清 codec prior，保持 Module 已有自洽旧 snapshot 与 stale 语义；SDK 重订阅后只从新 s 建立 prior。旧 generation 不应用任何迟到事件。
- 首增量无 prior、raw/JSON/金融字段非法、unknown envelope、删除越界、time 回退等链断裂：不发布坏状态，清 prior，记录 `resync`，串行 unsubscribe/resubscribe 获取新 s。等 time 合法；两侧允许为空。若无法确认旧 unsubscribe，必须等待 socket epoch 变化后再重开，不能同连接交叉 subscribe。
- 每 coin 30 秒滚动窗口最多 3 次 codec 链失败，第三次切 fallback；成功首 s 不立刻清失败计数，避免“s 后首 delta 总坏”的无限循环。订阅被明确拒绝时直接 fallback；单纯网络 close 交 SDK 重连，不立即假定协议不支持。
- 首 s 超时 10s；压缩输入 256KiB、输出 1MiB，超限当链失败。保护集中在 raw source/codec，不散落三 context。**输出在解压过程中实质有界**：fflate 指定固定 out 的1MiB+1 sentinel禁止 resize；TDD 用8MiB高压缩比 payload 验证拒绝而不返回截断 book。数值是客户端保护阈值，不是 HL 限额。
- fallback 本身打开失败就向既有 observer.error 报失败；保持旧自洽快照并按现有 stale/error/retry 语义。释放最后租约清 lane、计数和会话 fallback，重新进入可重试 l2。不新增后台常驻重试或额外连接。
- 不存在 sequence/checksum，无法识别网络仍连着但遗漏一个合法 delta；只承诺上述可识别边界的恢复。

## 已裁决的降级行为

实证 full 与 grouped slow l2Book 同 coin 响应同样没有 descriptor，SDK listener 只过滤 coin。直接降成与原请求同 grouping 的 slow 订阅，会把 grouped 快照送给仍在工作的 full 金融输入。这不能作为可信降级。

**已批准并实施：本次会话降为 full slow 20 档，复用既有 `l2Book:coin`。** raw source 在输出中附内部实际 grouping/mode metadata，HlBookSource 转译到现有 source observer；Module 把 actual grouping 与选中控件同时切到 full，降级期间仅发布 full option；不持久化这次被迫降档、不覆盖用户既有偏好。没有 grouped 标签配 full 快照的窗口。对外 Orderbook Interface 不增加字段/状态值；web 共用 OrderBookHeader 与 mobile 共用 Selector 均增加「仅一个 option 不可切」条件，实际 full 步长照常显示。context 市场默认、正常候选与原偏好保留；离开该市场后重新进入尝试原 descriptor 的 l2。

这改变的是**降级时选档行为**，大佬已批准推荐full慢档降级。两条可行的故障行为如下：

| 行为 | 数据与控件 | AC / 代价 |
| --- | --- | --- |
| **推荐：full20 只读慢档降级** | 复用 full l2Book，实际 id=full，分组暂不可用；保留原偏好并可恢复 | 满足文档化 slow fallback；增加内部实际源信号与降级 options 分支 |
| 明确 failed，等待 retry | 不交付 full 冒充分组，维持旧自洽 snapshot / pending 语义，feed=failed，现有 retry 原 descriptor | 不污染输入且实现简单，但**不满足本票 l2Book fallback AC**；只有大佬明确改变范围才可选，不能作为实现中暗藏的“降级” |

决策时另评估过 REST `l2Book` 同 grouping 每5s轮询，以保留故障时的分组；它增加轮询与依赖接线，偏离 triage slow WS 路线。本次批准 full 降级，没有实施此备选。

### 内部信号与 Module 精确状态转换

当前 normal `createHlBookGroupingOptions` 不含 full，且 `projectHlBookGroupingStep(full)` 与 s5 的有效 step 相同。**不能仅替换 currentGrouping 后沿用当前 equivalent.id 路径**，否则控件仍显示 sig5 并可能触发 canonicalize / preference 写入。

- raw source 输出 `{raw, actualGrouping, mode:"incremental"|"fallback"}`。HlBookSource 继续调用 context decode；内部 source observer 的 `next(snapshot, sourceInfo?)` 增可选第二参，另增可选 `status({feed:"connecting"})` 通知恢复期间。对外 `HlOrderBookState` / hooks / 壳 props 不增加字段。普通测试 source 仍可只传 snapshot；缺 metadata 时按 requested grouping 处理。
- Module 私有地分开 `requestedGrouping`（hydrate / 用户 select 的原始意图）与实际快照/选项 ID 与 `sourceMode`（不再冗余存储无人读取的 currentGrouping）。fallback 不调用 rememberSelection，不写 sessionPreferences / storage。连接恢复 status 只改变 feed；在第一份 full 快照之前，保留原 options / selectedOptionId / old snapshot，继续遵守已有 pending renderability；不会先把旧分组快照贴 full 标签。
- 第一份合法 full fallback 快照到达时，在**同一次 commit**中设置 实际 snapshot/option=full、sourceMode=fallback，并调用 `createHlBookGroupingOptions(bestBid,maxDecimalPlaces,{candidates:[HlBookGrouping.full()],formatLabel:原市场formatStep})`。得到唯一 option `id:"full"`；snapshotOptionId / selectedOptionId 都为 `full`，pendingOptionId 清除，activeStep 由 full 投影，snapshot 更新，feed=live。这个分支直接接受唯一 full option，**跳过 normal 的 step-equivalence/canonicalize/rememberSelection**。即使 full 与 sig5 数值 label 相同，opaque id 仍是 full。
- 降级每次慢快照都沿该分支，options 始终只含 full；select(full) 为 no-op，不写偏好。正常候选里的旧 id 不能从当前控件发出；并不提供把 full 再按本地分桶变回旧档位的动作。
- 恢复触发为最后 view lease 离场后重新进入（source 会话状态清理）、或已有 retry() 显式重试。扩展 retry 在私有 sourceMode=fallback 时也允许：内部 retain request 带 `retryIncremental:true`，以 `requestedGrouping` 开 l2，保留 full 快照/option 直到首新 s；首 s 到达后同一次 commit 恢复 context normal candidates 和实际用户 descriptor 的 selectedOptionId。source 不把一次失败后的模式写永久存储。壳 Interface 不变；本票不新增后台周期性 probe 或新 UI action。
- 若原偏好已不再与市场合法梯度等价，恢复后沿**原有**合法性 canonicalize 政策处理；这与被迫 full fallback 分开。可用的原 descriptor 恢复无 preference 写入，正常用户 select 才写。快速换币/重试后的旧 fallback 帧仍先过 generation 检查，不能把新 l2 状态改回 full。

正式测例需同时断言 `options.map(id)==["full"]`、selectedOptionId/full、current wire full、snapshot梯度、零 preference 写入，以及 retry/重入后 wire 原 descriptor、正常 options/原选择恢复；仅断言价格相同不够。

当前生产 Interface 已演进到 status `empty | present`、feed `idle | connecting | live | failed`、stale 与 pendingOptionId；保持这些实际类型，不按旧 issue 文本迁回 unready/switching/ready/failed。同市场重连继续显示已持有自洽 snapshot，切档 pending 期间仍按已有 renderability 防错标签。

## 完整影响范围与迁移成本

机器检索清单见 [blast-radius.json](./blast-radius.json)，包括 12 个 source/creator consumer 文件、33 个 runtime dependency 测试摆设、9 个 E2E 盘口/fixture 相关文件及 exports/config/docs。清单是需逐项核定的上界：消费既有 runtime contract 的文件只加依赖；无实际 book 行为的测试不改无关断言。

| 区域 | Phase 2 具体变更 | 成本 / 风险 |
| --- | --- | --- |
| kernel `hl-acl/order-book` | 新 raw source 深模块与 codec；改 HlBookSource adapter；Module 接内部 actual grouping/mode，降级 full 不写偏好 | 约 2 个生产模块 + 2 个测试模块，主要复杂度在异步 lane/恢复，按 source public seam 测行为 |
| kernel realtime factory | 创建并暴露同一 raw source；保留现有 subscriptionClient / transport；根 exports 增 raw port 类型 | 一次依赖注入，无新连接、无 SDK 升级 |
| kernel HyperliquidTransport | 增 sharedLease 的可等待 release；shared 的 void 合同保留；pending open / failed close / refcount 回归 | 真实 ack 屏障，修改同一机制，不造另一套 transport；须跑现有 transport lifecycle suites |
| perps/spot/outcome runtime | RuntimeDeps 增 required rawBookSource；createHlBookSource 改接共享 raw source，decode 仍本 context | 3 个 provider 文件，现有根 spread 自动带新依赖；watch.ts 同步接 creator |
| web/mobile composition root | 保持一份 createHyperliquidRealtime；验证 spread 同实例 contract | 不新增 UI 流程；两壳 contract 测试证明 1 connection / 1 raw source |
| testing `FakeSubscriptionClient` + fixtures | 补公开 raw transport seam、真实 channel-wide fan-out、subscribe/unsubscribe ack delay、close/reconnect/error；统一依赖构造 | 33 个现有摆设加 raw source，替换 view 从 l2Book 到 s/u/c 推帧；full 输入断言保留 |
| web E2E mock/reference/recording | l2 的 c/s/m 请求登记和真实 s/u/c fixture；不让 unknown type 静默变空；区分 legacy l2Book | 9 个相关文件逐项检查；现有布局/own-marker/differential 仍跑原用户行为 |
| package/lock | kernel `fflate:^0.8.3`，已有 lock resolver 复用 | importer 增一项，0 新库/版本；两壳 export build 验可用 |
| 文档 | 合入批准后的0098 Refinement；kernel/3context CONTEXT 加默认源、排他切档、恢复/降级事实 | 不改领域术语、不另开 ADR 编号、不处理旧撞号 |

没有 preference schema/data migration，没有后端/API/env 修改，没有金融公式/签名变化。依赖合同带动既有 runtime 测试摆设接线，完整 diff 与验收见 REPORT。上述 blast-radius 清单保留方案阶段的检索来源，不是最终文件数量。

## Phase 2 验收与阶段闸

Phase 1 现在完成协议、同 coin/slow 约束、Hermes 和可复读自检。**Phase 2 已在父 review 通过及大佬批准full慢档取舍后启动，由本唯一实现代理完成。** 不能仅凭 Phase 1 统计把票标 Done，也不能以等待批准代替尚未完成的研究。

正式实现按已授权 public source/registry seams TDD：

1. 真 fixture 的 s/u/c 还原、插入/替换/旧索引删尾、full 无 spread、canonical key，保价/量字符串；与同 time REST 实物比。
2. same descriptor 共订、full l2 与 legacy l2Book 不误共享；同 coin rapid cutover 先旧 unsubscribe ack 再新 subscribe，撤销 queued 不发；旧帧不进入新代次；持续冲突显式失败。
3. 第一个 u、坏压缩、unknown shape、越界、time 回退，清 prior + 新首 s 恢复；连续失败有限降级；确认拒绝降级；网络 close 新首 s；fallback error/retry/最后租约释放。
4. 默认及 fallback 都不污染 full 金融输入；fallback metadata 与 full option 同时生效、不覆盖 preference；20 档能力保持，稀疏市场不造档。SIGLA-1165 / pending 执行输入租约生命周期回归。
5. regular 单测/包类型检查；最终 root `pnpm typecheck` 唯一52项目 gate、affected full suites 一次、`pnpm react-doctor --scope changed`、两壳编译；本方案涉及 root runtime 注入/shared Playwright fixture/global mock，按 web AGENTS 第3层跑 **full deterministic E2E**，不能只 trade 组。
6. live testnet web 与 mobile 各记录至少20s：默认 source interval 中位≤0.6s、实际 view 顶3与同 grouping REST lag 中位≤1s；切group/币记录发送的 wire 数量与同一 socket。Hermes 解压证据不能代替 native view 验收。
7. 默认模式、resync、fallback、failure 用 dev 日志或现有 wsTap 可观察：包含 type/coin/descriptor/mode/reason/generation，不含账户/密钥。只有父 review + 全部必要 AC 完成后才由父勾 AC/证据comment/Done。Phase 2 本地提交 develop；无 push/deploy/tracker，由父完成最终review与Linear。
