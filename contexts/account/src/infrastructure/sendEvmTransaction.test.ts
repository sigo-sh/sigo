import { describe, expect, it, vi } from "vitest";

import { ChainSwitchError } from "../domain/walletError";
import { sendEvmTransaction } from "./sendEvmTransaction";

const FROM = "0x1111111111111111111111111111111111111111" as const;
const TO = "0x2222222222222222222222222222222222222222" as const;

function provider(chainHex: unknown) {
  const request = vi.fn(async ({ method }: { method: string }) =>
    method === "eth_chainId" ? chainHex : "0xhash",
  );
  return { request };
}

describe("sendEvmTransaction", () => {
  it("链一致 ⇒ 发送，tx 带 hex chainId", async () => {
    const p = provider("0xa4b1");
    await expect(
      sendEvmTransaction({ provider: p, chainId: 42161, tx: { from: FROM, to: TO, data: "0x01" } }),
    ).resolves.toBe("0xhash");
    expect(p.request).toHaveBeenLastCalledWith({
      method: "eth_sendTransaction",
      params: [{ from: FROM, to: TO, data: "0x01", chainId: "0xa4b1" }],
    });
  });

  it("🔴 provider 报别的链 ⇒ ChainSwitchError，eth_sendTransaction 从不调用", async () => {
    const p = provider("0x1");
    await expect(
      sendEvmTransaction({ provider: p, chainId: 42161, tx: { from: FROM, to: TO } }),
    ).rejects.toBeInstanceOf(ChainSwitchError);
    expect(p.request).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: "eth_sendTransaction" }),
    );
  });

  it("读不到 / 非法 chainId ⇒ 同样拦下", async () => {
    for (const bad of [undefined, "abc", null]) {
      const p = provider(bad);
      await expect(
        sendEvmTransaction({ provider: p, chainId: 42161, tx: { from: FROM, to: TO } }),
      ).rejects.toBeInstanceOf(ChainSwitchError);
    }
  });

  it("每一笔各自断言：两笔之间链变了，第二笔被拦下", async () => {
    let chain = "0xa4b1";
    const request = vi.fn(async ({ method }: { method: string }) =>
      method === "eth_chainId" ? chain : "0xhash",
    );
    const p = { request };
    await sendEvmTransaction({ provider: p, chainId: 42161, tx: { from: FROM, to: TO } });
    chain = "0x1";
    await expect(
      sendEvmTransaction({ provider: p, chainId: 42161, tx: { from: FROM, to: TO } }),
    ).rejects.toBeInstanceOf(ChainSwitchError);
    expect(request.mock.calls.filter(([a]) => a.method === "eth_sendTransaction")).toHaveLength(1);
  });
});
