// @sigla/trade-settings/web — web 专属出口（JSX + DOM 副作用 hook）。
// 平台中立的 store/hook/类型在 `.`（index.ts）；web 壳的设置入口与主题应用在此，
// 避免 apps/mobile 从 `.` 连带打包 @sigla/uikit / lucide-react / documentElement
// （横向包 `/web` 子路径出口——ADR-0049 carve-out，横向包不受 feature-context 纯 headless 收敛约束）。
export { TradeSettingsTrigger } from "./ui/TradeSettingsTrigger";
// 下单区页脚就地调最大滑点（perps / spot 共用；与抽屉内滑点项同一 store 值）。
export { MaxSlippageTrigger } from "./ui/MaxSlippageTrigger";
export { useApplyTradeTheme } from "./hooks/useApplyTradeTheme";
// 壳注入账户级设置段（`TradeSettingsTrigger` 的 `accountSettings`）时复用的行原语，与包内各段同形。
export { SettingsList, SettingsSection } from "./ui/SettingsSection";
export { SettingToggleRow } from "./ui/SettingToggleRow";
// Settings 页（SIGLA-1919）归拢偏好时复用的整块字段，与交易页设置抽屉同一份 store。
export { ColorPreferenceField } from "./ui/ColorPreferenceField";
export { NumberFormatField } from "./ui/NumberFormatField";
export { NotificationSettingsField } from "./ui/NotificationSettingsField";
