// 群聊信任档（ADR-0282 §3，SIGLA-2302）：三档由用户级的两个事实算出，与群无关。
//  * 可信（verified）＝该 HL 账户有过成交（与私信请求门槛同一判据 `hasTraded`）；
//  * 新成员（new）＝注册未满 7 天、且没有过成交；
//  * 普通（standard）＝其余。
// 快照写进群 DO 的成员行，发送路径只读快照（零网络 I/O）；24 小时有效，过期在下次领票时刷新。
// 读不到 HL 时调用方按「没有成交」传入（fail closed，与私信门槛一致）。

export const GROUP_TRUST_TIERS = ["new", "standard", "verified"] as const;
export type GroupTrustTier = (typeof GROUP_TRUST_TIERS)[number];

/** 快照有效期：24 小时（ADR-0282 §3）。 */
export const GROUP_TRUST_TIER_TTL_MS = 24 * 60 * 60 * 1000;

/** 「新成员」的注册年龄上限：7 天（ADR-0282 §3）。 */
export const GROUP_NEW_MEMBER_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 由两个跨用户事实算信任档。`registeredAtMs = null`（读不到 USER_DB）按新成员算：档位越低越保守。
 * 成交优先于年龄——有过成交的地址养号成本高，注册当天交易过也算可信。
 */
export function groupTrustTierOf(input: {
  readonly registeredAtMs: number | null;
  readonly hasTraded: boolean;
  readonly nowMs: number;
}): GroupTrustTier {
  if (input.hasTraded) return "verified";
  if (input.registeredAtMs === null || !Number.isFinite(input.registeredAtMs)) return "new";
  return input.nowMs - input.registeredAtMs < GROUP_NEW_MEMBER_ACCOUNT_AGE_MS ? "new" : "standard";
}

/** 快照过期没有：没算过（null）或超过 24 小时。过期在下次领票时重算并写回成员行。 */
export function groupTrustTierSnapshotStale(snapshotAtMs: number | null, nowMs: number): boolean {
  if (snapshotAtMs === null || !Number.isFinite(snapshotAtMs)) return true;
  return nowMs - snapshotAtMs >= GROUP_TRUST_TIER_TTL_MS;
}

/** 群 DO 成员行里的档位（旧行 / 坏值 = 新成员，fail closed）。 */
export function groupTrustTierOfStored(value: unknown): GroupTrustTier {
  return GROUP_TRUST_TIERS.includes(value as GroupTrustTier) ? (value as GroupTrustTier) : "new";
}
