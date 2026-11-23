// 配对手机签名器的金库出口（ADR-0207 §4）：确认档唯一签名入口 `confirmAndSign`——Rust 策略表逐步把关（登录批组合、
// 设备 agent 名与 30 天有效期、撤销只成批单签，SIGLA-1702），原生整屏确认面所见即所签 + 一次 user presence。
// 取消归一成 `ERR_VAULT_USER_CANCELED`（`toKeyVaultError`），调用方据此安静退回。
import { createVaultMasterWallet } from "@sigla/account/shell";
import { normalizeAddress, type Address } from "@sigla/shared-kernel";
import type { HlUserSignedTypedData, PhoneSignRequest } from "@sigla/users";
import type { BatchRequester, TypedDataPayload } from "@sigla/wallet";

import {
  SiglaKeyVault,
  toKeyVaultError,
  type VaultBatchStep,
  type VaultPairingContext,
} from "../../../modules/sigla-key-vault/src";
import { platformRuntime } from "../../boot/platformRuntime";
import { keyVault, vaultTransactionGateway } from "../key-vault/keyVault";

const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;

/** typed data 过桥：uint 可能是 bigint，转十进制串（Rust 按数值串解析，同 `nativeKeyVault`）。 */
function typedDataStep(typedData: HlUserSignedTypedData): VaultBatchStep {
  return {
    kind: "typedData",
    typedDataJson: JSON.stringify(typedData, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    ),
  };
}

async function confirm(wallet: string, steps: VaultBatchStep[], pairing?: VaultPairingContext) {
  const signed = await SiglaKeyVault.confirmAndSign(wallet, steps, pairing).catch(
    (error: unknown) => Promise.reject(toKeyVaultError(error)),
  );
  // 原生同序返回整批；条数不符 = 桥契约破了，整批作废。
  if (signed.length !== steps.length) throw new Error("KeyVault: batch returned a mismatched size");
  return signed.map((item) => {
    if (
      (item.kind !== "typedData" && item.kind !== "personalMessage") ||
      !SIGNATURE.test(item.signature)
    )
      throw new Error("KeyVault: batch returned a non-signature step");
    return item.signature;
  });
}

/**
 * 扫码配对一批：`siweLogin` 在首步，其后同序 typed data（approveAgent / approveBuilderFee）。`pairing` 是原生窗配对样式
 * 的非签名上下文（电脑 / 位置 / 网络 / 顶替对象，ADR-0208 §3），原生标注来源、不为其背书。
 */
export async function signPairingBatch(
  wallet: string,
  login: { readonly message: string; readonly challengeId: string },
  actions: readonly HlUserSignedTypedData[],
  pairing: VaultPairingContext,
): Promise<{ readonly login: string; readonly actions: readonly string[] }> {
  const [loginSignature, ...rest] = await confirm(
    wallet,
    [
      { kind: "siweLogin", message: login.message, requestId: login.challengeId },
      ...actions.map(typedDataStep),
    ],
    pairing,
  );
  if (loginSignature === undefined) throw new Error("KeyVault: login batch returned nothing");
  return { login: loginSignature, actions: rest };
}

/**
 * 电脑待签请求的原生发起方卡上下文（ADR-0250 §5）：server 报的设备名、城市、是否同网原样透传；
 * 缺项原生降级为「未知」，不阻断签名。
 */
export function requesterOf(initiator: PhoneSignRequest["initiator"]): BatchRequester {
  return {
    computer: initiator.deviceLabel,
    city: initiator.city,
    sameNetwork: initiator.sameNetwork,
  };
}

/**
 * 手机待签请求 / 撤销设备：整批 HL user-signed typed data。走与开启交易同一个金库 master 句柄
 * （`createVaultMasterWallet` 的原生确认），取消 / 策略拒签按同一口径映射（`classifyWalletError` /
 * `isSigningPolicyRejected` 认得）。
 */
export function signTypedDataBatch(
  wallet: string,
  actions: readonly HlUserSignedTypedData[],
  /** 电脑发来的待签请求才有；手机自己发起的撤销 / 登出不带。 */
  initiator?: PhoneSignRequest["initiator"],
): Promise<readonly string[]> {
  const master = createVaultMasterWallet(keyVault, normalizeAddress(wallet as Address), {
    label: "Sigla wallet",
    chainId: platformRuntime.network.getChainId(),
    transactions: vaultTransactionGateway,
    ...(initiator === undefined ? {} : { requester: requesterOf(initiator) }),
  });
  if (master.nativeConfirmation === undefined)
    throw new Error("KeyVault: master wallet has no native confirmation");
  return master.nativeConfirmation.signTypedDataBatch(actions as unknown as TypedDataPayload[]);
}
