// 配对签批前的链上读（HL info，只读）与 action 构造（干跑 SDK 截 typed data，不手拼，同 AuthSession 的连签预构建）。
//
// - 入金判据：`userRole` 不是 `missing`——HL 从未见过的地址回 `missing`，对它 approveAgent 会被拒「Must deposit before
//   performing actions」（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint 「userRole」）。
// - builder fee：`maxBuilderFee` ≥ 下单带的 fee（tenths of bp，同 `isBuilderApproved` 口径）。
// - 名额：server 在扫码时按链上 `extraAgents` 判定并定下顶替对象（ADR-0208 §4）；`agents` 这里只给撤销电脑用。
import { builderFeeField, captureUserSignedAction } from "@sigla/account/shell";
import {
  createExchangeClient,
  createInfoClient,
  normalizeAddress,
  type Address,
} from "@sigla/shared-kernel";
import type { ChainAgent, HlUserSignedTypedData, PairingActionStep } from "@sigla/users";

import { platformRuntime } from "../../boot/platformRuntime";

let info: ReturnType<typeof createInfoClient> | null = null;
function infoClient() {
  info ??= createInfoClient(platformRuntime.network);
  return info;
}

export interface PairingChainState {
  readonly funded: boolean;
  readonly builderFeeApproved: boolean;
  readonly agents: readonly ChainAgent[];
}

export async function readPairingChainState(wallet: string): Promise<PairingChainState> {
  const user = normalizeAddress(wallet as Address);
  // 授权口径 = 下单实际带的 builder 字段（ADR-0323 §4 单点）
  const { b: builder, f: requiredFee } = builderFeeField(platformRuntime.network, {
    venue: "perp",
    side: "buy",
  });
  const [role, maxFee, agents] = await Promise.all([
    infoClient().userRole({ user }),
    infoClient().maxBuilderFee({ user, builder }),
    infoClient().extraAgents({ user }),
  ]);
  return {
    funded: role.role !== "missing",
    builderFeeApproved: maxFee > 0 && maxFee >= requiredFee,
    agents: agents.map((agent) => ({
      address: agent.address.toLowerCase(),
      name: agent.name,
      validUntil: agent.validUntil,
    })),
  };
}

/** 干跑 SDK 截一条 approveAgent 的 typed data（不签不发）：配对授权与撤销（同名顶替）共用。 */
export async function captureApproveAgent(
  wallet: string,
  input: { readonly agentAddress: string; readonly agentName: string; readonly nonce: number },
): Promise<HlUserSignedTypedData> {
  const typedData = await captureUserSignedAction(
    normalizeAddress(wallet as Address),
    platformRuntime.network,
    (signer) =>
      createExchangeClient(platformRuntime.network, {
        wallet: signer,
        nonceManager: () => input.nonce,
      }).approveAgent({
        agentAddress: normalizeAddress(input.agentAddress as Address),
        agentName: input.agentName,
      }),
  );
  return typedData as unknown as HlUserSignedTypedData;
}

/** 每步一个新 nonce（毫秒时间戳递增）：连签两条 = 两个相邻 nonce。 */
export async function preparePairingActions(
  wallet: string,
  steps: readonly PairingActionStep[],
): Promise<readonly HlUserSignedTypedData[]> {
  const base = Date.now();
  const prepared: HlUserSignedTypedData[] = [];
  for (const [index, step] of steps.entries()) {
    const nonce = base + index;
    if (step.type === "approveAgent") {
      prepared.push(await captureApproveAgent(wallet, { ...step, nonce }));
      continue;
    }
    const typedData = await captureUserSignedAction(
      normalizeAddress(wallet as Address),
      platformRuntime.network,
      (signer) =>
        createExchangeClient(platformRuntime.network, {
          wallet: signer,
          nonceManager: () => nonce,
        }).approveBuilderFee({
          maxFeeRate: platformRuntime.network.getBuilderMaxFeeRate(),
          builder: builderFeeField(platformRuntime.network, { venue: "perp", side: "buy" }).b,
        }),
    );
    prepared.push(typedData as unknown as HlUserSignedTypedData);
  }
  return prepared;
}
