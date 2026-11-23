# SIGLA-574 现货订单运行时证据

实施分支 `develop`，起点 `d6dc0bd76`。大文件位于 `/Users/ziyi/sigla-evidence/SIGLA-574`。本票仅迁移既有 Spot 能力；原生使用 iPhone 17 / iOS 26.5 simulator，不声称完成 SIGLA-572 真机或最终 SIGLA-582 长时验收。

## 接收与执行

| 输入/职责 | 唯一来源 | 展示延后时 |
| --- | --- | --- |
| mid | 共用 MidsFeed.received，原 allMids 订阅 | WS 接收同步写入，旧 store 的 rAF 仍只控制展示 |
| BBO / Spot Chase | 共用 BboFeed.receivedFor(wsCoin) | 接收即读，Spot Chase 不再从展示盘口取价 |
| 可用余额 | 原 webData2 / QueryClient 账户同步 | 直接读取原查询缓存，按 tokenIdx / quoteTokenIdx 取余额，不等待全市场估值 |
| 草稿 / 转移 / 提交 | Spot application 的 SpotOrderTicketRuntime | 两壳 dispatch/submit 与所有现有订单分支委托同一所有者 |
| 确认 / 同步锁 / 身份 | account 中立契约 + Spot 意图版本及 owner token | 行情和余额重验同一意图；编辑、切市场、授权代次失效不会自动重放 |

展示动作显式接收裁决与 pending 的 publication；中立工厂的 presentation 仅用于按钮展示，run 在确认前后始终读取实时 getter。此边界修复了实际 web React Compiler 缓存旧动作造成按钮仍 disabled 的问题。确认等待期间两侧动作均展示 pending，锁在首个 await 前同步取得。

Spot 保留自己的价格/数量、余额、协议 asset 身份与 Market/Limit/Scale/TWAP/Chase 分支。web 的 Chase 使用原 runner，mobile 仍只提供既有 Limit。旧 headless 草稿 store 已移至 application，其孤儿 hook/reexport 已清理；对应测试随所有者迁移。

## 反证与回归

- `received-red.log`：暂停 rAF 后更新 mid，旧路径发出 25.125，期望 30.15；迁移后通过。
- `owner-red.log`：恢复旧 cleanup 行为，旧实例释放新实例 pending，所有权反证失败；恢复修复后通过。
- `cancel-red.log`：移除跨入口同步锁，撤单与 TWAP 终止反证失败；恢复后各只发送一次。
- `public-runtime.log`：2 files / 22 tests 通过。覆盖确认/取消、展示暂停、改意图、余额不足、账户就绪失效再恢复、市场切换、同轮多入口、旧实例清理，以及 Market/Limit/Scale/TWAP/Chase、rejected/partial/unknown。
- `public-cloid.log`：21 条公开流程通过；模糊回执按请求原 cloid 权威查询，只有一次 exchange 写；TWAP unknown 没有 orderStatus 查询或重发。
- `mids-feed.log`：6 条通过，包括接收早于展示及旧订阅迟到消息不能污染新代次。
- `web-form.log` 21 条，`web-integration.log` 15 条，`mobile-form.log` 13 条通过。全测试发现旧 web 百分比与 Scale 夹具没给草稿绑定市场 key，已在 seed 补真实 wsCoin，未改产品规则。

共享场景为确认/就绪/所有权；Spot 专有场景为 token 余额、现货协议偏移及精度、Scale/TWAP 与 web Spot Chase。

## 实际 testnet 写闭环

| 壳 | 订单 | cloid | 权威最终状态 |
| --- | --- | --- | --- |
| web | 59687173134 | 0x0061d701637eaa99ab167af2507afb6a | canceled，openOrders 为空 |
| mobile | 59687705382 | 0x006b39c938d77f9bafd3bc95556f20de | canceled，仅保留原有 ETH 订单 59538008301 |

两单均为 HYPE/USDC、买入 0.6、限价 20、GTC；SDK `a=11035`，权威 coin 为 `@1035`。通过各壳普通确认入口提交、逐行撤单。web 截图及 `web-authority.json` 保存回执与最终查询；mobile 的 `mobile-authority-before.json` 保存 open，`mobile-authority-canceled.json` / `mobile-final-open-orders.json` 保存撤单后权威结果。`mobile-writes-final.json` 仅有一笔 order 与一笔 cancel，不包含签名或密钥；原生 XHR responseType 未读出正文，回执状态以独立 /info 查询补齐。

原生验证曾遇到热更新旧实例和导航未稳定，失败尝试未记为通过。完整冷启动后重进 Spot 并完成闭环。测试单最终均已撤销，未进行 mainnet 写入。web 临时 `.env.local` 已逐字恢复，web fetch 与原生 XHR/runtime 观察器已恢复。

## 检查与回放

571 固定回放 `replay/` 两市场完整旅程与最终恢复断言通过，各 1200 ticks。BTC 接收 11485 条、恢复 11146 条；HYPE-USDC 接收 17614 条、恢复 16902 条；errors 均为空。普通入口恢复后确认 network=testnet，probe 与临时观察器均不存在。

| 模拟器 JS timer（20 ms 周期） | 样本 | P95 delay | 最大 delay | >250 ms |
| --- | ---: | ---: | ---: | ---: |
| BTC | 555 | 753.49 ms | 1282.25 ms | 190 |
| HYPE-USDC | 495 | 468.92 ms | 1998.91 ms | 146 |

采样未启 profiler，未并行测试/构建。上述为 Debug dev-client / Hermes 的 JS timer 指标，不是 touch-to-visible，不宣称真机性能改善或达标。

web 现货目录 16 files / 131 tests 全部通过。全测试同时发现首挂生命周期顺序：子组件数量单位偏好 effect 早于父 runtime.activate，导致首次 dispatch 被拒绝；现将注册放到 layout effect，在子 passive effect 前建立所有者，不镜像任何接收值。

最终 `NODE_OPTIONS=--no-experimental-webstorage pnpm test --env-mode=loose` 通过：24/24 Turbo tasks（21 cached），Vitest 1026 files / 8534 tests passed、106 tests skipped；另 Node 回放工具 11/11。web 253 files / 1860 tests，mobile 156 / 1145，Spot 45 / 304，Perps 162 / 1657。日志 `full-test-final-pass.log`；之前失败日志保留，修正上述旧夹具和首挂顺序后完成全量通过。

TypeScript 3381 个源文件 / 48 个项目零错误（`typecheck-final-pass.log`）；变更源码 ESLint 0 errors / 10 warnings（`lint-final-pass.log`）；React Doctor 0 errors，夹具 memo warning 如下（`react-doctor-final-pass.log`）。order-ticket 架构闸扫描 1454 个壳文件，四类违规均为 0。

双轴 code-review：Standards 硬违规 0 / 未解决异味 0；Spec 0 发现。React Doctor 对 web 测试夹具维持外部 runtime 身份的 useMemo 给出一条重复计数的 warning；这是实例及订阅生命周期用途，移除后 detector 报 fresh-dependency error。保留中文说明与原始诊断，不将它写成零诊断；禁用 telemetry，分数不可用。

历史资料已读 Linear 570/574/573、ADR-0115 与冻结 `.scratch/mobile-spot-tab/PRD.md`。GitHub 冻结存档读取受 gh 未认证限制（安装 gh 后 auth status 仍未登录），未以此推断缺失需求；实施以当前 Linear 与 ADR 为准。

协议依据：[Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)、[Tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)、[WS subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[oid/cloid 查询](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)。
