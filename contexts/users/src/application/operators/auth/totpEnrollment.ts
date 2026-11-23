/**
 * TOTP 注册（ADR-0369 §6）：登录取到会话后强制走这里。
 *
 * `start` 只发一次 secret（otpauth URL / 手输 secret 同一份），落库即 AES-GCM 密文、`confirmed_at` 为 NULL；
 * `confirm` 用 6 位码验过才置 `confirmed_at`，同时一次性下发 8 个恢复码（只存 hash，展示只此一次）。
 * 任何接口之后都不再返回 secret 或恢复码明文。
 */
import type { Operator } from "../../../domain/operators/operator";
import { OPS_RECOVERY_CODE_COUNT } from "../../../domain/operators/opsAuth";
import {
  decryptOpsSecret,
  encryptOpsSecret,
  generateOpsRecoveryCode,
  generateOpsTotpSecret,
  normalizeOpsRecoveryCode,
  verifyOpsTotpCode,
} from "../../../domain/operators/opsCredentials";
import { nowMsOf, type OpsAuthDependencies } from "./opsAuthDependencies";

export interface OpsTotpEnrollment {
  readonly otpauthUrl: string;
  /** 手输用（SIG-262 的「手动输入的 secret」）；只在本响应出现一次。 */
  readonly secret: string;
}

/** 发起注册：新 secret 覆盖旧行（未确认的重注册不留旧 secret）。 */
export async function startOpsTotpEnrollment(
  deps: OpsAuthDependencies,
  operator: Operator,
  credentialKey: Uint8Array<ArrayBuffer>,
): Promise<OpsTotpEnrollment> {
  const secret = generateOpsTotpSecret();
  await deps.auth.saveCredential({
    operatorId: operator.operatorId,
    secretCiphertext: await encryptOpsSecret(secret, credentialKey),
    confirmedAt: null,
    createdAt: deps.now,
  });
  const label = encodeURIComponent(`Sigla Ops:${operator.email}`);
  const query = new URLSearchParams({
    secret,
    issuer: "Sigla Ops",
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  });
  return { otpauthUrl: `otpauth://totp/${label}?${query.toString()}`, secret };
}

export type ConfirmOpsTotpResult =
  | { readonly kind: "confirmed"; readonly recoveryCodes: readonly string[] }
  | { readonly kind: "unauthorized" }
  /** 没发起注册，或已确认过：重新走 `enroll/start`。 */
  | { readonly kind: "not_started" };

/** 确认注册：先码后码池——验过才置 `confirmed_at`，再覆盖 8 条恢复码并回一次明文。 */
export async function confirmOpsTotpEnrollment(
  deps: OpsAuthDependencies,
  operator: Operator,
  credentialKey: Uint8Array<ArrayBuffer>,
  input: { readonly code: string },
): Promise<ConfirmOpsTotpResult> {
  const credential = await deps.auth.findCredential(operator.operatorId);
  if (credential === null || credential.confirmedAt !== null) return { kind: "not_started" };
  let secret: string;
  try {
    secret = await decryptOpsSecret(credential.secretCiphertext, credentialKey);
  } catch {
    return { kind: "unauthorized" };
  }
  if (!(await verifyOpsTotpCode(secret, input.code.trim(), nowMsOf(deps))))
    return { kind: "unauthorized" };

  const recoveryCodes = Array.from({ length: OPS_RECOVERY_CODE_COUNT }, () =>
    generateOpsRecoveryCode(),
  );
  await deps.auth.replaceRecoveryCodes(
    operator.operatorId,
    await Promise.all(
      recoveryCodes.map((code) => deps.credentials.hash(normalizeOpsRecoveryCode(code))),
    ),
    deps.now,
  );
  const confirmed = await deps.auth.confirmCredential(operator.operatorId, deps.now);
  if (!confirmed) return { kind: "not_started" };
  return { kind: "confirmed", recoveryCodes };
}
