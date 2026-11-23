# SIGLA-577：隐藏 Markets 释放展示工作

基线：`ed97c9b3870e421bac83a956e07f9edc3b4bde5f`。原始证据目录：`/Users/ziyi/sigla-evidence/SIGLA-577/`。

## 实现边界

假设：外层 tab 失焦时 Markets 的列表数据消费者没有展示需求；MarketsScreen 的模式、搜索、收藏筛选、排序仍保持既有挂载生命周期。内部切 Perp/Spot 仍卸载旧模式；sheet 覆盖不改变外层焦点，继续更新可见列表。

仅在 mobile Markets 壳按 React Navigation 的真实焦点卸载列表子树，保留模式 wrapper 的滚动位置。没有改 context、公共 query key、transport、Trade、账户 provider、在途提交或 Chase。返回时重新消费对应数据流。滚动恢复等待有效行和原生布局，先夹到当前内容边界，分批布局继续恢复目标；用户拖动优先。搜索、筛选、排序继续由原 MarketsScreen 持有，收藏仍走原公共 store。

## 需求清单

| Markets 消费者 | 可见时的实际需求 | 隐藏后的边界 |
| --- | --- | --- |
| Perp 每个已挂载行 `useMarketMid` | 按 coin 读取，底层共享 `allMids` | 行消费者全部卸载；Trade 持有时公共 key 继续存在 |
| Perp 主 DEX ctx | `allAssetCtxs` query，每 10 秒 HTTP `metaAndAssetCtxs` | Markets observer/轮询释放；其他使用者仍可持有同 key |
| Perp 限定 DEX ctx | `assetCtxsForDexes`，按归一化 dex 列表，每 10 秒查询 | 同上；测试明确使用非空 `xyz`，固定原生回放的限定集合为空 |
| Spot 列表 ctx | `useSpotMarketsAndCtxs`，`spotAssetCtxs` WS + markets 每 60 秒 HTTP | 列表 map/排序/React 展示消费者卸载 |
| Spot 余额 | `useSpotBalances` 内又持有 ctx 消费者、`webData2` 与每 60 秒余额 HTTP | 两个 Markets ctx 消费者及余额展示需求释放；Trade/account 的同 key 消费继续 |
| 显示通知 | 查询 observer、ctx setState、mids 行 external-store 通知 | 卸载后不再触达隐藏列表；不以全局消息数必须为零作为成功标准 |

HL 协议事实依据：[WS subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[Info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)。上述轮询频率与 owner 边界来自本仓实现，不冒充协议规定。

## 行为与失败证据

- `MarketsLifecycle.integration.test.tsx`：真实 TabRouter 往返、真实 runtime/transport/InfoClient，替身位于 SDK 与 fetch 边界。Perp 隐藏后无 owner 时 `allMids` 释放、20 秒主/xyz ctx 请求不增加；Spot 隐藏后 120 秒无无用 HTTP，ctx/webData2 释放。加入独立公共消费者后同 key 继续更新，隐藏行不存在，返回接受新快照。
- `MarketsScreen.integration.test.tsx`：真实筛选/排序组件、收藏公开 hook、真实导航和 sheet host；验证搜索/收藏/价格升序保留、sheet 下仍更新、迟到主 DEX HTTP 不污染已切换的 Spot/HYPE 查询。
- 红证：`red-final.log`、`spot-red-final.log`；滚动提前消费的反向变异：`scroll-delayed-red.log`。最终回归还覆盖空 Gainers、延迟 ctx，以及保存 900 / 内容 1000 / 视口 600 时先恢复 400，再随内容扩展恢复 900。
- `ui-roundtrip/`：实际 native Perp/BTC、Spot/HYPE 搜索往返成功。
- `ui-scroll-stable/`：保留真实失败样本，旧恢复方案两种模式均重置顶部。`ui-scroll/` 含开发热刷新，不作成功证据。
- `ui-scroll-layout/`：修复后浅滚动成功；Spot `spot-settled.png` 证明新 ctx 到达后同一首行/位置。`ui-scroll-deep/` 的首次返回截图位置不一致，保留且不作为最终验收；后续诊断指向数据与虚拟布局尚未完成。
- `ui-scroll-gainers/` + `scroll-native-events.log`：诊断确认延迟 ctx 前内容 240.67pt，后续批次增长到 2448.67pt 才恢复保存偏移 1663.666667；原生 scroll 回报相同值，前后首行 HYPE/EZSUSD 一致。诊断 console 已移除。

- 最终无观察器证据：`ui-scroll-final/` 的 Perp 三次深滚动前后 ICP 首行位置一致；`ui-scroll-settled/` 的 Spot Gainers 三次深滚动等待 COTITT 行可见后截图，HYPE/EZSUSD 至 COTITT 的前后位置一致。只断言涨幅数字出现不足以等待虚拟列表恢复，因此保留早期截图、补充最终行可见断言。

## 采样口径与偏差

原生 iPhone 17 **simulator** / iOS 26.5 / Debug dev-client / Hermes `dev=false,minify=true`。固定 revision 2 fixture，1200 ticks、100ms 间隔；真实 Markets→Trade→Markets 点击。15–25 秒采可见列表，80–90 秒采隐藏列表，禁止长 Tracing。Trade 预先访问并选择同一 BTC 或 HYPE/USDC；两个市场分别冷启动单入口，避免 SIGLA-576 已记录的重复 deeplink 实例污染。采样时不跑重测试。

有效基线仅 `baseline-BTC/`、`baseline-HYPE-final/` 与对应 `*-workload.json/.symbols.json`。两组均完成 1200 ticks、errors 空。`before-*` 是保留的试验/失败样本：绝对截图路径被 Maestro 拒绝、ETH 默认入口与 BTC fixture 不匹配、Tracing.start 超时、主动中断升级 fixture key、旧 key 序列化顺序导致重复 l2Book 等，均不混入比较。

本票修正回放服务器的订阅 key：字段排序后比较语义相同 subscription，`demandKeyRevision=1`，同时记录 info/subscribe/unsubscribe 的 tick。真实 WS 回归 `server.test.mjs` 与 `server-red.log` / `server-green.log` 证明字段顺序变化不再创建重复流。产品 transport 未改。

成本分类遵循 SIGLA-571：domain / notification / React / 同步 nativeCommit；nativeMount 是独立主线程事务，不能与 JS 时间相加。组件 sampledMs 是包含式采样占用、sampleHits 不是 render 次数。timer/poll age 只作粗观测，不冒充端到端行情延迟。单次 simulator 比较不代表真实 iPhone 17 长时达标；真机与长时验收仍属 SIGLA-572/582。

## 固定原生成本

每个单元格为各约 10 秒窗口的毫秒采样占用；nativeMount 列独立列出毫秒/事务数。完整区间、poll age、组件命中与网络键见 [比较 JSON](./evidence/SIGLA-577-comparison.json)。

| 市场/版本 | 窗口 | domain | notification | React | nativeCommit | nativeMount ms / 次 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| BTC baseline | 可见 | 165.4 | 127.6 | 2304.4 | 7295.7 | 1901.4 / 239 |
| BTC baseline | 隐藏 | 161.7 | 141.1 | 2298.8 | 7288.0 | 1890.1 / 240 |
| BTC after | 可见 | 201.3 | 141.4 | 4745.4 | 1831.2 | 713.4 / 501 |
| BTC after | 隐藏 | 181.3 | 151.7 | 3986.9 | 1255.6 | 404.2 / 512 |
| HYPE baseline | 可见 | 916.0 | 143.7 | 7069.5 | 1439.4 | 413.5 / 50 |
| HYPE baseline | 隐藏 | 934.2 | 141.0 | 7151.9 | 1323.4 | 389.7 / 48 |
| HYPE after | 可见 | 1043.0 | 146.6 | 8184.8 | 216.1 | 82.3 / 54 |
| HYPE after | 隐藏 | 55.9 | 103.1 | 1742.2 | 459.4 | 305.0 / 297 |

隐藏组件：BTC PerpMarketRow 17.454ms、PerpMarketsTab 10.976ms → 均无命中；HYPE SpotMarketsTab 1656.504ms、SpotMarketRow 310.260ms → 均无命中。可见 after 仍分别命中 Perp 行 25.638ms、Spot 行 315.204ms，返回截图及边界测试确认接收新行情。零采样本身不证明零调用，卸载与订阅边界测试共同支持停止工作。

固定 tick 500–899：BTC 主 DEX ctx HTTP 4→0；本地 fixture 限定 DEX 为空，非空 xyz 的停止由真实 SDK/fetch 测试证明。BTC allMids 与 Trade/account key 保留。HYPE before 的 spotAssetCtxs 在隐藏窗口仍订阅；after 在 tick390 退订、tick1075 返回重订阅，webData2/account 流保留。HYPE 该区间 HTTP before/after 均保留各自实际 Trade 请求，见 JSON，不能声称全局 HTTP 都下降。

可见窗口也出现明显 React/nativeCommit 分布变化，故整机总差额只作同期观测，不全部归因本票。全窗口 native poll age 最大约 1.55s（隐藏窗口约 1.33s），不能用来证明精确呈现延迟或 CPU 利用率。四组有效样本均 1200 ticks、errors=0；每版本/市场 n=1，非统计显著性或真机达标结论。

旧 `baseline-HYPE/` 虽完成回放，但 leave 截图仍是 Markets，不能确认隐藏窗口，已排除；`baseline-HYPE-confirmed/` 为脚本条件修正前主动中断，`baseline-HYPE-verified/` 因用错现货 picker ID 断言失败，均保留。最终 `baseline-HYPE-final/` 在 tick485 通过原生 Trade 控件断言、早于 tick800 采样；截图确认实际 Trade。runner 现在最多尝试三次 tab 点击并检查可见控件与采样截止，依据 [Maestro repeat](https://docs.maestro.dev/reference/commands-available/repeat)。

## 双轴审查

### Standards

硬违规 0；1 项低优先级 possible Duplicated Code（两份集成测试自包含 navigator/runtime harness）。保留两种测试接缝的独立装配，本票不再建立共享测试框架。滚动修复增量审查新增违规/异味均为 0。

### Spec

发现并关闭 2 项 P2：临时空筛选过早恢复、有效筛选结果缩短时不能夹到新边界。均已补公共边界回归并只读复审通过。无交易生命周期接管。

## 操作边界

没有发起、撤销或修改任何交易；既有 ETH 订单 `59538008301` 未触碰。本票未改签名/下单/账户活路径，因此没有伪称完成两壳签名 QA。普通 native QA 使用现有网络与账户的只读展示，固定成本走本地合成回放。未改 env；诊断结束恢复 8081 普通入口及无 WorkloadProbe 注入的 App。GitHub 冻结 issue 读取遇到本机 gh 未登录；冻结 PRD、Linear 最新规格与依赖已读取。

## 最终检查

- `NODE_OPTIONS=--no-experimental-webstorage pnpm test --env-mode=loose`：24/24 tasks 成功，23 cached；Vitest 日志合计 8552 passed、106 skipped（既有 prediction skips），其中 mobile 本轮实际执行 1150 passed。Turbo 当前 `test.inputs` 不含 tooling 根 `*.mjs`，因此另跑下面的新鲜工具测试，不能用缓存的 11 条代替新增覆盖。
- `node --test tooling/mobile-performance/*.test.mjs`：13 passed，0 failed，含订阅 key 回归。定向 Markets 4 files / 7 tests passed。
- `pnpm typecheck`：48 项目零错误。
- `pnpm lint`：20/20 tasks 成功，0 errors；216 warnings 全部来自未修改的包/文件。改动 TS/TSX/MJS 单独 ESLint 无 errors/warnings（仅多 tsconfig 性能提示）。web lint 自动格式化 `routeTree.gen.ts` 的无关漂移已保存证据并恢复。
- React Doctor `--scope changed --base ed97c9b3870e421bac83a956e07f9edc3b4bde5f`：0 issues，工具未提供 score，不能写成 100 分。
- 普通 8081 Hermes 读回 `probe=undefined`、fetch/socket 无回放包装，9898 无监听。最终 Markets 产品差异 SHA256 与采样前相同：`70a62c45cedfe0f18c2ced3901f2b0a2265d535d0b25072a637c5e7e4d16303c`。

完整日志、失败样本、截图、trace、符号映射及 `comparison.json` 均在文首证据目录。成本 JSON 入仓用于后续审计，大体积 trace 留在外部目录。
