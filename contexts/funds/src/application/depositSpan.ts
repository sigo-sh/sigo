/**
 * 入金广播的关键路径 span（ADR-0317 §6，SIG-60）：`funding.deposit.submit` 包住两壳共用的入金执行器
 *（Arbitrum legacy / CCTP 的 `executeDeposit`、HyperEVM 的 `executeEvmToCore`），起止 = 钱包签名广播 → 拿到 tx hash。
 *
 * 失败定义排除用户侧：钱包拒签、余额不够付 gas 不算失败；其余（RPC 拒收、gas 价被涨穿、钱包切链失败、我方异常）记 `broadcast`。
 */
import {
  CRITICAL_SPANS,
  traceCriticalPath,
  VERDICT_OK,
  type SpanJudge,
  type SpanVerdict,
} from "@sigla/observability";

import { classifyFundingError } from "./fundingError";

export function judgeDepositError(error: unknown): SpanVerdict {
  switch (classifyFundingError(error)) {
    case "userRejected":
      return { kind: "user", outcome: "user_rejected" };
    case "insufficientGasFunds":
      return { kind: "user", outcome: "insufficient_funds" };
    default:
      return { kind: "system", failure: "broadcast" };
  }
}

const DEPOSIT_JUDGE: SpanJudge<unknown> = {
  onResult: () => VERDICT_OK,
  onError: judgeDepositError,
};

/** 在 `funding.deposit.submit` span 里跑一次入金广播；结果与错误原样返回 / 抛出。 */
export function traceDepositBroadcast<T>(run: () => Promise<T>): Promise<T> {
  return traceCriticalPath(CRITICAL_SPANS.depositSubmit, {}, run, DEPOSIT_JUDGE as SpanJudge<T>);
}
