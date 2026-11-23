# SIGLA-573 永续订单运行时证据

实施分支为 `develop`，起点 `dac7e2ac4`。大文件位于 `/Users/ziyi/sigla-evidence/SIGLA-573`；本文记录接线、证据入口与测量边界。真机 iPhone 17 的 SIGLA-572 阻塞不作为本票工程阻塞；本票原生入口使用 iPhone 17 / iOS 26.5 simulator。

## 接收与所有权

| 命令输入 | 命令实际读取的位置 | 展示暂停时的行为 |
| --- | --- | --- |
| mid / mark | `assetCtx.receivedFor(coin)` | WS 解码回调同步写入，早于旧 rAF |
| 容量 / 杠杆 / margin mode | `tradeCapacity.receivedFor(user, coin)` | 同上，保持原权威模式优先级 |
| BBO / Chase 定价 | `bbo.receivedFor(coin)` | 原种子与 WS 覆盖规则不变；Chase 也读即时值 |
| 深度估算 | `l2.receivedFor(coin)` | 独立于展示合帧；是否必需由原 resolver 判断 |
| 账户 / fees / abstraction | 原接收回调更新的 QueryClient | 命令直接 getQueryState/getQueryData，未经过 React 镜像 |
| 缓存模式 / Chase 并发 | 原 store / runner 的同步快照 | 不读 hook 返回的最后一次渲染值 |

该链路不使用 allMids，因此没有改动 MidsFeed。CoinFeed 的订阅、引用计数和释放保持共用；latest 消息只 reduce 一次，再分别同步发布接收值、按既有 rAF 发布展示值。退出实例后的旧接收回调被拒绝。

`application/order/ticket/PerpsOrderTicketRuntime` 与 `orderTicketState` 拥有唯一 draft/dispatch/submit；旧 controller 只是适配。全部现有订单类型复用原 resolver、reducer、OrderSubmitter、OrderSession 和 ChaseRunner。确认捕获草稿修订与身份，普通输入更新只重新裁决；执行参数在最终裁决处绑定。同步 pending 覆盖确认等待，executing 只覆盖实际写入/恢复，防止确认按钮误禁用。

AuthSession 接收层代次进入 runtime 身份，A→B→A 不共用新旧 draft/status；旧请求继续归原身份。未改变 cloid 恢复、TWAP unknown、签名授权条件、金融公式或展示调度。

## 公开回归

`contexts/perps/src/headless/actions/placeOrderReplay.integration.test.tsx` 从包根装配真实 provider/controller/action，仅替换 SDK 网络、钱包与确认宿主：

- 限价、市价、Stop Limit/Market、Take Limit/Market、Scale、TWAP、Trailing Stop、Chase。
- 确认取消、编辑失效、同步连点、确认宿主跨 React commit 保持可确认、买卖双入口防重、失去就绪再恢复、A→B→A 前后旧回调、已发请求迟到。
- rAF 暂停期间行情、账户仓位、容量/模式更新；无报价时编辑、限价、撤单可执行，市价被拦。
- 原 cloid 恢复；TWAP 失回执为 unknown，不查询 cloid。

`raf-red.log` 的反证仅把 assetCtx 命令读取与通知临时接回旧 store：实际价格为旧值 `58923`，预期最新值 `60300`，测试失败。恢复即时读取后同一路径通过。没有直接操作私有 runtime 状态来制造绿证。

## 两壳 testnet QA

Web 入口 `http://localhost:7001/en-US/trade/BTC`；通过实际 networkConfig 确认 testnet。限价买入 `0.0003 BTC @ 50000`，确认、成功通知、挂单与撤单均走真实 UI。请求记录 `web-21734.29425.json`，撤单记录 `web-21734.29431.json`；权威订单 `59684601034` 最终 canceled。自动登录恢复过程还真实完成一次 testnet approveAgent，记录 `web-21734.20720.json`。另外切换 Dual buttons，从 Sell / Short 进入对应卖出确认并取消，见 `web-dual-sell-confirm.png` / `.txt`；随后恢复原 Single button 设置。

Mobile 使用当前 checkout 的 8081 Metro、普通 dev-client 入口和现有登录账户；通过只读 Hermes 诊断确认 network=testnet、AuthSession=Ready。Maestro 编辑并确认同样的限价意图，sheet 正常关闭，订单卡显示价格、数量和状态。订单 `59684720650`、`59684844481` 都经独立 HL SDK 查询确认，最终 canceled；原有 ETH 单未修改。请求意图见 `mobile-confirm.png`、`mobile-open-order-detail.png`，权威原始 JSON 见 `mobile-authority-*.json`。Hermes 不支持 Network.enable，首次 fetch 观察器没有捕获 SDK 已持有的引用，`mobile-exchange.json` 因而为空。随后使用仅观察 testnet exchange 的 XMLHttpRequest 发送边界，捕获完整 action/nonce（省略签名）和 HTTP 200，见 `mobile-exchange-final.json`：cloid `0x001b6e63ca9bfa0450ef51b8d8db0806` 对应订单 `59685668902`，提交与撤单都走 Maestro 普通入口。独立 /info 查询先确认 open、撤单后确认 canceled，见 `mobile-final-authority-open.json` / `mobile-final-authority-canceled.json`。XHR 响应体因原生 responseType 未读出，不能称为回执正文；权威结果由相同 cloid/oid 查询补齐。观察器与原 prototype 均已恢复。

截图只证明可见流程，权威状态以 testnet /info 查询为准。没有 mainnet 写入。

## 检查与测量边界

公开运行时回归 2 files / 29 tests 通过；TypeScript 3375 个源文件、48 个项目零错误；变更源码 ESLint 通过；React Doctor 使用 `--scope changed --base dac7e2ac4 --verbose`，6 个受影响项目 0 issues（禁用 telemetry，分数不可用）；order-ticket 架构闸扫描 1454 个壳文件，四类违规为 0；571 工具独立测试 11/11 通过。最终全测试 `NODE_OPTIONS=--no-experimental-webstorage pnpm test --env-mode=loose`：24/24 Turbo tasks 成功（10 cached），Vitest 1025 files / 8515 tests passed、106 skipped，另 Node 工具测试 11 passed。Web 253 files / 1860 tests；Mobile 156 files / 1145 tests。日志 `full-test-complete.log`。`runtime-green.log`、`web-form-tests.log`、`mobile-targeted.log`、类型/lint/React Doctor 日志保存于证据目录。

全测试首轮因 Node 25.2.1 实验 localStorage 缺少 clear 使既有 spotFavorites 测试失败。使用 `NODE_OPTIONS=--no-experimental-webstorage` 后该测试通过；以同一开关和 `--env-mode=loose` 重跑全测试，让 jsdom/原测试 setup 提供存储。未修改无关业务或测试环境配置。下一轮全测试发现 Mobile 反馈集成夹具仍伪造旧 controller；已迁为真实 runtime/公开 dispatch，缺少数量由真实 resolver 阻断，原 6 个反馈断言全部通过，然后续跑剩余全测试。该夹具追加通过类型/lint 检查。

571 固定回放首轮在设置 sheet 打开断言失败（`replay/`）；第二轮盘口回填断言失败（`replay-rerun/`），两轮没有有效计时报告，均不计通过。命令接收通知与旧展示通知分离后，`replay-display-cadence/` 两市场完整输入、盘口回填、设置 sheet、确认取消和恢复旅程通过；各 1200 ticks，接收错误均为 0。BTC 接收 11543 条、恢复 11181 条，HYPE-USDC 接收 18690 条、恢复 17978 条。

| 模拟器 JS timer（20 ms 周期） | 样本 | P95 delay | 最大 delay | >250 ms |
| --- | ---: | ---: | ---: | ---: |
| BTC | 548 | 799.58 ms | 1516.77 ms | 182 |
| HYPE-USDC | 335 | 909.98 ms | 2105.13 ms | 251 |

计时运行未启 profiler，未并行构建/测试；原生 Debug dev-client / Hermes，探针记录 jsDev=false。以上为模拟器 JS 定时器延迟，不是 touch-to-visible P95，不宣称改善或达标。普通入口已恢复。

本票不声明 iPhone 17 真机、TestFlight、热量、长时 P95 或展示降频验收完成。

协议依据：[WS subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)、[oid/cloid 查询](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)。
