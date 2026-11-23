# Decisions Log — trade-core 退役

执行中产生的重要决策（ADR-lite）。按时间倒序。来源：2026-06-08 `/grill-with-docs` 会话。

---

## D-208: ④⑤⑥ 是签名关键路径的 live-gated 重建，非机械 repoint (2026-06-08)

**Context**: 执行 ① ② ③（headless 全绿）后深读 ④ 发现：`@sigla/hyperliquid-auth` 整包是**建在 trade-core 之上的 facade**（`HyperliquidAuthProvider({ tradeCore })`、`createOnboardingCoordinator(tradeCore)`、从 trade-core 引 WalletState/WalletSource/asAddress）；`@sigla/account` 的 useTradingGate 又建在 hyperliquid-auth 上。HyperliquidClient 是 300 行 god object（Info/Exchange/Sub + nonce + clock-skew + builder 注入 + master/agent 钱包管理）。
**问题性质**：④ 不是「翻 provider」，而是把 approveAgent（master 签）/ approveBuilderFee / WalletState 派生 / nonce / clock-skew / 钱包身份管理迁进 @sigla/account 的跨 3 包**签名关键路径重建**。
**Options considered**:
- A: 无 testnet 下做全量 headless 重建（typecheck+迁单测验证），承担签名码不可运行验证的风险
- B: 停在 live-gate——①②③ 已交付且全验证，④⑤⑥ 留给 testnet write-then-run 会话，按已细化的 plan/decisions 执行
**Decision**: 待用户裁决（风险偏好属用户）。工程立场推荐 B：项目 #1 硬规则明令「HL 签名/协议码必须 testnet 验证，凭记忆=默认错误」，D-004 事故证明错配置直接连/签生产；ADR/CONTEXT-MAP/plan 三处均把 ④⑤⑥ 划为 🔴 live-gated。无运行验证的签名核重建即便 typecheck 绿，仍有高概率 brick 全员交易，是不可逆灾难。
**Consequences**: 选 B → trade-core 代码级删除推迟到 testnet 会话；①②③ 已把 trade-core 被消费面显著缩小、live-gated 边界变干净。选 A → 需在最高风险路径做最大化单测覆盖 + 显式标注 live QA gate。

## D-207: parity oracle `_fallback` 处置延后到删包闸门 (2026-06-08)

**Context**: trade-core `infrastructure/hyperliquid/_fallback` 是 HL 协议 parity oracle（测试对账用），删包时需有去处。
**Decision**: 不在前期决定；步⑥处置时按「perps 是否仍需 parity 对账」定迁移（shared-kernel/perps test 夹具）或随包删。
**Consequences**: 留作删包前的最后一个 open question，不阻塞①~⑤。

## D-206: 网络 seed 换主是删脊椎的前置 gap (2026-06-08)

**Context**: `networkConfig.seedDefaultNetwork(appNetwork)` 现在只在 `TradeCoreProvider` mount 时调用，把 shared-kernel 单例播种成 testnet。这正是 D-004（trade-core/shared-kernel 双单例导致 testnet 连生产）事故的同一面。
**Options considered**:
- A: 脊椎拆解时顺带把 seed 移到新 auth provider
- B: 独立的轻 `NetworkBootstrap`（apps/web 启动处 / `__root` beforeLoad）显式 seed，与 auth 解耦
**Decision**: B。seed 是壳级 bootstrap 关注点，不该绑死在 auth provider 生命周期里。
**Consequences**: 步4.1 显式任务；漏做 = testnet 连/签生产，最高优先级 live-gate 回归项。

## D-205: nonce 单调 + clock-skew 归 @sigla/account (2026-06-08)

**Context**: 删 `HyperliquidClient` 后，谁做 nonce 单调分配 + 时钟偏移守卫？
**Options considered**:
- A: 留 perps exchange repo
- B: 归 account——shared-kernel `createExchangeClient` 已设计 `nonceManager: () => number` 注入口，注释明写「Account context 唯一源」
- C: 进 shared-kernel
**Decision**: B。签名身份/nonce 是 Account（Supplier）的不变量，与 TradingSigner 同源；shared-kernel 已留好注入口。
**Consequences**: 步4.0 前置任务——account 尚未 materialize nonceManager+clock-skew，删 HyperliquidClient 前必须先填。

## D-204: hyperliquid-funding 并入 @sigla/funds（非 perps），且溶解不改名 (2026-06-08)

**Context**: 根 CLAUDE + CONTEXT-MAP 原写「hyperliquid-funding 并入 perps」。审计发现这是**术语混淆**：包名的 "funding"=入金执行，perps 的 "Funding"=资金费率，两者无关。
**Options considered**:
- A: 按文档字面归 perps
- B: 归 funds + 改正文档
- C: deposit 计算进 shared-kernel，executor 进 funds
**Decision**: B。deposit/withdraw 是 Funds Movement 领域（funds/CONTEXT 已明订「所有充值入口必走 Universal Modal」），且现实现正是 funds Plan B 的「HL Bridge 原生入金」。`toUsdcUnits`/min-$5 只在 funds-movement tx 编码用（perps 下单不碰 USDC base units），按 YAGNI 不进 shared-kernel。包不独立存在 → 溶解进 funds 垂直切片。
**Consequences**: 已改正 CONTEXT-MAP + 根 AGENTS/CLAUDE 的错挂；perps 那行只留「资金费率」。步③落地。

## D-203: candle 归 shared-kernel「领域中立原语」第三桶 + 修订 ADR-0008 (2026-06-08)

**Context**: TradingView datafeed 的 candle 能力（candleSnapshot/subscribeCandles/Candle/CandleInterval）退役时归哪？与 ADR-0008「kernel 不做领域解码、各 context 自解码」有表面张力。
**Options considered**:
- A: perps publish candle（candle=被解码 channel）
- B: shared-kernel（candle=领域中立原语）
- C: 直绑 raw client 在 apps/web 自解码（违薄壳）
**Decision**: B，且修订 ADR-0008。ADR-0008 原「连接/语义」二分漏了第三类：**领域中立原语**（机械解码、无 context 专属判断，如 candle/价格格式/Money）。candle 是 per-coin per-subscription、无 F1 式过滤、TV 价格走 symbol info 不依赖 PerpMarket → 是中立原语，进 kernel **不重开**被否决的 option 2（option 2 是把 position/margin 投影推进 kernel）。
**Consequences**: ADR-0008 已加 Amendment（三分法 + 判据）。步②落地：candle 进 shared-kernel `market-data/`，datafeed 适配器留 apps/web/trade。

## D-202: 退役顺序 = 先 headless 后 live 逐层削 (2026-06-08)

**Context**: 整体退役如何排序、删包闸门在哪。
**Decision**: ①headless repoint → ②candle(headless+轻 live) → ③funds 溶解(半 headless) → ④auth 脊椎(live) → ⑤perps cutover(live) → ⑥删包。headless 与 live 改动严格分开，出事易二分定位。
**Consequences**: ① 今天零风险可做；live-gated 集中在 ④⑤；审计表明活消费点高度集中在 `apps/web/src/app/auth/` + 两 hook + TV chart，面窄。

## D-201: trade-core 长期不应存在（确认退役方向，非重新 litigate） (2026-06-08)

**Context**: 「trade-core 还需要存在吗」。
**Decision**: 不需要。它是 strangler-fig 转发壳——shared-kernel 接管技术原语（NetworkConfig 已同实例）、perps 镜像 domain、hyperliquid-auth+account 建好 auth 缝。无任何东西无家可归；删包只差 live cutover + funds 小建。CONTEXT-MAP 早已定性为「待退役 legacy/cutover 残留」，本计划是执行而非重新决策。
**References**: CONTEXT-MAP 落地状态段；ADR-0007（context-per-package）。
