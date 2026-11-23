/**
 * 金丝雀值（ADR-0317 §3 机检第一层）：任何一份脱敏后的事件 / envelope 序列化后都不许含其中任一子串。
 * 包内单测与各壳 / Worker 的接线测试共用同一份（经 `/testing` 门导出），新增敏感类型只在这里加一行。
 */
export const CANARIES = {
  masterAddress: "0x9f3a6c1d2b4e5f60718293a4b5c6d7e8f9012345",
  agentPrivateKey: "0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318",
  signature:
    "0x1b6e1f6d4c3b2a19081726354453627180918a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d1c",
  orderPayload: '{"coin":"CANARY-COIN","sz":"31.4159","limitPx":"271828.18"}',
  chatBody: "canary-chat-body please buy everything",
  email: "canary.user@example-mail.com",
  // 值短于 24 字符：避开 scripts/tracked-secrets-guard.mjs 的字面 Bearer token 闸（它只认 ≥24 字符）。
  bearer: "Bearer canary-bearer-tok",
  queryUrl: "https://api.testnet.sigla.pro/api/user/v1/me?token=canary-query-secret",
} as const;

/** 判定串里出现的金丝雀子串（URL 只认 query 部分：路径本身不是敏感值）。 */
export function leakedCanaries(serialized: string): string[] {
  const needles: Record<string, string> = {
    ...CANARIES,
    queryUrl: "canary-query-secret",
    bearer: "canary-bearer-tok",
    orderPayload: "CANARY-COIN",
    chatBody: "canary-chat-body",
  };
  return Object.entries(needles)
    .filter(([, needle]) => serialized.includes(needle))
    .map(([name]) => name);
}
