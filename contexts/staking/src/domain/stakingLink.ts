/**
 * Staking Link —— 把 staking 账户与 trading 账户永久链接,让 staking 方质押的 HYPE 计入
 * trading 方的手续费折扣。见 contexts/staking/CONTEXT.md「Staking Link」、ADR-0164。
 *
 * 协议事实(SIGLA-1011 spike,`.scratch/portfolio-link-staking/FINDINGS.md`):
 *  - action `linkStakingUser { user, isFinalize }`,user-signed EIP-712,master 钱包直签;
 *  - `user` 恒填**对端**地址;trading 方发起 `isFinalize: false`,staking 方确认 `isFinalize: true`;
 *  - 链接永久、不可解除([fees § Staking linking](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees))。
 */
import { isValidAddress, type Address } from "@sigla/shared-kernel";

/** 签名方在本次链接里的角色(官方弹窗左框标签,可对调)。 */
export type StakingLinkRole = "trading" | "staking";

/**
 * 当前钱包视角的链接状态(`userFees.stakingLink` 的判别联合投影):
 *  - `unlinked`:wire `null`;
 *  - `requested`:trading 方已发起、待 staking 方确认(wire `type: "requested"`);
 *  - `linked`:已链接,两侧地址都已知(wire `tradingUser` / `stakingUser` 两种视角归一)。
 */
export type StakingLinkState =
  | { readonly kind: "unlinked" }
  | { readonly kind: "requested" }
  | {
      readonly kind: "linked";
      /** 当前钱包在这条链接里是哪一方。 */
      readonly role: StakingLinkRole;
      readonly tradingUser: Address;
      readonly stakingUser: Address;
    };

/** 对端地址输入的挡回原因。 */
export type StakingLinkPeerIssue = "required" | "invalidAddress" | "selfAddress";

/** 一次链接签名的意图:我以 `role` 身份,链向对端 `peer`。 */
export interface StakingLinkIntent {
  readonly role: StakingLinkRole;
  readonly peer: Address;
}

/** 签名成功后完成的是哪一步:trading 方 = 发起(`requested`),staking 方 = 确认(`linked`)。 */
export type StakingLinkStep = "requested" | "linked";

export function oppositeStakingLinkRole(role: StakingLinkRole): StakingLinkRole {
  return role === "trading" ? "staking" : "trading";
}

/**
 * 对端地址守卫。Sigla 额外挡自身地址——链向自己是无效 action,且这是不可逆能力,不该把错误留给
 * 签名后才发现。
 *
 * 偏离官方:官方用 viem `isAddress`(混合大小写时校验 EIP-55 checksum),这里只校验 20 bytes hex
 * (同 Core Token Send 目的地守卫)。两步握手下手误的地址无人能完成另一步,链接不会生效
 * (ADR-0164)。
 */
export function validateStakingLinkPeer(
  input: string,
  self: Address | undefined,
): StakingLinkPeerIssue | undefined {
  const trimmed = input.trim();
  if (trimmed === "") return "required";
  if (!isValidAddress(trimmed)) return "invalidAddress";
  if (self !== undefined && trimmed.toLowerCase() === self.toLowerCase()) return "selfAddress";
  return undefined;
}

/** 意图 → `linkStakingUser` 的 action 字段(地址小写提交,同 spike 实签载荷)。 */
export function stakingLinkAction(intent: StakingLinkIntent): {
  readonly user: Address;
  readonly isFinalize: boolean;
} {
  return {
    user: intent.peer.toLowerCase() as Address,
    isFinalize: intent.role === "staking",
  };
}

export function stakingLinkStep(role: StakingLinkRole): StakingLinkStep {
  return role === "trading" ? "requested" : "linked";
}

/**
 * 签名被 HL 受理（`status: "ok"`）后，签名方视角的权威新状态。testnet 实测（SIGLA-1017）：
 * trading 方发起后读到 `requested`；staking 方确认后读到 `{type:"stakingUser", tradingUser}`。
 * 用于写后直接落缓存——同页其它组件对同一 `userFees` 的请求会让传输层 1s 去重吞掉立即回读。
 */
export function stakingLinkStateAfter(intent: StakingLinkIntent, self: Address): StakingLinkState {
  if (intent.role === "trading") return { kind: "requested" };
  return {
    kind: "linked",
    role: "staking",
    tradingUser: intent.peer.toLowerCase() as Address,
    stakingUser: self.toLowerCase() as Address,
  };
}
