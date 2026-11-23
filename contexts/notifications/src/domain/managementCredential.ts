// 订阅管理凭据：开通时发一次明文、只存 SHA-256；之后换 token / 撤订 / 续期都只认它（ADR-0174 修订）。

export async function hashSecret(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function randomSecret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function matchesSecret(
  secret: string | undefined,
  expected: string,
): Promise<boolean> {
  if (secret === undefined || !/^[a-f0-9]{64}$/.test(secret)) return false;
  const actual = await hashSecret(secret);
  // 比较定长摘要，避免凭据前缀的提前退出。
  let difference = 0;
  for (let index = 0; index < 64; index += 1)
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  return difference === 0;
}
