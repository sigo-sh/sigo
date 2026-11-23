/**
 * usePerpsMutation —— perps 写路径 hook 的公共工厂（收编 6 个写 hook 的孪生仪式）。
 *
 * 每个 perps 写 hook（撤单 / 批量撤单 / 终止 TWAP / 改杠杆 / 调保证金 / 下单）此前各写一遍：
 *   `useExchangeRepo(signer)` + `useQueryClient()` + `if (!repo) throw "交易签名者未就绪"`
 *   + `invalidateQueries(...)` 编排。差异只在「调哪个 repo 方法 / invalidate 什么 / 成功副作用」。
 * 本工厂把仪式收成一处（signer 未就绪的守卫文案单一源头），调用方只声明领域差异：
 *   - `run(repo, vars)`：真正的写调用，repo 已保证就绪；
 *   - `refreshOnSettled`：落地即回读（成功或失败——撤单类要 HL 权威兜底）；
 *   - `refreshOnSuccess`：仅成功回读（写模式改动类）；
 *   - `onSuccess` / `onError`：成功副作用 / 反馈回调（toast-free 内核靠此注入，ADR-0049）。
 *
 * 回读走 {@link useRefreshPerpsAccounts}：调用方声明**刷哪个读**（`"account"` / `"openOrders"`），
 * 不声明 query key——后者是账户读当前实现的细节，换成 feed store 时不该牵动这六个写 hook。
 *
 * ⚠️ 下单本身不回读（成交靠账户/订单 WS 下一帧驱动）——传空即可。
 *
 * 🔒 **交易所受理与后置刷新是两个阶段**（SIGLA-498）：HL 对 `/exchange` 的 ack 一旦是
 * `{"status":"ok"}` 就已经生效（见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-leverage ），
 * 之后我们自己回读账户快照失败纯属客户端读侧问题。因此 `refreshOnSuccess` 的
 * rejection **不得**反向改写 mutation 结果——否则 `mutateAsync()` 会把已受理的写报成失败，
 * 调用方进拒绝分支（改杠杆 / 切保证金模式的「写成功却报失败」即出自此处）。刷新失败改由
 * `onRefreshError` 单独透出，调用方按「权威读回暂不可用」呈现，不当成链上拒绝。
 * 同理**成功副作用**（乐观回写缓存之类）抛错也只是客户端善后失败——testnet 实测正是它先炸：
 * per-coin 缓存 store 在 RN 上没有 localStorage，每次回写都抛。两者走同一条上报口。
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import type { TradingSigner } from "@sigla/account";

import type { PerpsExchangeRepository } from "../../../infrastructure/exchange/PerpsExchangeRepository";
import { useRefreshPerpsAccounts, type PerpsAccountRead } from "../account/usePerpsAccountRefresh";
import { useExchangeBundle, type PerpsExchangeBundle } from "./useExchangeRepo";

export interface PerpsMutationConfig<Vars, R> {
  /** 真正的写调用；repo 已保证就绪（未就绪由工厂统一抛「交易签名者未就绪」）。 */
  readonly run: (
    repo: PerpsExchangeRepository,
    vars: Vars,
    bundle: PerpsExchangeBundle,
  ) => Promise<R>;
  /** 落地后（成功或失败）回读的账户读——撤单类即便失败也要刷新 HL 权威。 */
  readonly refreshOnSettled?: ReadonlyArray<PerpsAccountRead>;
  /** 仅成功后回读的账户读——写模式改动仅成功才刷新账户快照。 */
  readonly refreshOnSuccess?: ReadonlyArray<PerpsAccountRead>;
  readonly onSuccess?: (data: R, vars: Vars) => void;
  readonly onError?: (err: Error) => void;
  /**
   * 受理**之后**的客户端善后失败（成功副作用抛错 / `refreshOnSuccess` 回读失败）——
   * 都**不是**写失败；不传即静默吞掉。
   */
  readonly onRefreshError?: (err: Error) => void;
}

/**
 * 签名者未就绪 —— 请求**从未离开客户端**，故对调用方而言是「确定没发生」，可安全重试。
 * 具名类型让调用方无须嗅探 message 即可与「HL 明确拒绝」「传输层未知」三者分开。
 */
export class TradingSignerNotReadyError extends Error {
  constructor() {
    super("Trading signer not ready");
    this.name = "TradingSignerNotReadyError";
  }
}

function toError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(typeof reason === "string" ? reason : "");
}

export function usePerpsMutation<Vars, R = void>(
  signer: TradingSigner | undefined,
  config: PerpsMutationConfig<Vars, R>,
): UseMutationResult<R, Error, Vars> {
  const bundle = useExchangeBundle(signer);
  const refreshAccountReads = useRefreshPerpsAccounts();

  return useMutation<R, Error, Vars>({
    mutationFn: (vars) => {
      if (!bundle) throw new TradingSignerNotReadyError();
      return config.run(bundle.repo, vars, bundle);
    },
    // 仍然 await 刷新（调用方据此知道权威快照已回读），但**只吞不抛**：见文件头「两个阶段」。
    onSuccess: async (data, vars) => {
      // 成功副作用仍先于刷新同步跑（顺序不变），只是抛出来的错不再改写交易所裁决。
      let aftermath: Error | undefined;
      try {
        config.onSuccess?.(data, vars);
      } catch (err) {
        aftermath = toError(err);
      }
      const [settled] = await Promise.allSettled([
        refreshAccountReads(config.refreshOnSuccess ?? []),
      ]);
      if (aftermath === undefined && settled?.status === "rejected") {
        aftermath = toError(settled.reason);
      }
      if (aftermath !== undefined) config.onRefreshError?.(aftermath);
    },
    onError: (err) => config.onError?.(err),
    onSettled: () => {
      void refreshAccountReads(config.refreshOnSettled ?? []);
    },
  });
}
