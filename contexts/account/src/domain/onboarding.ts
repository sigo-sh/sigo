/**
 * Onboarding 领域：SessionState（发布状态词汇）+ 链上就绪派生 + builder 判定 + 错误分类。
 *
 * 自 hyperliquid-auth 退役归位（ADR-0055）——account 宪章拥有「Enable Trading 状态机」，
 * 代码落点与宪章对齐。纯函数 / 纯类型，React-free，两壳可复用（mobile 消费 isBuilderApproved）。
 *
 * HL doc 引证：userRole / approvedBuilders / maxBuilderFee / extraAgents
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 */
import { normalizeAddress, type Address } from "@sigla/shared-kernel";

import { AGENT_RENEWAL_GRACE_MS } from "./agentAuthorization";

export type UserRole = "user" | "agent" | "vault" | "subAccount" | "missing";

/**
 * 多签用户的 `/info userRole` 仍是 "user"，只能靠 `userToMultiSigSigners` 非 null 识别；
 * 转多签后所有动作须走多签信封（HL multi-sig 文档），Sigla 不支持 ⇒ 与另三种角色同走 WrongRole 门。
 */
export type WrongRoleKind = "agent" | "vault" | "subAccount" | "multiSig";

/** HL `extraAgents` 单元素。 */
export interface ExtraAgentInfo {
  readonly address: Address;
  readonly name: string;
  /** ms timestamp；过期则 agent 不再可用。 */
  readonly validUntil: number;
}

/** Enable Trading 还差哪些签名步骤（顺序即连签执行序）。 */
export type ApprovalStep = "agent" | "builderFee";

/**
 * SessionState —— AuthSession 的唯一发布状态（ADR-0055 词汇收敛：
 * 取代旧 WalletState(6) + HyperliquidAuthStatus(9) 两套近同构枚举）。
 *
 * - `Initializing`：会话来源（Web 设备会话 / mobile 活跃账户）加载中，身份未知（CTA=中性 spinner）；
 * - `SignedOut`：确已未认证（providerReady 且 !authenticated）——**唯一**该显示「连接钱包」的态；
 * - `Preparing`：已认证、master 钱包尚未就绪（embedded wallet 创建中 / 钱包列表未收敛）——
 *   CTA=中性 spinner + 登出逃生口。**登录后绝不再退化成 SignedOut 闪「连接钱包」**（ADR-0055 Addendum）；
 * - `Resolving`：master 在场、链上就绪解析在飞（首刷/重试）——已登录用户刷新页不再闪「连接钱包」；
 * - `NeedsApproval`：差 1~2 道授权，`missing` 即连签序列（数据即决策，无独立 approvalSequence 函数）；
 * - `Ready`：我们的 agent 链上 alive + builder fee 已批。
 *
 * refresh 错误**不做成 state**（正交字段 `refreshError`）——避免瞬时 /info 失败吞掉 Ready。
 */
export type SessionState =
  | { readonly kind: "Initializing" }
  | { readonly kind: "SignedOut" }
  | { readonly kind: "Preparing" }
  | { readonly kind: "WrongRole"; readonly address: Address; readonly role: WrongRoleKind }
  | { readonly kind: "Resolving"; readonly masterAddress: Address }
  | {
      readonly kind: "NeedsApproval";
      readonly masterAddress: Address;
      /** 本次 Enable Trading 要连签的步骤（非空；顺序即执行序）。 */
      readonly missing: ReadonlyArray<ApprovalStep>;
      /** 本地已选定的 agent 地址（缺 agent 授权时可能为 null=待供给）。 */
      readonly agentAddress: Address | null;
      /** 链上当前 builder 授权额（tenths of bp；0=未授权）。设置页据此区分「未授权」与「额度不足」。 */
      readonly builderFeeApprovedTenthsOfBp?: number;
    }
  | {
      readonly kind: "Ready";
      readonly masterAddress: Address;
      readonly agentAddress: Address;
      readonly builderFeeApprovedTenthsOfBp: number;
    };

export type SessionStateKind = SessionState["kind"];

/**
 * 会话此刻对着哪个账户（master 地址）；还没有账户（Initializing / SignedOut / Preparing）⇒ `null`。
 * 与「本机有没有 master 签名器」无关：mobile 观察账户（ADR-0182）没有 `masterWallet`，账户地址只在这里。
 * 读账户身份与 agent 代签（`TradingSigner.accountAddress`）都按它取，不按 `masterWallet.address`。
 */
export function sessionAccountAddress(state: SessionState): Address | null {
  switch (state.kind) {
    case "Initializing":
    case "SignedOut":
    case "Preparing":
      return null;
    case "WrongRole":
      return state.address;
    case "Resolving":
    case "NeedsApproval":
    case "Ready":
      return state.masterAddress;
  }
}

export const SESSION_STATE_KINDS = [
  "Initializing",
  "SignedOut",
  "Preparing",
  "WrongRole",
  "Resolving",
  "NeedsApproval",
  "Ready",
] as const satisfies ReadonlyArray<SessionStateKind>;

/**
 * ChainReadiness —— 单个 master 的链上就绪裁决（refresh 产物，AuthSession 内部持有，
 * 与壳层输入合成 SessionState）。
 */
export type ChainReadiness =
  | { readonly kind: "WrongRole"; readonly role: WrongRoleKind }
  | {
      readonly kind: "NeedsApproval";
      readonly missing: ReadonlyArray<ApprovalStep>;
      readonly agentAddress: Address | null;
      readonly builderFeeApprovedTenthsOfBp: number;
    }
  | {
      readonly kind: "Ready";
      readonly agentAddress: Address;
      readonly builderFeeApprovedTenthsOfBp: number;
    };

/**
 * builder fee 判定（两壳共享；mobile 从 `.` 门消费，退役其镜像实现）。
 * 授权额须 ≥ 下单实际带的 `f`：HL 按授权上限拒掉 `f` 更高的单（approveBuilderFee 定义为
 * 「maximum fee rate」），`0 < max < f` 若判 Ready 则每一单都被拒。
 * 单位 tenths of bp（HL `maxBuilderFee` 返回值与 wire `f` 同单位）。
 */
export function isBuilderApproved(inputs: {
  readonly approvedBuilders: ReadonlyArray<string>;
  readonly maxBuilderFeeTenthsOfBp: number;
  /** 下单 wire `f`（NetworkConfig.getBuilderFeeTenthsOfBp()）。 */
  readonly requiredFeeTenthsOfBp: number;
  readonly builder: string;
}): boolean {
  const target = normalizeAddress(inputs.builder as Address);
  const inList = inputs.approvedBuilders.some((b) => normalizeAddress(b as Address) === target);
  return (
    inList &&
    inputs.maxBuilderFeeTenthsOfBp > 0 &&
    inputs.maxBuilderFeeTenthsOfBp >= inputs.requiredFeeTenthsOfBp
  );
}

export interface ChainReadinessInputs {
  readonly role: UserRole;
  /** `userToMultiSigSigners` 结果；非 null = 该地址已转多签（HL 对普通地址返回 null）。 */
  readonly multiSigSigners: object | null;
  readonly approvedBuilders: ReadonlyArray<Address>;
  readonly maxBuilderFeeTenthsOfBp: number;
  /** 下单实际带的 builder fee `f`（NetworkConfig.getBuilderFeeTenthsOfBp()，tenths of bp）。 */
  readonly requiredBuilderFeeTenthsOfBp: number;
  readonly agents: ReadonlyArray<ExtraAgentInfo>;
  /**
   * 我们**本地控制**的 agent（专职内嵌钱包）地址；null = 尚未创建/加载。
   * 就绪判据只认这把：它必须在链上 alive `agents` 里。别人的 alive agent 与我们能否签名无关
   * （ADR-0013）。
   */
  readonly localAgentAddress: Address | null;
  /** 当前网络的 builder 地址（NetworkConfig.getBuilderAddress()）。 */
  readonly builderAddress: Address;
  /** 当前时间（ms），用于 agent 到期与提前续期判定。 */
  readonly now: number;
}

const WRONG_ROLES: ReadonlySet<UserRole> = new Set<UserRole>(["agent", "vault", "subAccount"]);

/**
 * 把 4 个 HL `/info` 调用的结果折叠成链上就绪裁决（纯函数）：
 *   role ∈ {agent,vault,subAccount} → WrongRole；其次 multiSigSigners 非 null → WrongRole(multiSig)；
 *   缺项收进 `missing`（agent 不 alive → 缺 agent；builder 未批 → 缺 builderFee）；全齐 → Ready。
 * 相比旧 NeedsAgent/NeedsBuilderFee 两态：missing 精确到步——「agent 过期但 fee 已批」
 * 只要求补签 agent 一道（旧模型会连带重签 fee）。
 */
export function deriveChainReadiness(inputs: ChainReadinessInputs): ChainReadiness {
  if (WRONG_ROLES.has(inputs.role)) {
    return { kind: "WrongRole", role: inputs.role as WrongRoleKind };
  }
  if (inputs.multiSigSigners !== null) {
    return { kind: "WrongRole", role: "multiSig" };
  }

  const ours = inputs.localAgentAddress;
  const ourAgentAlive =
    ours !== null &&
    inputs.agents.some(
      (a) =>
        a.validUntil > inputs.now + AGENT_RENEWAL_GRACE_MS &&
        normalizeAddress(a.address) === normalizeAddress(ours),
    );

  const builderApproved = isBuilderApproved({
    approvedBuilders: inputs.approvedBuilders,
    maxBuilderFeeTenthsOfBp: inputs.maxBuilderFeeTenthsOfBp,
    requiredFeeTenthsOfBp: inputs.requiredBuilderFeeTenthsOfBp,
    builder: inputs.builderAddress,
  });

  const missing: ApprovalStep[] = [];
  if (!ourAgentAlive) missing.push("agent");
  if (!builderApproved) missing.push("builderFee");

  if (missing.length > 0) {
    return {
      kind: "NeedsApproval",
      missing,
      agentAddress: ours,
      builderFeeApprovedTenthsOfBp: inputs.maxBuilderFeeTenthsOfBp,
    };
  }

  return {
    kind: "Ready",
    // missing 为空 ⇒ ourAgentAlive ⇒ ours 非空。
    agentAddress: ours as Address,
    builderFeeApprovedTenthsOfBp: inputs.maxBuilderFeeTenthsOfBp,
  };
}
