# Sheet 与键盘关闭时序

2026-11-03～04，基于 `8424fc8d1925060861353aebe0954d71d5bb6dfd` 的工作区变更。判据是用户视频中的「sheet 已经滑走，键盘才开始退出」，不以最终两个控件都消失代替时序验证。

## 原因与修复

iOS 26 的程序化关闭由既有 TrueSheet patch 驱动。原生确认关闭时没有结束 sheet 内的编辑，键盘直到转场末段才收到退出通知。关闭动画改为 0.28s 不能解决这一先后关系。

修复落在 `TrueSheetViewController.emitWillDismissEvents`：确认本 sheet 在关闭、且本视图中有 first responder 时，调用 `[self.view endEditing:YES]`，然后继续原有生命周期。它不操作父 sheet 的输入，不在手势刚开始时强制失焦；原生取消手势仍由 UIKit 处理。依据：[Apple UIView.endEditing](https://developer.apple.com/documentation/uikit/uiview/endediting(_:))。

JS 的 `Sheet.present` 同时去掉全局 `Keyboard.dismiss()`，让原生库保存、交接输入焦点；否则打开子选择器前父输入就被 JS 清焦点。原生父层焦点恢复逻辑保持库现有实现，没有额外定时器或重复 focus 补丁。Android 既有程序化关闭已在动画前调用 `dismissKeyboard()`，本次没有改 Android 原生实现。

Gallery 外层 ScrollView 改为 `keyboardShouldPersistTaps="handled"`：sheet 虽由原生重新呈现，仍处于这棵 React 树；外层默认行为会先吞掉带键盘时的子选择器点击，使父子回归无法准确触发。

## 红绿证据

iOS 26.5，iPhone 17 Pro `CC1F2AB8-8163-4212-9CEC-44D5DCD3E1B8`，本检出 Metro `8081`。临时原生探针以单调时钟记录生命周期与键盘通知，正式依赖补丁不含探针。

| 录制样本 | 键盘开始退出相对 sheet 关闭起点 | 键盘退出完成相对 sheet 离场 | 判定 |
| --- | ---: | ---: | --- |
| 修复前，新建 Bot 取消 | +313.5ms | +234.7ms | 红：串行 |
| 修复候选，新建 Bot 取消 | +31.6ms | +4.0ms | 绿 |
| 修复候选，市场搜索关闭 | +16.2ms | +7.3ms | 绿 |
| 修复候选，杠杆数字输入取消 | +27.7ms | +2.9ms | 绿 |

通知只能证明事件时序；同时查看[修复前录像](./2026-11-04-keyboard-evidence/bot-baseline.mp4)、[Bot 修复候选录像](./2026-11-04-keyboard-evidence/bot-candidate.mp4)、[搜索修复候选录像](./2026-11-04-keyboard-evidence/search-candidate.mp4)，确认实际软键盘与 sheet 一起退出。候选到正式补丁只增加「当前 sheet 确有 first responder」的范围判断，没有改变有输入时的关闭路径。

复跑已冻结的红绿判据：

```sh
node docs/spikes/mobile-true-sheet/2026-11-04-keyboard-evidence/assert-keyboard-dismiss.mjs docs/spikes/mobile-true-sheet/2026-11-04-keyboard-evidence/bot-baseline.ndjson
# 退出码 1，keyboardStartLagMs ≈ 313，keyboardEndLagMs ≈ 235
node docs/spikes/mobile-true-sheet/2026-11-04-keyboard-evidence/assert-keyboard-dismiss.mjs docs/spikes/mobile-true-sheet/2026-11-04-keyboard-evidence/bot-candidate.ndjson
node docs/spikes/mobile-true-sheet/2026-11-04-keyboard-evidence/assert-keyboard-dismiss.mjs docs/spikes/mobile-true-sheet/2026-11-04-keyboard-evidence/search-candidate.ndjson
node docs/spikes/mobile-true-sheet/2026-11-04-keyboard-evidence/assert-keyboard-dismiss.mjs docs/spikes/mobile-true-sheet/2026-11-04-keyboard-evidence/numeric-candidate.ndjson
# 三条均退出码 0
```

采集新数据时，可显式应用[诊断探针](./2026-11-04-keyboard-evidence/timing-probe.patch)并重编壳，日志落 App 数据容器的 `Documents/sheet-keyboard.ndjson`。测试前先确认完整软键盘在场，通知本身不能排除只有硬件键盘工具条的情况；测试后反向撤掉诊断探针、重编，不将诊断内容并入正式 patch。

## 验证范围

正式净包已重编安装，确认二进制不含临时时序 / 焦点探针。[最终净包关闭录像](./2026-11-04-keyboard-evidence/final-clean-close.mp4)中，数字软键盘与 sheet 在同一退出阶段移动。Gallery 的 Done 只结算本地演示草稿，不发送订单；它避开 Expo 调试悬浮按钮与 Cancel 的重叠。

短拖取消后，草稿 `56.78` 与完整数字软键盘均保留，见[取消手势截图](./2026-11-04-keyboard-evidence/cancelled-drag.png)。成功动作已抽取为 `apps/mobile/.agent-device/sheet-keyboard.ad`；离场 / 草稿断言不能替代视频与时序判据。最终脚本实际回放通过：23 步，18.8s。

```sh
# 先用 dev-slot 占用目标设备；显式 UDID 避免多模拟器时误选。
pnpm exec agent-device replay apps/mobile/.agent-device/sheet-keyboard.ad --udid CC1F2AB8-8163-4212-9CEC-44D5DCD3E1B8 --session sheet-keyboard
```


- Sheet 生命周期、父子局部状态、MarketPicker 与 Gallery 同步回归：129 项通过。新增的全局失焦断言先在旧实现失败（2 项），去掉 JS 全局 dismiss 后通过。
- mobile TypeScript：通过。
- 改动 TS/TSX 的 ESLint：0 error；两个既有测试文件超过 500 行的 warning 保留。
- `pnpm react-doctor --scope changed`：扫描 8 个文件，0 issues。
- 正式 patch 对全新 4.0.1 内容反向 dry-run 通过；冻结锁文件离线安装通过。锁文件只更新本依赖 patch 的 3 处校验引用。

[父子返回样本](./2026-11-04-keyboard-evidence/stack-toolbar-only.png)保留了输入值与选中值，原生 first responder 恢复调用成功；但该模拟器的返回样本只显示了键盘工具条，完整软键盘自动返回尚未验证通过。移动恢复时点与 reloadInputViews 的对照没有收益，未保留这些实验修改。不能据此宣称父子软键盘恢复、iOS 27、Android 或真机完整矩阵已通过。

构建环境记录：重新安装依赖后执行了 `pod install --no-repo-update`，补回 Expo SQLite 的生成头文件；针对旧 UIKit / SQLite module cache 使用了临时构建配置与缓存重建，没有提交 Xcode 配置或缓存修改。净包构建使用 `XCODE_XCCONFIG_FILE=/tmp/sigla-sheet-keyboard-build.xcconfig`，内容仅为 `CLANG_ENABLE_EXPLICIT_MODULES = NO` 和 `SWIFT_ENABLE_EXPLICIT_MODULES = NO`。
