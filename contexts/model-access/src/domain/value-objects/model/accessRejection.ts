import type { CredentialStatus } from "@sigla/agent-tooling";

/**
 * 模型接入层的拒绝原因（提交前 / 模型调用前）：BYOK 凭证不可用，或托管的额度 / 熔断。核心聊天协议的 `ChatRejectReason` 是它的超集
 *（另有存储满 / 服务不可用，非模型接入的事）。
 */
export type ModelRejectReason =
  "no_credential" | "invalid_key" | "out_of_credit" | "allowance_exhausted" | "hosted_unavailable";

/** 凭证闸：没有可用凭证 ⇒ 不提交、不产生 Run（聊天与服务端派活同一判据）。null = 放行。 */
export function credentialRejectReason(
  credential: { readonly status: CredentialStatus } | null,
): Extract<ModelRejectReason, "no_credential" | "invalid_key" | "out_of_credit"> | null {
  if (credential === null) return "no_credential";
  return credential.status === "ok" ? null : credential.status;
}
