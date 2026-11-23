/**
 * ULID — 仓内新业务 ID 的唯一实现（SIGLA-1931，SIGLA-1926 约定 4）。
 *
 * 形态按 ULID 规范（<https://github.com/ulid/spec>）：26 字符 Crockford base32（大写，
 * 无 I / L / O / U），前 10 位编码 48-bit Unix 毫秒时间戳、后 16 位编码 80-bit 随机数，
 * 故字典序 = 时间序。随机源只用 `globalThis.crypto.getRandomValues`（Workers / Node / RN Hermes
 * 三端皆有，不引 node:crypto，不引第三方包）。
 *
 * **单调**：同一毫秒内连续生成的 ULID 按随机段 +1 递增（规范的 monotonic factory 语义），
 * 墙钟回拨时沿用上一次的时间戳继续递增——同进程内输出恒严格递增，保证 `ORDER BY id` 即创建序。
 */

/** ULID 品牌类型：只能由 {@link newUlid} 产出、或经 {@link isUlid} 守卫后收窄；裸 string 过不了类型检查。 */
export type Ulid = string & { readonly __brand: "Ulid" };

/** Crockford base32 字母表（规范固定序）。 */
const ENCODING = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ENCODING_LEN = 32;
const TIME_LEN = 10;
const RANDOM_LEN = 16;
const RANDOM_BYTES = 10; // 80 bit
/** 48-bit 时间戳上限（2^48 − 1）：超过它 10 位 base32 装不下，与规范同口径。 */
const TIME_MAX = 281474976710655;

/**
 * 严格形态守卫：26 位大写 Crockford base32，首位 ≤ 7（48-bit 时间戳的最高位限制）。
 * 规范允许小写解析，但仓内只认 {@link newUlid} 产出的规范大写形——存储与比较都按字面值，
 * 放进大小写混排等于让同一个 ID 有两种拼法。
 */
const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export function isUlid(value: unknown): value is Ulid {
  return typeof value === "string" && ULID_PATTERN.test(value);
}

/** 生成器依赖，测试注入用；生产走 {@link newUlid}（真时钟 + 真随机）。 */
export interface UlidFactoryDeps {
  /** 当前 Unix 毫秒。 */
  readonly now: () => number;
  /** 填满 `bytes` 的随机源（`Uint8Array<ArrayBuffer>`：TS 6 下 `crypto.getRandomValues` 拒收 SharedArrayBuffer 视图）。 */
  readonly fillRandom: (bytes: Uint8Array<ArrayBuffer>) => void;
}

/** 48-bit 毫秒 → 10 位 base32（整数取模 / 精确除法，不碰浮点 floor）。 */
function encodeTime(ms: number): string {
  if (!Number.isInteger(ms) || ms < 0 || ms > TIME_MAX) {
    throw new RangeError(`ULID 时间戳越界：${ms}`);
  }
  let t = ms;
  let out = "";
  for (let i = 0; i < TIME_LEN; i++) {
    const mod = t % ENCODING_LEN;
    out = ENCODING[mod] + out;
    t = (t - mod) / ENCODING_LEN;
  }
  return out;
}

/** 80 bit 随机字节 → 16 个 5-bit 数位（0..31），以数位数组存放便于逐位进位。 */
function randomDigits(fillRandom: UlidFactoryDeps["fillRandom"]): number[] {
  const bytes = new Uint8Array(RANDOM_BYTES);
  fillRandom(bytes);
  const digits: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      digits.push((acc >> bits) & 0x1f);
    }
    acc &= (1 << bits) - 1;
  }
  return digits; // 80 / 5 = 16 位，恰好无余数
}

/** 随机段 +1（末位起进位）。全 Z 溢出按规范抛错——80 bit 空间内概率可忽略，但不能静默回卷破坏单调。 */
function incrementDigits(digits: number[]): void {
  for (let i = RANDOM_LEN - 1; i >= 0; i--) {
    const digit = digits[i] ?? 0;
    if (digit < ENCODING_LEN - 1) {
      digits[i] = digit + 1;
      return;
    }
    digits[i] = 0;
  }
  throw new RangeError("ULID 随机段溢出：同一毫秒内生成次数超过 2^80");
}

function encodeDigits(digits: number[]): string {
  let out = "";
  for (const digit of digits) out += ENCODING[digit];
  return out;
}

/**
 * 造一个带独立单调状态的 ULID 生成器。生产只需模块级 {@link newUlid}；
 * 本工厂暴露给测试钉「同毫秒递增 / 时钟回拨不倒退 / 时间段编码」这几条不变量。
 */
export function createUlidFactory(deps: UlidFactoryDeps): () => Ulid {
  let lastTime = -1;
  let lastDigits: number[] = [];
  return (): Ulid => {
    const now = deps.now();
    if (now <= lastTime) {
      // 同毫秒或时钟回拨：沿用上次时间戳，随机段 +1，保证字典序严格递增。
      incrementDigits(lastDigits);
    } else {
      lastTime = now;
      lastDigits = randomDigits(deps.fillRandom);
    }
    return (encodeTime(lastTime) + encodeDigits(lastDigits)) as Ulid;
  };
}

const defaultFactory = createUlidFactory({
  now: () => Date.now(),
  fillRandom: (bytes) => {
    globalThis.crypto.getRandomValues(bytes);
  },
});

/** 生成一个新的 ULID（进程内单调递增）。新业务表的主键 / 幂等命令的 `operationId` 都从这里取。 */
export function newUlid(): Ulid {
  return defaultFactory();
}
