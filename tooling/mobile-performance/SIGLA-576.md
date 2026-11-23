# SIGLA-576：现货行情与订单编辑细切片

改前 `develop/730592bee4c82393536c4dbe1936b3477f0c52f6`。原始证据 `/Users/ziyi/sigla-evidence/SIGLA-576/`。仅实现 SIGLA-576，不启动后续票，不改 App/tab 生命周期、不新增 mobile Spot Chase、不修改 Perps 读模型。模拟器证据不替代 SIGLA-572/582 的目标真机验收。

## 实现与公开契约

沿用 ADR-0115：HL channel 之间不承诺同区块原子性；版本一致指同一组已接收输入形成一个本地成品 snapshot。输入及成品对象身份作为版本标记。命令直接读取 runtime 已接收输入，不等待展示发布。

`useSpotOrderTicket` 返回稳定 controller，web/mobile Context 只传句柄与低频配置。真实输入、容量、逐侧按钮和反馈通过 `useSpotOrderTicketSelection` 选择实际字段，清除旧整份动态 ticket/Context 适配。mobile 表单内 Price、Size 各自订阅；与容量/估算变化的父组件隔离。

| 成品面 | 依赖和复用 |
| --- | --- |
| 草稿、pending | 编辑与命令状态立即发布；不受行情等待影响 |
| 价格、步长 | 当前市场与实际价格；等值引用保持稳定 |
| base/quote 容量 | 当前两种 token 的 total/hold；其它 token 和 entryNtl 变化不使输入重建 |
| 逐侧估算 | 该侧可用余额、实际草稿、相关价格；限价不因 mid 更新重新裁决 |
| Scale/TWAP | Spot 领域公式，runtime 内有界缓存；Scale 最多 4 项、TWAP 最近一项，assessment/footer 共用 |
| BBO/spread | 只依赖当前市场 bid/ask price；size/time 不改变价差引用 |
| 盘口分组 sheet | 只选 status/options/selectedOptionId/select/retry；options 按 id/label 内容复用，L2 数量变化不推动 sheet |

Ticket、BBO 和盘口均复用 SIGLA-575 中立 `createDisplayPublisher`。没有第二份 scheduler；默认下一任务及时交付，首次待发布截止不重置，主动等待最多 100ms，每发布器最多一个任务和一个最新待发布快照。编辑/状态取消旧待发布并立即通知。100ms 是主动等待上界，不是 JS 阻塞时的实际唤醒或触摸 SLA。

金融公式仍在 Spot domain，金额全程 BigNumber。盘口点击直接携带已显示行的 px 与累计 base，保持原有 base/quote 模式和买卖余额上限；不在点击时用更新后的盘口重新找档。保留既有 quote 回填按累计 base 与所见终档 px 换算的契约，不把显示的累计逐档 notional 偷换成新金融规则。

接收层、事件归约、唯一命令所有者、单次写入和 cloid 恢复路径保留。`l2Book` 是完整快照；稀疏事件与 userFills 的归约先完成，展示合并只作用于成品发布。

## 固定回放与原生成本

改前新采样 `before-workload/`：未修改代码，1200 ticks 全部完成，真实 UI 在 tick 579 完成，恢复最终盘口通过。SIGLA-575 的失败 Spot 样本不参与本票比较。改前符号在修改代码前保存于 `before-HYPE-workload.symbols.json`。

固定 revision 2 synthetic 输入：1200 ticks、100ms 间隔、tick 30 突发/重复、tick 60 断线与重订阅；实际 native HYPE/USDC 页面编辑、所见卖一回填、设置关闭重开、确认取消及恢复断言。外部输入替换，回放禁止 exchange。复用 SIGLA-571 WorkloadProbe.dylib，短 Tracing + Fabric 主线程事务。

最终 `final-workload/`：全部 1200 ticks、真实交互在 tick 609 完成、恢复断言通过；`final-HYPE-workload.json` 与 `.symbols.json` 保存归因，`final-measured.patch` / `final-measured-new-files.tar.gz` 固化运行时源码。改前窗口 150–249、800–899，共 20009.14ms；最终 150–249、800–900，共 20005.73ms。

| 边界 | 改前 | 最终 |
| --- | ---: | ---: |
| 领域派生采样 ms | 128.65 | 107.03 |
| 通知交付采样 ms | 226.45 | 209.26 |
| React renderer 采样 ms | 3903.86 | 3799.54 |
| Fabric completeRoot 同步采样 ms | 15506.97 | 15675.67 |
| native mount 事务数 | 518.00 | 516.00 |
| native mount 总耗时 ms | 4258.01 | 4216.19 |
| native mount 单次 P95 ms | 9.40 | 9.17 |
| native mount 单次最大 ms | 16.60 | 16.82 |

领域采样下降 16.8%、通知下降 7.6%、React 下降 2.7%；Fabric 同步占用上升 1.1%，native mount 总耗时下降约 1.0%，不声称原生成本全面下降。native 最大 pollAge 改前 1261.59ms、最终 1355.76ms，仅为轮询对齐诊断，不是完整边界误差上界。真实交互 tick 579→609，不声称回放交互总耗时改善。

| 真实消费者调用栈 | 改前 sampledMs / hits | 最终 sampledMs / hits |
| --- | ---: | ---: |
| SpotOrderTicketProvider | 19.837 / 100 | 未采到 |
| SpotOrderForm | 13.276 / 68 | 根未采到；Content 0.512 / 5 |
| SpotOrderInputs | 3.870 / 23 | 拆分输入未采到 |
| SpotOrderBookPanel | 70.210 / 402 | 30.210 / 228 |
| SpotRecentTrades | 25.649 / 139 | 41.009 / 264 |

“未采到”不等于零成本。表单隔离由公开消费者行为测试共同支持；盘口持续更新，RecentTrades 样本增加原样记录，未在本票调整它。

最内层边界采样不是绝对执行计时，组件 sampledMs/hits 是包含式调用栈采样，hits 不是 render 次数，各组件不能相加。native mount 是独立主线程事务，不与 JS 分类相加。Debug dev-client/Hermes dev=false/minify=true，不是 native Release 或物理 iPhone。测量期间不跑构建、全测试或 web QA。

首个改后版本 `after-workload/` 有效通过全部交互与恢复（tick 552），但分组选项稳定化随后补充，因此不作为最终源码对照；原始数据保留。该轮领域 102.505ms、React 3790.444ms、Fabric 同步 15686.702ms，已有成本偏差未隐藏。

## 原生触摸首帧

普通 testnet HYPE 入口，UIKit UITouch.timestamp + 六位视觉标记校准视频 PTS，读取右上空白 ROI 首次 backdrop 变化。改前 764.76ms，校准 21 anchors、最大残差 16.667ms。首个改后样本 361.95ms，27 anchors、18.334ms，保留在 `after-touch.*`。已目视确认 before/after 的首变化图为空白背景变暗且底部 sheet 出现；不是行情文本变化。

最终源码样本 `final-touch.*` / `final-calibration.json` / `final-response.json`：795.95ms，最大校准残差 18.333ms；改前为 764.76ms。本轮触摸未改善，不以首个较快样本替代最终结果。最终首变化图同样目视确认为 sheet backdrop；实际 UI 操作成功。

单次 simulator 样本及 3 灰阶门槛有误差，不推导总体 P95、真机 SLA 或长时热状态。

## 两壳 testnet 写回归

实际运行网络均读取确认 testnet。真实表单 Limit Buy HYPE 0.6 @ 20 USDC，确认后下单，再从各自订单列表撤销。以下由 testnet `/info` 的 frontendOpenOrders/orderStatus 核实：

| 壳 | oid / cloid | 权威结果 |
| --- | --- | --- |
| web | 59693954911 / 0x0012e238a06b19dbefde7b4c95c67ff7 | open → canceled |
| mobile | 59694310238 / 0x00d4193d81104b38d9c1dc961a9cba96 | open → canceled |

web：`web-filled.png`、`web-confirm.*`、`web-order-open.png`、`web-order-canceled.png`、`web-authority-*.json`。另实际检查 Price/Size/Total base 与 quote 容量回填、Scale/TWAP/Chase 只读表单，截图 `web-book-cap.png` / `web-quote-cap.png` / `web-scale.png` / `web-twap.png` / `web-chase.png`。base 模式本次 45 的所见 ask 回填至 4.96 HYPE，切 quote 回显 223.20 USDC，保留舍入后的余额上限。

mobile：`mobile-verified-order-ui/`、`mobile-verified-confirm-ui/`、`mobile-cancel-ui/`、`mobile-verified-authority-open.json`、`mobile-authority-canceled.json`。冷启动后确认只有一个 live Spot runtime（`mobile-cold-runtime.json`）；同一路径价格/数量分别断言通过后才点提交。原有 ETH oid 59538008301 未动，`mobile-authority-final.json` 仍保留它。

早期复用旧 Maestro flow 未断言价格，中途先后经历源码热刷新和重复 deeplink；未产生新权威订单。后续实查发现两个 Spot provider，一个 live=false，单步输入后有回空，冷启动单入口后完整写回归通过。相关失败及 hierarchy/截图保留 `mobile-*-order*` / `mobile-show-confirm-ui/` / `mobile-duplicate-tree.json`，不冒充成功样本，不在本票扩改导航生命周期。诊断 fetch 仅记录 exchange 响应，未发送额外写入；重启后清除。

web 临时 DEV_AUTO_AUTH 和 .env.local 已逐字节恢复；诊断 App 重启恢复普通 8081 入口，清除 dylib/JS 探针。未写 mainnet，未 push/部署。

协议依据：[WS 订阅/快照与事件](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[现货精度](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)、[查询订单](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)、[下单与撤单](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)。

## 检查与双轴审查

- 公开 controller 身份、限价 mid 独立裁决、首次 100ms 截止/持续合并有界/编辑即时发布、市场切换与既有执行恢复回归通过。旧实现的 controller/裁决引用测试先红后绿。
- 真实 mobile Price/Size 输入与余额消费者测试通过：行情和其它 token 不推动输入，相关余额仍更新，输入各自回显。
- 真实分组 sheet 初版 selector 测试实质红（同价数量更新仍重渲染一次），修复 options 投影后绿；价格量级改变分组选项仍更新，点击另一分组后 ready 正确。证据 `spec-review.md` 与测试日志。
- 全测试 `NODE_OPTIONS=--no-experimental-webstorage pnpm test --env-mode=loose`：24/24 任务成功（20 cache），1029 文件通过、13 跳过，8549 测试通过、106 既有跳过。Spot 45/307、mobile 158/1147、web 253/1860，`full-test.log` / `test-summary.json`。
- TypeScript 48 项目零错误，`typecheck-complete.log`；changed ESLint 零错误、9 warning，`lint-final.log`。React Doctor 零错误、2 warning（root/web 重复报告稳定 Context useMemo），工具不提供 score。iOS Hermes export 通过，`ios-export/`。
- order-ticket 架构门和 13 组精确来源/别名/内部零件正反例通过，未增加 ticket/draft baseline；`arch-final.log` / `arch-selftest-final.log`。
- Standards：最终 0 项阻断规范违规，保留局部结构共享 helper 与 Perps 的重复为非阻断 smell。Spec：两个初审 P2 全部修复，最终 0 项。外部 `standards-review.md` / `spec-review.md`。
- 本机 gh 未认证，冻结 GitHub 存档读取缺口沿用前票记录；已读 .scratch 原 PRD、Linear 570/574/575/576 及现有证据。
