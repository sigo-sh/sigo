/**
 * 意图从「点发送」记下到可补执行的时效。mobile 在点发送时就记（登录可能要走建钱包 → 备份 → SIWE 几屏，
 * 没有 web 那样的「登录成功」回调点），故比 web 的 2 分钟宽；仍有上限：放弃登录很久后再进来不该冷不丁发出旧草稿。
 */
export const MOBILE_PENDING_BOT_INTENT_TTL_MS = 15 * 60_000;
