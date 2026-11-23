---
status: accepted
date: 2026-08-16
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Hyperliquid-native order-book aggregation

Sigla 的所有 HL Orderbook 采用 Hyperliquid 原生服务端分组：用户选择的稳定身份是 `nSigFigs` 与 `mantissa` 组成的 grouping descriptor，数值 step 仅是 descriptor 在当前 best bid、市场精度和市场类型下的展示投影。选择必须改变实际盘口源的订阅参数与服务端返回的价格梯度；禁止继续对默认精度的有限档位做客户端二次分桶，也不以固定候选列表伪造 parity。

跨 context 的 HL grouping VO、候选原语与 wire codec 归 `shared-kernel/hl-acl`，其中领域上的 `mantissa=1` 在线路上省略；Perps、Spot、Outcome 各自拥有市场政策和订阅生命周期，Outcome 保留官方专门默认与候选规则；widget 只渲染中立 options。偏好按 network 与 raw coin 保存 descriptor，旧 numeric-step schema 直接失效；metadata 或首个 best bid 未到前不生成、不选择、不持久化假档位。

HL 官方文档仍是协议语义判官；当前官方部署 bundle 与 live API/WS 用于补齐未成文的 UI 行为，并以 fixture、wire contract test 与 differential evidence 固化。若文档与可执行 runtime 冲突，必须显式记录偏差并发送 runtime 实际接受的 wire shape，不能产生已知无响应的请求。

每个 context 只发布一个 cohesive Orderbook Interface：调用方传完整市场实体，得到带 `unready | switching | ready | failed` 状态、服务端快照、中立 grouping options 与选择 action 的单一结果；不另开 grouping hook，不让调用方拼 `coin`、`szDecimals`、descriptor 或 storage key。其 React-free 深 Module 隐藏偏好 hydrate、官方默认、best-bid 动态投影、有效 grouping 等价类、generation 防旧帧、选择时清旧快照、retain 新订阅后释放旧订阅以及 storage write ordering；web 与原生 App 只各自渲染相同 Interface。初次进入在偏好 hydrate 后直接订 persisted descriptor，缺省时普通市场订 full precision、Outcome 订 `nSigFigs=3`；首帧再派生候选，只有当前 descriptor 与所有官方候选均不具等效价格梯度时才 canonicalize 到当前最细合法 grouping，禁止无条件多开 bootstrap 订阅。

Parity 不复制 HL 当前官网在失效 descriptor 下的 UI / storage / subscription 脱节。Sigla 把能产生相同有效价格梯度的 descriptor 显式视为等价类，使控件选择与真实快照始终同义；用户主动切档或确需 fallback 时由同一状态提交驱动选择、订阅与持久化，旧 generation 帧永不进入新状态。storage 失败只降级为本次会话内偏好，不回滚已正确生效的 live grouping。

两壳的 composition root 各自只创建一份生产 `SubscriptionClient + HyperliquidTransport`，注入 Perps、Spot、Outcome runtime；三个 context 继续各自拥有 ChannelSpec、解码、市场政策和订阅生命周期。禁止沿用三个 runtime 各自创建 transport 的现状，否则既违反单一 HL WS 铁律，也无法在完整 `{rawCoin, grouping}` channel key 上实现真正的跨 context refcount fan-out。

## Refinement（2026-08-30）

「各 context 拥有订阅生命周期」指各自 runtime 持有独立状态实例，并注入自己的 Channel decode、市场政策与 L2 source adapter；不等于各 context 复制一份领域中立的 registry 机制。Perps、Spot、Outcome 原有三份逐行同构的 market→book Map、consumer refcount、稳定空态与最后离场退订，统一深化为 `shared-kernel/hl-acl` 的 `createHlOrderBookRegistry`。三个 runtime 仍各创建一份 registry，状态不跨 context 共享；kernel 不认识 Perp/Spot/Outcome market，也不做任何领域 decode。此 refinement 与 ADR-0031「机制下沉、状态实例留 context」采用同一判据。


## Refinement（2026-10-09，SIGLA-1166）

大佬批准「约0.5s，故障时未分组降级」。默认盘口视图改为当前官方部署使用的未成文增量 `l2`，保留每侧最多20档；公开文档的 slow `l2Book` 是故障降级源。既有金融 full-precision `l2Book` 输入租约、独立 BBO、订单与 pending 生命周期沿原合同。协议依据及支持边界见 [spike FINDINGS](../spikes/2026-10-09-hl-l2-incremental-book/FINDINGS.md)。这不是 fast5 与 slow20 拼接，也不客户端二次分桶。

每个部署壳的同一 SDK WebSocketTransport 与 HyperliquidTransport 增加一份 HlRawBookSource 机制实例，三个 context runtime 注入它；registry、市场政策和 entity 解码继续留各 context。kernel ACL 只校验/解压原始s/u/c并归约差分链；金融字符串按BigNumber canonical price删除旧索引、upsert与排序，不制造缺失的订单数。正常wire是 `{type:"l2",c:rawCoin,s?:nSigFigs,m?:mantissa}`；mantissa=1省略。

l2响应只有coin，没有descriptor。每coin物理上最多一条l2链；同turn logical retain-new/release-old收敛后，必须等旧SDK unsubscribe ack才发送新descriptor，撤销的queued需求不发送。共享transport的sharedLease复用既有shared机制，末consumer release返回等待pending open及unsubscribe确认的Promise。确认失败则等既有socket的新epoch，必要时让该SDK socket重连，禁止无ack在同连接切档。持续多descriptor冲突明确失败，不双订。不同coin可独立并行。

socket close清codec prior，SDK普通重连仍负责已确认订阅的resubscribe；新epoch从首s重建，不拿旧epoch时间与新首s比较。未确认open因普通close被拒时，按opening epoch区分网络中断与明确订阅拒绝，重试l2，不计协议失败。首增量无prior、未知shape、坏压缩/JSON/金融值、侧形状错误、删除越界/重复、同链s或u时间回退等可识别故障不交付坏状态，清prior并串行重订拿新s。30秒窗口第三次失败或明确订阅拒绝进入full慢源；成功首s不清失败预算，防止持续坏首delta无限循环。首快照等待上限10秒；压缩输入256KiB、固定解压输出1MiB加1字节sentinel，超限拒绝、不发布截断盘口。数值是客户端保护政策，不是HL限额。

降级只能复用既有 `l2Book:coin` full慢源。同coin的full与grouped slow响应也没有descriptor，当前SDK只过滤coin；grouped slow双订会污染金融full输入，证据仅覆盖固定SDK版本及本轮ETH实验，不能泛化未来协议。

raw source给context adapter/Module内部传实际grouping与mode以及connecting信号。首次full降级快照到达时，同一次状态提交发布唯一full option、selectedOptionId=full、实际full snapshot、清pending并恢复live；不得把full贴原sig2/3标签，也不能把full的等价数值step canonicalize成sig5 ID。降级不写session/storage偏好。Module保留requested descriptor，已有retry在fallback时也能显式探测l2；在新首s之前保留full快照与full控件，首s后原子恢复正常候选与原用户descriptor。最后view租约离场清source会话fallback，重入尝试原偏好。full本身失败仍走原error/stale/retry。

对外Interface沿当前已接受的 `status:empty|present`、`feed:idle|connecting|live|failed`、stale和pendingOptionId，覆盖本文早期旧枚举。自洽旧快照同市场保留，pending新档仍按既有renderability挡错标签。不增加壳侧分支、偏好schema或后台常驻probe。

没有sequence/checksum，客户端无法识别仍连着但遗漏的一个合法delta。官网私有协议的持续可用性由真实s/u/c corpus、28组合REST同time差分、官方源码独立oracle、公开codec/source/Module行为测试及两壳只读验收约束；未知未来shape走上述恢复/公开慢降级。fflate复用已安装0.8.3并由kernel直接声明，两壳不依赖Node Buffer或DecompressionStream。
