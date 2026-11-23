// 数据修订号规则（spec §4 / §6：只追加；更正数据时生成新的数据修订号，旧回测仍能复现）。
//
// - 修订号是**整份归档**的单调计数（不是每块各数各的）：首次写入的分块都是修订 1；每做一次更正，计数 +1，被更正的
//   分块以新号另存一份（旧号那份原样保留、之后不再追加），其余分块不动。
// - 回测记下读到的分块里最大的修订号 R。要复现，每块取「≤ R 的最新修订」：回测时读到的各块修订都 ≤ R，且当时就是
//   各自的最新；之后的更正号一定 > 当时的计数 ≥ R，不会被选中。
// - 追加只写到该分块的最新修订上；未完结的分块被更正后，新数据接着追加到新修订里。回测只读到当时已收盘的 K 线、
//   区间截到当时的归档末端（`application/backtests.ts`），所以旧修订之后停止追加不影响复现。

/** 归档的修订清单：当前计数 + 每个被更正过的分块有哪些修订（修订 1 不登记）。 */
export interface RevisionManifest {
  readonly current: number;
  /** 分块基键（修订 1 的键）→ 该分块 > 1 的修订号，升序。 */
  readonly chunks: Readonly<Record<string, readonly number[]>>;
}

export const EMPTY_MANIFEST: RevisionManifest = { current: 1, chunks: {} };

/** 分块在给定视点下应读的修订：不给 `asOf` = 最新。 */
export function chunkRevisionAsOf(
  manifest: RevisionManifest,
  baseKey: string,
  asOf?: number,
): number {
  const revisions = manifest.chunks[baseKey] ?? [];
  let chosen = 1;
  for (const revision of revisions) {
    if (asOf === undefined || revision <= asOf) chosen = Math.max(chosen, revision);
  }
  return chosen;
}

/** 登记一次更正：返回新清单与这批分块用的新修订号。 */
export function recordCorrection(
  manifest: RevisionManifest,
  baseKeys: readonly string[],
): { readonly manifest: RevisionManifest; readonly revision: number } {
  const revision = manifest.current + 1;
  const chunks: Record<string, readonly number[]> = { ...manifest.chunks };
  for (const key of new Set(baseKeys)) chunks[key] = [...(chunks[key] ?? []), revision];
  return { manifest: { current: revision, chunks }, revision };
}
