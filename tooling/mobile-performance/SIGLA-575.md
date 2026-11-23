# SIGLA-575：Perps 成品读切片与展示发布

分支 `develop`，改前源码 `2f5268bca46f649412a51550dbd9ea82e044043d`。原始产物位于 `/Users/ziyi/sigla-evidence/SIGLA-575/`；本文件只收索引和可复核结论。SIGLA-571 的原始 Release 恢复产物继续保留。本票不修改 tab/App 可见性，不承担 SIGLA-572/582 的真机 30 分钟验收。

## 实现假设与公开契约

沿用已批准 ADR-0115：HL channel 之间没有客户端可保证的同区块原子性；这里的版本一致指同一组已接收输入形成的一份本地成品结果。输入不可变对象身份与最终 snapshot 身份承担版本标识，不额外暴露数字版本。命令仍直接读当前 runtime 收到的输入，展示发布不作为命令数据源。

`useOrderTicket` 返回稳定 controller，Context 只传该句柄与低频配置。`useOrderTicketSelection` / `usePerpsOrderFields` 只取成品字段并做浅等值选择；盘口提供同样的 selection 读取。已移除旧 controller 的整份动态 fields/buy/sell 读取适配，两壳迁移到 display 的选中结果。事件处理先完成，展示 scheduler 才收到完整 snapshot。

| 成品读取 | 主要依赖与复用边界 |
| --- | --- |
| 编辑字段与 pending | 当前实例 draft、动作状态；编辑和状态立即发布 |
| 价格与步长 | 限价草稿、Mid、当前 market/grouping；activeStep 等值时保留 BigNumber 引用 |
| 分组盘口 | 接收盘口、分组与深度；累计 projection 按输入数组复用；点击带所见行 Price/Size/Total |
| BBO / spread | 当前市场 BBO；相同输入复用投影 |
| 账户容量 | 当前账户、市场规则、仓位、方向与相关价格；不随无关 book 深度重算 |
| 逐侧估算与裁决 | 该侧实际数量/方向、账户与价格、所用对手盘口；结果结构共享 |
| Scale / TWAP | 单 runtime 的有界缓存；assessment、footer、preview、confirmation 复用同一计算入口 |

Scale 缓存最多 4 项以容纳双侧不同数量及 footer 输入；其余计算保留最近依赖组合。相同结果复用子树引用，整份 snapshot 在通知前一次替换；切币建立新实例，旧回调不能修改新实例。持仓面板沿用全账户数据范围。

中立 `createDisplayPublisher` 位于 shared-kernel，无 Perps/Spot 领域规则。普通行情在下一任务以 0ms timer 交付，合并同一任务中的完整快照；上次通知交付超过 8ms 时按其耗时选择等待，最多 100ms。首次 timer 的截止不随新消息重置，最多一个 timer 和一个待发布值。立即编辑/状态取消旧任务；dispose 清理。100ms 是主动等待上界，不是 JS 被阻塞时的实际唤醒保证，也不是触摸首帧或交易所到屏幕 SLA。Spot 可复用该机制，本票没有启用 Spot 迁移。

架构闸保留 ticket/draft 名单 baseline，依据 ADR-0115 对两个明确成品读接口按来源、原名、导出名精确排除；内部零件、别名和错来源有反例保护。

## 固定原生回放对照

使用既有 revision 2 输入：1200 ticks、100ms 间隔、tick 30 突发/重复、tick 60 断线与重订阅；真实 native BTC 页面编辑、卖一回填、设置关闭重开、确认取消，最后恢复盘口断言。只替换外部输入，synthetic 回放禁止 `/exchange`。原始基线没有重采。

- 改前：`before-workload/BTC-trace.json`、`BTC-transport.json`，原符号保存于 `before-BTC-workload.symbols.json`。用保存符号离线重新归因生成 `before-BTC-components.json`，不使用改后源码映射改前 bundle。
- 改后最终：`final-workload/`，`final-BTC-workload.json` 及 `.symbols.json`。1200 ticks 完整，UI 在 tick 540 完成，恢复断言通过。符号化在源码变更前完成，`final-measured.patch`、`final-measured-new-files.tar.gz` 固化运行时源码。
- 两段短 Tracing：改前 tick 150–249、801–899，共 20008.32ms；改后 150–249、800–899，共 20007.07ms。没有长 trace 积压。测量期间未运行构建、全测试或 web QA。
- native Debug dev-client，Hermes `dev=false/minify=true`，不是 native Release 或物理 iPhone。native probe 复用 SIGLA-571 的 WorkloadProbe.dylib。

| 采样边界（ms） | 改前 | 改后最终 |
| --- | ---: | ---: |
| 领域计算及 ticket 派生 | 707.35 | 630.54 |
| 通知交付 | 261.45 | 260.38 |
| React renderer | 6691.02 | 4562.38 |
| Fabric `completeRoot` 同步占用 | 12001.00 | 14278.08 |
| native mount 事务数 | 385 | 460 |
| native mount 总耗时 | 3165.97 | 3722.30 |
| native mount 单次 P95 / 最大 | 9.80 / 14.08 | 9.09 / 10.14 |

React renderer 采样占用下降约 31.8%，领域计算下降约 10.9%，通知交付大致持平。**Fabric 同步占用及 mount 事务数、总耗时增加，不能声称原生成本全面下降。** 未以额外固定降频掩盖此偏差。native 事务与 JS 采样独立，不能相加；轮询最后 tick 对齐的最大 pollAge 改前 1442ms、改后 1511ms，且不是完整对齐误差上界，不计算 native 利用率或因果结论。

实际 native 消费者调用栈的包含式采样如下。sampleHits 不是 render 次数；不同组件包含式占用可能重叠，不求和：

| 真实组件 | 改前 sampledMs / hits | 改后 sampledMs / hits |
| --- | ---: | ---: |
| OrderForm | 155.742 / 775 | 1.527 / 12 |
| PerpsOrderTicketProvider | 45.038 / 216 | 5.383 / 18 |
| OrderActions | 22.510 / 99 | 4.128 / 25 |
| PerpsOrderBookPanel | 76.171 / 408 | 79.480 / 462 |
| PerpsPriceInput（拆分后） | 不适用 | 6.134 / 40 |
| PerpsQuantityInput（拆分后） | 不适用 | 0.570 / 3 |

盘口保持真实持续更新，表单根、Provider 与无关输入隔离由真实采样和公开消费者渲染回归共同支持，不用 helper 计数冒充用户收益。MarketHeader/持仓等其它组件仍有工作量，原始报告保留全部热点。

## 原生触摸到可见首帧

普通 testnet 入口、同一 simulator 设置按钮，UIKit `UITouch.timestamp` + TouchProbe.dylib 六位视觉标记校准视频 PTS，随后读空白背景 ROI 首次变化。已目视检查四张 `*-touch-before.png` / `*-touch-visible.png`：ROI 位于右上空白背景，变化确为设置 sheet backdrop，画面底部同时出现 sheet。

| 单次样本 | 改前 | 改后 |
| --- | ---: | ---: |
| touch→首个可见 backdrop | 1350.07ms | 523.52ms |
| clock 最大残差 | 17.59ms | 116.63ms |
| 校准 anchor 数 | 20 | 16 |

证据 `before-touch.mp4/.ndjson`、`after-touch.mp4/.ndjson`、对应 calibration/response JSON。视频帧间隔与校准残差保留在逐帧记录中；3 灰阶检测门槛和模拟器录制会带来误差，特别是改后残差较大，因此只报告该样本，不推导总体 P95 或真机 SLA。

## 两壳真实 testnet QA

网络均已读取实际运行配置为 testnet，沿用已登录开发账户，未写 mainnet。通过真实表单输入 Limit Buy BTC 0.0003 @ 50000，展示确认后提交，再在订单列表撤销。下列状态来自 Hyperliquid testnet `/info` 的 `frontendOpenOrders` / `orderStatus`，不是只看 toast：

| 壳 | 本次 oid / cloid | 权威结论 |
| --- | --- | --- |
| web | 59691550412 / 0x00fb08e3b504d2dc446014c8a7907b56 | open → canceled |
| mobile | 59692049669 / 0x0052564a805b46ffb16fe69431897928 | open → canceled |

web 证据 `web-confirm.*`、`web-order-open.png`、`web-order-canceled.png`、`web-authority-open.json`、`web-authority-canceled.json`。mobile 证据 `mobile-auth-ready.json`、`mobile-network.json`、`mobile-order-ui/`、`mobile-confirm-ui/`、`mobile-cancel-ui/`、`mobile-authority-*.json`。mobile 既有 ETH 订单 59538008301 未改动。首轮 mobile 自动点击在 sheet 动画时未关闭确认；先查权威没有新增单，再对已稳定可见的确认按钮点击，单笔权威订单随后成功产生并撤销，不盲目重复 exchange 写入。

协议依据：[订阅快照/事件](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[连接心跳](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)、[订单查询](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)、[下单/撤单](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)。`l2Book` 为完整快照，不称作稀疏 delta；既有事件、delta 路径没有被 scheduler 接管。

## 检查与审查

- 公开 runtime / replay / confirmation 回归覆盖命令即时读、旧 rAF 停止、确认重验、unknown cloid 恢复与单次写入；行情突发、重复、恢复走实际 transport 与原生页面。
- 最终 Scale 等公开专项：9 文件、188 测试通过（`scale-public-final.log`）；单纯 L2 变化不重新校验 Scale tick，阶梯引用稳定。
- 消费者测试迁移两壳；全仓首轮发现 Account Type 装配旧 mock 遗漏，3 项失败后迁移到新句柄，专项 3/3 通过。全仓最终 24/24 个任务成功（20 个 Turbo cache 命中），1027 个文件通过、13 个文件跳过；8544 项测试通过、106 项既有跳过。mobile 156 文件/1145 项、web 253/1860、Perps 162/1661、Spot 45/304、shared-kernel 31/274 均通过，见 `full-test-final.log` / `test-summary.json`。
- 诊断工具 12/12 通过；order-ticket 自测含 11 组正反例，公开门棘轮通过；目录形态和 headless purity 通过。
- TypeScript 48 项目零错误；最终 changed ESLint 零错误、17 条 warning，既有/规模及类型警告保留审查；React Doctor 零错误，4 条 warning 是 root/mobile/web 重复报告的两个稳定 Context useMemo。审查确认身份稳定所必需，未机械删除；当前工具不提供 score。
- iOS Hermes export 通过：`ios-export.log`，最终 bundle `index-3e7fc2220ec9b9b05f4bd2fd9d3789e9.hbc`。

### Standards

独立 reviewer 初审发现 Scale 派生没有完整共享，已补 assessment/footer/preview/confirmation 共用及公开回归。最终 0 项未解决规范违规；1 项非阻断 possible Duplicated Code（两个小 selection hook 的浅选择机制），本票不扩共享 headless API。详见外部 `standards-review.md`。

### Spec

独立 reviewer 初审发现相同派生复用缺口，修复后剩余 0 项。新架构闸精确规则复审通过，原生成本偏差保留。详见外部 `spec-review.md`。

## 失败尝试与边界

初版同步展示通知使同一固定回放的设置触摸超时；无 profiler 仍复现，因此不能只归罪 profiler。普通入口设置诊断通过。将默认发布改为下一任务并保留首次截止后，两次有效 BTC 回放均完整通过。中途诊断/中断的 `after-workload`、`after-unprofiled`、`settings-replay-only`、`after-yield-workload` 不作为有效性能对照。

旧 runner 同时跑 Spot，改前与一次改后都在其既有确认步骤失败，因此不报告 Spot 性能改善；最终使用只选 BTC 的参数，原 BTC 输入与动作时间线保持不变。后续 Spot 票未启动。原生完整诊断为 simulator 单轮，对物理 iPhone 长时、热状态和屏幕呈现不做超出证据的宣称。冻结 GitHub 历史读取的本地认证缺口沿用前票记录，不影响本票工程检查。
