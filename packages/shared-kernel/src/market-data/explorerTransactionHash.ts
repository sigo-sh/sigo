/**
 * HL 成交 / fill 的 Explorer 可追溯性判据（协议事实，非某个 context 的领域不变量）。
 * perps 与 spot 的成交流共用这一份，勿在 context 里再复刻。
 */

/** 空 hash 与全零占位 hash 不对应可追溯的 Explorer transaction。 */
export function isExplorerTransactionHash(hash: string): boolean {
  return hash !== "" && !/^0x0+$/.test(hash);
}
