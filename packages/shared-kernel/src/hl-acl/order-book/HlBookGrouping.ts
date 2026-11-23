import BigNumber from "bignumber.js";

import { withThousands } from "../../number/numberFormat";

export type HlBookNSigFigs = 2 | 3 | 4 | 5;
export type HlBookMantissa = 1 | 2 | 5;

export interface HlBookGroupingWire {
  readonly nSigFigs?: HlBookNSigFigs;
  readonly mantissa?: 2 | 5;
}

type GroupingValue =
  | { readonly kind: "full" }
  | {
      readonly kind: "significant";
      readonly nSigFigs: HlBookNSigFigs;
      readonly mantissa?: HlBookMantissa;
    };

/** HL 盘口分组的稳定协议身份；数值 step 只是随价格量级变化的投影。 */
export class HlBookGrouping {
  private readonly value: GroupingValue;

  private constructor(value: GroupingValue) {
    this.value = value;
  }

  static full(): HlBookGrouping {
    return new HlBookGrouping({ kind: "full" });
  }

  static significant(nSigFigs: number, mantissa: number = 1): HlBookGrouping {
    if (nSigFigs !== 2 && nSigFigs !== 3 && nSigFigs !== 4 && nSigFigs !== 5) {
      throw new Error(`非法 nSigFigs: ${nSigFigs}`);
    }
    if (mantissa !== 1 && mantissa !== 2 && mantissa !== 5) {
      throw new Error(`非法 mantissa: ${mantissa}`);
    }
    if (nSigFigs !== 5 && mantissa !== 1) {
      throw new Error("mantissa=2|5 只允许与 nSigFigs=5 组合");
    }
    return new HlBookGrouping({
      kind: "significant",
      nSigFigs,
      ...(nSigFigs === 5 ? { mantissa } : {}),
    });
  }

  static fromId(id: string): HlBookGrouping | undefined {
    if (id === "full") return HlBookGrouping.full();
    if (id === "sig:2") return HlBookGrouping.significant(2);
    if (id === "sig:3") return HlBookGrouping.significant(3);
    if (id === "sig:4") return HlBookGrouping.significant(4);
    if (id === "sig:5:m:1") return HlBookGrouping.significant(5, 1);
    if (id === "sig:5:m:2") return HlBookGrouping.significant(5, 2);
    if (id === "sig:5:m:5") return HlBookGrouping.significant(5, 5);
    return undefined;
  }

  get id(): string {
    if (this.value.kind === "full") return "full";
    if (this.value.nSigFigs === 5) return `sig:5:m:${this.value.mantissa}`;
    return `sig:${this.value.nSigFigs}`;
  }

  toWire(): HlBookGroupingWire {
    if (this.value.kind === "full") return {};
    const { nSigFigs, mantissa } = this.value;
    return {
      nSigFigs,
      ...(nSigFigs === 5 && mantissa !== 1 ? { mantissa } : {}),
    };
  }

  equals(other: HlBookGrouping): boolean {
    return this.id === other.id;
  }
}

export interface ProjectedHlBookGroupingOption {
  readonly id: string;
  readonly grouping: HlBookGrouping;
  readonly label: string;
  readonly step: BigNumber;
}

export interface CreateHlBookGroupingOptionsConfig {
  readonly candidates?: ReadonlyArray<HlBookGrouping>;
  readonly formatLabel?: (step: BigNumber) => string;
}

const OFFICIAL_GROUPINGS = [
  HlBookGrouping.significant(5, 1),
  HlBookGrouping.significant(5, 2),
  HlBookGrouping.significant(5, 5),
  HlBookGrouping.significant(4),
  HlBookGrouping.significant(3),
  HlBookGrouping.significant(2),
] as const;

/** 把 descriptor 投影为当前价格量级下的有效梯度，全程保留 BigNumber。 */
export function projectHlBookGroupingStep(
  grouping: HlBookGrouping,
  bestBid: BigNumber,
  maxDecimalPlaces: number,
): BigNumber {
  if (!bestBid.isFinite() || !bestBid.isGreaterThan(0)) {
    throw new Error("best bid 必须是正的有限价格");
  }
  if (!Number.isInteger(maxDecimalPlaces) || maxDecimalPlaces < 0) {
    throw new Error("maxDecimalPlaces 必须是非负整数");
  }

  const magnitude = bestBid.e;
  if (magnitude === null) throw new Error("best bid 缺少有效数量级");
  const wire = grouping.toWire();
  const exponent = magnitude - (wire.nSigFigs ?? 5) + 1;
  const projected = new BigNumber(10).exponentiatedBy(exponent).multipliedBy(wire.mantissa ?? 1);
  const minimumStep = new BigNumber(10).exponentiatedBy(-maxDecimalPlaces);
  return BigNumber.maximum(projected, minimumStep);
}

/** 官方候选按有效梯度去重；opaque ID 始终来自该等价类中最细的 canonical descriptor。 */
export function createHlBookGroupingOptions(
  bestBid: BigNumber,
  maxDecimalPlaces: number,
  config: CreateHlBookGroupingOptionsConfig = {},
): ReadonlyArray<ProjectedHlBookGroupingOption> {
  const candidates = config.candidates ?? OFFICIAL_GROUPINGS;
  const seenSteps = new Set<string>();
  const options: ProjectedHlBookGroupingOption[] = [];
  for (const grouping of candidates) {
    const step = projectHlBookGroupingStep(grouping, bestBid, maxDecimalPlaces);
    const canonicalStep = step.toFixed();
    if (seenSteps.has(canonicalStep)) continue;
    seenSteps.add(canonicalStep);
    const label = config.formatLabel?.(step) ?? withThousands(canonicalStep);
    options.push({ id: grouping.id, grouping, label, step });
  }
  return options;
}
