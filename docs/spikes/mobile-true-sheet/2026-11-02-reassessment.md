# 原生 sheet 方案重新评估

状态：整体方案已确认；本轮验证结论为 **全量迁移 NO-GO**（2026-11-02）。iOS 26.5 关闭触摸仍失败，原生容器修补无效，Android 也有失败样本。见[实测报告](./2026-11-02-FINDINGS.md)。架构方向见 [ADR-0233](../../adr/0233-mobile-native-truesheet-feature-owned-lifecycle.md)，当前运行时代码尚未迁移。

## 已确认目标

大佬要求 bottom sheet 整体跟随 iOS 原生外观，具有 iOS 原生体验（2026-11-02）。

大佬进一步明确：再次尝试 TrueSheet，并解决关闭转场期间暂不可操作的问题。不接受仅以「原生系统行为」为由保留该问题。此处确认的是评估与修复目标，尚未确认全量迁移方案。

修复边界已确认：允许给 TrueSheet 做小范围、可回归验证的原生 patch；若必须修改 React Native 核心，先提供根因证据与维护成本，再由大佬决定，不直接实施。

验收口径已确认：关闭开始后，点击已露出的背后按钮必须生效；若操作要打开另一个 sheet，可以等待当前 sheet 关闭完成后自动呈现，用户无需再点一次。点击接收与后续原生模态呈现分别验证。

平台范围已确认：iOS 与 Android 统一采用 TrueSheet，分别跟随各自系统的原生 sheet 外观与交互。此为目标方案，是否具备落地条件仍由实测判定。

接入形态已确认：局部交互由所属功能就地声明和管理；有独立导航语义的流程才路由化；共用 TrueSheet UI 封装，取消全局只能存在一个原生 sheet 实例的限制。不以兼容现有 API 为目标。

切换语义已确认：父表单内的子选择器叠放，关闭子 sheet 后回到父表单并保留输入；互不相关的操作先关闭当前 sheet，再呈现新的 sheet，不持续堆叠。此语义需由双端实测验证状态保留与生命周期。

## 现有依据

- 当前底座是 gorhom 单宿主，见 [ADR-0176](../../adr/0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md)。
- ADR-0203 决策 6 规定：原生关闭转场吞背后点击的问题未解决前不换；React Native / Expo 或 UIKit 修掉该窗口后复核。
- 上次验证环境为 Expo 57 / RN 0.86.3 / TrueSheet 3.11.18；本次仓库依赖为 Expo 58 / RN 0.88.0，旧实测不能直接证明新环境的表现。
- [官方仓库](https://github.com/lodev09/react-native-true-sheet)介绍 4.0 布局引擎重写；[官方更新记录](https://github.com/lodev09/react-native-true-sheet/blob/main/CHANGELOG.md)在本次查阅时将 Expo 58 / RN 0.88 兼容修复列于 Unreleased。候选版本及发布状态须在验证前核实。
- 布局重写不能作为关闭转场吞点击已修复的证据；历史复现方法与数据见 [FINDINGS](./dismiss-swallows-taps-FINDINGS.md)。
- 补充查阅发现官网及 [Releases](https://github.com/lodev09/react-native-true-sheet/releases)已介绍 4.0 / Expo 58 支持，但 raw main 的 package.json / changelog 返回 beta / Unreleased 内容，来源状态不一致；不能据其中单一页面断言修复尚未发布。候选版本以实际包元数据及对应 tag 源码核实。

## 执行方案（大佬已整体确认）

1. 核实实际发布版本、对应源码与当前 Expo / RN 兼容性；构建隔离的双端最小复现。
2. 使用亚秒级触摸输入及原生到 JS 的事件记录，验证关闭后约 50 / 100 / 150 / 300 / 500ms 的连续操作；这些是采样档位，实际间隔须记录。覆盖蒙层关闭、按钮关闭、下滑关闭，区分点击是否送达与新 sheet 是否按生命周期呈现。先复现再修复，不以命令执行过慢造成的假阴性作为通过证据。
3. 若需原生 patch，限制在 TrueSheet 可维护范围；若必须改 RN 核心，提交根因与成本供大佬决策。无法满足点击验收时不宣称修复，不直接全量迁移。
4. 点击问题验证通过后，落地功能持有生命周期的共用 UI 门，迁移所有现有 bottom sheet，移除 gorhom 专属代码与依赖，同步架构闸和工作规则。
5. 双端验证输入与键盘、长列表手势、动态高度、父子 sheet 状态保留、取消与结果结算、遮挡与反馈层级，并完成相关签名活路径 testnet QA。

## 接入形态（大佬已确认）

大佬要求不考虑历史负担，按最佳实践重新选型，不以保留现有 API 为目标。

建议按交互语义确定归属：选项、输入、确认等局部交互使用就地声明的 sheet，由所属功能持有实例及状态，经 ref 调用原生 present / dismiss；需要独立导航身份、返回历史或深链的流程才采用官方 Sheet Navigator。共享 UI 门负责原生配置、生命周期适配与必要的转场协调，不预设只能存在一个原生实例，不通过全局 ReactNode 槽承载所有业务。

这不是官方唯一推荐架构，而是结合本项目交互所作的方案建议。[官方 Usage](https://sheet.lodev09.com/usage)展示组件与 ref 模式；[Navigation](https://sheet.lodev09.com/guides/navigation)同时支持导航模式与普通组件模式，并明确无需历史或深链时可以用局部 state 换内容。[Stacking](https://sheet.lodev09.com/guides/stacking)支持多个实例叠放。

影响范围包括宿主、触发点、取消与结果结算、遮挡和反馈层级、列表与输入门、测试、架构闸及相关 ADR。关闭转场触摸问题仍须独立解决，就地持有实例本身不构成修复证据。实施前需新 ADR 修订 ADR-0063 等现行约束。

未达成的选型不记为 accepted ADR；本议题尚无新增业务术语，不改领域词汇表。

## 版本核实

本次通过 npm registry 实际查询确认：`latest = 4.0.1`、`beta = 4.0.0-beta.31`；采用正式版 **4.0.1** 验证。该包 `gitHead = cc074e1c94762e9c3280bf1b631d630054fa6072`，peer `react-native >= 0.82.0`。旧 raw 页面返回的 beta / Unreleased 信息不能作为当前发布状态依据。

查询源：<https://registry.npmjs.org/@lodev09%2freact-native-true-sheet>、<https://registry.npmjs.org/@lodev09%2freact-native-true-sheet/4.0.1>。


## 同日最终续查

iOS 26.5 与 Android 的关闭问题已通过原生补丁核心回归，叠放和软键盘恢复也已验证。原先简单容器 patch 失败不等于无法解决。正式依赖固定为 TrueSheet 4.0.1，补丁和证据见 [FINDINGS](./2026-11-02-FINDINGS.md)。业务调用点尚未迁移，不能把准入通过当作双端全量迁移完成。
