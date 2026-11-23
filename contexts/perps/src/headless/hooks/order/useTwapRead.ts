/**
 * TWAP 读 hooks（perps ui）—— 底部 TWAP tab 三子表取数。
 *
 * - **Active**（`useTwapStates`）：`twapStates` 仅 WS（无 HTTP 源），是按地址的账户 feed
 *   （`runtime.account.twapStates`，SIG-64），帧到达即归一化为 TwapOrder；本 hook 只是它的视图。
 * - **History/Fill**（`useTwapHistory`/`useTwapSliceFills`）：有 HTTP 源 → REST 快照 + 惰性
 *   WS 增量（`useTwapHistoryStream` / `useTwapSliceFillsStream`，停在对应子表才订）。
 *   refetchInterval 作断线兜底。
 */
import { useQuery } from "@tanstack/react-query";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import type { TwapHistoryEntry, UserFill } from "../../../domain/entities/AccountDto";
import { fillFromUserFill, type Fill } from "../../../domain/entities/Fill";
import { twapOrderFromHistoryEntry, type TwapOrder } from "../../../domain/entities/TwapOrder";
import type { PerpsInfoRepository } from "../../../infrastructure/PerpsInfoRepository";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useAccountFeedRead, type AccountFeedRead } from "../account/accountFeedRead";

export const twapHistoryKey = (addr: Address | undefined, info: PerpsInfoRepository) =>
  ["perps", "twapHistory", addr, info] as const;
export const twapSliceFillsKey = (addr: Address | undefined, info: PerpsInfoRepository) =>
  ["perps", "twapSliceFills", addr, info] as const;

/** Active TWAP（twapStates，纯 WS feed）。 */
export function useTwapStates(
  addr: Address | undefined,
  demand: MarketDataDemand,
): AccountFeedRead<ReadonlyArray<TwapOrder>> {
  return useAccountFeedRead(usePerpsRuntime().account.twapStates, addr, demand);
}

/** TWAP 历史（twapHistory，HTTP 快照 + WS 增量经 useTwapHistoryStream）。倒序（新在前）。 */
export function useTwapHistory(addr: Address | undefined) {
  const { info } = usePerpsRuntime();
  return useQuery<ReadonlyArray<TwapHistoryEntry>, Error, ReadonlyArray<TwapOrder>>({
    queryKey: twapHistoryKey(addr, info),
    queryFn: () => {
      if (!addr) throw new Error("useTwapHistory: no address");
      return info.getTwapHistory(addr);
    },
    select: (rows) =>
      rows
        .map(twapOrderFromHistoryEntry)
        .sort((a, b) => (b.createdTime ?? 0) - (a.createdTime ?? 0)),
    enabled: addr !== undefined,
    refetchInterval: 10_000,
  });
}

/** TWAP 子单成交（userTwapSliceFills，HTTP 快照 + WS 增量）。复用 Fill 读模型。 */
export function useTwapSliceFills(addr: Address | undefined) {
  const { info } = usePerpsRuntime();
  return useQuery<ReadonlyArray<UserFill>, Error, ReadonlyArray<Fill>>({
    queryKey: twapSliceFillsKey(addr, info),
    queryFn: () => {
      if (!addr) throw new Error("useTwapSliceFills: no address");
      return info.getTwapSliceFills(addr);
    },
    select: (fills) => fills.map(fillFromUserFill),
    enabled: addr !== undefined,
    refetchInterval: 10_000,
  });
}
