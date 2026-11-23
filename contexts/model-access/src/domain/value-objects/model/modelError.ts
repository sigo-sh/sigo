import type { CredentialStatus, ModelErrorCode } from "@sigla/agent-tooling";

// 模型调用失败码 `ModelErrorCode` 的定义与各码语义在 `@sigla/agent-tooling` 的 `modelVocab`（核心 `runStop` 与本 context 共用）。

/** 该错误应把凭证状态改成什么；null = 不改。 */
export function credentialStatusFor(code: ModelErrorCode): Exclude<CredentialStatus, "ok"> | null {
  return code === "invalid_key" || code === "out_of_credit" ? code : null;
}
