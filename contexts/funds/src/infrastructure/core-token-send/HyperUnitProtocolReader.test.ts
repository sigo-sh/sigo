import { describe, expect, it, vi } from "vitest";

import { hyperUnitTreasuryAddresses, type Address } from "@sigla/shared-kernel";

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("ky", () => ({ default: { get: mocks.get } }));

const { getHyperUnitConfiguration, readHyperUnitProtocolReferences } =
  await import("./HyperUnitProtocolReader");

const USER = "0x1111111111111111111111111111111111111111" as Address;
const PROTOCOL = "0x2222111111111111111111111111111111111111" as Address;

describe("readHyperUnitProtocolReferences", () => {
  it("只把从 HyperCore 出站的 operation 映射为 protocol 地址与 send nonce 排除集", async () => {
    const getJson = vi.fn().mockResolvedValue({
      operations: [
        {
          destinationChain: "ethereum",
          protocolAddress: PROTOCOL,
          sourceTxHash: `${USER}:12345`,
        },
        {
          destinationChain: "hyperliquid",
          protocolAddress: "0x3333111111111111111111111111111111111111",
          sourceTxHash: "0xexternal",
        },
      ],
    });

    await expect(
      readHyperUnitProtocolReferences("https://unit.example", USER, getJson),
    ).resolves.toEqual({ addresses: [PROTOCOL], nonces: ["12345"] });
    expect(getJson).toHaveBeenCalledWith(`https://unit.example/operations/${USER}`);
  });

  it("响应结构非法时 fail closed", async () => {
    await expect(
      readHyperUnitProtocolReferences("https://unit.example", USER, async () => ({})),
    ).rejects.toThrow(/HyperUnit operations/);
  });

  it("默认 getter 显式超时覆盖 testnet 实测延迟（12–15s），且不重试风暴", async () => {
    mocks.get.mockReturnValue({ json: vi.fn().mockResolvedValue({ operations: [] }) });

    await readHyperUnitProtocolReferences("https://unit.example", USER);

    expect(mocks.get).toHaveBeenCalledWith(
      `https://unit.example/operations/${USER}`,
      expect.objectContaining({ retry: 0 }),
    );
    const [, options] = mocks.get.mock.calls[0] as [string, { timeout: number }];
    expect(options.timeout).toBeGreaterThanOrEqual(15_000);
  });
});

describe("getHyperUnitConfiguration", () => {
  it.each(["mainnet", "testnet"] as const)(
    "%s 的 recent-recipient protocol 集合仍为三条 relay 加九条 Unit",
    (network) => {
      expect(getHyperUnitConfiguration(network).protocolAddresses).toEqual([
        "0x865eb9baa5492cef598adf7afb1038654fcb7081",
        "0x66cf0aace1b4e562593bec10ec7868fba9932224",
        "0xf70da97812cb96acdf810712aa562db8dfa3dbef",
        ...hyperUnitTreasuryAddresses(network),
      ]);
    },
  );

  it("按 HL 网络选择 Unit endpoint，并包含官方固定跨链地址", () => {
    expect(getHyperUnitConfiguration("mainnet").apiUrl).toBe("https://api.hyperunit.xyz");
    expect(getHyperUnitConfiguration("testnet").apiUrl).toBe("https://api.hyperunit-testnet.xyz");
    expect(getHyperUnitConfiguration("mainnet").protocolAddresses.length).toBeGreaterThan(3);
  });
});
