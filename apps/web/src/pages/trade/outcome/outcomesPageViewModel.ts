import type BigNumber from "bignumber.js";

import type { OutcomeCardRow } from "@sigla/outcome";
import { formatPercent, formatRatioPercent, withThousands } from "@sigla/shared-kernel";

export function chanceText(chance: OutcomeCardRow["chance"]): string {
  return chance === undefined ? "—" : `${withThousands(formatRatioPercent(chance, 0))}%`;
}

/** 赔率倍数 → `1.22x`（2dp，同官方卡片）；概率缺失或为 0 时内核不派生 → `—`。 */
export function multiplierText(multiplier: OutcomeCardRow["multiplier"]): string {
  return multiplier === undefined ? "—" : `${withThousands(formatPercent(multiplier, 2))}x`;
}

/** 卡片 footer 的 24h 量：整数美元 + 千分位（`$1,511`，同官方卡片 `$X 24h Volume`）；实时数据未到 → `—`。 */
export function volumeText(volume: BigNumber | undefined): string {
  if (volume === undefined) return "—";
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 0dp 整数金额展示，ADR-0132 四门覆盖不到（已知缺口）；方向 HALF_UP 与镜像门同源
  return `$${withThousands(volume.toFixed(0))}`;
}

/** recurring 倒计时按官方 Tce 保留秒，从首个非零单位起显示。 */
export function countdownText(remainingMs: number): string {
  const total = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${String(days)}d ${String(hours)}h ${String(minutes)}m ${String(seconds)}s`;
  if (hours > 0) return `${String(hours)}h ${String(minutes)}m ${String(seconds)}s`;
  if (minutes > 0) return `${String(minutes)}m ${String(seconds)}s`;
  return `${String(seconds)}s`;
}

/** 缺结算时刻保持缺失；到期按官方 md 归零。 */
export function remainingMs(settlesAt: number | undefined, nowMs: number): number | null {
  if (settlesAt === undefined) return null;
  return Math.max(0, settlesAt - nowMs);
}

/**
 * Browse 卡片 footer 的结算倒计时（紧凑档，与 mobile Browse 同口径）：`42m` / `1h 12m` / `3h` /
 * `1d 4h` / `3d`。已到期（≤ 0）返回 undefined，调用方不画倒计时（到期只认 `settlesAt`）。
 */
export function settlementCountdownText(remaining: number): string | undefined {
  if (!Number.isFinite(remaining) || remaining <= 0) return undefined;
  const totalMinutes = Math.max(1, Math.floor(remaining / 60_000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${String(days)}d ${String(hours)}h` : `${String(days)}d`;
  if (hours > 0) return minutes > 0 ? `${String(hours)}h ${String(minutes)}m` : `${String(hours)}h`;
  return `${String(minutes)}m`;
}
