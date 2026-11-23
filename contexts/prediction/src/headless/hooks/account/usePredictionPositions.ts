/**
 * usePredictionPositions — 一个 `PredictionAccount` 的**全集**持仓 + 统计卡读数（React Query 包 Data API）。
 *
 * 见 ADR-0065 Addendum 6 I-6 + CONTEXT.md §Phase-2c。
 *
 * 🔴 **零 WS 订阅**——`curPrice` 是**裸中价**（实测 6/6 命中 CLOB `/midpoint`、0/6 命中 last-trade），
 * `currentValue` / `cashPnl` 全按中价标记 ⇒ 拿 WS 成交帧本地重算市值会把「中价口径的盈亏」与
 * 「成交价口径的市值」拼成一行互相矛盾的数（同 CONTEXT.md §`p` 的既有教条）。**实时性走定时重拉。**
 *
 * **全集**（非分页子集）是本 hook 的契约：`fetchPositions` 内部续拉至不满为止 ⇒
 * 统计卡的 `Σ` 与 04 的筛选都跑在全集上，两者都不会因分页而说谎。
 */
import { useQuery } from "@tanstack/react-query";

import {
  projectPositionsSummary,
  type PredictionPositionsSummary,
} from "../../../domain/calculators/order/positionsSummary";
import type { PredictionPosition } from "../../../domain/entities/PredictionPosition";
import { fetchPositions } from "../../../infrastructure/data-api/fetchPositions";

/** 重拉间隔：`curPrice` 随盘口中价动 ⇒ 定时重拉是本页唯一合法的实时性来源（见 docblock）。 */
const REFETCH_MS = 15_000;

export interface UsePredictionPositionsResult {
  /** 全集持仓，按 `currentValue` 降序；未取到 → `[]`。 */
  readonly positions: readonly PredictionPosition[];
  /** 统计卡读数（与 `positions` **同源同时刻**——同一份响应聚合，非二次请求）。 */
  readonly summary: PredictionPositionsSummary;
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** 撞 `offset` 顶（10000）——**持仓多到取不完**，UI 须响亮报出（08）。 */
  readonly error: Error | null;
  readonly refetch: () => void;
}

/**
 * @param account 要查的 `PredictionAccount` 地址；`undefined`（身份未就绪 / 未接通）→ **不发请求**。
 *   ⚠️ 身份从**壳**传入，不在 context 内解析——`useMasterAddress` 是 `apps/web` 局部 hook，
 *   context 反向依赖壳会破 headless 纯度。见 `usePredictionIdentity`（壳侧 seam）。
 */
export function usePredictionPositions(account: string | undefined): UsePredictionPositionsResult {
  const query = useQuery<PredictionPosition[]>({
    queryKey: ["prediction", "positions", account ?? null],
    queryFn: ({ signal }) => fetchPositions({ account: account!, signal }),
    // 无地址 = 无查询对象。**不是**「查了个空」——两者在空态上必须区分得出（见 08）。
    enabled: account !== undefined,
    staleTime: REFETCH_MS,
    refetchInterval: REFETCH_MS,
    // 撞顶（PredictionPositionsTruncatedError）不该重试：再拉一次结果一样，只是更慢。
    retry: false,
  });

  const positions = query.data ?? [];
  return {
    positions,
    summary: projectPositionsSummary(positions),
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}
