import {
  useAccountSummary,
  useAllPerpMarkets,
  usePerpsOpenPositions,
  type VisiblePosition,
} from "@sigla/perps";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import type { AccountHistoryRead } from "../../../application/accountHistoryRead";
import { useAccountHistoryTableRead } from "../useAccountHistoryTableRead";

const NO_POSITIONS: ReadonlyArray<VisiblePosition> = [];

/**
 * 持仓表的读状态（SIGLA-1229，与历史表同一个五态判别联合）。
 *
 * 持仓行来自 WS `allDexsClearinghouseState` × 全 multiverse 市场目录，**WS 那条没有失败通道**：
 * 帧永远不到只会让 `usePerpsOpenPositions().isLoading` 永远为 true。失败信号因此取两条
 * 有终态的来源：
 *  - 账户快照 REST（`useAccountSummary`，WS 不健康时 5s 轮询兜底，10s 超时后 React Query 重试
 *    耗尽 ⇒ `isError`）——**仅在还没有 WS 帧时**才算失败：已有帧说明 WS 健康（REST 此时本就停轮询），
 *    一次 REST 噪声不该把有数据的表翻成失败；
 *  - 市场目录（行按 coin join，join 不上的行被整条丢掉，见 `AccountHistoryJoinRead`）。
 *
 * 局限：WS 断而 REST 正常时仍无持仓帧（REST `clearinghouseState` 不带 `dex` 只回主 DEX，
 * 补不全 HIP-3），表停在 loading 而不是失败——这是既有行为，不是本读状态引入的。
 */
export function useAccountPositionsRead(
  address: Address | undefined,
  demand: MarketDataDemand,
): AccountHistoryRead<VisiblePosition> {
  const positions = usePerpsOpenPositions(address, demand);
  const summary = useAccountSummary(address, demand);
  const markets = useAllPerpMarkets();
  const hasSnapshot = positions.data !== undefined;
  return useAccountHistoryTableRead({
    identity: address,
    rows: positions.data ?? NO_POSITIONS,
    hasSnapshot,
    isError: !hasSnapshot && summary.isError,
    refetch: () => summary.refetch(),
    join: { isReady: markets.isReady, isError: markets.isError, refetch: markets.refetch },
  });
}
