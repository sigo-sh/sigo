/**
 * useSpotLendingSupplies —— 借贷供给侧 metadata（oraclePx / ltv），全网口径、与地址无关。
 *
 * 解码按 wire 快照**身份**缓存：旧实现把 `decodeSpotLendingSupplyMetadata(...)` 直接写在
 * hook 函数体，每次 render 都把整张表重解一遍（ADR-0129 背景的三处代码事实之一）。
 */
import { useQuery } from "@tanstack/react-query";

import {
  decodeSpotLendingSupplyMetadata,
  type SpotLendingSupplyMetadata,
  type SpotLendingSupplyMetadataFields,
} from "../../../domain/account/SpotAccountState";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

type SupplyFields = ReadonlyArray<SpotLendingSupplyMetadataFields>;

const decoded = new WeakMap<object, ReadonlyArray<SpotLendingSupplyMetadata> | undefined>();

/** 按 wire 快照身份解码一次并缓存；导出供复杂度计数护栏（ADR-0131 决策 1）断言次数。 */
export function decodeOnce(
  fields: SupplyFields,
): ReadonlyArray<SpotLendingSupplyMetadata> | undefined {
  if (decoded.has(fields)) return decoded.get(fields);
  const supplies = decodeSpotLendingSupplyMetadata(fields);
  decoded.set(fields, supplies);
  return supplies;
}

/** `undefined` = 还没读到，或 wire 值不可信（任一条 oraclePx/ltv 越界即整份作废）。 */
export function useSpotLendingSupplies(
  enabled = true,
): ReadonlyArray<SpotLendingSupplyMetadata> | undefined {
  const runtime = useSpotRuntime();
  const query = useQuery({
    queryKey: ["spot", "lending-supply-metadata", runtime.account],
    queryFn: () => runtime.account.getLendingSupplyMetadata(),
    enabled,
    staleTime: 60_000,
  });
  return query.data === undefined ? undefined : decodeOnce(query.data);
}
