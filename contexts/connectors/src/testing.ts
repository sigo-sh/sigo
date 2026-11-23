// @sigla/connectors 的 `/testing` 门：fake connector 与远端替身。
// Google 授权服务器 + Calendar API 替身（SIGLA-2391）：OAuth 授权码 + PKCE、刷新 / 撤销、Calendar v3 读端点。
export {
  FAKE_CALENDAR_INJECTION,
  FAKE_GOOGLE_CLIENT_ID,
  FAKE_GOOGLE_CLIENT_SECRET,
  FAKE_GOOGLE_ISSUER,
  FAKE_HUGE_CALENDAR,
  FAKE_REDIRECT_CALENDAR,
  fakeGoogleConsentUrl,
  handleFakeGoogleRequest,
} from "./testing/fakeGoogle";
export { FAKE_DRIVE_FILES, FAKE_DRIVE_INJECTION } from "./testing/fakeGoogleDrive";
export { FAKE_GMAIL_INJECTION, FAKE_GMAIL_THREADS } from "./testing/fakeGmail";
// Notion 远端 MCP 替身（SIGLA-2399）：RFC 9728 / 8414 元数据、CIMD / DCR、PKCE + resource、轮换 refresh、MCP initialize / tools。
export {
  FAKE_NOTION_HOST,
  FAKE_NOTION_INJECTION,
  FAKE_NOTION_REMOTE_TOOLS,
  fakeNotionConsentUrl,
  handleFakeNotionRequest,
} from "./testing/fakeNotion";
// 所有者自加远端 MCP 替身（SIGLA-2405）：无认证 / URL 带 key / header key 三种入口、漂移、注入的 instructions。
export {
  FAKE_CUSTOM_MCP_AUTH_HOST,
  FAKE_CUSTOM_MCP_EXCHANGE_HOST,
  FAKE_CUSTOM_MCP_HOST,
  FAKE_CUSTOM_MCP_INJECTION,
  FAKE_CUSTOM_MCP_INSTRUCTIONS,
  FAKE_CUSTOM_MCP_KEY,
  fakeCustomMcpConsentUrl,
  handleFakeCustomMcpRequest,
} from "./testing/fakeCustomMcp";
// Telegram Bot API 替身（SIGLA-2400）：`sendMessage` + 控制面；造 webhook update。
export {
  FAKE_TELEGRAM_BOT_TOKEN,
  FAKE_TELEGRAM_BOT_USERNAME,
  FAKE_TELEGRAM_HOST,
  FAKE_TELEGRAM_WEBHOOK_SECRET,
  FAKE_VOICE_AUDIO_PREFIX,
  fakeTelegramCallbackUpdate,
  fakeTelegramStopUpdate,
  fakeTelegramForwardOrigin,
  fakeTelegramMemberUpdate,
  fakeTelegramUpdate,
  fakeTelegramVoice,
  handleFakeTelegramRequest,
} from "./testing/fakeTelegram";
