/**
 * 意图哈希的输入：作用域 + kind + 动作 + 意图快照，键按字典序递归排序后序列化（同一意图恒得同一串，与键序无关）。
 * 只放规范化后的意图——任何参数变化都会变。`scope` 是去重的作用域：bot 侧填 botId，execution 填来源的稳定身份（ADR-0321 §2）。
 *
 * 🔒 序列化里作用域的键名仍是 `botId`：键名进哈希输入，改名会让已落库的待确认卡与新请求对不上（同意图去重失效）。
 */
export function canonicalIntent(input: {
  readonly scope: string | null;
  readonly kind: string;
  readonly action: string;
  readonly intent: unknown;
}): string {
  // 只挑这四项：调用方常把整个请求（含 tool 调用 id 等非意图字段）传进来。
  const { scope, kind, action, intent } = input;
  return JSON.stringify(sortKeys({ botId: scope, kind, action, intent }));
}

/** {@link canonicalIntent} 的 SHA-256（hex）：参数变即新意图、旧审批不适用。 */
export async function intentHashOf(input: Parameters<typeof canonicalIntent>[0]): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalIntent(input)),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
}
