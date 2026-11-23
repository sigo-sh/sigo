/**
 * apps/bot 对客户端路由的版本前缀（ADR-0319 §3：bot / strategy / execution 为 `/v1/*`）。唯一例外是 `/version`；hooks 主机名的
 * Routine webhook 路径自带 `/v<n>`（ADR-0305 §2），不再套这一层。
 */
export const BOT_API_BASE = "/v1";

/**
 * 第三方回调地址（在对方那里登记的完整路径，ADR-0319 §3「含第三方回调」）：OAuth 授权回调（Google 控制台 / DCR 的
 * `redirect_uris`）与 Telegram `setWebhook`。改它 = 去对方那里重新登记。
 */
export const BOT_OAUTH_CALLBACK_PATH = `${BOT_API_BASE}/connect/callback`;
export const BOT_TELEGRAM_WEBHOOK_PATH = `${BOT_API_BASE}/telegram/webhook`;

/**
 * Google Drive「添加文件」的 Picker 页（SIGLA-2401，ADR-0291 §3.3）：bot 域名下的公开页，票据在 fragment。`POST /v1/connections/:id/picker`
 * 回的 `pickerUrl` 恒指向它，客户端只放行这个路径（坏地址不交给浏览器打开）。
 */
export const BOT_DRIVE_PICKER_PATH = `${BOT_API_BASE}/connect/drive-picker`;
