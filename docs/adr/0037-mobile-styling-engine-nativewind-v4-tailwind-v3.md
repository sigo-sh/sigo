---
status: accepted
date: 2026-06-22
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0114-mobile-theme-preference-and-single-token-source
codified_in: []
---

# 移动端样式引擎 = NativeWind v4 stable + Tailwind v3（web 保持 Tailwind v4）

## Status

**accepted**（2026-06-22，spike 设备视觉验收通过）。

> **spike 验收结果**：worktree `feat/mobile-nativewind-v4` 实跑 iOS 模拟器（iPhone 17 Pro / iOS 26.5），真实 MarketsScreen **完整渲染、四点全过**：flex-row 横向不塌、bg-bg/text-muted/text-long/text-short 主题色生效、rounded-full 币图真圆、accent 青贯穿（Perp 下划线 / Markets tab / 杠杆 badge）；bootstrap + Privy + QueryClient + WS 实时数据链全部正常。v5 三墙在 v4 下消失。
> **harness 坑（记录给后续）**：全新原生构建的 expo-dev-client 用 `xcrun simctl launch`（含 `scripts/ios-sim.sh`）冷启动**不会自动连 metro**（无缓存 dev server URL）→ 报 `RCTFatal / handleBundleLoadingError`（与 JS/样式无关）。须用 dev-client 深链带 URL：`xcrun simctl openurl <udid> "siglamobile://expo-development-client/?url=http://localhost:8081"`。`scripts/ios-sim.sh` 的 launch 步骤应改用深链。

> ⚠️ **部分 superseded by [ADR-0114](./0114-mobile-theme-preference-and-single-token-source.md)**（2026-09-05）：**只取代决策 4**——「token 不在本次统一，保留 className（`tailwind.config.js`）与 inline（`colors.ts`）两套手工同步现状」的两套手工同步已经结束。颜色唯一真相源改为 `src/platform/theme/palette.ts`：`tailwind.config.js` 只写 `var(--color-*)`（零字面色值，由测试钉死），变量值经 NativeWind `vars()` 从 store 打在根 View 上；imperative 侧走 `useThemeColors()`。**决策本体不变**：NativeWind v4 stable + Tailwind v3、metro babel transformer 与 NativeWind worker 正交、web 保持 Tailwind v4、token 名沿 web `theme.css` 同源。

本 ADR 调整的是 [ADR-0033](./0033-native-mobile-app-react-native-reusing-react-free-core.md) §Consequences「样式地基另案」+ issue 02 定下的**样式引擎版本前置**（NativeWind v5-preview + Tailwind v4）；**不**推翻 [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) 的决策本体（自建视觉原语 + 不引组件 kit + `@gorhom/bottom-sheet`）——那些原语在 v4 下照常成立，0035 仅其 §背景/§Considered Options 引述的「NativeWind v5」字样按本 ADR 理解为 v4。

## 背景

`apps/mobile` 选定的 **NativeWind v5-preview + Tailwind v4** 样式管线，在 iOS 模拟器首次真机实跑发现**所有 `className` 样式整体不生效 / bundle 编译失败**——与历史「编译绿、设备待本地」全程一致（首次设备验证才暴露）。走 diagnosing-bugs：建离设备反馈环（`@tailwindcss/postcss → react-native-css.compile()`，<1s 确定性，精确复刻 metro transformer），三道墙**最小复现**：

1. **infinity**：Tailwind v4 `rounded-full` → `calc(infinity * 1px)`，lightningcss visitor 无法把 infinity 存进 f32 → `expected a 32-bit floating point, found inf`。
2. **Specifier**：`var(--X)` 引用 react-native-css 解析不到值的自定义属性（未定义 / 值为 `initial`）→ `expected struct Specifier, found ()`。Tailwind v4 的 `var(--tw-*)` + `initial` reset 机制大量命中，是**核心架构**。
3. **ParsedComponent**：`@property` 无 `initial-value` → `expected struct ParsedComponent`。

根因：**react-native-css 3.0.7 + lightningcss 1.32.0（NativeWind v5-preview.4 工具链）无法编译本 app 的 Tailwind v4 输出**，且失败模式是**整包 bundle 失败**（任一组件用了触发 class → 全 app redbox），无法在其上开发/上线。

排除的便宜解（均亲测、非臆断）：钉 `tailwindcss` 4.1.18/4.2.1（三版全带 infinity、全炸）；关 `inlineVariables`/`inlineRem` 编译选项（不消失）；升 lightningcss（1.32.0 已是 npm 最新）；升 nativewind/react-native-css（preview.4 / 3.0.7 已是最新）。surgical 改写 Tailwind 输出对 wall 2 不可行（绑核心 `--tw-*` 机制、打地鼠）。

## 决策

1. **mobile 样式引擎 → NativeWind 4.2.5 stable + Tailwind v3**（4.2.5 发布于 2026-06-05、活跃维护；peer `react>=18`/`reanimated>=3.6.2`/`tailwindcss~3` 纳入本仓 React 19 / RN 0.81 / Expo 54 / reanimated 4.1）。
2. **web 保持 Tailwind v4 不变**。两 app 各自独立壳、各自 build/config，**零耦合共存**——mobile 只消费 `@sigla/perps` 的 headless 内核（hooks/selectors/types）+ `@sigla/shared-kernel`（React-free），**零共享 `className` 面**，v3↔v4 改名 class 对 mobile 无影响（已核对：mobile 不引任何 `@sigla` UI 组件）。
3. **决策受 spike-gate 约束**：先在 worktree 做真实 config 切换、让 MarketsScreen 在 iOS 模拟器**设备视觉验收**通过，再正式迁移（spike-first，避免重蹈 v5「CI 绿、设备炸」）。
4. **token 不在本次统一**：保留 className（`tailwind.config` 承接 `@theme`）与 inline（`colors.ts`）两套手工同步现状，待将来 NativeWind 升级 / 共享包愿景落地再收（ADR-0033/0035 既定路线不变）。

## Considered Options

- **留 v5-preview，surgical postcss patch** — 否。wall 1/3 可补，wall 2 绑 Tailwind v4 核心 `var(--tw-*)` 机制、无干净解，且任一新 `--tw-*` class 重新炸整包。
- **Tamagui** — 否（作 plan B）。为 RN 新架构设计，但放弃 Tailwind className、是另一外部运行时（自带新架构风险），且同样要重写全部 className。仅作 spike 失败兜底之一。
- **RN StyleSheet + colors.ts** — plan B 终极兜底。零外部样式运行时、不可能被第三方编译器再炸，token 已就绪；但重写 150+ 处 className，仅在 v4 经诊断确认根本不兼容时启用。
- **等 NativeWind v5 stable** — 否。无 ETA（停在 preview.4），无限期冻结 mobile 样式工作。

## Consequences

- **两 app Tailwind 版本错位**（web v4 / mobile v3）：物理隔离、可容忍；唯一非耦合约定是 token 名沿 web `theme.css` 同源（现状已是）。
- **可逆战术步**：v4 是当前能跑通的务实选择，待 NativeWind v5 stable 出再前向迁移；本 ADR 届时被新 ADR superseded。
- **spike 设备验收标准**（4 点 = 三墙的设备级反证）：① `flex-row` 横向布局成立不塌竖排 ② 主题色生效（`bg-bg`/`text-muted`/`text-long`/`text-short`）③ `rounded-full` 真圆 ④ `active:bg-surface-hi` 按下变色。compile 绿不算通过。
- **残余风险**：reanimated 4（worklets 重写）/ Expo 54 新架构与 css-interop 0.2.5 的设备级集成未实证 → 由 spike 兜；失败先单点诊断（降 reanimated 3.x / 切架构）再退 plan B。
- **执行**：spike worktree 长成迁移分支，收敛为单 issue（`.scratch/mobile-nativewind-v4-migration/`）；config（babel `jsxImportSource:nativewind` + `nativewind/babel`、metro 去 v5 `jsx-runtime` 垫片留 Privy 垫片、`global.css`→`@tailwind` 指令 + `tailwind.config`）、deps 清理（去 nativewind preview.4 / react-native-css / tailwindcss v4 / @tailwindcss/postcss / postcss.config.js）一次原子切换。
