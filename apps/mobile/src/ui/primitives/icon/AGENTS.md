# ui/primitives/icon — 图标单门（ADR-0203）

- 🔒 **图标只走 `src/ui` 的 `Icon` 单门**（SIGLA-1692，ADR-0203 决策 8）：iOS 画 SF Symbols（`expo-symbols@~58.0.4`，判据⑥ ①态，ADR-0126 §4.1）、Android 画 Ionicons，平台分流靠文件后缀（`Icon.ios.tsx` / `Icon.tsx`；vitest 不认后缀 ⇒ 测试解析到 Ionicons 那份，既有 `"Ionicons"` 宿主断言照旧）。字形名只收 `ui/foundation/iconName.ts` 映射表的键（`IconName`），值域类型收窄到 SF Symbols 4.2（iOS 16.4）——表外名字过不了 tsc，新图标先在表里补一行。
  - **ESLint 闸**：`ICON_SINGLE_DOOR_BANS`（`@expo/vector-icons` + `expo-symbols`，error 级），门三处由 `12b-icon-door` 放行，`pnpm arch:rule-fixtures` 断言。底部 tab 的 iOS 图标是 `TabsLayout` 里的 SF 实心符号（`sf`），Android 仍是 `assets/tab-icons/drawable`。⚠️ `platform/feedback/feedback.tsx` 不准 import `ui`（ui ↔ feedback 环），toast 主体由 `FeedbackToaster` 经 `connectFeedbackToastBody` 注入。
