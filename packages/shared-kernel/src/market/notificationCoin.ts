/**
 * 推送里可出现的 HL 协议 coin 形状（ADR-0174：锁屏 / payload 只带事件类型与币种）。
 * perp 名（含 HIP-3 `dex:COIN`）/ spot `@n` 与 `PURR/USDC` / outcome `#n`。只做形状闸挡路径注入，
 * 不判断市场是否存在——点开后由 owning context 解析定位串。
 */
export const NOTIFICATION_COIN_PATTERN =
  /^(?:PURR\/USDC|@[0-9]+|#[0-9]+|[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?)$/;
export const NOTIFICATION_COIN_MAX_LENGTH = 100;

export function isNotificationCoin(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= NOTIFICATION_COIN_MAX_LENGTH &&
    NOTIFICATION_COIN_PATTERN.test(value)
  );
}
