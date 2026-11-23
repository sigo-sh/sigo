import { describe, expect, it } from "vitest";

import { resolveReadNetwork } from "./readNetwork";

describe("resolveReadNetwork（spec §6 网络；大佬 2026-10-30 裁决）", () => {
  it("无委托时跟部署 Worker 的网络：staging 读 testnet、生产读 mainnet", () => {
    expect(resolveReadNetwork({ delegationNetwork: null, deploymentNetwork: "testnet" })).toBe(
      "testnet",
    );
    expect(resolveReadNetwork({ delegationNetwork: null, deploymentNetwork: "mainnet" })).toBe(
      "mainnet",
    );
  });

  it("有 active 委托授权时跟委托网络", () => {
    expect(resolveReadNetwork({ delegationNetwork: "mainnet", deploymentNetwork: "testnet" })).toBe(
      "mainnet",
    );
  });
});
