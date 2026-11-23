# SIGLA-571 实测记录

真实壳回放、公开读写与恢复、原生触摸校准、Release 归档恢复和分项成本采样均已有实际证据。最终两市场探针复跑、无 Profiler 回放和收尾检查均已通过。目标 iPhone 17 真机未测，归 SIGLA-572；模拟器报告不冒充真机基线。

## 身份与条件

- 未改造代码固定点：`5df456f6dd9e50ba8c345c1383a761ba8b0b96c3`，develop。普通产品入口和业务代码未改动。
- iPhone 17 simulator，iOS 26.5，UDID `D6A7A1D8-9E0A-4FC8-8308-DA461BD3A9A1`；arm64 宿主，Xcode 26.6 / 17F113，Node 25.2.1，pnpm 10.34.3。
- 回放：native Debug dev-client，Hermes，实际 `__DEV__=false`，Metro `minify=true`；125 秒 timer 窗口、120 秒固定行情，20ms 理想采样周期。交互在压力窗口内；不作为独立稳态分布。采样时无 profiler、构建或全测试并行。
- 原始归档：native Release，`DEV=false`，Expo export `minify=false`，Hermes bundle。与回放壳配置不同，不混并统计。
- 本固定点的四个热点转换均无 Compiler memo cache；该结论只描述 SIGLA-571 基线。SIGLA-579 已启用并核验发布配置，当前覆盖与 A/B 见 [SIGLA-579 报告](SIGLA-579.md)。共享 Vitest preset 启用 Compiler，因此组件测试只验证行为，不作为发布包性能证据。
- 冻结 metadata 来自仓库 testnet recordings；价格、时间线、余额、成交事件为 synthetic。真实用户地址只在本地 SDK 订阅上下文使用，保存的 transport 报告替换为 `redacted`；无真实 exchange 写入。

## 原生触摸与原始红证据

[校准](evidence/native-calibration-2.json)以 28 个六位视觉锚点对齐原生时钟与录像 PTS，最大残差 18.706ms。[逐帧响应](evidence/native-response.json)从 UIKit touch 估计 PTS `17.304474875`，到 sheet backdrop 首次可见改变 `17.636667`，单样本 **332.192ms**；上一帧仍未改变为 `17.626667`。

这是实录像素变化，非 JS onPress/rAF/布局回调。ROI 为已目视核对的空白背景，阈值为 3 灰阶；`CADisplayLink.targetTimestamp` 不是实际呈现时间，残差不是统计置信区间。单次 simulator 结果仅支持工具校准与红证据，不证明目标设备 P95。注入探针 45 秒结束并清理，后续已重启 App。

JS 探针用真实 Node 300ms 阻塞验证阳性，同时验证 interval 清理和重复采样；不是把 synthetic 阻塞当作 App 故障。同期原生回放也测到了 >250ms 停顿，具体结果见末尾表。

## 原始 Release 恢复

归档及源码、依赖身份在 `/Users/ziyi/sigla-evidence/SIGLA-571/baseline/`。已从 zip 解压、覆盖安装、启动；截图显示真实 Markets 页面，安装后 Hermes hash 与保存值一致。不是只记录一条未执行的构建命令。恢复后已装回原有 Debug dev-client。

[构建身份](evidence/baseline-identity.json)与[重装证明](evidence/baseline-restore-proof.json)：

- Release zip SHA256：`9033c3aa6cb8636df7b32a52103ebdabfe6665a735a59a5a1834e6d8a18ef89d`
- Hermes SHA256：`50d4037109d2802ac88065460ea9cd43f2a7560f6539cb517daf269755682ccc`
- 原始 pnpm lock SHA256：`5094629eb4d74d1a13455e0d243073841d5308a210bc04f8dcefe124aa22c1ee`

归档保存在该用户持久目录，不在 Git，也未上传外部存储。后续同机可直接重装；迁移机器需要复制归档并核对 hash。

## 证据范围与测量边界

公开包根装配的测试共 7 项：perps 确认、取消、丢 ack 后按原 cloid 恢复；spot 确认、取消；另有两市场真实公开成交读流程。使用真实 Ticket、WriteAction、domain、SDK 与 HyperliquidTransport，外围替换 fetch、外部 subscription SDK、确认宿主和合成账户。断言 exchange 请求及卸载订阅释放。原生回放取消确认；真实签名提交的行为证据来自这些测试，不宣称已完成真机交易 QA。

现有追加流 `userFills` 包含 BTC 与 @1035 的稀疏事件、重复身份和重订阅完整快照。公开 `useUserFills` / `useSpotUserFills` 测试从 SDK 输入经过真实 transport、ACL、QueryClient、hook 和 entity，断言跨市场过滤、增量去重、暂停时退订、恢复后确实再次订阅、恢复快照替换旧列表、再次增量不重复，以及 BigNumber `tradeValue`。没有直接调用 merge 函数或手写 query cache。卸载后同时检查订阅和 interval 释放。原生回放另外验证真实 socket 断线后的独有最终盘口价格可见；没有新增 fastAssetCtxs 协议，也不把 l2Book 快照称为 delta。

工作量采样使用同一 120 秒回放，在 tick 150 与 800 各开始约 10 秒 Tracing，记录实际 tick 边界。Metro 官方 symbolicate 把 Hermes 采样映射回源码，按最内层识别边界归因领域计算、通知交付、React renderer，并把原始 host frame `completeRoot` 的同步原生提交占用单列。独立注入库计时真实 `RCTMountingManager.performTransaction:` 主线程挂载，分析时按同一 tick 窗口筛选；主线程耗时不能和 JS 线程采样占用相加。通知包含未另识别的下游交付工作，React 包含 renderer bookkeeping。这是采样估计，不是每个函数逐次精确 CPU 计时。

覆盖率指活跃采样栈中**至少一个 frame** 映射成功，并非每个叶函数都已映射。报告保留 other、idle、GC、原生轮询年龄和热点，不能仅用每类非零验收。HTTP 轮询周期 100ms、profiler 和注入均有开销；此轮不是无 profiler 交互延迟基线。

125 秒连续 Tracing 尝试在收集时出现 `Hermes connection closed`，不能当成功结果；没有发现对应的本地 Sigla crash report，原因未定。短分段成功采集。BTC 一轮第二段还存在窗口前 idle 前缀：负 delta 回到上一段末尾 +1µs，再以正 delta 补偿。分析器依 `Profile.startTime` 累积绝对时刻，与实际 `TracingStopped` 取交集，保留裁剪诊断；不得把 56 秒补偿误算成函数成本。正反测试分别验证历史前缀、窗口内时间倒退拒绝、跨边界归因不重复计数。原始 trace 不修改，报告保存其 SHA256。

审查发现的原生失败边界已修复：无效轮询不再关闭窗口；同名多段、轮询失败或样本截断一律拒绝分析，避免只取第一段而静默漏计。原始有效轮次每市场只有一段，最终探针复跑已验证质量字段。

排除的早期证据：构建期间采的 `btc-original-js.json`、仅一位色块的首轮校准、因重启或 sheet 退出动画导致失败的 UI 轮次。首次同期成功轮没有 revision 2 成交样本，保留作复跑历史，不作为最终 fixture 报告。

完整原始日志、录像、UI 截图和 trace 均在 `/Users/ziyi/sigla-evidence/SIGLA-571/`；Git 只保存脱敏的小型报告和工具。`README.md` 给出复跑入口。

## 最终固定回放的分项成本

两市场均为 revision 2、每段约 10 秒（实际 ticks 150–249、800–899，共约 20 秒），在同一 120 秒输入时间线内采样。原生 UI 流程分别在 tick 509 / 562 完成，之后实际断言最终恢复盘口。以下 JS 数字为采样归因占用，单位 ms：

| 市场 | 领域计算 | 通知交付 | React renderer | 同步 native completeRoot | other | idle / GC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BTC | 184.382 | 127.190 | 7140.744 | 12211.037 | 225.370 | 95.806 / 31.891 |
| HYPE-USDC | 284.042 | 293.569 | 7648.286 | 10834.473 | 823.816 | 93.795 / 41.710 |

原生主线程挂载单独统计，不与上表相加：

| 市场 | 事务数 | 总耗时 ms | P95 ms | 最大 ms | 最大轮询年龄 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| BTC | 396 | 3315.702 | 9.584 | 13.745 | 1656.943 |
| HYPE-USDC | 351 | 3198.662 | 10.829 | 18.503 | 1588.729 |

报告：[BTC](evidence/BTC-workload.json)、[HYPE/USDC](evidence/HYPE-USDC-workload.json)。活跃栈至少一个 frame 映射成功分别为 99.996% / 99.982%；other 约占 1.13% / 4.12%，主要为 SDK 事件、worklets 等未单列工作。最显著占用为 `completeRoot`，其次为 React `renderWithHooks`；不能据此把未知工作量藏进领域计算。本轮没有历史负时间前缀，原始 trace SHA256 见报告。

每市场原生报告唯一，`pollErrors=0`、`droppedSamples=0`。**100ms 是调度周期，不是对齐精度保证**：距上次在主线程应用轮询响应的时间最大为 1.66 / 1.59 秒；它尚未包含 HTTP 往返及响应回调排队，不是 tick 对齐误差上界。因此挂载统计只是同一回放分段的粗对齐成本，不能宣称逐帧或毫秒级与 JS 同步。每条原生样本保留时间与轮询年龄，后续比较需沿用此方法及误差；不能除以 JS 的 20 秒计算原生利用率；严密因果分析须另做时钟对齐。

## 最终无 Profiler 回放

两市场实际跑完 revision 2 的 1200 tick；真实 UI 完成编辑、盘口回填、设置重开、确认和取消，终点独有恢复价格断言均通过。普通轮 `nativeCosts=[]`，证明没有继续加载原生测量库。JS 为 125 秒计时窗口、理想周期 20ms；数值是回调超出周期的延迟，不是触摸首帧。

| 市场 | 样本数 | P95 延迟 ms | 最大延迟 ms | 超过 250ms 次数 | UI 完成 tick |
| --- | ---: | ---: | ---: | ---: | ---: |
| BTC | 584 | 632.875 | 1266.345 | 210 | 486 |
| HYPE-USDC | 349 | 763.977 | 2291.172 | 260 | 509 |

[脱敏摘要](evidence/replay-final-summary.json)及[原始证据 SHA256](evidence/raw-sha256.json)。两市场均无未知输入错误；timer 阳性与清理测试保持绿色。另一次实际 SIGTERM 中断实验返回预期失败，9898 关闭且普通会话不存在 JS 探针，详见持久证据目录 `interrupt-proof.json`。测量后均恢复普通入口。

## 收尾检查与偏差

全仓 `NODE_OPTIONS=--no-experimental-webstorage pnpm exec turbo run test --concurrency=1 --force`：**24/24 tasks 成功，0 cache，3m11.422s**；包含本票 7 项公开流程测试及 11 项工具测试。

- TypeScript：`pnpm typecheck`，48 个项目零错误。
- 针对性真实公开流程：perps 4 + spot 3 项通过；诊断工具 Node tests 11 项通过，含阻塞阳性与拒绝无效证据的反证断言。
- 变更范围 ESLint：0 error / 0 lint warning；仅输出多 tsconfig 的性能提示。
- `pnpm react-doctor --scope changed --base 5df456f6dd9e50ba8c345c1383a761ba8b0b96c3`：mobile、perps、spot 均 0 issues，工具不提供分数。
- Standards 只读复审：0 个未解决问题，未发现凭据；原生失败窗口、重复窗口与截断风险已修复并复验。
- Spec 只读复审：0 个未解决问题；稀疏成交真实消费者测试及分项成本证据已补齐，确认粗对齐限制不阻塞本票工具验收。

环境偏差：Node 25 默认 Web Storage 使既有 `localStorage.clear` 测试报错；全测试使用 `NODE_OPTIONS=--no-experimental-webstorage`，未修改业务代码或绕过断言。GitHub 冻结历史 issue 读取曾因本机 `gh` 不可用失败；已读本地冻结 native-mobile PRD、Linear 父子票与 ADR-0115，不以缺失历史读取替代当前验收。

本票没有剩余外部阻塞。目标 iPhone 17 真机证据仍为 **partial**，按票面归独立 SIGLA-572；本实现不启动后续票，不 push、不发布。
