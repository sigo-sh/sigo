/**
 * useUnitOperations — 用户地址下的 Unit operation 生命周期读取（SIGLA-873 AC7）。
 *
 * 追踪不依赖任何本地进度状态：operation 挂在用户地址上，本 hook 只负责轮询同一个
 * `/operations/:address` endpoint；具体哪一条该展示为「待到账」由 domain 的
 * `trackableUnitOperation` 按 asset + destinationChain 挑选，不在此处过滤。
 */
import { useQuery } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import type { UnitOperationRecord } from "../../domain/unit/UnitOperation";
import { getUnitVendorConfig } from "../../infrastructure/unit/unitVendorConfig";
import { useFundsIo } from "../providers/fundsIo";

export interface UseUnitOperationsOptions {
  readonly masterAddress: Address | null;
  readonly enabled: boolean;
}

export interface UseUnitOperationsResult {
  readonly operations: readonly UnitOperationRecord[];
  readonly isLoading: boolean;
}

const POLL_INTERVAL_MS = 15_000;

export function useUnitOperations(options: UseUnitOperationsOptions): UseUnitOperationsResult {
  const { masterAddress, enabled } = options;
  const network = useCurrentNetwork();
  const io = useFundsIo();
  const isRequestable = enabled && masterAddress !== null;

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const query = useQuery<readonly UnitOperationRecord[], Error>({
    queryKey: ["funds", "unit-operations", network, masterAddress],
    enabled: isRequestable,
    refetchInterval: isRequestable ? POLL_INTERVAL_MS : false,
    queryFn: () => {
      const { apiUrl } = getUnitVendorConfig(network);
      return io.readUnitOperations(apiUrl, masterAddress!);
    },
  });

  return { operations: query.data ?? [], isLoading: isRequestable && query.isPending };
}
