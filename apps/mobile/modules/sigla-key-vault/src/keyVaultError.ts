// 原生抛出物 → `KeyVaultError` 的解析器（壳内适配器侧）。码表与错误类是 `KeyVault` port 的失败契约，归 `@sigla/wallet`；
// 原生把可选 detail 以 `[detail] ` 前缀写进 message（策略拒签原因、助记词问题位置、OSStatus 等），这里解析回结构化字段。
import { KEY_VAULT_ERROR_CODES, KeyVaultError } from "@sigla/wallet/shell";

const KNOWN_CODES: ReadonlySet<string> = new Set(KEY_VAULT_ERROR_CODES);
const DETAIL_PREFIX = /^\[([^\]]+)\] (.*)$/;
const CAUSE_PREFIX = /^→ Caused by: /;
const EXPO_WRAPPER =
  /^(Calling the '.+' function has failed|Call to function '.+' has been rejected\.)$/;

function isKnownCode(code: unknown): code is (typeof KEY_VAULT_ERROR_CODES)[number] {
  return typeof code === "string" && KNOWN_CODES.has(code);
}

/** 原生抛出物 → `KeyVaultError`。只取 message 首行（expo 会追加 `→ Caused by:` 链）。 */
export function toKeyVaultError(error: unknown): KeyVaultError {
  if (error instanceof KeyVaultError) return error;
  if (!(error instanceof Error)) return new KeyVaultError("ERR_VAULT_UNKNOWN", String(error));

  const code: unknown = (error as { code?: unknown }).code;
  if (!isKnownCode(code)) return new KeyVaultError("ERR_VAULT_UNKNOWN", error.message);

  // Android：expo 把原生异常包一层 `Call to function 'x' has been rejected.`，金库自己的那句在其后的 `→ Caused by:` 行；
  // 再往后是更深的 cause 链，不要。iOS 壳直接 reject 且覆写了 debugDescription，收到的就是那一句（见 SiglaKeyVaultModule.swift）。
  const lines = error.message.split("\n").map((line) => line.replace(CAUSE_PREFIX, ""));
  const vaultLine = (EXPO_WRAPPER.test(lines[0] ?? "") ? lines[1] : lines[0]) ?? "";
  const match = DETAIL_PREFIX.exec(vaultLine);
  return match
    ? new KeyVaultError(code, match[2] ?? "", match[1])
    : new KeyVaultError(code, vaultLine);
}
