/**
 * mapDepositLeg — `/status` DTO → domain `DepositLeg` 的防腐边界 mapper（ACL）。
 *
 * ⚠️ **刻意丢弃 `toTokenAddress` / `fromTokenAddress` / 金额**：它们会诱人写出
 * 「看到 toToken 是 pUSD 就算到账」这种判据——而实测**终点恒是 USDC.e**（findings §9.5），
 * 那个判据永远为假。**到账只看链上余额**（见 `depositProgress`）⇒ 这些字段在下游没有正当用途，
 * 边界处直接丢掉，让人写不出那行代码。
 *
 * React-free（infrastructure 层铁律）。
 */
import type {
  DepositLeg,
  DepositLegStatus,
} from "../../domain/calculators/funding/depositProgress";
import type { DepositLegDto } from "./bridgeDto";

const KNOWN_STATUSES: ReadonlySet<string> = new Set<DepositLegStatus>([
  "DEPOSIT_DETECTED",
  "PROCESSING",
  "ORIGIN_TX_CONFIRMED",
  "SUBMITTED",
  "COMPLETED",
  "FAILED",
]);

/**
 * 单条腿；**status 不认识 / 缺时刻 → 丢弃**。
 *
 * ⚠️ **未知 status 丢弃而非兜底成某个已知态**：把一个不认识的状态兜成 `COMPLETED` 会误报成功、
 * 兜成 `FAILED` 会误报失败——两个方向都是撒谎。丢掉它，让相位由**余额**和其余的腿决定。
 */
export function mapDepositLeg(dto: DepositLegDto): DepositLeg | null {
  const status = dto.status?.trim();
  if (!status || !KNOWN_STATUSES.has(status)) return null;
  if (typeof dto.createdTimeMs !== "number") return null;

  return {
    status: status as DepositLegStatus,
    createdTimeMs: dto.createdTimeMs,
    txHash: dto.txHash?.trim() || null,
  };
}
