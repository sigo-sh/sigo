/**
 * polymarketWalletSession —— 盯**编排契约**（非 beta SDK 内部：那是 SDK 的测试面，ADR-0067 决策 4「刻意不测」）。
 *
 * ⚠️ **本文件 mock 了 beta SDK ⇒ 抓不到「SDK 实际导出了什么」**——下面那个 `AssetType` mock 就是
 * 现成的教训：真包里它是幽灵导出（d.ts 有、js 没有），mock 却凭空给了一个，于是生产炸掉而本测试全绿。
 * 那类问题归 `secureClient.contract.test.ts`（不 mock、打真包）。
 *
 * mock 掉 beta 的两个 dynamic-import 模块，断言：
 * - `deploy` step 建 SecureClient（部署内联在 createSecureClient）；client 跨 step 只建一次；
 * - `approve` step **只**调 `setupTradingApprovals`（CLOB 缓存同步已移出 setup，ADR-0067 Addendum 2）；
 * - 建 client 失败 → 缓存重置 ⇒ 重试重建（幂等、不复用坏 promise）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiConfig, asAddress } from "@sigla/shared-kernel";

import { createPolymarketWalletSession } from "./polymarketWalletSession";
import { BUILDER_SIGN_PATH } from "./secureClient";

const createSecureClient = vi.fn();
const remoteBuilderSigning = vi.fn((cfg: { url: string; headers: () => Promise<HeadersInit> }) => ({
  __apiKey: cfg.url,
}));
const updateBalanceAllowance = vi.fn((_options: unknown) => Promise.resolve());
const signerFrom = vi.fn((wc: unknown) => ({ __signer: wc }));

vi.mock("@polymarket/client", () => ({
  createSecureClient: (options: unknown) => createSecureClient(options) as unknown,
  remoteBuilderSigning: (cfg: { url: string; headers: () => Promise<HeadersInit> }) =>
    remoteBuilderSigning(cfg),
  production: { __env: "production" },
  AssetType: { COLLATERAL: "COLLATERAL", CONDITIONAL: "CONDITIONAL" },
}));
vi.mock("@polymarket/client/actions", () => ({
  updateBalanceAllowance: (options: unknown) => updateBalanceAllowance(options) as unknown,
}));
vi.mock("@polymarket/client/viem", () => ({
  signerFrom: (wc: unknown) => signerFrom(wc),
}));

const WALLET_CLIENT = { __wc: true } as never;
const getWalletClient = () => Promise.resolve(WALLET_CLIENT);
/** 壳注入的 users 会话 Bearer getter（签名端点的会话门凭它放行）。 */
const getAccessToken = vi.fn(() => Promise.resolve<string | null>("privy-token-1"));
/** 未注入 origin = 同源（签名端点保持根相对路径）。 */
const SAME_ORIGIN = new ApiConfig();
const ACTIVE = asAddress("0x7f25d6b5842b495d2955e62e088bcfb560b36d04");

function fakeClient() {
  return { setupTradingApprovals: vi.fn(() => Promise.resolve({ wait: () => Promise.resolve() })) };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("createPolymarketWalletSession", () => {
  it("deploy step 建 SecureClient（wallet=active、apiKey=签名端点、environment=production）", async () => {
    createSecureClient.mockResolvedValue(fakeClient());
    const session = createPolymarketWalletSession(
      SAME_ORIGIN,
      getWalletClient,
      ACTIVE,
      getAccessToken,
    );

    await session.runStep("deploy");

    expect(createSecureClient).toHaveBeenCalledTimes(1);
    const opts = createSecureClient.mock.calls[0]![0] as Record<string, unknown>;
    expect(opts["wallet"]).toBe(ACTIVE);
    expect(opts["environment"]).toEqual({ __env: "production" });
    expect(remoteBuilderSigning).toHaveBeenCalledWith(
      expect.objectContaining({ url: BUILDER_SIGN_PATH }),
    );
    expect(opts["apiKey"]).toEqual({ __apiKey: BUILDER_SIGN_PATH });
  });

  it("壳注入 API origin → 签名端点跟着走跨源绝对 URL（ADR-0083 D8 的 seam 真接通，不是摆设）", async () => {
    createSecureClient.mockResolvedValue(fakeClient());
    const session = createPolymarketWalletSession(
      new ApiConfig("https://api.example.test"),
      getWalletClient,
      ACTIVE,
      getAccessToken,
    );
    await session.runStep("deploy");

    expect(remoteBuilderSigning).toHaveBeenCalledWith(
      expect.objectContaining({ url: `https://api.example.test${BUILDER_SIGN_PATH}` }),
    );
  });

  it("签名端点带 users 会话头，且 **每次请求现取 token**（过期自动换新，不是一次性快照）", async () => {
    createSecureClient.mockResolvedValue(fakeClient());
    const session = createPolymarketWalletSession(
      SAME_ORIGIN,
      getWalletClient,
      ACTIVE,
      getAccessToken,
    );
    await session.runStep("deploy");

    const { headers } = remoteBuilderSigning.mock.calls[0]![0];
    getAccessToken.mockResolvedValueOnce("token-a").mockResolvedValueOnce("token-b");
    expect(await headers()).toEqual({ Authorization: "Bearer token-a" });
    // SDK 每请求 await 一次这个 thunk ⇒ 第二次必须拿到新值，否则长会话跑到 token 过期就全线 401。
    expect(await headers()).toEqual({ Authorization: "Bearer token-b" });
  });

  it("🔴 未登录（token 为 null）→ 在客户端就炸，不拿 401 当「Setup failed」糊弄用户", async () => {
    createSecureClient.mockResolvedValue(fakeClient());
    const session = createPolymarketWalletSession(
      SAME_ORIGIN,
      getWalletClient,
      ACTIVE,
      getAccessToken,
    );
    await session.runStep("deploy");

    const { headers } = remoteBuilderSigning.mock.calls[0]![0];
    getAccessToken.mockResolvedValueOnce(null);
    await expect(headers()).rejects.toThrow("requires a signed-in session");
  });

  it("approve step **只**调 setupTradingApprovals——CLOB 缓存同步不在 setup 里", async () => {
    const client = fakeClient();
    createSecureClient.mockResolvedValue(client);
    const session = createPolymarketWalletSession(
      SAME_ORIGIN,
      getWalletClient,
      ACTIVE,
      getAccessToken,
    );

    await session.runStep("approve");

    expect(client.setupTradingApprovals).toHaveBeenCalledTimes(1);
    // 🔴 缓存同步是**下单前置条件**、不是授权的一部分（ADR-0067 Addendum 2）。它曾塞在这里，
    // 结果 beta SDK 的幽灵导出让它运行时炸掉，把一次**已经成功的授权**报成「这步失败了」。
    // 现已搬到订单路径（stable SDK）。
    expect(updateBalanceAllowance).not.toHaveBeenCalled();
  });

  it("client 跨 step 只建一次（deploy 后 approve 复用同一个）", async () => {
    createSecureClient.mockResolvedValue(fakeClient());
    const session = createPolymarketWalletSession(
      SAME_ORIGIN,
      getWalletClient,
      ACTIVE,
      getAccessToken,
    );

    await session.runStep("deploy");
    await session.runStep("approve");

    expect(createSecureClient).toHaveBeenCalledTimes(1);
  });

  it("🔴 建 client 失败 → 缓存重置 ⇒ 重试重新建（不复用坏 promise、不重复部署由 SDK isWalletDeployed 保证）", async () => {
    createSecureClient.mockRejectedValueOnce(new Error("relayer down"));
    createSecureClient.mockResolvedValueOnce(fakeClient());
    const session = createPolymarketWalletSession(
      SAME_ORIGIN,
      getWalletClient,
      ACTIVE,
      getAccessToken,
    );

    await expect(session.runStep("deploy")).rejects.toThrow("relayer down");
    // 重试：不因缓存了一个 rejected promise 而永久失败。
    await expect(session.runStep("deploy")).resolves.toBeUndefined();
    expect(createSecureClient).toHaveBeenCalledTimes(2);
  });
});
