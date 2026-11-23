/**
 * Spike 04: InfoClient maxBuilderFee 查询验证
 *
 * 验证什么：
 * - PRD §D4 状态机 refreshOnboardingStatus 的实际调用形状
 * - 返回值格式（未授权用户 / 已授权用户）
 * - approvedBuilders 列表查询形状
 *
 * 用法：
 *   HL_TEST_USER=0x... HL_TEST_BUILDER=0x... pnpm spike:builder-fee
 *
 * 任意 testnet 地址即可（纯读，不签名不发交易）；可用 PRD §决策 §6 的测试 builder 地址。
 */
import * as hl from "@nktkas/hyperliquid";

const user = process.env.HL_TEST_USER as `0x${string}` | undefined;
const builder = process.env.HL_TEST_BUILDER as `0x${string}` | undefined;

if (!user || !builder) {
  console.error("缺 HL_TEST_USER 或 HL_TEST_BUILDER，无法跑");
  console.error("示例: HL_TEST_USER=0x... HL_TEST_BUILDER=0x... pnpm spike:builder-fee");
  console.error("\n注: 任意 testnet 地址即可，纯读不签名");
  process.exit(0); // 不算失败，留给商务侧拿到 builder 地址后再跑
}

async function main() {
  const transport = new hl.HttpTransport({ isTestnet: true });
  const info = new hl.InfoClient({ transport });

  console.log(`\n=== 查询 user=${user} 对 builder=${builder} 的 maxBuilderFee ===`);
  // @ts-expect-error SDK 形状，spike 期间忽略
  const maxFeeBps = await info.maxBuilderFee({ user, builder });
  console.log("返回:", maxFeeBps);
  console.log("\n[interpretation]");
  console.log("  数字（如 100）= 用户已授权，单位是 tenths of bp（100 = 10 bps = 0.10%）");
  console.log("  0 或 undefined = 用户未授权或已撤销 → D4 状态机 NeedsBuilderFee");

  console.log(`\n=== 查询 user=${user} 已授权的全部 builders ===`);
  try {
    // @ts-expect-error SDK 形状，spike 期间忽略
    const list = await info.userRole?.({ user });
    console.log("userRole 返回:", list);
  } catch (e) {
    console.log("userRole 查询失败（可能 SDK 形状有差异，Phase 1 D1 实现时验证）:", e);
  }

  console.log("\n=== spike 04 OK ===");
  console.log(
    "[next] Phase 1 D1.InfoRepository 包装这两个 read 作为 D4 refreshOnboardingStatus 的数据源",
  );
}

main().catch((e) => {
  console.error("spike 04 FAILED:", e);
  process.exit(1);
});
