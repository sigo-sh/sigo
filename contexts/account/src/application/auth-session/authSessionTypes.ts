/**
 * AuthSession 的 Published Language。定义放在这里，工厂文件再导出——阶段模块不用回头
 * import 工厂（import-x/no-cycle）。对外名字与形状不变。
 */
import type { Address } from "@sigla/shared-kernel";

import type { ApprovalStep, ExtraAgentInfo, SessionState } from "../../domain/onboarding";
import type { AgentSource } from "../agentSource";
import type {
  AuthSessionInputs,
  OnboardingExchangeFactory,
  OnboardingInfoSource,
  SessionWallet,
} from "../authPorts";
import type { WalletOperationPhase } from "../walletSigner";

export interface AuthCommandState {
  readonly pending: boolean;
  readonly error: Error | null;
}

export interface EnableTradingState extends AuthCommandState {
  /** 连签进行到哪一步（null = 未在连签）。 */
  readonly step: ApprovalStep | null;
  /** 当前授权 operation 的真实生命周期（null = 未在执行）。 */
  readonly phase: WalletOperationPhase | null;
}

export interface AuthSessionSnapshot {
  readonly state: SessionState;
  /** 选定的 master 钱包句柄（funds 充提 / 导出私钥 / 签名都从它走）。 */
  readonly masterWallet: SessionWallet | null;
  /** 选定的 agent 钱包句柄；「链上已批但列表未收敛」时为 null（下单门显 Resolving）。 */
  readonly agentWallet: SessionWallet | null;
  readonly extraAgents: ReadonlyArray<ExtraAgentInfo>;
  /** refresh 失败（正交于 state：Ready 后瞬时 /info 失败不拉闸）。 */
  readonly refreshError: Error | null;
  readonly enable: EnableTradingState;
  readonly builderFee: AuthCommandState;
}

// 成员用 property 箭头签名（非 method 简写）：实现是闭包对象、无 `this`，
// 消费方（useSyncExternalStore / context value）按引用传递不触发 unbound-method。
export interface AuthSession {
  readonly getSnapshot: () => AuthSessionSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** 壳层输入适配器灌入；session 自行决定是否触发 refresh。 */
  readonly setInputs: (inputs: AuthSessionInputs) => void;
  /**
   * agent 源注入（壳层按当前会话装配：Web = 设备 agent，mobile = 金库静默档 agent）。
   * 与 setInputs 同类的适配器接线口（session 单例不重建）；`null` = 还没有 agent 源，
   * Enable Trading 会停在 `NoAgentSourceError`。
   */
  readonly setAgentSource: (agentSource: AgentSource | null) => void;
  /** 链上就绪复核（重试按钮 / 命令后自动调用）。 */
  readonly refresh: () => Promise<void>;
  /** HL 明确拒绝当前 agent 后，撤销本地身份并重新进入 agent 授权门。 */
  readonly invalidateAgent: (agentAddress: Address) => Promise<void>;
  /**
   * Enable Trading：按当前 `NeedsApproval.missing` 连签（含 agent 供给），成功返 true。
   * 非 NeedsApproval 态 no-op（Ready 返 true，其余 false）。错误进 snapshot.enable.error。
   */
  readonly enableTrading: () => Promise<boolean>;
  /**
   * 放弃等钱包（说明窗「Cancel request」）：只在等切链 / 等签名时生效——作废在途连签（在途调用方得
   * false），钱包晚回的签名丢弃不上链，随后复核链上态（前一道可能已批，missing 收窄）。
   * 签名已交出去（submitting）就撤不回，此时与未在连签时一样 no-op。
   */
  readonly cancelEnableTrading: () => void;
  /** 重批 builder fee（Settings 面）；错误进 snapshot.builderFee.error。 */
  readonly approveBuilderFee: () => Promise<void>;
  /** 撤销 builder fee（= 重签 "0%"）。 */
  readonly revokeBuilderFee: () => Promise<void>;
  /** master wallet 的 user-signed actions 共用的单调 nonce 源。 */
  readonly nextMasterNonce: () => number;
  /** 本地会话复位（logout 路径：先复位再走钱包栈登出）。 */
  readonly disconnect: () => void;
}

export interface AuthSessionDeps {
  readonly info?: OnboardingInfoSource;
  readonly exchangeFactory?: OnboardingExchangeFactory;
  /** agent 选取 + 供给的来源；缺省 = 未装源（壳层可后经 `setAgentSource` 注入）。 */
  readonly agentSource?: AgentSource | null;
  /**
   * approveAgent 的 named agent 名（缺省 `sigla-agent`）。HL 同名重授权会顶替上一把，故每个签名设备一名：
   * mobile 用 `sigla-mobile`，与 web 那把互不顶替（ADR-0177）。Web 配对手机腿的名字随设备会话而定
   *（`sigla-<6 位 base32>`，ADR-0207 §5），故也收取值函数：每次构建 approveAgent 时现读。
   */
  readonly agentName?: string | (() => string);
  /** approveAgent 的有效期（缺省 180 天）；配对电脑的设备 agent = 设备会话 30 天（ADR-0207 §5，金库按此校验）。 */
  readonly agentValidityMs?: number;
  readonly now?: () => number;
  readonly scheduler?: AuthSessionScheduler;
}

export interface AuthSessionScheduler {
  readonly schedule: (callback: () => void, delayMs: number) => unknown;
  readonly cancel: (handle: unknown) => void;
}
