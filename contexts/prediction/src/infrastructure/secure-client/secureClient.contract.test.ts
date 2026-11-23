/**
 * secure-client —— **对真 beta SDK 的契约测试**（不 mock，故意）。
 *
 * 🔴 存在理由 = 一类 typecheck 抓不到的 bug：**幽灵导出**。`@polymarket/client` 的 `index.d.ts` 里
 * `export * from '@polymarket/bindings/clob'` 让 TS 认定 `AssetType` 已导出，但打包后的 js 把它摇掉了
 * ⇒ `AssetType.COLLATERAL` 运行时炸 `Cannot read properties of undefined`，而 typecheck 全绿、
 * 所有 mock 测试也全绿（mock 会自己造一个 AssetType 出来）。**只有 import 真包才抓得到。**
 *
 * 故本文件的规矩：**凡是 secure-client 路径在运行时 destructure 的 SDK 值，都要在这里断言它真的存在。**
 * 零网络、零签名——只 import 模块看导出。
 */
import { describe, expect, it } from "vitest";

describe("secure-client —— beta SDK 运行时契约", () => {
  it("secure-client 路径 destructure 的值在真包里都存在（幽灵导出闸）", async () => {
    const [client, actions, viem] = await Promise.all([
      import("@polymarket/client"),
      import("@polymarket/client/actions"),
      import("@polymarket/client/viem"),
    ]);

    // createPolymarketWalletSession / buildSecureClient 实际 destructure 的每一个值。
    expect(typeof client.createSecureClient).toBe("function");
    expect(typeof client.remoteBuilderSigning).toBe("function");
    expect(client.production).toBeDefined();
    expect(typeof viem.signerFrom).toBe("function");
    expect(typeof actions.updateBalanceAllowance).toBe("function");
  });

  /**
   * 🔴 提现的整条路径押在 `client.transferErc20` 这**一个方法**上，而它只在真钱签名那一刻才被调到
   * ——mock 测试全绿、typecheck 全绿，然后生产 TypeError。`AssetType` 就是这么炸的。
   *
   * client 实例是 `createSecureClient()` 的产物（要签名，测不了），故退一步断言**同名的低层动作函数**
   * 真的存在于包的导出上——SDK 的 client 方法正是由它组装的（`client.transferErc20` 就是它的柯里化），
   * js 摇掉它则两者一起没。
   *
   * ⚠️ 它在 **`@polymarket/client/actions` 子路径**上，**不在**包根（根上只有 `TransferErc20Error`）
   * ——写错子路径的话这条断言会红得莫名其妙，故在此写明。
   */
  it("提现路径的 transferErc20 在真包里存在（幽灵导出闸）", async () => {
    const actions = (await import("@polymarket/client/actions")) as Record<string, unknown>;
    expect(typeof actions["transferErc20"]).toBe("function");
  });

  it("AssetType 确实是幽灵导出——这就是我们用字面量的原因（它一旦被修好，本用例会红，提醒去掉字面量）", async () => {
    const client = (await import("@polymarket/client")) as Record<string, unknown>;
    expect(client["AssetType"]).toBeUndefined();
  });
});

// 字面量 "COLLATERAL" 本身由 TS 兜底：参数类型是 `"COLLATERAL" | "CONDITIONAL"` 字面量联合，
// SDK 改枚举值 ⇒ typecheck 红。**不在此 import `@polymarket/bindings` 去断言**——那是未声明的
// 传递依赖（`import-x/no-extraneous-dependencies` 会拦），直接依赖要过 ADR-0067 决策 3 的 license 闸。
