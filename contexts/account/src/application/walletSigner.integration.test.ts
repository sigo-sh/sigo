import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { asAddress, createExchangeClient, NetworkConfig } from "@sigla/shared-kernel";

import { classifyWalletError } from "../domain/walletError";
import type { SessionWallet } from "./authPorts";
import { createWalletSigner } from "./walletSigner";

// shared-kernel 不再导出网络单例（ADR-0323 §3）：测试自持实例，缺省网同旧单例（mainnet）。
const networkConfig = new NetworkConfig(null);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("master 签名安全闸", () => {
  it("签名 recover 地址不等于 master 时阻断 /exchange 请求", async () => {
    const masterAccount = privateKeyToAccount(`0x${"2".repeat(64)}`);
    const wrongAccount = privateKeyToAccount(`0x${"1".repeat(64)}`);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const wallet: SessionWallet = {
      address: asAddress(masterAccount.address),
      custody: "phone",
      label: "Sigla App",
      getEthereumProvider: () =>
        Promise.resolve({
          request: async ({ method, params }) => {
            if (method === "eth_chainId") return `0x${networkConfig.getChainId().toString(16)}`;
            if (method !== "eth_signTypedData_v4") return null;
            return wrongAccount.signTypedData(
              JSON.parse((params as [string, string])[1]) as Parameters<
                typeof wrongAccount.signTypedData
              >[0],
            );
          },
        }),
      switchChain: () => Promise.resolve(),
    };
    const exchange = createExchangeClient(networkConfig, {
      wallet: createWalletSigner(wallet, networkConfig),
      nonceManager: () => 1_000_000,
    });

    const request = exchange.approveBuilderFee({
      builder: networkConfig.getBuilderAddress(),
      maxFeeRate: networkConfig.getBuilderMaxFeeRate(),
    });

    await expect(request).rejects.toSatisfy(
      (error: unknown) => classifyWalletError(error) === "contractWalletUnsupported",
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
