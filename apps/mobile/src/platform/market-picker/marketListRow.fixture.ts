/**
 * 测试夹具：读模型源 → 各 context 的 `to<Kind>SelectorEntry` → 壳 display 投影（ADR-0179）。
 * 组件测试照旧摆读模型源，投影路径与生产同一条。
 */
import type { OutcomeSelectorSource } from "@sigla/outcome";
import { toOutcomeSelectorEntry } from "@sigla/outcome/testing";
import type { PerpSelectorSource } from "@sigla/perps";
import { toPerpSelectorEntry } from "@sigla/perps/testing";
import type { Network } from "@sigla/shared-kernel";
import type { SpotSelectorSource } from "@sigla/spot";
import { toSpotSelectorEntry } from "@sigla/spot/testing";

import {
  projectMarketListRow,
  type MarketListEntry,
  type MarketListRow,
} from "./marketListProjection";

export type MarketListRowSource =
  | ({ readonly kind: "perp" } & PerpSelectorSource)
  | ({ readonly kind: "spot" } & SpotSelectorSource)
  | ({ readonly kind: "outcome" } & OutcomeSelectorSource);

export function toMarketListEntry(
  source: MarketListRowSource,
  network: Network,
): MarketListEntry | null {
  return source.kind === "perp"
    ? toPerpSelectorEntry(source, network)
    : source.kind === "spot"
      ? toSpotSelectorEntry(source)
      : toOutcomeSelectorEntry(source);
}

/** 源 → 列表行；outcome 无主行会投影为 `null`，夹具里视为写错了摆设，直接抛。 */
export function projectSourceRow(source: MarketListRowSource, network: Network): MarketListRow {
  const entry = toMarketListEntry(source, network);
  if (entry === null) throw new Error("fixture source projects to no row");
  return projectMarketListRow(entry);
}
