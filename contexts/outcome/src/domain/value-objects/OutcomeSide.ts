/**
 * OutcomeSide — 一个 OutcomeSlot 的两个可交易 token：Yes / No（HIP-4，见 CONTEXT.md §OutcomeSide）。
 *
 * 协议编码定义 binary side 0/1；Yes/No 顺序由 HL `outcome.sideSpecs[]` metadata 关联。
 * coin = `#{outcomeId*10 + sideIndex}`；下单 asset id = `1e8 + outcomeId*10 + sideIndex`。
 * browse 导航保留 binary side；下单面板仍可在两侧间切换。
 */
export type OutcomeSide = "yes" | "no";
export type OutcomeBinarySide = 0 | 1;

export interface OutcomeSideMetadata {
  readonly binarySide: OutcomeBinarySide;
  readonly side: OutcomeSide;
  readonly token: number;
  readonly label: string;
}

interface OutcomeSideSpecInput {
  readonly label: string;
  readonly token?: number;
}

export const OUTCOME_SIDES: ReadonlyArray<OutcomeSide> = ["yes", "no"];

export function outcomeSideLabel(
  sides: ReadonlyArray<OutcomeSideMetadata> | undefined,
  side: OutcomeSide,
): string | undefined {
  return sides?.find((candidate) => candidate.side === side)?.label;
}

/** 标准两侧的协议侧名（大小写不敏感比对）。 */
const STANDARD_SIDE_LABELS: Readonly<Record<OutcomeSide, string>> = { yes: "yes", no: "no" };

/**
 * 两侧是否为**标准 Yes / No**——区别于「ATL vs MIA」「Mionel vs Bsain」这类具名对抗侧。
 *
 * 官方 CoinSelector outcome tab 用它分流展示：标准侧的行显示单一 Yes 概率（实测
 * `xyz:NVDA above 230…` 13%、`US Midterms … Democrats v Republicans` 53%），具名对抗侧的行
 * 则 `% Chance` 显示 `--`、把两侧摊进行内分段（`ATL 66% • MIA 34%`）。
 */
export function hasStandardYesNoSides(
  sides: ReadonlyArray<OutcomeSideMetadata> | undefined,
): boolean {
  if (sides === undefined || sides.length !== 2) return false;
  return OUTCOME_SIDES.every(
    (side) => outcomeSideLabel(sides, side)?.toLowerCase() === STANDARD_SIDE_LABELS[side],
  );
}

/** side → 协议数字编码：Yes=0 / No=1。 */
export function outcomeSideIndex(side: OutcomeSide): number {
  return side === "yes" ? 0 : 1;
}

/**
 * 官方文档只定义 binary side 编码；0/1 与 sideSpecs 索引的对应关系来自 2026-08-24
 * HL testnet 官方客户端 DOM parity 证据（side-0 row = sideSpecs[0]，coin suffix = 0）。
 */
export function decodeOutcomeToken(token: number): {
  readonly outcomeId: number;
  readonly binarySide: OutcomeBinarySide;
} | null {
  if (!Number.isSafeInteger(token) || token < 0) return null;
  const binarySide = token % 10;
  if (binarySide !== 0 && binarySide !== 1) return null;
  return {
    outcomeId: (token - binarySide) / 10,
    binarySide,
  };
}

/** `spotClearinghouseState` outcome balance coin（`+<tokenId>`）→ token identity。 */
export function parseOutcomeBalanceToken(coin: string): number | null {
  if (!/^\+\d+$/.test(coin)) return null;
  const token = Number(coin.slice(1));
  return Number.isSafeInteger(token) && String(token) === coin.slice(1) ? token : null;
}

/**
 * sideSpecs 的数组索引是 binarySide；显式 token 若与编码冲突则拒绝该侧 metadata，禁止写入。
 */
export function resolveOutcomeSideMetadata(
  outcomeId: number,
  sideSpecs: ReadonlyArray<OutcomeSideSpecInput>,
): ReadonlyArray<OutcomeSideMetadata> {
  return sideSpecs.flatMap((spec, index): ReadonlyArray<OutcomeSideMetadata> => {
    if (index !== 0 && index !== 1) return [];
    const token = outcomeId * 10 + index;
    if (spec.label === "" || (spec.token !== undefined && spec.token !== token)) return [];
    return [{ binarySide: index, side: index === 0 ? "yes" : "no", token, label: spec.label }];
  });
}

/** 两侧的展示名（具名对抗侧如「ATL / MIA」）；metadata 缺失 → undefined，壳自行回落 Yes / No。 */
export function outcomeSideLabels(
  sides: ReadonlyArray<OutcomeSideMetadata> | undefined,
): Readonly<Record<OutcomeSide, string | undefined>> {
  return { yes: outcomeSideLabel(sides, "yes"), no: outcomeSideLabel(sides, "no") };
}
