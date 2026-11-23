---
status: accepted
date: 2026-11-02
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Mobile 双端 TrueSheet，sheet 生命周期归所属功能

## Status

方案 accepted（2026-11-02，大佬逐项及整体确认），已授权先验证并修复关闭触摸问题，通过后继续全量迁移。当前运行时代码仍按 ADR-0176 工作，本 ADR 不代表迁移完成或性能验证通过。

验证进展（2026-11-02）：首轮因 iOS 26.5 / Android 关闭吞点击而暂缓。续查已用公共原生转场协议及 dim 交互修复通过双端核心矩阵、取消手势、叠放状态保留和软键盘恢复；iOS 27 追加回归通过。修复已固定为 TrueSheet 4.0.1 的依赖 patch，可以进入迁移。见[实测报告](../spikes/mobile-true-sheet/2026-11-02-FINDINGS.md)。当前业务仍使用 gorhom，全量迁移与签名活路径 testnet QA 尚未完成。

实施进展（2026-11-02，SIGLA-1908）：新底座 `src/ui/infra/sheet/`（`Sheet` + `useSheet` + `SheetScrollView` / `SheetFlashList`）与全局观察面 `src/ui/infra/sheet-presence/` 落地，Preferences 的 Theme / Language / Number formatting 已在业务运行时使用 TrueSheet；其余入口仍走 gorhom（expand–contract，SIGLA-1909~1918）。

实施进展（2026-11-02，SIGLA-1910）：市场选择（两个交易面 / 两个看图面 / Outcome 空态）、Token List、K 线周期 More、图表设置及其 Chart type / Indicators 子选择、盘口分组与档位详情改为功能自持 TrueSheet。底座补两条：① 一只 sheet 内多个滚动容器按「后登记者生效、撤销回落」交接原生 scrollable（横滑 pager 只登记当前页，下拉关闭跟眼前那条列表）；② sheet body 不继承所在屏「被盖满」的展示暂停（盖住屏的就是它自己），屏失焦 / 进后台仍随屏停。选币的市场切换与导航在原生关闭完成后执行（切到另一类市场会卸载持有 sheet 的交易面）。

实施进展（2026-11-03，SIGLA-1918 收口）：SIGLA-1908~1917 全部批次已迁完，最终运行时只剩 TrueSheet。gorhom 依赖（含 `@gorhom/portal` 与 pnpm patch）、`SheetHost` 全局宿主与 `openSheet` / `dismissSheet` / `replaceSheet` / `dismissSheetAndWait` 命令、宿主浮层槽（`useSheetOverlay` / `SheetOverlayFrame`）、`SheetList`、`Input` 的 `BottomSheetTextInput` 分支与 `legacy-host` 观察面发布源均已删除；ESLint 改为无门的 `GORHOM_RETIRED_BAN` 防回潮，TrueSheet 记入 ADR-0126 准入表（③态）。签名活路径与双端设备矩阵的实测范围见 SIGLA-1918 收尾 comment。

落地后取代 ADR-0063 的全局单宿主与所有 sheet 禁止路由化的约束、ADR-0176 的 gorhom 选型，以及 ADR-0203 决策 6 的自绘 sheet 外观路径。历史实测保留，不因本 ADR 而作废。

## 决策与取舍

目标是整体跟随系统原生外观与交互；iOS、Android 统一采用 TrueSheet。选型不以保留现有 openSheet 等 API 为约束。

局部选择、输入和确认由所属功能就地声明 sheet，持有实例与业务状态；只有需要独立导航身份、返回历史或深链的流程才采用官方 Sheet Navigator。共用 UI 封装承担原生配置、生命周期适配与必要的转场协调，不再强制全局只能存在一个原生实例，也不把所有业务内容塞入全局 ReactNode 槽。

与维持全局宿主相比，本方案需要迁移调用点、结果结算、遮挡与反馈逻辑、测试和架构闸；收益是业务生命周期与所属功能一致，并自然保留局部 context。将所有 sheet 路由化也不采用：局部瞬时操作无需独立导航身份。

父表单内的子选择器叠放；关闭子 sheet 后回到父表单并保留输入。互不相关的操作先关闭当前 sheet，再呈现新的 sheet，避免无关操作不断堆叠。

## 实施条件

必须验证并解决关闭转场期间背后点击丢失的问题：关闭开始后，已露出的背后按钮收到的操作不能要求用户再点一次。后续若打开另一 sheet，可等待当前关闭完成后自动呈现。架构调整本身不算修复证据。

允许 TrueSheet 小范围、可回归验证的原生 patch；若必须改 React Native 核心，先给出根因证据和维护成本，再由大佬决定。双端回归及签名活路径 testnet QA 仍适用。

候选版本、叠放与切换细节及验收证据见[讨论记录](../spikes/mobile-true-sheet/2026-11-02-reassessment.md)，未确认项不视为本 ADR 已裁定。

参考：[TrueSheet Usage](https://sheet.lodev09.com/usage)、[Navigation](https://sheet.lodev09.com/guides/navigation)、[历史关闭吞点击实测](../spikes/mobile-true-sheet/dismiss-swallows-taps-FINDINGS.md)。
