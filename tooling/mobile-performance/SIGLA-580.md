# SIGLA-580 滑杆与 Sheet 原生交互

Mobile 百分比滑杆现在由 RNGH/Reanimated worklet 在 UI thread 更新轨道、圆点和手柄，只在成功结束时把最终百分比提交给公开 Order Ticket controller。SheetHost 继续使用当前 `@gorhom/bottom-sheet` 5.2.14 与既有 root host；本票修复关闭期间同 key 立即重开、手势/backdrop 关闭竞态与重复 dismiss，没有换容器或升级依赖。

## 红证据与实现边界

起点 `0619e143b` 的 `PercentSlider` 在每个 `onUpdate` 调 `runOnJS(commit)`，受控 `width/left` 要等 JS/React 回流；源码瓶颈样本与缺少 UI-thread seam 的红测试共同固定该基线（旧组件没有测试 target，因此测试在行为断言前即红）。Sheet 红测试证明关闭动画期间立即重开同 key 返回 false。原始日志在 `$SIGLA_EVIDENCE_DIR/pre-change/slider-red.log` 与 `sheet-red.log`。

实现只处理 0..100 的视觉/手势几何；Perps/Spot 分别继续经 `applySizeRatio` 公开意图编辑，金额、数量、容量与精度仍由 context 的 BigNumber 领域实现裁决。账户/市场用 primitive identity 隔离，受控值变化用单调代际拒绝迟到回调；切换、卸载或输入 ABA 后旧 UI 回调都不写新表单。测试覆盖更新、成功结束、取消、快速反向、输入框外部变化、回调替换、identity 切换和卸载。

SheetHost 的 body/chrome/keyboard 契约未改：`keyboardBehavior="interactive"`、`keyboardBlurBehavior="restore"`、pan-down 与 backdrop close 都保留。关闭中请求排入一个有界 replacement；同一 replacement key 去重；一次 dismiss 对全部 waiter 结算。`useLayoutEffect` 在 body commit 后 present，宿主调用次数由测试锁定。

没有修改 HL endpoint、字段语义、精度、签名或金融公式，因此本票未引入新的 HL 协议结论。固定回放仍使用既有协议证据：[WebSocket subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions) 与 [timeouts/heartbeats](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)。

## 直接原生测量

[机器对比](./evidence/SIGLA-580-comparison.json)来自 iPhone 17 simulator / iOS 26.5。`TouchProbe.m` 记录真实 `UITouch.timestamp` 和每帧 `CADisplayLink.timestamp/targetTimestamp`；录像只用于定位首个可见像素，不用 JS marker、Maestro wait 或 sheet callback 代替触摸时钟。分析器按当时 target interval 判断 hitch，不写死 60/120Hz。

| 交互 | touch → 首个可见变化 | 1 秒原生帧窗口 | 结论 |
| --- | ---: | --- | --- |
| 滑杆 | 13.858ms，映射残差 18.333ms | 61 帧，目标/最大 16.667ms，0 hitch | simulator 单样本通过；拖动视觉不等 JS commit |
| Sheet 首开 | 272.439ms，映射残差 20ms | 59 帧，最大 40.889ms，2 hitch | 首挂载仍是剩余热点 |
| Sheet 后续 backdrop/重开/拖动/X | 未逐项取像素延迟 | 五个窗口均 61 帧、0 hitch | 暖态开关稳定 |

起点 sheet 样本为 206.988ms，但时钟映射残差 315ms，只能作为红样本，不能与 20ms 残差的结果做可信快慢判决。起点录像报告 3 个 hitch，但不是逐帧原生样本。后测录像 PTS 也受 simulator recorder 稀疏帧影响，hitch 结论只取 native display-link 报告。完整视频/NDJSON/校准在 `$SIGLA_EVIDENCE_DIR/{pre-change,post-native}/`，不提交大文件。

现有库已把拖动和 sheet 动画放在原生/UI 路径；实测剩余问题集中在首次 portal/body 挂载，后续五次交互均 0 hitch。当前证据不支持为此升级依赖或重写原生容器，且重写会扩大全部业务 sheet 的 blast radius；因此保留可替换的 SheetHost 封装，并诚实记录首开热点。

## 固定回放与真实 UI

共享 `journey.yaml` 与 SIGLA-571~579 语义保持字节级不变。SIGLA-580 通过显式 `--scenario=sigla-580` 选择专用 journey；默认仍选旧流程，未知场景失败，选择逻辑有单测。runner 不再以固定 12 秒猜测首次 minified bundle 是否启动，而是有界等待 Hermes 可连接。

专用回放在持续 100ms 行情、tick 30 burst、tick 60 真断线/重订阅下执行盘口公开回填、settings sheet、滑杆、数量公开编辑、确认命令和取消。BTC/Spot 都完成 1200 tick、一次重连、零 transport error；交互分别在 tick 861/825 完成，恢复消息 10998/11183。BTC JS-delay P95 31.428ms、2 个 ≥250ms 离群；Spot 25.530ms、0 个 ≥250ms。与 SIGLA-579 的旧 journey 只能方向性比较：BTC P95 39.015→31.428ms，Spot 24.976→25.530ms；不得声称为严格单变量 A/B，也不隐去 Spot 小幅变差和 BTC max 2946.929ms。

这意味着“同一 SIGLA-580 专用 journey 的前后 A/B”仍缺起点运行：专用 journey 是实现后新增，起点构建也没有 Spot slider/testID，现有 SIGLA-579 回放不能冒充同一输入。为避免破坏共享 journey 或补造不可复现数据，本轮只把上述数字作为诊断，AC6 保持未满足。

review 前的 Debug dev-client 真实 UI flow 用 BTC perps 与 HYPE/USDC spot 完成价格/数量输入、滑杆公开结果、输入框交替、反向拖动、键盘中打开 sheet、backdrop、下拉、X 与重复开关，1m38s 通过。unsigned `Release-iphonesimulator` Xcode 构建成功、实际安装启动；未登录 Release 没有可用账户容量，按领域规则 `applySizeRatio` no-op，因此 Release 冒烟不伪造 100% 公开结果，只验证两市场输入与 sheet 全路径，42s 通过。review 后改动影响真实交互，未重新执行 simulator flow，因此 AC7 也保持未满足。

## 证据等级与遗漏

- real simulator：Debug/Release 原生壳、真实 UIKit 触摸、真实 SheetHost/手势与公开 controller；fixed replay 的行情/账户输入为 synthetic。
- partial：直接延迟与帧窗口都是 simulator 单样本；不能外推物理 iPhone 的 P95、thermal、energy 或 30 分钟稳态。
- omitted：没有目标物理 iPhone、可安装签名 Release 或安全 testnet 签名条件，故 approveAgent、approveBuilderFee、最终下单签名与真机验收未执行；没有发布、push 或 TestFlight。

复现命令：

```sh
node tooling/mobile-performance/run.mjs /absolute/evidence --scenario=sigla-580
node tooling/mobile-performance/analyze-frame-hitches.mjs touch.ndjson hitches.json
python3 tooling/mobile-performance/visible-response.py video.mp4 calibration.json response.json --label slider --roi 500,1320,100,80
```

## 最终验证

- `pnpm --filter mobile test`：162 files / 1168 tests 通过；review 新增的拒绝回滚、迟到 JS、identity remount 与 replacement 不覆盖用例包含在内。
- `node --test tooling/mobile-performance/journey-selection.test.mjs tooling/mobile-performance/analyze-frame-hitches.test.mjs tooling/mobile-performance/compiler-coverage.test.mjs`：6 tests 通过。
- `pnpm test`：24/24 workspace tasks 通过；随后只改 mobile/tooling，分别以上述全 mobile 与 tooling tests 复验。
- `pnpm typecheck`：3414 源文件 / 48 项目，零错误；`pnpm lint`：20 tasks 通过、0 error（仓库既有 warnings 保留）。
- `pnpm arch:headless-purity`、`pnpm arch:order-ticket`、`pnpm arch:tooling-bucket-fixtures`：全部通过，tooling fixture 7/7。
- `pnpm react-doctor --scope changed --verbose`：exit 0；工具按 `develop → main` 扫到 82 个跨票既有 warning、score unavailable，双轴 review 未把它们归因到本票新增逻辑。
- Xcode unsigned `Release-iphonesimulator` build、安装与 42s smoke 通过；Debug iPhone 17 完整交互 1m38s 通过。review 后的纯 TS 一致性修复由全 mobile、compiler coverage、typecheck/lint 覆盖，未重复把旧 simulator 运行冒充最终 commit 的重新打包。
- 双轴 code review 已执行；修复了连续百分比回归、拒绝/no-op 不回滚、迟到手势覆盖、identity 切换窗口、Sheet replacement 覆盖承诺 body、a11y 聚合、脱敏路径及旧 stdout 兼容 findings。
