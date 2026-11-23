---
status: accepted
date: 2026-09-09
supersedes: []
amends:
  - 0107-order-ticket-controller-as-trading-context-order-interface
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0115: 交易运行时独立于展示调度

状态：Accepted（2026-09-09，设计已接受，尚未实施）。用户在设计讨论中确认真机性能目标、永续与现货范围、展示合并预算和按动作判断输入就绪的规则。

Mobile 交易页的运行测量捕获了重复的 JS 长时间阻塞，代码存在整份盘口和 ticket 向大块 UI 传播更新的路径。交易命令还可能使用最近一次 React 渲染捕获的数据；直接限制展示刷新，会把展示延迟带入命令校验。因此将交易状态接收、领域派生和命令执行放在 React-free 运行时内，React 只订阅成品读切片，展示拥有独立的发布预算。

本决策部分替代 [Order Ticket Controller ADR](./0107-order-ticket-controller-as-trading-context-order-interface.md) 决策 1、3 中“单次 hook 返回整份动态 ticket、hook 从 React 订阅组装提交输入”的实现形态。一个深 module、唯一编辑写口、领域裁决内聚继续成立；[TradingWriteAction](./0108-trading-write-action-as-the-single-write-interface.md) 继续是壳的唯一交易写接口。[状态分层 ADR](./0015-state-management-layering.md) 的细粒度读取和写侧派生原则继续成立。

## 运行时与读接口

Perps、Spot 各自拥有运行时状态和市场规则，跨 context 只共享中立机制。公开下单模块提供稳定的 controller/订阅句柄，以及按用途选择的成品视图；其内部 draft、reducer、repository 和金融判据保持封装。Context 可以传递稳定句柄，不承载整份高频变化结果；昂贵计算由领域读模型/calculator 实现，在依赖变化时计算一次，selector 只廉价取值。

每个读切片的依赖和输入版本明确，同一份本地派生结果原子发布，选中值不变时保持引用稳定。数据与命令按适用的 network、账户、context、market 隔离；实例失效后旧回调和异步结果不得写入新实例。公开市场数据仍可按其真实键共享，不因账户切换重复建立相同公共订阅。网络继续遵循其既有生命周期契约，本次不引入热切网。

这里保证本地派生的一致性，不承诺取得 HL 跨 channel 同区块的原子快照。不同 channel 的快照、稀疏 delta 和交易事件按各自协议处理。[HL 订阅文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)

## 展示发布与业务需求

可被更新快照替代的中间画面允许合并，默认及时发布，高负载时主动引入的额外等待最多 100ms。预算从第一次等待开始，后续消息不能无限重置截止时间；每个展示切片的待发布快照和调度任务有界，隐藏或销毁时释放任务。

成交、订单事件和 delta 先完整地按领域语义处理，再合并展示；积压与重连需要可验证的恢复策略，不使用丢事件或无界缓冲来满足展示预算。100ms 不是数据过期阈值，也不是交易所到屏幕的端到端延迟保证。

数据需求由实际使用者持有。隐藏页面暂停显示更新，无使用者的公共行情可释放；账户同步、进行中的提交和 Chase 各自持有必要需求。页面 blur、sheet 遮挡、App inactive/background 分别处理，保留 [Chase 生命周期](./0103-chase-order-client-resident-trading-process.md) 的既有语义。恢复后按对应流的快照与事件契约重建状态。[HL 连接说明](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket)

> **已被 [ADR-0148](./0148-mobile-sheet-occlusion-is-measured-coverage-not-open-state.md) 撤销（2026-09-27）**：本段的确认帧例外与上段「sheet 遮挡」的判据一并改写——遮挡按 sheet 实际盖满判定，半高 sheet 不停展示；隐藏只剩真看不见，确认帧不再需要。下面原文仅作历史记录。

展示暂停只作用于行情、账户等被动输入，不能吞掉用户主动编辑草稿的确认帧。成功改变草稿的命令同步发布一次最新成品 snapshot，使 sheet 等当前交互消费者可在关闭前确认新状态；这不恢复隐藏页面的持续输入租约。

## 命令执行与动作输入就绪

命令直接读取交易运行时最后收到且属于当前有效实例的输入，不读取受展示调度控制的视图或最近一次 React render 闭包。用户点盘口仍回填所见档位；确认请求绑定其用户意图、账户、市场与方向，确认返回后对同一意图重验授权和必需输入，不能悄悄提交另一份草稿。准备好的执行参数与确认意图的对应关系可追溯，任何改变用户确认含义的情况都使该确认失效。行情或账户数据正常更新本身不使确认失效，也不要求源版本完全相同；保持已确认意图，用最新必需输入重新裁决，市价单执行参数按所属 context 已有的价格与滑点语义重建。

每个动作检查自己的必需输入，区分必需与可选数据。缺少必需输入只阻止对应动作并说明原因，草稿仍可编辑；满足自身前提的撤单仍可执行。账户级“交易就绪”签名能力保持统一，动作输入就绪是其后的另一项判断。显示落后不成为命令门控，报价不变化也不被当成断流证据。[HL 心跳](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)、[撤单协议](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-order-s)

动作在首个异步等待前取得自身 pending 所有权，防止连续点击产生同一动作的重复执行。已发请求继续在原身份下跟踪结果，展示暂停不撤回请求。有 cloid 的订单在结果未知时继续按原 cloid 恢复；TWAP 等无 cloid 动作保持自身既有的 unknown/reconcile 语义，不能盲目重发。交易所仍是最终执行权威。

## 取舍与影响

- 接受运行时依赖、版本和生命周期的显式设计成本，换取命令正确性独立于 React 调度、展示工作量可被预算和验证。
- 接受最多 100ms 的主动展示等待，保障交互与能耗；领域事件处理和命令输入不随之降频。
- Compiler、动画库升级和原生热点组件作为独立测量项。它们不能代替减少无效工作，也不因现有代码数量而被排除。
- 首轮覆盖 mobile 永续与现货已有交易面；共享接口变化同步迁移 web 消费者并回归正确性，公共类型变化涉及的其它消费者也需验证。市场领域不合并，不借此新增交易产品能力。
- 本次不裁决 [仍为 Proposed 的 trading-kernel 拆包案](./0113-trading-kernel-package-and-shared-kernel-admission-rule.md)，包搬迁不作为性能修复前置。

实施阶段、直接交互测量、真机 30 分钟验收与完成条件见 [实施计划](../specs/2026-09-09-mobile-trading-performance-design.md)。设计记录不等于性能验收通过。

## 修订（2026-09-27）：sheet 遮挡不是「隐藏页面」

上文「这不恢复隐藏页面的持续输入租约」里的**隐藏**只指页面失焦（切走 tab）与 App 进后台，**不含 sheet 遮挡**。首轮实现（SIGLA-578）把票据的输入租约挂在展示需求上，任何 sheet 一开就退订票据输入并清空已到手的帧——含 `(user, coin)` 的 `activeAssetData`，graceMs 为 0，当场 teardown。关掉 sheet 或从下单区点「调整杠杆」时，要白等一轮 WS 往返（mobile 实测命中 800ms 预取超时）。被 sheet 盖住的交易页仍是这些数据的实际使用者，按本 ADR「数据需求由实际使用者持有」本就不该释放。

裁决：

- 下单票据（perps / spot）与交易页行情 hook 一律收 `MarketDataDemand`：`data` 管输入订阅，`display` 管展示发布。sheet 遮挡 = `{ display: false, data: true }`——只冻结被动展示，订阅与已收到的数据保留，恢复展示即发布遮挡期间的最新值。
- 持有 / 监听两根轴的接线收敛为 shared-kernel 的中立机制 `createInputDemand`，两个 context 的票据运行时共用，不再各写一份。
- 编辑器所有权交接不变：仍只在真正显示时接管；但被 sheet 盖住时挂载的实例（如在市场选择 sheet 里换币）先持有输入订阅，接管时零等待。
