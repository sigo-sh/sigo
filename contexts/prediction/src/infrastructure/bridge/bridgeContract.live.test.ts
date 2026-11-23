/**
 * **Live 契约闸**：bridge 的 `/supported-assets` `/status` 是否仍长成 `mapSupportedAsset` /
 * `mapDepositLeg` 认得的样子。
 *
 * 为什么这道闸格外要紧：**这条链上跑的是用户往里打的真钱**。充值页承诺三件事——「往这个地址打」
 * 「这条链最少打多少」「打了会变成 pUSD 到哪个账户」。字段静默改名的后果不是页面难看，是
 * **最低额显错 / 资产列表变空**，而用户照着打了钱。
 *
 * `mapDepositLeg` 还有一条刻意的严格性：**未知 status 直接丢弃、不兜底成某个已知态**（把不认识的
 * 状态兜成 COMPLETED 会误报成功）。所以官方新增一个状态词时，表现是**进度条静默少一条腿**——
 * 这道闸就是为这种无声失效准备的。
 *
 * **默认跳过**——CI 不该依赖外网。
 * 跑法：`LIVE_BRIDGE=1 pnpm --filter @sigla/prediction test bridgeContract`
 */
import { describe, expect, it } from "vitest";

const BRIDGE = "https://bridge.polymarket.com";

describe.skipIf(!process.env["LIVE_BRIDGE"])("bridge 契约（Live）", () => {
  it("/supported-assets 仍带 `mapSupportedAsset` 消费的字段", async () => {
    const res = await fetch(`${BRIDGE}/supported-assets`);
    expect(res.ok).toBe(true);
    const dto = (await res.json()) as Record<string, unknown>;

    const assets = dto["supportedAssets"];
    expect(Array.isArray(assets)).toBe(true);
    expect((assets as readonly unknown[]).length).toBeGreaterThan(0);

    const first = (assets as readonly Record<string, unknown>[])[0]!;
    expect(first).toHaveProperty("chainId");
    expect(first).toHaveProperty("chainName");
    expect(first).toHaveProperty("minCheckoutUsd"); // 最低额——显错就是让用户打丢钱
    expect(first).toHaveProperty("token");

    const token = first["token"] as Record<string, unknown>;
    expect(token).toHaveProperty("symbol");
    expect(token).toHaveProperty("address");
    expect(token).toHaveProperty("decimals");
  });

  /**
   * 🔴 `chainId` 是**字符串**（实测 `"1"` / `"137"`，不是数字）——链选择器按它分组，
   * 类型漂了会让分组整个错位。这是照实测钉死的，不是照直觉。
   */
  it("`chainId` 仍是字符串形态", async () => {
    const res = await fetch(`${BRIDGE}/supported-assets`);
    const dto = (await res.json()) as { supportedAssets: readonly Record<string, unknown>[] };
    expect(typeof dto.supportedAssets[0]!["chainId"]).toBe("string");
  });

  /**
   * `/status` 只验信封形态（`transactions` 数组）。腿的字段形状钉不住——那需要一笔真实在途的
   * 转账，属于人工真钱冒烟的档位。
   *
   * ⚠️ 地址必须是**真实存在的 bridge 地址**：随便造一个会得 500 `{"error":"cannot get
   * transaction status"}`（实测）。这里用确定性层身份（公开的 Hardhat #1）早已申请下来的那个
   * ——bridge 的 `/deposit` 幂等，故它是稳定常量；**查它是只读的，不会新建任何东西**。
   */
  it("/status 仍回 `transactions` 数组信封", async () => {
    const res = await fetch(`${BRIDGE}/status/0xEd0F7d4368b2B0661118FEd6bB98881848CC2F2e`);
    expect(res.ok).toBe(true);
    const dto = (await res.json()) as Record<string, unknown>;
    expect(Array.isArray(dto["transactions"])).toBe(true);
  });

  /**
   * 🔴 **刻意不测 `POST /deposit`**：它有副作用（申请充值地址）。契约测试不该在别人的系统里
   * 留下痕迹——即便真实端幂等。它的形状由 e2e mock 冻结，真实性由人工真钱冒烟兜。
   */
  it.skip("POST /deposit —— 有副作用，不进自动化闸", () => {});
});
