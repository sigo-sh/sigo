/**
 * useWithdrawDestinationScreening — 提现目的地址的制裁闸查询（ADR-0160；判定见 `screenWithdrawDestination`）。
 *
 * 只给内嵌钱包在 Arbitrum route 上用户填写的目的地址用：调用方在地址未填或 `validateWithdrawDestination`
 * 未过时传 `null`（`idle`，不发请求）；外部钱包与 HyperEVM route 不经此闸。只有 `clear` 可提交，
 * `checking` / `sanctioned` / `unavailable` 都不可提交。`unavailable` 时壳可调 `recheck` 让用户重试。
 */
import { useQuery } from "@tanstack/react-query";

import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import {
  screenWithdrawDestination,
  type WithdrawDestinationScreening,
} from "../../../domain/withdraw/withdrawDestinationScreening";
import { readDestinationPreTransferCheck } from "../../../infrastructure/core-token-send/PreTransferCheckReader";
import { useFundsIo } from "../../providers/fundsIo";

export type WithdrawDestinationScreeningStatus = "idle" | "checking" | WithdrawDestinationScreening;

export interface UseWithdrawDestinationScreeningOptions {
  /** 发起提现的 master；未就绪传 `null`。 */
  readonly master: Address | null;
  /** 已过格式 / 协议地址校验的目的地址；没有可查的地址传 `null`。 */
  readonly destination: Address | null;
}

export interface WithdrawDestinationScreeningState {
  readonly status: WithdrawDestinationScreeningStatus;
  /** 重新查询（`unavailable` 时给用户的重试入口）。 */
  recheck: () => void;
}

/** 制裁结论短时有效：同一地址来回编辑不重复打 info，但也不长期沿用旧结论。 */
const SCREENING_STALE_MS = 60_000;

export function useWithdrawDestinationScreening({
  master,
  destination,
}: UseWithdrawDestinationScreeningOptions): WithdrawDestinationScreeningState {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const io = useFundsIo();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const query = useQuery({
    queryKey: [
      "funds",
      "withdraw-destination-screening",
      currentNetwork,
      master?.toLowerCase() ?? null,
      destination?.toLowerCase() ?? null,
    ],
    enabled: master !== null && destination !== null,
    queryFn: () =>
      readDestinationPreTransferCheck(io.createInfoClient(network), {
        destination: destination!,
        sender: master!,
      }),
    staleTime: SCREENING_STALE_MS,
    retry: 1,
  });
  const recheck = () => {
    void query.refetch();
  };
  if (master === null || destination === null) return { status: "idle", recheck };
  // 失败后用户点重试：重查期间显示 checking，不让旧的 unavailable 盖住进度。
  if (query.isError) {
    return { status: query.isFetching ? "checking" : screenWithdrawDestination(null), recheck };
  }
  if (query.data === undefined) return { status: "checking", recheck };
  return { status: screenWithdrawDestination(query.data), recheck };
}
