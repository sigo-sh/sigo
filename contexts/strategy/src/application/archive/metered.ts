import {
  hlInfoWeight,
  type HlInfoRequestKind,
  type WeightSource,
} from "../../domain/archive/throttle";
import type { CollectorStateRepository } from "./ports";

/** 打一次 HL 后按实际条目记权重；失败也记基础权重。采集与盘中检查共用一本账。 */
export async function metered<T>(
  spends: Pick<CollectorStateRepository, "recordSpend" | "settleSpend">,
  source: WeightSource,
  kind: HlInfoRequestKind,
  now: number,
  request: () => Promise<T[]>,
  estimate?: number,
): Promise<T[]> {
  const id =
    estimate === undefined ? undefined : spends.recordSpend({ at: now, weight: estimate, source });
  let weight = hlInfoWeight(kind, 0);
  try {
    const rows = await request();
    weight = hlInfoWeight(kind, rows.length);
    return rows;
  } finally {
    if (id === undefined) spends.recordSpend({ at: now, weight, source });
    else if (weight !== estimate) spends.settleSpend(id, weight);
  }
}
