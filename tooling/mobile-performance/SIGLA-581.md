# SIGLA-581 两壳交易正确性合流验收

SIGLA-571～580 的产品代码在 `develop@6d0a360b5` 合流。本票没有新增交易能力或修改运行时代码，只为这一固定候选补齐可执行的 50 条用户故事证据账本、重新执行自动化闸和两壳实际验收，并如实保留物理设备、签名 Release 与未覆盖动作矩阵的缺口。

## 候选与证据口径

- 产品源码：`6d0a360b5`（SIGLA-580）；本票之后只新增报告、JSON 证据和证据契约测试，未改变 App bundle 输入。
- 账本：[SIGLA-581-candidate.json](./evidence/SIGLA-581-candidate.json)，按 `real` / `synthetic` / `partial` / `omitted` 逐条覆盖父票 1～50；对应 Node 测试拒绝缺号、重复号、空证据、未知等级和把物理真机故事标成 real。
- `real` 只表示候选的真实 Web/Mobile 壳、真实 testnet 或真实 simulator 已完整覆盖该条故事本身；它不自动等于物理 iPhone 或 30 分钟性能通过。
- 原始证据不提交账户信息、密钥或大型二进制。Mobile Maestro 可复核目录为 `/Users/ziyi/.maestro/tests/2026-09-10_022318`（盘口）、`/Users/ziyi/.maestro/tests/2026-09-10_022507`（入口模式）、`/Users/ziyi/.maestro/tests/2026-09-10_023119`（生命周期）、`/Users/ziyi/.maestro/tests/2026-09-10_023225`（确认摘要）、`/Users/ziyi/.maestro/tests/2026-09-10_023453`（testnet Limit 写闭环）与 `/Users/ziyi/.maestro/tests/2026-09-10_024209`（Release smoke）；Release App 位于 `/tmp/sigla-581-release/Build/Products/Release-iphonesimulator/SiglaMobile.app`。
- Web 最终 Spot TWAP 失败 artifact 保留在 `apps/web/test-results/`，BTC 页面截图在 `/tmp/sigla581-web-btc.png`；完整 10 场景 stdout 未另存为独立文件，因此下文只保留当次结果摘要并将 Web 判为 partial，不把摘要冒充完整 raw archive。

账本汇总：2 real、24 synthetic、20 partial、4 omitted。物理 iPhone 17 / 30 分钟相关的 3、42、45、46 为 omitted；1、2、4～7、9、10、12、13、16、43、44 等只能是单市场实测、simulator 或 fixed-input partial。

## Hyperliquid 协议核对

本票不改协议实现，但合流判定重新以官方文档核对以下事实：

- WebSocket 订阅首包/快照、增量与精确退订依据 [WebSocket subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)；长时间无更新不能自行等同断线，心跳与超时依据 [Timeouts and heartbeats](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)。
- 下单、撤单、TWAP 与 builder code 的 action 形状依据 [Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint) 和 [Builder codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)。普通订单可以携带 cloid，撤单可按 oid/cloid；TWAP 使用 `twapId`，不能虚构 cloid 恢复能力。
- 丢失回执后的权威查询依据 [Query order status by oid or cloid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)；不会因为客户端超时盲目重发。
- 订单类型/TIF 语义依据 [Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)，Agent Wallet 与 nonce 边界依据 [Nonces and API wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets)。账户权威读仍归 Master Wallet，API Wallet 只承担签名。

## 自动化正确性

公开 Order Ticket Controller 与 `TradingWriteAction` 是本轮 TDD seam。证据测试先因候选账本不存在而红，随后加入 50 条账本转绿。合流定向回归：

- Perps `placeOrderReplay.integration.test.tsx`：30 tests 通过。
- Spot `placeOrderReplay.integration.test.tsx` + `SpotOrderTicketRuntime.integration.test.tsx`：26 tests 通过。
- Mobile `TradeLifecycle`、Chase 与 context 接线：22 tests 通过。
- `node --test tooling/mobile-performance/*.test.mjs`：21 tests 通过（含新账本 2 tests）。

上述覆盖确认期间输入/授权变化、首个 await 前取得 pending、防双击、A→B→A/旧实例迟到、丢失 ack 后按原 cloid 查询、不重发、TWAP 无 cloid 的 unknown/reconcile、页面隐藏后的结果归属、断线快照/重复/迟到，以及 Chase 的 inactive/background/foreground 规则。它们是 deterministic/synthetic 证据，不冒充真实交易所写入。

## Web 真实接线与 testnet

候选在本地 testnet Web 实际显示 BTC perps 与 PURR/USDC spot 的实时盘口、Price/Size/Total、订单字段和账户面板；点击 spot 盘口价格成功回填。真实写 E2E 使用仓库受地址守卫保护的 testnet 开发账户，未输出私钥：

- 通过：attached TP/SL 三腿下单，cloid→oid 后精确撤单；BTC market 开仓后按实际仓位精确平仓。
- 部分：普通 Limit 实际挂单并撤销 oid `59722874961`，但 Order History 在 60 秒内仍为 0 行，故历史权威回读断言失败。
- 未执行到写入：lost-ack/orderStatus、Quick Order、BTC Scale、Spot Scale、Spot TWAP、四类 Trigger、BTC TWAP 的新浏览器上下文在 90 秒内停留 Loading/账户解析，第二次单跑 Spot TWAP 仍相同。
- 清理复核：套件结束后 Hyperliquid InfoClient 返回 `openOrders=[]`、BTC position `0`、`twaps=[]`。

所以 Web 的下单/撤单/确认/恢复真实接线是 partial，不能把 2 个完整通过、1 个写成功但 UI 回读失败的场景说成整个动作矩阵通过。开发控制台还保留空 `src`、Lit dev、WalletConnect 重复初始化及 TradingView overlay formatter 的既有 warning/error；本票未扩范围修复。

## Mobile 实际验收

iPhone 17 simulator / iOS 26.5 的最终 Debug dev-client 运行了真实 Mobile 壳：

- `sigla-473-order-book-fill`：通过。覆盖 Perps 的 Price/Size/Total、quote/base 单位、盘口点价与累计量 sheet，未出现 NaN/Infinity。
- `sigla-485-order-entry-mode`：通过。覆盖 single/dual、方向切换、冷重启持久化与恢复 single。
- `sigla-578-display-lifecycle`：通过。Perps/Spot 各自覆盖 settings sheet、tab blur/return、background/foreground 后恢复。
- `limit-submit-cancel`：通过。testnet 真实确认、签名、远价 Limit 挂单、Open orders 回读、Cancel All 确认与撤单完成；结束时 UI 确认无可撤订单。
- `sigla-488-confirmation-summary`：Market Buy 与 Sell 的 IOC / Reduce only=No 确认摘要通过；依赖预置 BTC long 的 cleanup 场景因候选账户 BTC 仓位为 0 未出现确认 sheet，未执行最终 Confirm。
- `sigla-580-interactions`：价格/数量输入通过，滑杆 100% 断言失败；该次运行处于未登录、可用余额为 0 的状态，领域 `applySizeRatio` 合法 no-op，不能据此判产品回归，也不能记通过。
- 旧 `sigla-463-spot-trade-roundtrip` 从已停留 Trade 的 App 状态起跑，虽画面可见 Spot tab，却因起手假设 Markets 页而找不到 `market-mode-spot`；专用 SIGLA-578 flow 只覆盖相关 lifecycle，不能替代 Spot roundtrip、盘口与读回，故旧 flow 仍记失败且不修改跨票测试。

Mobile 因而只取得一种实际写动作（Perps Limit）的完整 testnet 闭环；Scale、TWAP、Trigger、Market 等多动作以及 Spot 写入没有完整 Mobile 实签证据，AC4 不能勾选。

## Release 候选

Xcode 26.6.0 在当前候选上重新完成 unsigned `Release-iphonesimulator` build，日志明确 `React Compiler enabled`，Hermes bundle 为 bytecode v96。实际覆盖安装后运行 `sigla-580-release-smoke.yaml`，Perps/Spot 的价格、数量和 sheet 关闭/重开全部通过。

| 身份 | 值 |
| --- | --- |
| Bundle | `pro.sigla.mobile` 1.0.0 (1) |
| 设备 | iPhone 17 simulator / iOS 26.5 |
| `main.jsbundle` SHA256 | `60eb4df5a276f54781eb9298b602f3f2bf78b45f06152592c62510fae6db7fc4` |
| universal simulator executable SHA256 | `016f52d75f9263a94b1be73c2c068d359d1f410f67f8add52b94547df01ff686` |

该产物可安装到 simulator，但未签名且不是 iphoneos 产物；因此“实际可安装的原生 Release 候选”只取得 partial 证据。依赖版本与 Compiler 覆盖沿用同一产品源码的 [SIGLA-579 报告](./SIGLA-579.md)，并由本次全新 bundle 重证开关生效。

## AC 与 blocker 结论

| AC | 结论 | 说明 |
| --- | --- | --- |
| 1 | 满足 | 50 条账本完整且由测试守护，不将 tracer 冒充全覆盖。 |
| 2 | partial | 两市场输入、sheet 和 lifecycle 有实测，Perps 另有盘口与确认；Spot 盘口、滑杆、全部订单类型及仓位/挂单矩阵未全覆盖。 |
| 3 | partial | Web 真实连接与部分写闭环成立；历史回读和多动作上下文启动失败。 |
| 4 | 未满足 | Web 和 Mobile 都有实际 testnet 写；Mobile 仅 Perps Limit，Web 也未跑完全部改变动作。 |
| 5 | 满足 | 确定性故障矩阵覆盖确认竞态、防重、旧实例、lost ack、cloid/no-cloid。 |
| 6 | 满足 | 架构闸与集成测试核对最新命令输入、无整票动态广播/兼容层、无双写，并覆盖隐藏页与 Chase。 |
| 7 | partial | 类型/lint/测试/Doctor/构建执行；真实 UI 的上述失败有明确边界，不写作全绿。 |
| 8 | partial | unsigned simulator Release 已固定身份并安装冒烟；缺签名 iphoneos Release。 |
| 9 | 满足 | 本报告完整记录结果与局限；未发布、未 push、未执行 TestFlight。 |

当前 Linear blocker：SIGLA-577、SIGLA-578 为 Done；SIGLA-579、SIGLA-580 仍 In Progress，且它们各自保留真机/最终证据缺口。父级基线/真机票 SIGLA-572 也仍 In Progress。依赖未完成没有阻止本票实现所有安全工程范围，但使 SIGLA-581 必须保持 In Progress。

## 最终工程闸

- `pnpm test --env-mode=loose`：24/24 workspace tasks 通过；本轮实际重跑的 Mobile 为 162 files / 1169 tests。Vitest 仅保留 TypeScript sourcemap 缺失的存量 warning。
- `node --test tooling/mobile-performance/*.test.mjs`：21/21 通过，确保 Turbo 未纳入未跟踪新测试的缓存不被误报成最终证据。
- `pnpm typecheck`：3414 个源文件 / 48 个项目，零漏检、零错误。
- `pnpm lint`：20/20 tasks，0 error；各包存量 warning 未扩大。
- `pnpm arch:headless-purity`、`pnpm arch:order-ticket`、`pnpm arch:trading-write-fixtures`、`pnpm arch:tooling-bucket-fixtures`：全部通过；写接口 fixture 为 7 red / 3 green，tooling fixture 为 7/7。
- `pnpm react-doctor --scope changed --verbose`：exit 0；按 `develop → main` 扫描 850 个文件，报告 82 个跨票既有 warning、score unavailable。本票未改 React 源码，不把这些 warning 归因或顺手修改。
- Xcode unsigned `Release-iphonesimulator` build / install / final smoke：通过；依赖/React Native 的编译 warning 保留为存量边界。
- `code-review` 双轴复审：Standards 与 Spec 均为 0 finding；初审发现的失效来源路径与三条过度分类已修，并由路径存在性测试与最终账本守护。

## 明确遗漏与后续入口

- omitted：目标物理 iPhone 17、签名 iphoneos Release、30 分钟两市场热状态、P95/CPU/内存/功耗前后对照；这些属于 SIGLA-572/582 的设备条件与最终长跑。
- partial：Mobile 多动作和 Spot 实签；Web lost-ack/Quick/Scale/Spot/TWAP/Trigger 最终候选复验；Web Order History 回读；签名 Release 的登录/账户 readiness。
- 没有 mainnet 写入、生产部署、push 或 TestFlight；不能从 simulator 冒烟推导真机性能、温升或能耗通过。
