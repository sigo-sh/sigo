import { describe, expect, it } from "vitest";

import { ApiConfig } from "../api/ApiConfig";
import { createTransactionExpiry, TRANSACTION_EXPIRES_IN_MS } from "../hl-acl/transactionExpiry";
import { NetworkConfig } from "../network/NetworkConfig";
import { createTestPlatformRuntime, TEST_PLATFORM_NOW_MS } from "./createTestPlatformRuntime";

describe("createTestPlatformRuntime", () => {
  it("默认锁 testnet，切网无效", () => {
    const { network } = createTestPlatformRuntime();

    network.switchNetwork("mainnet");

    expect(network.getCurrentNetwork()).toBe("testnet");
  });

  it("默认过期时刻按固定时钟算", () => {
    const { transactionExpiry } = createTestPlatformRuntime();

    expect(transactionExpiry.expiresAfter()).toBe(TEST_PLATFORM_NOW_MS + TRANSACTION_EXPIRES_IN_MS);
  });

  it("overrides 逐项替换，其余保留默认", () => {
    const network = new NetworkConfig(null);
    const transactionExpiry = createTransactionExpiry(() => 0);

    expect(createTestPlatformRuntime({ network }).network).toBe(network);
    expect(createTestPlatformRuntime({ transactionExpiry }).transactionExpiry).toBe(
      transactionExpiry,
    );
  });

  it("默认 API origin 未注入（同源），要绝对 URL 的测试传 api 覆盖", () => {
    expect(createTestPlatformRuntime().api.getBaseUrl()).toBeUndefined();

    const api = new ApiConfig("https://api.test");
    expect(createTestPlatformRuntime({ api }).api).toBe(api);
  });
});
