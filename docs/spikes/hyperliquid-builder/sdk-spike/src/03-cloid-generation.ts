/**
 * Spike 03: Cloid 生成策略验证
 *
 * 验证什么：
 * - 生成的 cloid 是 128-bit hex（0x + 32 hex chars，case-insensitive）
 * - 1000 次生成全部唯一
 * - 速度足够（不能成下单瓶颈）
 *
 * Cloid 用途（PRD §D1 + §D6）：
 * - 客户端幂等键，网络重试不重复下单
 * - WS 重连后用 cloid 与 HL `historicalOrders` / `openOrders` 对账
 */
import { randomBytes, randomUUID } from "node:crypto";

// 方案 A：randomUUID 转 16-byte hex（去掉 4 个 dash → 32 hex chars，128 bit）
function genCloidFromUUID(): `0x${string}` {
  return `0x${randomUUID().replace(/-/g, "")}`;
}

// 方案 B：randomBytes(16) 直接 → 16-byte hex
function genCloidFromRandomBytes(): `0x${string}` {
  return `0x${randomBytes(16).toString("hex")}`;
}

const CLOID_REGEX = /^0x[a-f0-9]{32}$/i;

function validate(label: string, cloids: string[]) {
  const set = new Set(cloids);
  const allMatch = cloids.every((c) => CLOID_REGEX.test(c));
  console.log(`\n[${label}]`);
  console.log(`  生成 ${cloids.length} 个`);
  console.log(
    `  唯一性: ${set.size === cloids.length ? "✅ 全部唯一" : `❌ 有 ${cloids.length - set.size} 个重复`}`,
  );
  console.log(`  格式: ${allMatch ? "✅ 全部 0x + 32 hex" : "❌ 格式不符"}`);
  console.log(`  样例 3 个: ${cloids.slice(0, 3).join(", ")}`);
}

console.log("=== Cloid 生成方案 spike ===");

const N = 1000;

console.time("randomUUID");
const fromUUID = Array.from({ length: N }, () => genCloidFromUUID());
console.timeEnd("randomUUID");
validate("randomUUID()", fromUUID);

console.time("randomBytes(16)");
const fromRB = Array.from({ length: N }, () => genCloidFromRandomBytes());
console.timeEnd("randomBytes(16)");
validate("randomBytes(16)", fromRB);

console.log("\n=== 浏览器侧（apps/web 实际跑的）===");
console.log("使用 crypto.randomUUID()（浏览器原生）或 crypto.getRandomValues(new Uint8Array(16))");
console.log("→ Phase 1 D1 实现选 randomUUID，可读性 + 已被广泛 audit + 跨平台兼容");

console.log("\n=== spike 03 OK ===");
