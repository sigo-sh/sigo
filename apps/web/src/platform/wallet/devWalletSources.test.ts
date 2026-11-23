import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { sendTransaction } = vi.hoisted(() => ({
  sendTransaction: vi.fn().mockResolvedValue("0xabc"),
}));

vi.mock("viem", async (importActual) => ({
  ...(await importActual<typeof import("viem")>()),
  createWalletClient: () => ({ sendTransaction }),
}));

const VALID_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

async function load(env: Record<string, unknown>) {
  vi.resetModules();
  vi.stubEnv("DEV", env["DEV"] as boolean);
  vi.stubEnv("VITE_NETWORK", (env["VITE_NETWORK"] as string) ?? "");
  vi.stubEnv("VITE_DEV_WALLET_PK", (env["VITE_DEV_WALLET_PK"] as string) ?? "");
  vi.stubEnv("VITE_DEV_AUTO_AUTH", (env["VITE_DEV_AUTO_AUTH"] as string) ?? "");
  return import("./devWalletSources");
}

beforeAll(async () => {
  await import("./devWalletSources");
}, 60_000);

afterEach(() => {
  localStorage.removeItem("sigla.network");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sendTransaction.mockClear();
});

describe("DEV wallet sources", () => {
  it("非 DEV 构建不注入", async () => {
    const sources = await load({
      DEV: false,
      VITE_DEV_WALLET_PK: VALID_PK,
      VITE_DEV_AUTO_AUTH: "1",
    });
    expect(sources.getDevMasterSource()).toBeNull();
    expect(sources.getDevAgentSource()).toBeNull();
    expect(sources.devAutoAuthEnabled).toBe(false);
  });

  it("总闸关时 master 与 agent 源都不注入", async () => {
    const sources = await load({ DEV: true, VITE_DEV_WALLET_PK: VALID_PK });
    expect(sources.getDevMasterSource()).toBeNull();
    expect(sources.getDevAgentSource()).toBeNull();
  });

  it("总闸开但未配私钥时不注入", async () => {
    const sources = await load({ DEV: true, VITE_DEV_AUTO_AUTH: "1" });
    expect(sources.getDevMasterSource()).toBeNull();
    expect(sources.getDevAgentSource()).toBeNull();
  });

  it("私钥格式非法时软失败", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sources = await load({
      DEV: true,
      VITE_DEV_AUTO_AUTH: "1",
      VITE_DEV_WALLET_PK: "0xnothex",
    });
    expect(sources.getDevMasterSource()).toBeNull();
    expect(sources.getDevAgentSource()).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("总闸开时分别声明 master 与确定性 agent 源", async () => {
    const sources = await load({
      DEV: true,
      VITE_DEV_AUTO_AUTH: "1",
      VITE_DEV_WALLET_PK: VALID_PK,
    });
    const master = sources.getDevMasterSource();
    const agentSource = sources.getDevAgentSource();
    const agent = agentSource?.selectAgent({
      masterAddress: master!.address,
      extraAgents: [],
      now: 0,
    });

    expect(master?.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(master?.custody).toBe("local");
    expect(agent?.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(agent?.custody).toBe("local");
    expect(agent?.address).not.toBe(master?.address);
  });

  it("真实启动顺序下空 storage 仍按 testnet target 注入 HyperEVM sender", async () => {
    const sources = await load({
      DEV: true,
      VITE_NETWORK: "testnet",
      VITE_DEV_AUTO_AUTH: "1",
      VITE_DEV_WALLET_PK: VALID_PK,
    });
    const master = sources.getDevMasterSource();
    const provider = await master!.getEthereumProvider();
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: "0x3e6" }],
    });

    await expect(
      provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: master!.address,
            to: "0x2222222222222222222222222222222222222222",
            value: "0x38d7ea4c68000",
          },
        ],
      }),
    ).resolves.toBe("0xabc");
    expect(sendTransaction).toHaveBeenCalledWith({
      to: "0x2222222222222222222222222222222222222222",
      value: 1_000_000_000_000_000n,
    });
  });

  it("testnet DEV master 可在 Arbitrum Sepolia 广播充值交易", async () => {
    const sources = await load({
      DEV: true,
      VITE_NETWORK: "testnet",
      VITE_DEV_AUTO_AUTH: "1",
      VITE_DEV_WALLET_PK: VALID_PK,
    });
    const master = sources.getDevMasterSource();
    const provider = await master!.getEthereumProvider();
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: "0x66eee" }],
    });

    await expect(
      provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: master!.address,
            to: "0x2222222222222222222222222222222222222222",
            data: "0xa9059cbb",
          },
        ],
      }),
    ).resolves.toBe("0xabc");
    expect(sendTransaction).toHaveBeenCalledWith({
      to: "0x2222222222222222222222222222222222222222",
      data: "0xa9059cbb",
    });
  });

  it("空 storage 的 DEV mainnet target 不注入资金交易 sender", async () => {
    const sources = await load({
      DEV: true,
      VITE_NETWORK: "mainnet",
      VITE_DEV_AUTO_AUTH: "1",
      VITE_DEV_WALLET_PK: VALID_PK,
    });
    const master = sources.getDevMasterSource();
    const provider = await master!.getEthereumProvider();

    await expect(
      provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: master!.address,
            to: "0x2222222222222222222222222222222222222222",
            value: "0x38d7ea4c68000",
          },
        ],
      }),
    ).rejects.toThrow("unsupported method eth_sendTransaction");
    expect(sendTransaction).not.toHaveBeenCalled();
  });
});
