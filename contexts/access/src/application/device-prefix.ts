// 本机（`herdbeat devices …`）按设备标识前缀找东西：前缀至少 MIN_DEVICE_PREFIX 位十六进制。

/** 本机按前缀找设备时至少要输入的十六进制位数。 */
export const MIN_DEVICE_PREFIX = 8;

/** 按前缀在 `items` 里找唯一一项；前缀太短或不是十六进制时当作找不到。 */
export function matchDevicePrefix<T>(
  items: readonly T[],
  prefix: string,
  deviceId: (item: T) => string,
): { match: T } | "not_found" | "ambiguous" {
  const normalized = prefix.toLowerCase();
  if (!new RegExp(`^[0-9a-f]{${MIN_DEVICE_PREFIX},64}$`).test(normalized)) return "not_found";
  const matches = items.filter((item) => deviceId(item).startsWith(normalized));
  if (matches.length > 1) return "ambiguous";
  const [match] = matches;
  return match === undefined ? "not_found" : { match };
}
