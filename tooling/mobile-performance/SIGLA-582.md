# SIGLA-582 iPhone 17 两市场 30 分钟验收

状态：**Blocked / In Progress**。本轮完成了不依赖外部设备的可安全工程范围，但没有目标物理 iPhone 17、签名 iphoneos Release、SIGLA-572 同机基线或已完成的 SIGLA-581 合流候选。Perps/Spot 真机 30 分钟运行均未开始，有效真机交互、CPU、内存、thermal 和 power 样本均为 0；因此不计算 P95、不判断发热根因，也不勾 SIGLA-582 的任何 AC。

## 现场盘点（2026-09-10）

- `xcrun devicectl list devices` 只列出一台 **unavailable iPhone 16**（marketing name 明确为 iPhone 16，`productType=iPhone17,3`）；提交证据已脱敏本机 CoreDevice identifier。详情是缓存记录：iOS 26.0 Beta、`ddiServicesAvailable=false`、`tunnelState=unavailable`、最后连接时间 2025-07-05。它不是目标 iPhone 17，也不在当前可安装状态。
- `xcrun xctrace list devices` 将上述物理 iPhone 列为 offline；唯一可用的 iPhone 17 是 iOS 26.5 simulator。simulator 不替代真机验收。
- `security find-identity -v -p codesigning` 只找到 1 个 macOS Developer ID Application identity，未找到 Apple Development/Distribution identity。该结果只描述当前 keychain，不推断远端/EAS 账号完全无凭证。
- 在 `/Users/ziyi/sigla-evidence`、`apps/mobile`、Downloads 和本机 Xcode Archives 的可见范围内未发现 `.ipa` 或 Sigla iphoneos archive。现存 Sigla Release 证据均是 `Release-iphonesimulator`。
- SIGLA-581 候选产品源码为 `6d0a360b5`，证据 commit 为 `1dc160ce0`。现有 `pro.sigla.mobile` 1.0.0 (1) Hermes bundle SHA256 为 `60eb4df5...7fc4`，Info.plist 明确 `CFBundleSupportedPlatforms=iPhoneSimulator` / `DTPlatformName=iphonesimulator`；codesign 为 ad-hoc、无 TeamIdentifier。它只可安装到 simulator。
- 工具可用性：Xcode 26.6 (17F113)、Maestro 2.10.0；仅说明后续入口可执行，不代表已完成真机采集。
- `verify-mobile` 在现有 iPhone 17 / iOS 26.5 simulator 的 unsigned Release 上完成只读烟测：Markets/Perps/Spot、BTC 行以及 Perps → Spot → Perps 均通过；App 随后已终止。该结果只证明恢复入口可执行，不进入真机 P95/CPU/内存/功耗结论。

机器现场清单在 [SIGLA-582-blocker-manifest.json](./evidence/SIGLA-582-blocker-manifest.json)，入口生成的 [SIGLA-582-blocker-report.json](./evidence/SIGLA-582-blocker-report.json) 为 `blocked`，列出 24 个 blocker；当前可见的候选身份、运行时约束、SIGLA-581 候选账与 SIGLA-579 成本报告均以 SHA256 串起并重新计算一致；缺失的设备原始清单、SIGLA-572 原始基线、签名 IPA/安装账与真机运行产物保持显式 blocker。

## 上游实时状态与候选边界

| 票 | 现场状态 | 对 SIGLA-582 的含义 |
| --- | --- | --- |
| SIGLA-572 | In Progress | 8 项 AC 均未勾；无目标设备、原始签名 Release、两市场 30 分钟基线或功耗门槛。它原生 blocks SIGLA-582。 |
| SIGLA-579 | In Progress | Compiler 接入与 simulator A/B 已有证据，但真机/签名 Release/签名活路径缺失。 |
| SIGLA-580 | In Progress | UI-thread slider 与 sheet 交互工程已提交；同输入严格 A/B 和 review 后完整 UI/Release 复跑未完成。 |
| SIGLA-581 | In Progress | 已固定合流候选与 50 条证据账，但只有 unsigned simulator Release；Mobile Spot/多动作与 Web 部分真实写回归缺失。它原生 blocks SIGLA-582。 |

本票不修改任何上游票的状态、AC 或 label。

## 本轮工程交付

- `sigla-582-acceptance.mjs`：从原生交互与资源 JSON artifact 重算两市场三个窗口中价格/数量/金额输入、slider、sheet 首开/重开和切币各自的 P95/最大值；资源序列必须从第 0 秒覆盖完整运行且不超过基线采样间隔。入口同时验证物理 iPhone 17 的 `devicectl` 原始清单、SIGLA-572 两市场基线 artifact、签名候选与安装账、系统刷新率 hitch 门槛、展示预算/事件/命令来源、成本来源及 TestFlight 追溯。
- 真实验收会解包 IPA，以 `Info.plist` 与 `codesign` 复核 `iPhoneOS`/`iphoneos`、bundle/version、非 ad-hoc 签名、Authority 与 TeamIdentifier；测试夹具默认被生产入口拒绝。
- 所有原始 artifact 都要求相对路径 + 预期 SHA256；文件缺失或被替换时报告保持 blocked。
- `README.md` 固定恢复步骤、两市场独立采样、Apple Power Profiler/真实设备 hitch 条件、HL 真实网络边界、报告与清理要求。入口不调用发布/TestFlight，也不会自动生成真机指标。
- `sigla-582-acceptance.test.mjs` 通过 CLI 与文件产物验证 fail-closed 行为；测试夹具只可经直接注入的检查器得到 `fixture-passed`，生产 CLI 没有旁路，也不会产出 `passed`。

## 协议与性能依据

真实网络长跑不能用展示合帧丢弃 HL 事件；官方订阅文档是消息形态判官：[Hyperliquid WebSocket subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)。安静 channel 需要 ping/pong 保持连接，不能把报价未变化当成断流：[Hyperliquid timeouts and heartbeats](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)。

Apple 说明 Power Profiler 的数值不可跨设备型号比较、充电时 overall system power 为 0，并建议前后多次采样：[Measuring your app’s power use with Power Profiler](https://developer.apple.com/documentation/xcode/measuring-your-app-s-power-use-with-power-profiler)。Apple 也建议在真实设备上定位 hitch：[Improving app responsiveness](https://developer.apple.com/documentation/xcode/improving-app-responsiveness)。这些限制已进入恢复入口，不用 simulator、单次峰值或“手感不热”替代。

## 剩余 blocker

1. 连接并确认 marketing name 为 iPhone 17 的物理设备，保持 available、信任与 Developer Mode 可用。
2. 取得与当前候选源码/依赖可追溯、签名且可安装的 iphoneos Release，并先完成 SIGLA-581 剩余正确性验收。
3. 在同一设备完成 SIGLA-572 原始 Release 基线，事先固定样本量、CPU/内存 slope、持续 thermal 与 power 门槛，并建立用户 TestFlight build/触发路径关系。
4. 按固定方法分别运行 Perps/Spot 30 分钟，保留开始/稳态/第 30 分钟交互分布和全部原始时间序列；运行机器入口直至真实证据得到 `passed`。

条件满足前 SIGLA-582 必须保持 In Progress，不得标记用户发热问题已解决。
