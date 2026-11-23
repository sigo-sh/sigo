import type { Address } from "@sigla/shared-kernel";

import {
  BOT_AGENT_NAME,
  DEFAULT_AGENT_NAME,
  DEVICE_AGENT_NAME_PATTERN,
  MOBILE_AGENT_NAME,
} from "../agentAuthorization";

/**
 * API Wallets（SIGLA-1394）：账户在 HL 上全部 named agent 的读模型——`extraAgents` 全量，标注哪些是 Sigla 自己的会话。
 *
 * 用途是「看得见、清得掉」：HL named agent 有名额上限、满额直接拒（SIGLA-1700），别处授权的 agent 会占满名额，
 * 让 Sigla 的开启交易 / 扫码登录失败。Sigla 不在这里生成 / 授权第三方 agent（2026-11-03 裁决）。
 *
 * 归属判据：本机 = 地址等于本机 agent 地址（不看名字：同名的 `sigla-mobile` 可能是另一台手机）；Sigla 电脑 = 地址对上
 * 本人某条设备会话的 agent，或名字是设备 agent 格式但会话已不在；其余按 Sigla 的固定名字认，认不出的是第三方。
 */

export interface ApiWalletChainEntry {
  readonly address: string;
  /** unnamed agent 的名字是空串。 */
  readonly name: string;
  readonly validUntil?: number | null;
}

/**
 * 设备会话里认电脑要用的那几项（结构上对齐 `@sigla/users` 的 `DeviceSession`，壳直接传会话列表）。
 * 手机会话与还没 agent 的会话不参与归属判定。
 */
export interface ApiWalletDeviceSession {
  readonly sessionId: string;
  readonly client: "mobile" | "web" | "desktop";
  readonly deviceLabel: string | null;
  readonly agentAddress: string | null;
}

export interface ApiWalletComputerSession {
  readonly sessionId: string;
  readonly label: string | null;
  readonly client: "web" | "desktop";
}

export type ApiWalletOwner =
  | { readonly kind: "thisDevice" }
  | {
      readonly kind: "siglaComputer";
      readonly session: ApiWalletComputerSession | null;
    }
  | { readonly kind: "siglaPhone" }
  | { readonly kind: "siglaBrowserWallet" }
  | { readonly kind: "siglaBot" }
  | { readonly kind: "external" };

export type ApiWalletOwnerKind = ApiWalletOwner["kind"];

export interface ApiWallet {
  readonly name: string;
  /** 小写。 */
  readonly address: Address;
  readonly validUntil: number | null;
  /** 过了 validUntil 但 HL 还没剪枝：不能交易，仍占名额（SIGLA-1700：剪枝滞后约半小时），撤销可当场腾出。 */
  readonly expired: boolean;
  readonly owner: ApiWalletOwner;
}

const OWNER_ORDER: Record<ApiWalletOwnerKind, number> = {
  thisDevice: 0,
  siglaComputer: 1,
  siglaPhone: 2,
  siglaBrowserWallet: 3,
  siglaBot: 4,
  external: 5,
};

function ownerOf(
  entry: ApiWalletChainEntry,
  address: string,
  local: string | null,
  computers: ReadonlyMap<string, ApiWalletComputerSession>,
): ApiWalletOwner {
  if (address === local) return { kind: "thisDevice" };
  const computer = computers.get(address);
  if (computer !== undefined) return { kind: "siglaComputer", session: computer };
  // `sigla-mobile` 本身也符合设备 agent 名字格式（6 位小写字母），先认它。
  if (entry.name === MOBILE_AGENT_NAME) return { kind: "siglaPhone" };
  if (DEVICE_AGENT_NAME_PATTERN.test(entry.name)) return { kind: "siglaComputer", session: null };
  if (entry.name === DEFAULT_AGENT_NAME) return { kind: "siglaBrowserWallet" };
  if (entry.name === BOT_AGENT_NAME) return { kind: "siglaBot" };
  return { kind: "external" };
}

const rank = (wallet: ApiWallet): number =>
  (wallet.expired ? 10 : 0) + OWNER_ORDER[wallet.owner.kind];

/** 未过期的在前（本机 → Sigla 各端 → 第三方），过期的垫底；同组保持链上顺序。 */
export function apiWalletsOf(input: {
  readonly chain: readonly ApiWalletChainEntry[];
  readonly localAgentAddress: string | null;
  readonly sessions: readonly ApiWalletDeviceSession[];
  readonly now: number;
}): ApiWallet[] {
  const local = input.localAgentAddress?.toLowerCase() ?? null;
  const computers = new Map<string, ApiWalletComputerSession>();
  for (const session of input.sessions)
    if (session.client !== "mobile" && session.agentAddress !== null)
      computers.set(session.agentAddress.toLowerCase(), {
        sessionId: session.sessionId,
        label: session.deviceLabel,
        client: session.client,
      });
  const wallets = input.chain.map((entry): ApiWallet => {
    // extraAgents 回包恒为 0x 地址；小写化便于与本机 / 会话地址比对。
    const address = entry.address.toLowerCase() as Address;
    const validUntil = entry.validUntil ?? null;
    return {
      name: entry.name,
      address,
      validUntil,
      expired: validUntil !== null && validUntil <= input.now,
      owner: ownerOf(entry, address, local, computers),
    };
  });
  // Array#sort 是稳定排序：同组保持链上顺序。
  return wallets.sort((a, b) => rank(a) - rank(b));
}

/**
 * 一行能做什么：
 * - `revoke`：同名 approveAgent 撤销（master 签）；
 * - `logOutComputer`：有会话的 Sigla 电脑走设备登出（撤 agent + 结束会话，ADR-0207 §6）；
 * - `botSettings`：Bot 的 agent 只能走 Bot 委托的撤销（金库只认带 attestation 的 `sigla-bot` 授权，SIGLA-1828）；
 * - `none`：unnamed（同名重批指不中它）。
 *
 * 已过期未剪枝的照样可撤：它不能交易但仍占名额（剪枝滞后约半小时），零地址撤销当场释放名额，正是满额时要清的那把。
 */
export type ApiWalletRevocation = "revoke" | "logOutComputer" | "botSettings" | "none";

export function apiWalletRevocation(wallet: ApiWallet): ApiWalletRevocation {
  if (wallet.name === "") return "none";
  if (wallet.owner.kind === "siglaBot") return "botSettings";
  if (wallet.owner.kind === "siglaComputer" && wallet.owner.session !== null)
    return "logOutComputer";
  return "revoke";
}

/** 撤销用的 agentName：同名 + 短效 `valid_until`（金库要求带后缀，SIGLA-1702 / SIGLA-1394）。 */
export function apiWalletRemovalName(name: string, now: number, validityMs: number): string {
  return `${name} valid_until ${now + validityMs}`;
}
