import { describe, expect, it, vi } from "vitest";

import { requesterOf } from "./vaultBatchSigner";

// requesterOf 是纯映射：金库出口与原生桥在这里用不到，挡掉它们的模块加载副作用。
vi.mock("../key-vault/keyVault", () => ({ keyVault: {}, vaultTransactionGateway: {} }));
vi.mock("../../../modules/sigla-key-vault/src", () => ({
  SiglaKeyVault: {},
  toKeyVaultError: (error: unknown) => error,
}));

describe("requesterOf（SIGLA-2113）", () => {
  it("server 报的电脑名、城市、是否同网原样透传给原生发起方卡", () => {
    expect(
      requesterOf({
        client: "web",
        deviceLabel: "Chrome on macOS",
        city: "Singapore, SG",
        sameNetwork: true,
      }),
    ).toEqual({ computer: "Chrome on macOS", city: "Singapore, SG", sameNetwork: true });
  });

  it("缺项（旧 server / 判定不了）原样传 null，由原生降级为「未知」", () => {
    expect(
      requesterOf({ client: "desktop", deviceLabel: null, city: null, sameNetwork: null }),
    ).toEqual({ computer: null, city: null, sameNetwork: null });
  });
});
