// API Wallets（SIGLA-1394）：账户在 HL 上的全部 named agent，读与撤销。
//
// - 读：链上 `extraAgents` 全量；有用户会话时再读设备会话，认出本人的 Sigla 电脑（读不到会话不影响列表）。
// - 撤销：同名 approveAgent 指向零地址 + 短效 `valid_until`（HL 当场移除并释放名额，见
//   docs/spikes/hl-agent-zero-address-removal/FINDINGS.md）。金库原生确认面所见即所签 + 一次 user presence，签完本机直接
//   提交 HL，HL 拒绝时抛出 HL 原文。HL 同账户一次只允许一个 removal 在途，故一次撤一把。
import type { ApiWallet } from "@sigla/account";
import { apiWalletRemovalName, apiWalletsOf } from "@sigla/account/shell";
import { createRawExchangeTransport } from "@sigla/shared-kernel";
import type { DeviceSession } from "@sigla/users";
import { AGENT_REMOVAL_ADDRESS, signedExchangeBody } from "@sigla/users/shell";

import { platformRuntime } from "../../boot/platformRuntime";
import type { UserSessionMetadata } from "../users/userSessionAccess";
import { captureApproveAgent, readPairingChainState } from "./pairingChain";
import { listDeviceSessions } from "./phoneSignerDeps";
import { signTypedDataBatch } from "./vaultBatchSigner";

/** 撤销 agent 的有效期：够 HL 接受即可（金库上限 1 h + 10 min）。零地址无人能签，有效期长短不影响安全。 */
const REMOVAL_VALIDITY_MS = 60 * 60 * 1000;

async function computerSessions(metadata: UserSessionMetadata | null): Promise<DeviceSession[]> {
  if (metadata === null) return [];
  // 设备会话只用来给电脑行标名字：读失败照样出列表，电脑行按名字认成「Sigla 电脑」。
  return [...(await listDeviceSessions(metadata).catch(() => []))];
}

export async function readApiWallets(input: {
  readonly wallet: string;
  readonly localAgentAddress: string | null;
  readonly metadata: UserSessionMetadata | null;
}): Promise<ApiWallet[]> {
  const [chain, sessions] = await Promise.all([
    readPairingChainState(input.wallet),
    computerSessions(input.metadata),
  ]);
  return apiWalletsOf({
    chain: chain.agents,
    localAgentAddress: input.localAgentAddress,
    sessions,
    now: Date.now(),
  });
}

export async function removeApiWallet(wallet: string, agentName: string): Promise<void> {
  const nonce = Date.now();
  const typed = await captureApproveAgent(wallet, {
    agentAddress: AGENT_REMOVAL_ADDRESS,
    agentName: apiWalletRemovalName(agentName, nonce, REMOVAL_VALIDITY_MS),
    nonce,
  });
  const [signature] = await signTypedDataBatch(wallet, [typed]);
  if (signature === undefined) throw new Error("removeApiWallet: vault returned no signature");
  const result = await createRawExchangeTransport(platformRuntime.network).request<{
    status?: unknown;
    response?: unknown;
  }>("exchange", signedExchangeBody(typed, signature));
  if (result.status !== "ok")
    throw new Error(
      typeof result.response === "string" ? result.response : "Hyperliquid rejected the request",
    );
}
