/**
 * TWAP Running Time —— TWAP 运行时长值对象（HL 协议事实，perps / spot 共用唯一实现）。
 *
 * 官方现货与 perps 共用同一个 Running Time 组件：Day(s) / Hour(s) / Min(s) 三格原始串 →
 * 总分钟数，闭区间 [5, 10080] 合法（HL `twapOrder` 的 `m` 受理区间，SIGLA-141 spike 实测
 * testnet `/exchange` 受理 `m:10080`）。解析不夹取、不截断：越界只是 `valid=false`。
 *
 * `parts` 是总分钟数的规范拆分（天 = ⌊总 ÷ 1440⌋、时 = ⌊余 ÷ 60⌋、分 = 余 mod 60），
 * 既供壳层 i18n 渲染 Runtime 文案，也经 `canonicalTwapRunningTimeFields` 回写三格（组级进位）。
 * 分钟是整数计数、不是金融值，故用 number。
 *
 * @see ADR-0154 决策 1
 * @see .scratch/twap-advanced/FINDINGS.md
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
 */

/** 运行时长下限：5 分钟。 */
export const TWAP_MIN_MINUTES = 5;
/** 运行时长上限：7 天。 */
export const TWAP_MAX_MINUTES = 7 * 24 * 60;

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/** 三格原始输入串（可空 / 非数字）。 */
export interface TwapRunningTimeFields {
  readonly days: string;
  readonly hours: string;
  readonly minutes: string;
}

/** 总分钟数的规范拆分（时 < 24、分 < 60）。 */
export interface TwapRunningTimeParts {
  readonly days: number;
  readonly hours: number;
  readonly minutes: number;
}

export interface TwapRunningTime {
  /** 三格合计分钟数（不夹取）。写路径的 `m` 取它。 */
  readonly totalMinutes: number;
  /** 是否落在闭区间 [TWAP_MIN_MINUTES, TWAP_MAX_MINUTES]。 */
  readonly valid: boolean;
  /** 规范拆分，供 Runtime 展示与组级进位。 */
  readonly parts: TwapRunningTimeParts;
}

/** 单格串 → 非负整数（空 / 非数字 / 负数按 0）。 */
function toCount(raw: string): number {
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 整数整除（余数先减掉，避免浮点取整）。 */
function quotient(dividend: number, divisor: number): number {
  return (dividend - (dividend % divisor)) / divisor;
}

/**
 * 总分钟数 → 规范拆分（天 / 时 / 分）。供壳层把已冻结的 `m`（确认页、写路径回显）渲染成
 * Runtime 文案——与 `parseTwapRunningTime(...).parts` 同一口径，壳不自己拆。负数按 0。
 */
export function splitTwapRunningTime(totalMinutes: number): TwapRunningTimeParts {
  const total = totalMinutes > 0 ? totalMinutes : 0;
  const remainder = total % MINUTES_PER_DAY;
  return {
    days: quotient(total, MINUTES_PER_DAY),
    hours: quotient(remainder, MINUTES_PER_HOUR),
    minutes: remainder % MINUTES_PER_HOUR,
  };
}

export function parseTwapRunningTime(fields: TwapRunningTimeFields): TwapRunningTime {
  const totalMinutes =
    toCount(fields.days) * MINUTES_PER_DAY +
    toCount(fields.hours) * MINUTES_PER_HOUR +
    toCount(fields.minutes);
  return {
    totalMinutes,
    valid: totalMinutes >= TWAP_MIN_MINUTES && totalMinutes <= TWAP_MAX_MINUTES,
    parts: splitTwapRunningTime(totalMinutes),
  };
}

/** 规范三格：值为 0 的格输出空串（与默认态 `""/""/"30"` 同形）。总分钟数与合法性不变。 */
export function canonicalTwapRunningTimeFields(
  runningTime: TwapRunningTime,
): TwapRunningTimeFields {
  const cell = (n: number) => (n === 0 ? "" : String(n));
  const { days, hours, minutes } = runningTime.parts;
  return { days: cell(days), hours: cell(hours), minutes: cell(minutes) };
}

/** perps / spot 票据草稿里同名的三格字段（两个 context 草稿同名，壳层绑定件亦依此）。 */
export interface TwapRunningTimeDraftFields {
  readonly twapRunningDays: string;
  readonly twapRunningHours: string;
  readonly twapRunningMinutes: string;
}

/**
 * 组级失焦进位（SIGLA-907，对齐官方 Running Time 组 onBlur）：草稿三格换成规范拆分
 * （`99m` → `1h 39m`、`100h` → `4d 4h`），0 格为空串。总分钟数与合法性不变——越界值同样拆分、
 * 仍由各 context assessment 判非法，不夹取。已是规范形时返回原引用（reducer 据此不发 emission）。
 */
export function carryTwapRunningTimeDraft<S extends TwapRunningTimeDraftFields>(draft: S): S {
  const carried = canonicalTwapRunningTimeFields(
    parseTwapRunningTime({
      days: draft.twapRunningDays,
      hours: draft.twapRunningHours,
      minutes: draft.twapRunningMinutes,
    }),
  );
  if (
    carried.days === draft.twapRunningDays &&
    carried.hours === draft.twapRunningHours &&
    carried.minutes === draft.twapRunningMinutes
  ) {
    return draft;
  }
  return {
    ...draft,
    twapRunningDays: carried.days,
    twapRunningHours: carried.hours,
    twapRunningMinutes: carried.minutes,
  };
}
