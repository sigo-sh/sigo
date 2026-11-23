/**
 * 按币种合并多地址持仓腿（Parent Vault 的 Vault Account State）。
 *
 * 口径判官：docs/spikes/hl-parent-vault-account-state/FINDINGS.md「Positions」（官方前端实测，
 * HL 文档未描述此聚合）+ SIGLA-983 编排决策 1 / 2：
 * - Size = `Σszi`（净额）；净额为零的币种不出行。
 * - Entry = `Σ|szi|·entryPx / Σ|szi|`（按 gross 加权，不是净额加权，也不是 `mark − ΣuPnL/Σszi`）。
 * - Margin = `|Σszi| × mark / leverage`（不是 `ΣmarginUsed`）；mark 取主腿快照的 `positionValue / |szi|`。
 * - Funding = 三窗口逐腿求和（HL 正值 = 已付，展示取负由壳做）。
 * - 强平价：Parent Vault 的行一律 null——官方拿 parent 账户价值套单账户公式算出的数荒谬
 *   （ETH 2,730 → 76,167,516），跨 component 的净仓位不存在单一强平价，不复刻误导性金融数字（决策 2）。
 * - 杠杆 / 保证金模式取主腿（|szi| 最大的那条；实测全部腿同为 cross 20x，混杠杆不可观测）。
 *
 * 口径按「被观察地址集合」分，不按腿数分：Parent Vault（集合 > 1 个地址）的每一行都走上面的合并口径，
 * 哪怕某币只在一个 component 上有仓；普通 vault（集合只有自身）= 单账户，每行即 HL 权威快照原样
 * （entry / liquidationPx / marginUsed（逐仓含未实现盈亏）都采信 HL）。
 */
import BigNumber from "bignumber.js";

import { safeBN, safeBNNullable } from "@sigla/shared-kernel";

import type { VaultCumFunding, VaultPerpLeg, VaultPositionRow } from "../VaultAccountState";

const ZERO = new BigNumber(0);

function sumFunding(legs: readonly VaultPerpLeg[]): VaultCumFunding<BigNumber> {
  return legs.reduce<VaultCumFunding<BigNumber>>(
    (sum, leg) => ({
      allTime: sum.allTime.plus(safeBN(leg.cumFunding.allTime)),
      sinceOpen: sum.sinceOpen.plus(safeBN(leg.cumFunding.sinceOpen)),
      sinceChange: sum.sinceChange.plus(safeBN(leg.cumFunding.sinceChange)),
    }),
    { allTime: ZERO, sinceOpen: ZERO, sinceChange: ZERO },
  );
}

/** 主腿：|szi| 最大的那条（并列取先到的）。 */
function dominantLeg(legs: readonly [VaultPerpLeg, ...VaultPerpLeg[]]): VaultPerpLeg {
  return legs.reduce((best, leg) =>
    safeBN(leg.signedSize).abs().isGreaterThan(safeBN(best.signedSize).abs()) ? leg : best,
  );
}

/** Entry = `Σ|szi|·entryPx / Σ|szi|`。 */
function grossWeightedEntryPrice(legs: readonly VaultPerpLeg[]): BigNumber {
  let gross = ZERO;
  let weighted = ZERO;
  for (const leg of legs) {
    const absSize = safeBN(leg.signedSize).abs();
    gross = gross.plus(absSize);
    weighted = weighted.plus(absSize.times(safeBN(leg.entryPrice)));
  }
  return gross.isZero() ? ZERO : weighted.div(gross);
}

/** 净额仓位价值 = `|净额| × mark`，mark 取该腿快照 `positionValue / |szi|`。 */
function netPositionValue(netSize: BigNumber, leg: VaultPerpLeg): BigNumber {
  const legSize = safeBN(leg.signedSize).abs();
  if (legSize.isZero()) return ZERO;
  return netSize.abs().times(safeBN(leg.positionValue).div(legSize));
}

/** Margin = `|净额| × mark / leverage`。 */
function netMargin(netPositionValueUsd: BigNumber, leg: VaultPerpLeg): BigNumber {
  if (leg.leverage <= 0) return ZERO;
  return netPositionValueUsd.div(leg.leverage);
}

function singleLegRow(leg: VaultPerpLeg): VaultPositionRow {
  return {
    coin: leg.coin,
    signedSize: safeBN(leg.signedSize),
    entryPrice: safeBN(leg.entryPrice),
    leverage: leg.leverage,
    marginMode: leg.marginMode,
    liquidationPrice: safeBNNullable(leg.liquidationPrice),
    margin: safeBN(leg.marginUsed),
    snapshotPositionValue: safeBN(leg.positionValue),
    cumFunding: sumFunding([leg]),
    legCount: 1,
  };
}

function aggregatedRow(
  legs: readonly [VaultPerpLeg, ...VaultPerpLeg[]],
  netSize: BigNumber,
): VaultPositionRow {
  const main = dominantLeg(legs);
  const positionValue = netPositionValue(netSize, main);
  return {
    coin: main.coin,
    signedSize: netSize,
    entryPrice: grossWeightedEntryPrice(legs),
    leverage: main.leverage,
    marginMode: main.marginMode,
    liquidationPrice: null,
    margin: netMargin(positionValue, main),
    snapshotPositionValue: positionValue,
    cumFunding: sumFunding(legs),
    legCount: legs.length,
  };
}

/**
 * 全部地址的持仓腿 → 每币一行（按币种首次出现的顺序；缺省排序见 `projectVaultAccountState`）。
 * `isParentVault`：被观察地址集合不止 vault 自身。
 */
export function aggregateVaultPositions(
  legs: readonly VaultPerpLeg[],
  isParentVault: boolean,
): readonly VaultPositionRow[] {
  const byCoin = new Map<string, [VaultPerpLeg, ...VaultPerpLeg[]]>();
  for (const leg of legs) {
    const group = byCoin.get(leg.coin);
    if (group) group.push(leg);
    else byCoin.set(leg.coin, [leg]);
  }
  return [...byCoin.values()].flatMap((group) => {
    const netSize = group.reduce((sum, leg) => sum.plus(safeBN(leg.signedSize)), ZERO);
    if (netSize.isZero()) return [];
    return [
      isParentVault || group.length > 1 ? aggregatedRow(group, netSize) : singleLegRow(group[0]),
    ];
  });
}
