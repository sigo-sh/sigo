// Volume History 弹窗表格的排序（官方 4 列皆可点，默认 Date desc）。数值列是已投影的
// BigNumber 字段，比较走 `.comparedTo`，不经 Number 中转（金融算术硬规则）。
import type { DailyUserVolumeHistory } from "@sigla/perps";

export type VolumeHistorySortKey = keyof Pick<
  DailyUserVolumeHistory,
  "date" | "exchangeVolume" | "weightedMakerVolume" | "weightedTakerVolume"
>;

export interface VolumeHistorySort {
  readonly key: VolumeHistorySortKey;
  readonly direction: "asc" | "desc";
}

export const DEFAULT_VOLUME_HISTORY_SORT: VolumeHistorySort = { key: "date", direction: "desc" };

/** 点同一列翻向，点新列换列并从 asc 起（与 staking 三张表同一手感）。 */
export function nextVolumeHistorySort(
  sort: VolumeHistorySort,
  key: VolumeHistorySortKey,
): VolumeHistorySort {
  if (sort.key === key) return { key, direction: sort.direction === "asc" ? "desc" : "asc" };
  return { key, direction: "asc" };
}

function compareRows(
  a: DailyUserVolumeHistory,
  b: DailyUserVolumeHistory,
  key: VolumeHistorySortKey,
): number {
  if (key === "date") return a.date.localeCompare(b.date);
  return a[key].comparedTo(b[key]) ?? 0;
}

export function sortVolumeHistory(
  history: ReadonlyArray<DailyUserVolumeHistory>,
  sort: VolumeHistorySort,
): DailyUserVolumeHistory[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  return [...history].sort((a, b) => sign * compareRows(a, b, sort.key));
}
