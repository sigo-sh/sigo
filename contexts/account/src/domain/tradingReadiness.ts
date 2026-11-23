/**
 * tradingReadiness —— Account context 发布给两壳的**平台中立**就绪原语（ADR-0049 纯 headless `.` 门）。
 *
 * 两样真正同形的东西收在这里（其余「状态来源」各壳 adapter，刻意不统一——见架构审查 #2）：
 * - `deriveTradingIntentGate`：canonical SessionState 到交易写意图门的唯一判定；
 * - `runApprovalSequence`：连签的纯时序核（泛型 over step，不依赖任何壳的 step 枚举）。
 *
 * React-free（连签的 React state 由 `useApprovalRunner` 持有）；接口即测试面。
 */
import type { SessionState } from "./onboarding";

/**
 * 交易就绪门状态（两壳共享词汇）。
 * canonical SessionState 由 `deriveTradingIntentGate` 统一映射；mobile embedded 路的
 * signer+builderFee 来源 adapter 经 `toTradingIntentGate` 补齐同一套能力语义。`WrongRole` 仅外部
 * 钱包会话可能（index0-当-agent 多钱包，ADR-0045）；
 * mobile embedded master 即登录身份、agent-less（ADR-0046），不会撞 agent/vault/subAccount 角色，
 * 但仍可被转成多签用户 → `WrongRole(multiSig)`（SIGLA-1391）。
 */
export type TradingGateKind =
  "Resolving" | "NotReady" | "WrongRole" | "NeedsEnableTrading" | "Ready";

/**
 * 交易写意图门：`canAttempt` 管用户能否表达动作，`canSubmit` 管动作能否进入签名提交。
 * 两者刻意分开：差授权时入口仍可点击以打开说明窗，但原动作绝不提交。
 */
export interface TradingIntentGate {
  readonly kind: TradingGateKind;
  readonly canAttempt: boolean;
  readonly canSubmit: boolean;
}

/** 已有来源 adapter 产出 kind 时，统一补齐写意图能力语义。 */
export function toTradingIntentGate(kind: TradingGateKind): TradingIntentGate {
  switch (kind) {
    case "Ready":
      return { kind, canAttempt: true, canSubmit: true };
    case "NeedsEnableTrading":
    case "NotReady":
      return { kind, canAttempt: true, canSubmit: false };
    case "WrongRole":
    case "Resolving":
      return { kind, canAttempt: false, canSubmit: false };
  }
}

/** canonical SessionState → 两壳统一交易写意图门；readiness 不以 signer 句柄是否存在替代。 */
export function deriveTradingIntentGate(state: SessionState): TradingIntentGate {
  switch (state.kind) {
    case "Ready":
      return toTradingIntentGate("Ready");
    case "NeedsApproval":
      return toTradingIntentGate("NeedsEnableTrading");
    case "SignedOut":
      return toTradingIntentGate("NotReady");
    case "WrongRole":
      return toTradingIntentGate("WrongRole");
    case "Initializing":
    case "Preparing":
    case "Resolving":
      return toTradingIntentGate("Resolving");
  }
}

/**
 * canonical SessionState → 门 **kind**。壳侧 adapter（mobile embedded 路的 readiness）只需要 kind，
 * 给它完整 gate 就等于把 `canAttempt` / `canSubmit` 递回壳里（ADR-0108 决策 3：那两个布尔量对壳
 * 编译期不可达）。
 */
export function deriveTradingGateKind(state: SessionState): TradingGateKind {
  return deriveTradingIntentGate(state).kind;
}

/**
 * 连签纯时序核：按 `steps` 顺序逐个 `await approve(step)`，每步前 `setStep` 报告进度，
 * 任一步抛错即停并返 `false`（错误由 caller 经各壳 `mutation.error` 暴露），`finally` 复位 idle（null）。
 * 空序列直接 `true`（未连 / Ready 由 caller 负责不触发）。
 * 泛型 over `TStep` → web 用 @sigla/account 的 `ApprovalStep`、mobile 用自己的 step union，互不耦合，
 * 且 `.` 门不必 import 任何壳的 step 枚举（headless-purity）。
 */
export async function runApprovalSequence<TStep>(
  steps: ReadonlyArray<TStep>,
  approve: (step: TStep) => Promise<void>,
  setStep: (step: TStep | null) => void,
): Promise<boolean> {
  if (steps.length === 0) return true;
  try {
    for (const step of steps) {
      setStep(step);
      await approve(step);
    }
    return true;
  } catch {
    return false;
  } finally {
    setStep(null);
  }
}
