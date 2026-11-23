import type { PairingReplace } from "../../domain/pairing/pairingScan.types";
import type { HlUserSignedTypedData } from "../../domain/sign-requests/phoneSignPayload";
import {
  signedExchangeBody,
  type SignedExchangeBody,
} from "../../domain/sign-requests/signedExchangeBody";
import type { UserLoginChallenge } from "../../domain/user.types";

/**
 * 手机侧扫码配对的最后一步（ADR-0207 §4 §5，ADR-0208 §3 §4）：金库原生确认窗一次 user presence 签完整批，
 * 交 server 记会话归属，已签 action 由 server 原样中继给 Web 提交 HL。
 *
 * - 已入金：`siweLogin` + 电脑设备 agent 授权（`<名> valid_until <now + 30 天>`）+ 缺时 builder fee；
 * - 未入金：只签 `siweLogin`（HL 拒零资产地址的 approveAgent），入金后 Web 走「开启交易」待签请求；
 * - 满额顶掉旧电脑：顶替对象由 server 在扫码时定下；新 agent 沿用它的名字同名重批（HL 同名顶替，SIGLA-1700），
 *   server 回的生效名必须一致。
 *
 * 金库批签组合由 Rust 策略表把关（SIGLA-1702），这里只决定要签哪几步。HL typed data 由壳干跑 SDK 截取，
 * 不在这里手拼。React-free。
 */

/** 电脑设备 agent 有效期 = 设备会话 30 天（ADR-0207 §5；金库按 ± 10 min 校验）。 */
export const DEVICE_AGENT_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000;

export type PairingActionStep =
  | { readonly type: "approveAgent"; readonly agentAddress: string; readonly agentName: string }
  | { readonly type: "approveBuilderFee" };

export type PreparedPairingAction = HlUserSignedTypedData;

/** 签批前从链上读的就绪态（壳查 HL info）。 */
export interface PairingReadiness {
  /** HL 账户已存在（`userRole` 不是 `missing`）；否则 approveAgent 会被拒。 */
  readonly funded: boolean;
  /** builder 已批且额度够下单带的 fee。 */
  readonly builderFeeApproved: boolean;
}

export interface PhonePairingDeps {
  readonly now: () => number;
  readonly createChallenge: (walletAddress: string) => Promise<UserLoginChallenge>;
  /** 干跑 SDK 取每步的 typed data（每步一个新 nonce）。 */
  readonly prepareActions: (
    walletAddress: string,
    steps: readonly PairingActionStep[],
  ) => Promise<readonly PreparedPairingAction[]>;
  /** 金库一次确认面 + user presence：`siweLogin` 在首步，其后同序 typed data。 */
  readonly signBatch: (
    walletAddress: string,
    login: { readonly message: string; readonly challengeId: string },
    actions: readonly PreparedPairingAction[],
  ) => Promise<{ readonly login: string; readonly actions: readonly string[] }>;
  readonly approve: (input: {
    readonly pairingId: string;
    readonly scanTicket: string;
    readonly challengeId: string;
    readonly signature: string;
    readonly actions: readonly SignedExchangeBody[];
  }) => Promise<{ readonly agentName: string }>;
}

export interface PhonePairingResult {
  readonly agentName: string;
  readonly tradingEnabled: boolean;
}

export function pairingActionSteps(input: {
  readonly agent: { readonly address: string; readonly name: string };
  readonly readiness: PairingReadiness;
  readonly now: number;
}): PairingActionStep[] {
  if (!input.readiness.funded) return [];
  return [
    {
      type: "approveAgent",
      agentAddress: input.agent.address,
      agentName: `${input.agent.name} valid_until ${input.now + DEVICE_AGENT_VALIDITY_MS}`,
    },
    ...(input.readiness.builderFeeApproved ? [] : [{ type: "approveBuilderFee" } as const]),
  ];
}

export async function approvePhonePairing(
  deps: PhonePairingDeps,
  input: {
    readonly pairingId: string;
    readonly scanTicket: string;
    readonly wallet: string;
    /** Web 发起配对时生成的设备 agent。 */
    readonly agent: { readonly address: string; readonly name: string };
    /** 扫码响应里 server 定下的顶替对象（满额时才有）。 */
    readonly replace: PairingReplace | null;
    readonly readiness: PairingReadiness;
  },
): Promise<PhonePairingResult> {
  const agentName = input.replace?.agentName ?? input.agent.name;
  const steps = pairingActionSteps({
    agent: { address: input.agent.address, name: agentName },
    readiness: input.readiness,
    now: deps.now(),
  });
  const challenge = await deps.createChallenge(input.wallet);
  const prepared = steps.length === 0 ? [] : await deps.prepareActions(input.wallet, steps);
  if (prepared.length !== steps.length) throw new Error("phonePairing: prepared batch mismatch");
  const signed = await deps.signBatch(
    input.wallet,
    { message: challenge.message, challengeId: challenge.challengeId },
    prepared,
  );
  if (signed.actions.length !== prepared.length)
    throw new Error("phonePairing: signed batch mismatch");
  const actions = prepared.map((typedData, i) =>
    signedExchangeBody(typedData, signed.actions[i] as string),
  );
  const approved = await deps.approve({
    pairingId: input.pairingId,
    scanTicket: input.scanTicket,
    challengeId: challenge.challengeId,
    signature: signed.login,
    actions,
  });
  if (approved.agentName !== agentName)
    throw new Error("phonePairing: server agent name differs from the signed one");
  return { agentName, tradingEnabled: steps.length > 0 };
}
