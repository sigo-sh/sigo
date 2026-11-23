/**
 * usePredictionTradingGate — 「这个 active 账户能不能下单，不能缺哪几步」的门状态（React Query）。
 *
 * 🔴 **读身份、零签名**（ADR-0013）：只查 relayer `/deployed`（免鉴权 GET），**绝不等 signer / 建
 * SecureClient**。查询 key 打在 active 地址上。
 *
 * 🔴 **门读真相、不乐观**（ADR-0067 Addendum 2 推翻原「deployed→Ready 乐观」）：授权就是 ERC-20
 * `allowance` 与 ERC-1155 `isApprovedForAll`，**公开链上状态、零签名可读**。原判「Polymarket 没有
 * 零签名查授权的 API」只对 **SDK** 成立（它只给要 SecureClient 的 `setupTradingApprovals` 执行口），
 * 对**协议**不成立。乐观门曾迫使壳层维护一个「授权疑云」内存标记来补偿，那标记一刷新就丢 ⇒
 * 用户在「授权没做完」时被门放行。现在门直接读，标记与整套降级逻辑一并删除。
 *
 * 平台中立（headless 层）：零 JSX、两壳共用。
 */
import { useQuery } from "@tanstack/react-query";

import type { TradingGateKind } from "@sigla/account";

import {
  resolveTradingReadiness,
  type TradingReadiness,
} from "../../../application/resolveTradingReadiness";
import type { PredictionSetupStep } from "../../../application/tradingGate";
import type { PredictionAccount } from "../../../domain/entities/PredictionAccount";
import { fetchWalletDeployed } from "../../../infrastructure/relayer/fetchWalletDeployed";
import { usePredictionRuntime } from "../../runtime/predictionRuntimeSlot";

export interface UsePredictionTradingGateInput {
  /** 官方规则选出的 active deposit wallet（`usePredictionAccount` 的 `active`）；`null` = 未就绪/无目标。 */
  readonly active: PredictionAccount | null;
}

export interface PredictionTradingGate {
  readonly gate: TradingGateKind;
  /** 缺失的 setup 步骤（喂 Enable Trading 连签；`[]` = 已就绪）。 */
  readonly steps: readonly PredictionSetupStep[];
  readonly active: PredictionAccount | null;
  /** 门状态解析在途（首帧未到）。 */
  readonly isResolving: boolean;
  /** 解析出错（relayer 不可达等）——CTA 可据此给重试。 */
  readonly error: Error | null;
  /**
   * 重新解析门。**Enable Trading 走完必须调**——门是查询态，没有任何东西会自动让它失效，
   * 不调则用户签完回来 CTA 还挂着 Enable Trading（ADR-0067 Addendum 决策 4）。
   */
  readonly refetch: () => Promise<TradingReadiness | null>;
}

export function usePredictionTradingGate({
  active,
}: UsePredictionTradingGateInput): PredictionTradingGate {
  const { chainReader } = usePredictionRuntime();
  // key 用 active.address（稳定身份）——换账户 = 换地址 = 换 key 重查；同账户对象重建不该重查。
  // 门只关心 address/deployed，不关心 active 的余额等字段（那走 usePredictionAccount），故不把全对象入 key。
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- address 即门的稳定身份，全对象入 key 会过度失效
  const query = useQuery({
    queryKey: ["prediction", "trading-gate", active?.address.toLowerCase()],
    enabled: active !== null,
    queryFn: () =>
      resolveTradingReadiness(
        {
          fetchDeployed: (address) => fetchWalletDeployed({ address }),
          // 授权缺口 = 公开链读（allowance / isApprovedForAll），**零签名**——见 ADR-0067 Addendum 2。
          resolveApprovalsMissing: (account) =>
            chainReader.hasMissingTradingApprovals(account.address),
        },
        active,
      ),
  });

  return {
    // active 未就绪 → NotReady（不给点不通的按钮）；查询在途 → Resolving；成功 → 解析结果。
    gate: active === null ? "NotReady" : (query.data?.gate ?? "Resolving"),
    steps: query.data?.steps ?? [],
    active,
    isResolving: active !== null && query.isPending,
    error: query.error,
    refetch: async () => {
      const result = await query.refetch();
      return result.isError ? null : (result.data ?? null);
    },
  };
}
