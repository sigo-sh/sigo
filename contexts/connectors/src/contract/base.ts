/**
 * 本契约端点的版本前缀（ADR-0319 §3）：挂在 apps/bot 的 `/v1` 下（与 `@sigla/bot/contract` 的 `BOT_API_BASE` 同值）。只在契约内部用，
 * 不经门导出。
 */
export const API_BASE = "/v1";

/**
 * Google Drive「添加文件」的 Picker 页（SIGLA-2401，ADR-0291 §3.3）：bot 域名下的公开页，票据在 fragment；`POST /v1/connections/:id/picker`
 * 回的 `pickerUrl` 恒指向它（同 `@sigla/bot/contract` 的 `BOT_DRIVE_PICKER_PATH`）。
 */
export const DRIVE_PICKER_PAGE_PATH = `${API_BASE}/connect/drive-picker`;
