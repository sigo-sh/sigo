/**
 * AgentSource —— 「agent 从哪来」的**唯一 port**（#110）。
 *
 * 收编三件原本各在别处的事：agent **选取**、agent **供给**（原 `AgentProvisioner`）、「要不要新建」
 *（原 `needsAgentCreation` 布尔）。后者不再是一个字段——**`selectAgent` 返回 `null` 就是「得新建」**，
 * 两处口径不会再漂。
 *
 * 适配器各自实现本 port：Web 设备 agent（按设备会话持久化，ADR-0207 §5）、mobile 金库静默档 agent
 *（ADR-0177）、DEV 本地 agent。由**壳层**按当前会话装配注入（`session.setAgentSource`）——没有 agent 源时注 `null`，
 * Enable Trading 停在 `NoAgentSourceError` 这条**明确分类**上，而不是裸 throw 一个字符串。
 */
import type { Address } from "@sigla/shared-kernel";

import type { ExtraAgentInfo } from "../domain/onboarding";
import type { SessionWallet } from "./authPorts";

/** 选取一把既有 agent 所需的全部上下文（由 AuthSession 在每次重算选取时喂入）。 */
export interface AgentSelectionContext {
  /**
   * 已裁决的 master 地址（agent 必须与它不同址——ADR-0045 角色纯度）。只要地址不要签名器：agent 的选取 / 对账只认
   * 「它是谁的 agent」，而关联桌面账户本机根本没有 master 签名器（ADR-0177）。
   */
  readonly masterAddress: Address;
  /** HL 链上 extraAgents——多个候选时消歧用（选链上 alive 的那把）。 */
  readonly extraAgents: ReadonlyArray<ExtraAgentInfo>;
  readonly now: number;
}

export interface AgentInvalidationContext {
  readonly masterAddress: Address;
  readonly agentAddress: Address;
}

export interface AgentSource {
  /**
   * 从现有候选里选一把 agent（**不新建**）；无合格候选 → `null`（= 要走 `provisionAgent`）。
   * 同步纯选取：`AuthSession` 的选取重算是同步的（setInputs / refresh 都要立刻出快照）。
   */
  readonly selectAgent: (context: AgentSelectionContext) => SessionWallet | null;
  /**
   * 启动 refresh 拿到权威 `extraAgents` 后，对账本腿持有的本地 agent。
   * 仅有持久化低权限 key 的适配器需要实现；不一致时先从当前 source 摘除，再清持久记录。
   */
  readonly reconcileAgent?: (context: AgentSelectionContext) => Promise<void>;
  /** HL 已明确拒绝当前 agent 时，立即从本源摘除并清理其持久身份。 */
  readonly invalidateAgent?: (context: AgentInvalidationContext) => Promise<void>;
  /** 新建一把专职 agent 钱包（无合格候选、或 HL「agent 地址已用过」碰撞重试时）。 */
  readonly provisionAgent: () => Promise<{ readonly address: Address }>;
}

/**
 * 当前会话**没有 agent 源**（壳层未注入适配器，如设备 agent key 仍在加载）。
 *
 * 有 `kind` 判别式而不是裸 `Error`：调用点（Enable Trading 的错误面）要能把「还不能开启交易」
 * 与「用户拒签 / HL 拒单」分开，靠 message 文案嗅探区分是 `classifyWalletError`
 * 明令禁止的那类脏活。
 */
export class NoAgentSourceError extends Error {
  readonly kind = "noAgentSource" as const;

  constructor() {
    super("AuthSession: no agent source configured for the current session");
    this.name = "NoAgentSourceError";
  }
}
