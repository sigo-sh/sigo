# SIGLA-571 原生交易回放

这是独立诊断入口，普通 `apps/mobile/index.js` 和 Release 构建不导入它。只替换外部 HTTP/WS 输入；原生页面、公开 Order Ticket、领域裁决、HL SDK 与 HyperliquidTransport 使用原实现。账户数据为 synthetic，`/exchange` 一律拒绝，禁止把回放数值解释为真实资产。

## 运行

需要本 checkout 的 Metro 在 8081、已安装 dev-client 的已登录 iOS simulator、Node 与 pnpm。交易设置应为单按钮下单、开启订单确认。不得与构建、全测试或 profiler 同时采性能基线。

交互驱动是 **agent-device**（版本由根 `devDependencies` 钉死，经 `pnpm exec` 调用，无需全局安装；ADR-0116 / SIGLA-633）。**不再需要 Maestro。**

🔴 **两条设备前置，缺一必红**：

1. **关掉 Expo dev-client 的浮动 Tools button**——它压在右上角，会吞掉落在 `trade-settings-trigger` 上的点击，点它弹出的是 dev 菜单而不是交易设置 sheet。关法：摇一摇/打开 dev 菜单 → 拉到底 → 把 **Tools button** 开关关掉（该偏好按安装持久化，装一次即可）。
2. **只保留一台 booted simulator**，或用 `SIGLA_PERF_DEVICE` 指名设备（默认 `iPhone 17`）。`run.mjs` 的 `SIGLA_PERF_DEVICE` 传 dev-slot 返回的 UDID，simctl 与 agent-device 绑定同一台；多台 booted 时不得省略。

```sh
node tooling/mobile-performance/run.mjs /absolute/evidence/directory
```

单市场票可传 `--market=BTC` 或 `--market=HYPE-USDC`；未传时仍顺序运行两个市场，输入时间线与交互脚本不变。

SIGLA-580 的短交互 A/B 必须显式传 `--scenario=sigla-580`；它选择独立的 `sigla-580-journey.<市场>.ad`，不会削弱共享 `journey.<市场>.ad`。证据与偏差见 [SIGLA-580.md](./SIGLA-580.md)。

### 交互脚本

每段交互是一个仓内静态 `.ad` 脚本（agent-device 原生格式），按市场展开：`journey.BTC.ad` / `recovery.BTC.ad` / `sigla-580-journey.BTC.ad` / `markets-<段>.<市场>.ad` / `trade-<段>.<市场>.ad`。入口用 `-e EVIDENCE=<前缀>` 注入截图落点。

改脚本时注意三条：注释符是 `#`（`!` 会被当成 action 解析）；一个脚本只能有一个 `open`，deep link 走 `open "<app>" "<url>"` 同一条；脚本必须以 `close` 收尾，否则回放守护进程会攥着设备锁，下一段撞 `DEVICE_CLAIM_LIVE_OWNER`。

**不要用 `--settle`**：回放 fixture 每 100ms 推行情，UI 永不静止，settle 预算必然耗满（默认 10 秒/动作），几十个动作就撑爆 120 秒回放窗口。一律用显式 `wait`。同理，输入前要先等订单簿行渲染出来当数据门——字段仅"存在"时其受控值可能还是 `0.00`，此时写入会被 re-render 覆盖。

SIGLA-581 的两壳合流结论、testnet 写验收、Release 候选身份与 50 条证据分级见 [SIGLA-581.md](./SIGLA-581.md)；机器账本由 `candidate-evidence.test.mjs` 守护。

## SIGLA-582 iPhone 17 长跑验收入口

SIGLA-582 的机器入口只验收证据，不生成或猜测真机数据：

```sh
pnpm --filter @sigla/mobile-performance acceptance:sigla-582 \
  --manifest /absolute/evidence/SIGLA-582-manifest.json \
  --report /absolute/evidence/SIGLA-582-report.json
```

退出码 `0` 表示清单满足已固定契约，`2` 表示报告已生成但仍有 blocker，`1` 表示参数或清单无法读取。当前现场盘点保存在
`evidence/SIGLA-582-blocker-manifest.json`，对应机器报告为
`evidence/SIGLA-582-blocker-report.json`。恢复验收时复制 blocker manifest 到 Git 外证据目录再填真实结果；不要覆盖现场快照，也不要将凭证、账户地址或未脱敏 trace 提交到仓库。

### 1. 真机与候选前置

1. 用 `xcrun devicectl list devices --json-output <path>` 保存机器可读清单。只接受
   `hardwareProperties.marketingName == "iPhone 17"`、`reality == "physical"` 且当前可用的设备；
   `productType` 含 `iPhone17`、缓存详情可读或同名 simulator 均不能替代 marketing name 与连通状态。
2. 候选必须关联已完成的 SIGLA-581，并是 `iphoneos`、Release、非 ad-hoc 签名。候选身份要分别引用 IPA、源码归档、lockfile 与 Compiler coverage 的 SHA256；入口会逐一读取，并解包 IPA 以 `Info.plist`/`codesign` 复核平台、bundle/version、Authority 与 TeamIdentifier。在目标设备实际执行
   `xcrun devicectl device install app --device <identifier> <app>` 后保存 `sigla-582-install-v1` 安装证明，不能只写一个 `installable` 布尔值。
3. SIGLA-572 必须先在同一设备生成 `sigla-572-baseline-v1` artifact，引用 Perps/Spot 两份原始产物，并固定每窗口/每动作最小交互样本量、资源最大采样间隔、hitch 数，以及 CPU slope、memory slope、持续 serious/critical thermal 和 Power Profiler 的比较门槛。候选阶段不得改口径填绿。
4. 抄录亮度、充电状态、低电量模式、iOS、环境温度和网络。验收只接受 `charging=false`；Apple 明确说明充电时 Power Profiler 的 overall system power 会显示为 `0`，所以需按基线约定使用无线调试或设备端 Performance Trace，并保持前后条件可比。[Apple Power Profiler](https://developer.apple.com/documentation/xcode/measuring-your-app-s-power-use-with-power-profiler)

任何一步不满足就先运行机器入口固化 blocker，不能启动 30 分钟验收或改用 simulator/其他机型。

### 2. 两市场分别采集

Perps 与 Spot 各冷启动独立运行至少 1800 秒。每轮在开始、稳态和第 30 分钟保留同一脚本的价格/数量输入、滑杆、sheet 首开/关闭/立即重开和切币样本；触摸起点必须来自原生触摸时间或已校准外部录制，终点是首次可见像素变化。每个窗口样本数使用 SIGLA-572 事先固定值，清单中的 P95 由入口从原始毫秒数组重算。

- 用真实设备上的 Animation Hitches/Instruments 或同等级系统证据记录当时允许刷新率与 hitch。Apple 建议在真实设备上测 hitch；模拟器和 Maestro 等待只能作辅助。[Apple responsiveness](https://developer.apple.com/documentation/xcode/improving-app-responsiveness)
- 用同一基线方法保留 CPU、内存时间序列、thermal state 与 Power Profiler 原始 trace。Power Profiler 的指标只可在同型号设备前后比较；不要跨机型比较或用单次峰值/手感替代时间序列。[Apple Power Profiler](https://developer.apple.com/documentation/xcode/measuring-your-app-s-power-use-with-power-profiler)
- 交互延迟轮不要与 Time Profiler、Allocations 等重型 profiler 叠跑。若 CPU/内存归因需要额外 trace，使用同一输入另跑并在限制中写明，不混进触摸分布。
- 真实网络长跑继续完整处理 HL 快照和事件；展示合帧不能丢事件。HL 官方列明订阅数据结构，而安静 channel 需要 ping/pong 维持连接，所以“报价没变化”不能当作断流或统一不可交易信号。[HL WebSocket subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[HL timeouts and heartbeats](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)

每个 raw artifact 在 manifest 中写相对路径和采集后立即计算的 SHA256；路径不得越过 manifest 目录。每市场的 run 只引用 `sigla-582-native-interactions-v1`、`sigla-582-animation-hitches-v1`、`sigla-582-resource-series-v1` 和原始 trace，前三者必须绑定 `hyperliquid-live`、市场、设备、候选 SHA 与运行起止时间，入口再直接派生报告：交互计时方法必须是原生触摸到首次可见帧，资源必须从第 0 秒按基线间隔覆盖整轮，hitch 必须绑定当时系统刷新率且不超过预先固定门槛。价格/数量/金额输入、slider、sheet 首开/重开与切币在三个窗口分别重算 P95，不允许快样本掩盖局部慢路径。

成本入口从 `sigla-582-cost-source-v1` 的两市场采样重算 domain、notification、React render 和 native commit，并要求报告明确 remaining hotspots；展示主动等待、队列有界、事件完整与命令不降频则从 `sigla-581-runtime-source-v1` 的等待样本、队列峰值/上限、事件与命令计数重算，不能只交布尔值。内部测试夹具只返回 `fixture-passed`；生产 CLI 无测试开关，只有完整真实证据才会返回 `passed`。

### 3. 报告与清理

填完 manifest 后运行上面的入口。只有报告 `status=passed` 才可人工核对 AC；机器报告不会代替 TestFlight/原始症状关系说明、两壳正确性或 Linear 状态。任何核心指标失败、原始文件缺失或 SHA256 不一致都会保持 `blocked`。

采集结束立即停止 Instruments/设备端 Performance Trace、录屏与临时采样任务；若使用注入探针则重启 App 确认卸载。原始 trace 留在 Git 外持久证据目录，仓库只提交脱敏报告和 hash。

SIGLA-2085 起，`--markets --market=BTC`（或 `HYPE-USDC`，可叠加 `--profile`）改为 **Trade → Search tab → Browse all markets → All markets → 返回搜索 → Close 回 Trade → Search → All markets**。准备段先钉交易市场与列表分类，第一段采可见列表，tick 300 返回搜索并 Close 回 Trade，tick 940 再从搜索打开 All markets。搜索页连续两次快速上滑收键盘后才点 Browse all，避免键盘覆盖入口（脚本使用系统英文的 Search / Close 按钮）。列表 push 页离场会卸载，已不是旧常驻 tab 的隐藏状态。

输出保留 `visible/hidden/returned-demand.json` 文件名供工具读取，但 hidden 现在表示「列表 push 页已退出」。每轮新增 `navigation-scenario.json`（schemaVersion 2 / `trade-search-all-markets-roundtrip`）声明口径。**SIGLA-577 / 579 等 Markets tab 往返的旧基线全部作废，仅作历史记录，不能与新轮硬比**；历史证据文件不改。新基线须在当前候选上重新采集，失败轮不作为基线。

当前普通 dev-client 的新基线入口（先按 dev-slot 连接本检出的 Metro，`SIGLA_PERF_DEVICE` 传 UDID）：

```sh
SIGLA_PERF_DEVICE=<dev-slot-udid> node tooling/mobile-performance/navigation-baseline.mjs /absolute/evidence
```

它复用 `markets-prepare/leave/return.BTC.ad`，采 20ms CDP 心跳、每段后静置 3 秒，保存 `baseline.json`、原始 `samples.json`、回放日志与截图；失败不输出基线，完成 / 中断均撤掉 timer。报告绑定 runner 与三段脚本 SHA256。包含首次加载与导航，只作实时网络诊断，不是原生触摸首帧或 SIGLA-582 口径。

2026-11-07 首份 [BTC 新基线](./evidence/SIGLA-2085-navigation-baseline.json)：iPhone 17 / iOS 27，约 55.8 秒 / 1,385 样本，P95 延迟 19.48ms，最大延迟 1,314.11ms，导航全程有 10 次 >250ms；不代表静置期超阈，也不作性能优化达标结论。原始样本、三段日志与截图保存在 `/tmp/sigla-2085-live-baseline-final/`，报告含执行脚本 hash。

固定金融回放 `run.mjs --markets` 的三段导航已跑通，但当前 fixture 对 `userToMultiSigSigners` / `allDexsClearinghouseState` / `l2` 报 unsupported，整轮不能作为有效基线；本票不扩改金融输入协议，使用上面的普通 runtime 新入口重采，不能把失败的固定回放轮填绿。

Maestro 的存量列表 flow 直接用 `sigla-testnet://all-markets`，保留分类与切币验证：iOS 27 的原生搜索键盘无法由 Maestro 稳定收起，不能把落在键盘上的坐标点击算作 Browse all。Search → Browse all 的真实导航由本目录 `.ad` 承担。

`--trade` 在 tick 300 经 Search → Browse all 打开 All markets，tick 940 返回搜索后 Close 回 Trade；仍断言交易页展示需求在离页期间释放、返回恢复。账户同步与 All markets 所需的公共流不要求归零。此路径也与 SIGLA-578 旧 tab 基线不兼容。

入口检查 Metro cwd，启动自己拥有的 9898 回放服务，依次运行 BTC 永续与冻结 metadata 中的 HYPE/USDC（`@1035`）。探针先安装，再开始 120 秒时间线；Maestro 在其间编辑、精确断言卖一回填、关闭重开设置 sheet、进入订单确认并取消。每市场输出 UI 日志/截图、JS 原始样本与 transport 计数。交互超出窗口、未知输入、未恢复收到消息均失败。125 秒 JS 窗口包含启动及末尾余量，并非纯稳态。行情每 100ms 一次、tick 30 突发十次重复、tick 60 断开真实 socket。`userFills` 在 tick 20 发包含 BTC 与 @1035 的 synthetic 增量，tick 30 重复原身份，重订阅恢复快照；沿用既有追加流，不增加行情协议。

诊断 bundle 是 native Debug dev-client + `dev=false/minify=true`；它不是 native Release。非 HL 资源（例如图标和 BFF）仍可能联网。普通入口在退出时恢复。运行失败的数据不能当作有效基线。

## SIGLA-661 列表滚动 before/after

列表虚拟化选型的运行时证据入口。一次调用 = 一个（变体 × 场景）格子：注入 TouchProbe 冷启动 → 跑该场景的滚动 `.ad` → 拉逐帧样本 → 出 hitch 报告 → 逐 artifact 立即算 SHA256 写 manifest。

```sh
SIGLA_TOUCH_DYLIB=/absolute/evidence/TouchProbe.dylib \
  node tooling/mobile-performance/list-virtualization.mjs /absolute/evidence/round-1 \
    --scenario=vault --variant=<变体 id> --window=95
node tooling/mobile-performance/list-virtualization-evidence.mjs /absolute/evidence /absolute/evidence/report.json
```

三个场景各有一个静态 `.ad`：`list-scroll-vault.ad`（Earn → Vault，全仓最长列表）· `list-scroll-perp-markets.ad`（Search → All markets → Crypto，行内 WS 高频重渲，这一轮会起 1200 tick 固定时间线）· `list-scroll-preferences.ad`（17 行对照组）。每个脚本 6 次上滑 + 6 次下滑、间隔固定 800ms，折返点留一张截图证明手势真的推走了列表；一次 swipe = 一次原生触摸 = 一个 1 秒逐帧窗口。

协议四条照 SIGLA-609：窗口起点是 `UITouch.timestamp`；刷新间隔由每帧当时的 `targetTimestamp` 推导，样本不足即该轮作废；artifact 采集后立即算 SHA256；计时轮不叠 profiler（入口显式拒绝 `--profile`）。`TouchProbe.m` 的 5s / 45s 窗口可用 `SIGLA_TOUCH_PROBE_DELAY_SECONDS` / `SIGLA_TOUCH_PROBE_WINDOW_SECONDS` 放宽（默认值不变）——脚本化场景要先导航再等数据门才做手势，45 秒会在手势前耗尽。

汇总入口从原始毫秒数组重算 P95，并按变体 `git archive` 固定源码 + lockfile + production bundle 校验和。⚠️ 它读 `bundle-identity.json`（事后按同一 commit 补算 bundle 校验和），不存在时会报错。

🔴 口径：**iOS simulator，不是真机**；native 侧是 dev-client，Release 口径只落在 `dev=false / minify=true` 的 production bundle 上。数字只在同一台 simulator 的 before/after 之间可比。结论与偏差见 [list-virtualization-FINDINGS.md](../../docs/spikes/mobile-rn-libs/list-virtualization-FINDINGS.md) §4.5。

## 提交与恢复

两个 `placeOrderReplay.integration.test.tsx` 从 context 包根装配真实 Ticket 与 WriteAction。只替换外部 fetch/SDK、确认宿主和账户会话：确认/取消、永续回执丢失后按原 cloid 查询、单次 exchange 写入及卸载订阅释放均有断言。现货测试市场 PURR/USDC 与原生回放 HYPE/USDC 不同，应分别理解证据范围。

```sh
pnpm --filter @sigla/perps exec vitest run src/headless/actions/placeOrderReplay.integration.test.tsx
pnpm --filter @sigla/spot exec vitest run src/headless/actions/placeOrderReplay.integration.test.tsx
node --test tooling/mobile-performance/*.test.mjs
```

探针阳性测试故意阻塞 Node 事件循环 300ms，断言检测成功并释放 interval；测试本身应绿。它不冒充 Hermes 或触摸首帧。

## 原生触摸校准

`TouchProbe.m` 仅以 simulator 注入 dylib 使用，不加入 Xcode target。捕获 UIKit `UITouch.timestamp`，CADisplayLink 写 native clock 与六位视觉标记，45 秒后释放。录制视频后用标记把 PTS 对齐 native 时钟，再取 sheet 背景首次可见改变。不是 JS onPress/rAF，也不把 sheet presented 回调当首帧。

```sh
xcrun --sdk iphonesimulator clang -dynamiclib -fobjc-arc -arch arm64 -mios-simulator-version-min=15.1 -framework UIKit -framework Foundation -framework QuartzCore tooling/mobile-performance/TouchProbe.m -o /absolute/evidence/TouchProbe.dylib
codesign --force --sign - /absolute/evidence/TouchProbe.dylib
SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=/absolute/evidence/TouchProbe.dylib xcrun simctl launch booted pro.sigla.mobile.testnet
xcrun simctl io booted recordVideo /absolute/evidence/touch.mp4
```

另一个终端运行 `touch-calibration.yaml`，录完停止 recordVideo。日志位于该 App Documents/sigla-native-touch.ndjson。`python3 tooling/mobile-performance/calibrate.py <video> <ndjson> <calibration.json>` 后运行 `python3 tooling/mobile-performance/visible-response.py <video> <calibration.json> <response.json>`；默认裁剪坐标仅适用 iPhone 17 simulator 的 1206×2622 视频。`CADisplayLink.targetTimestamp` 与真正呈现仍有误差，报告必须保留校准残差和帧间隔；单次 ROI 结果不构成总体 P95。重启 App 清除注入。

`TouchProbe.m` 同时保存触摸后有界逐帧时间戳；`node tooling/mobile-performance/analyze-frame-hitches.mjs <ndjson> <report.json>` 按每帧当时的 target interval 报告 1 秒窗口，不假设固定刷新率。没有足够逐帧样本时分析器必须失败。

## 构建身份与诊断边界

`preserve-baseline.mjs <Release.app> <output directory> <source SHA>` 保存 zip、原始源码归档、锁文件、Hermes 校验和与工具版本。恢复时从归档解压后 `xcrun simctl install booted <app>`，不依赖未来主线源码。只接受包含 `main.jsbundle` 的 Release 产物。

React Compiler 覆盖已**搬出本目录**到 [`tooling/compiler-coverage/`](../compiler-coverage/README.md)（SIGLA-742）——它现在同时覆盖 mobile 与 web 两壳，不再是 mobile 专属。mobile 那半仍是原来那条路径（Expo config → production/iOS/Hermes Metro caller → 实际 mobile Babel 配置），报告同样检查 NativeWind JSX runtime 和 Reanimated worklet 转换。共享 Vitest preset 也启用了 Compiler，因此组件测试只用于正确性，不用其运行时成本冒充发布包性能。当前发布开关、实际 iOS 构建与单变量 A/B 见 [SIGLA-579.md](./SIGLA-579.md)。

工作量采样使用独立注入库，不修改生产 target：

```sh
xcrun --sdk iphonesimulator clang -dynamiclib -fobjc-arc -arch arm64 -mios-simulator-version-min=15.1 -framework UIKit -framework Foundation -framework QuartzCore tooling/mobile-performance/WorkloadProbe.m -o /absolute/evidence/WorkloadProbe.dylib
codesign --force --sign - /absolute/evidence/WorkloadProbe.dylib
SIGLA_WORKLOAD_DYLIB=/absolute/evidence/WorkloadProbe.dylib node tooling/mobile-performance/run.mjs /absolute/evidence/workload --profile
node tooling/mobile-performance/analyze-workload.mjs /absolute/evidence/workload/BTC-trace.json /absolute/evidence/workload/BTC-transport.json /absolute/evidence/BTC-workload.json
node tooling/mobile-performance/analyze-workload.mjs /absolute/evidence/workload/HYPE-USDC-trace.json /absolute/evidence/workload/HYPE-USDC-transport.json /absolute/evidence/HYPE-USDC-workload.json
```

每市场固定回放的 tick 150 与 800 各开始一段 10 秒 Tracing；记录实际开始/结束 tick。分析时调用同 checkout Metro 的官方 `/symbolicate`，按最内层已识别边界区分 domain、通知交付、React renderer，其余保留 other/idle/GC。报告包含命中数、映射覆盖率、未归因热点。通知交付包含未另行识别的下游工作，React 包含 renderer bookkeeping；原始 host frame `completeRoot` 的同步原生提交占用单列，不声称是逐调用精确 CPU 计时。

`WorkloadProbe.m` 测真实 `RCTMountingManager.performTransaction:` 主线程事务，按每 100ms 轮询取得的窗口启停；分析按最后应用的 tick 筛选同一回放区间，属于粗粒度同期诊断。`pollAgeMs` 不含 HTTP 与回调排队延迟，不是对齐误差上界；不得将原生总耗时除以 JS 窗口时长计算利用率。原生耗时独立报告，不与 JS 占用相加、不等同 GPU 呈现。轮询和 profiler 有开销，因此该轮不得替代无 profiler 的计时轮。库 360 秒自清理；runner 结束再重启 App 卸载注入。长窗口 Tracing 曾出现 Hermes 连接关闭，使用短分段避免无限累计 profiler 数据。

完整快照/事件与稀疏增量覆盖也必须按实际 fixture 报告，不把 `l2Book` 快照称作 delta。HL 协议依据：[WS subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[WS timeouts/heartbeats](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)。

本次实测与测量边界见 [FINDINGS.md](./FINDINGS.md)。

`analyze-workload.mjs` 可追加第四个参数指向已保存的 `.symbols.json`，离线重新归因历史 trace，不重新采样，也不拿当前源码映射旧 bundle。`consumerRendering` 记录具名真实 native 组件调用栈的包含式采样占用；各组件可能重叠，不能相加或把 sampleHits 当成 render 次数。
