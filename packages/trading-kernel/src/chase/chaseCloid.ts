import BigNumber from "bignumber.js";

import type { Cloid } from "@sigla/shared-kernel";

/** v1（legacy，5 分钟桶）：仅保留解码兼容，encode 不再产出。SIGLA-1317 */
const MAGIC_V1 = 0xc7315en;
/** v2：启动时刻秒级精度，encode 恒产出该版本。SIGLA-1317 */
const MAGIC_V2 = 0xc73160n;
const CHASE_EPOCH_MS = Date.UTC(2026, 0, 1);
/** v2 chaseId / cloid 的时间粒度；ChaseRunner 运行期生成 chaseId 时需用同一常量。 */
export const CHASE_ID_GRANULARITY_MS = 1000;
const SECOND_MS = CHASE_ID_GRANULARITY_MS;
const LEGACY_START_BUCKET_MS = 5 * 60_000;
const MAX_START_SEC = 0x1fffffff; // v2: 29 bit，自 CHASE_EPOCH_MS 起约 17 年
const MAX_NONCE = 0x7fff; // v2: 15 bit
const MAX_START_SEC_MASK = 0x1fffffffn; // = MAX_START_SEC，decode 侧按位掩码用
const MAX_NONCE_MASK = 0x7fffn; // = MAX_NONCE，decode 侧按位掩码用
const MAX_LEGACY_START_BUCKET = 0x7fffffn; // v1: 23 bit
const MAX_LEGACY_NONCE = 0x1fffffn; // v1: 21 bit
const MAX_UINT40 = new BigNumber("1099511627775");
const MAX_LEG_INDEX = 0x7ffff;
const CLOID_PATTERN = /^0x[0-9a-f]{32}$/i;

export interface ChaseCloidInput {
  readonly startedAt: number;
  readonly nonce: number;
  readonly totalSize: string;
  readonly szDecimals: number;
  readonly reduceOnly: boolean;
  readonly legIndex: number;
}

export interface ChaseCloidMetadata {
  readonly chaseId: `chase-${string}`;
  readonly startedAt: number;
  readonly totalLots: string;
  readonly reduceOnly: boolean;
  readonly legIndex: number;
}

/**
 * chaseId 的时间粒度须与来源 cloid 版本的启动时刻精度一致——
 * 否则运行期会话与刷新后由 fills 重建的同一会话会算出不同 chaseId，
 * `mergeChaseSessions` 按 chaseId 去重会失败（同一会话显示两行）。
 */
export function chaseIdFromCloidParts(
  startedAt: number,
  nonce: number,
  granularityMs: number,
): `chase-${string}` {
  const startedAtBucket = Math.trunc(startedAt / granularityMs);
  return `chase-${startedAtBucket.toString(16).padStart(8, "0")}-${nonce.toString(16).padStart(6, "0")}`;
}

/** Chase 元数据压入 HL 固定 128-bit cloid；总量以市场 lot 整数无损保存。v2：magic24｜startSec29｜nonce15｜lots40｜reduceOnly1｜leg19。 */
export function encodeChaseCloid(input: ChaseCloidInput): Cloid {
  if (!Number.isSafeInteger(input.startedAt) || input.startedAt < CHASE_EPOCH_MS) {
    throw new RangeError("Chase cloid start time exceeds the supported epoch range");
  }
  const relativeStartSec = Math.trunc((input.startedAt - CHASE_EPOCH_MS) / SECOND_MS);
  if (
    !Number.isSafeInteger(relativeStartSec) ||
    relativeStartSec < 0 ||
    relativeStartSec > MAX_START_SEC
  ) {
    throw new RangeError("Chase cloid start time exceeds the supported epoch range");
  }
  if (!Number.isInteger(input.nonce) || input.nonce < 0 || input.nonce > MAX_NONCE) {
    throw new RangeError("Chase cloid nonce exceeds 15 bits");
  }
  if (!Number.isInteger(input.szDecimals) || input.szDecimals < 0 || input.szDecimals > 15) {
    throw new RangeError("Chase cloid size decimals exceed 4 bits");
  }
  if (!Number.isInteger(input.legIndex) || input.legIndex < 0 || input.legIndex > MAX_LEG_INDEX) {
    throw new RangeError("Chase cloid leg index exceeds 19 bits");
  }
  const totalLots = new BigNumber(input.totalSize).shiftedBy(input.szDecimals);
  if (
    !totalLots.isFinite() ||
    !totalLots.isInteger() ||
    totalLots.lte(0) ||
    totalLots.gt(MAX_UINT40)
  ) {
    throw new RangeError("Chase cloid total size must fit uint40 lots");
  }
  const packed =
    (MAGIC_V2 << 104n) |
    (BigInt(relativeStartSec) << 75n) |
    (BigInt(input.nonce) << 60n) |
    (BigInt(totalLots.toFixed(0)) << 20n) |
    (BigInt(input.reduceOnly ? 1 : 0) << 19n) |
    BigInt(input.legIndex);
  return `0x${packed.toString(16).padStart(32, "0")}`;
}

/** 非 Chase / 非法 cloid 安全返回 null；v1（5 分钟桶）与 v2（秒级）均可解码。 */
export function decodeChaseCloid(
  cloid: Cloid,
  referenceTimestamp: number,
): ChaseCloidMetadata | null {
  if (!CLOID_PATTERN.test(cloid)) return null;
  try {
    const packed = BigInt(cloid);
    const magic = packed >> 104n;
    let startedAt: number;
    let nonce: number;
    let granularityMs: number;
    if (magic === MAGIC_V2) {
      const relativeStartSec = Number((packed >> 75n) & MAX_START_SEC_MASK);
      nonce = Number((packed >> 60n) & MAX_NONCE_MASK);
      startedAt = CHASE_EPOCH_MS + relativeStartSec * SECOND_MS;
      granularityMs = SECOND_MS;
    } else if (magic === MAGIC_V1) {
      const relativeStartBucket = Number((packed >> 81n) & MAX_LEGACY_START_BUCKET);
      nonce = Number((packed >> 60n) & MAX_LEGACY_NONCE);
      startedAt = CHASE_EPOCH_MS + relativeStartBucket * LEGACY_START_BUCKET_MS;
      granularityMs = LEGACY_START_BUCKET_MS;
    } else {
      return null;
    }
    const totalLots = new BigNumber(((packed >> 20n) & 0xffffffffffn).toString());
    const reduceOnly = ((packed >> 19n) & 1n) === 1n;
    const legIndex = Number(packed & 0x7ffffn);
    if (
      !Number.isSafeInteger(referenceTimestamp) ||
      referenceTimestamp < startedAt ||
      totalLots.lte(0)
    )
      return null;
    return {
      chaseId: chaseIdFromCloidParts(startedAt, nonce, granularityMs),
      startedAt,
      totalLots: totalLots.toFixed(0),
      reduceOnly,
      legIndex,
    };
  } catch {
    return null;
  }
}
