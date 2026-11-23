import { PARITY_FIELDS, type ParitySnapshot } from "../differential/paritySnapshot";

/** 同网络、同采样轮次下，逐字段比较 Sigla 与 Hyperliquid 官方已格式化展示。 */
export function displayedSnapshotMismatches(
  sigla: ParitySnapshot,
  hyperliquid: ParitySnapshot,
): string[] {
  return PARITY_FIELDS.flatMap((field) =>
    sigla[field] === hyperliquid[field]
      ? []
      : [`${field}: Sigla=${sigla[field]}, Hyperliquid=${hyperliquid[field]}`],
  );
}
