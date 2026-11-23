import type { Chain, WalletClient } from "viem";
import { describe, expect, it, vi } from "vitest";

import { ChainSwitchError } from "../domain/walletError";
import { ensureViemChain } from "./ensureViemChain";

const POLYGON = { id: 137, name: "Polygon" } as unknown as Chain;

/** 4902 = 链未添加（EIP-3085）。 */
function rpcError(code: number, message = "err"): Error {
  return Object.assign(new Error(message), { code });
}

function fakeClient(opts: {
  chainId: number;
  switchChain?: (args: { id: number }) => unknown;
  addChain?: ReturnType<typeof vi.fn>;
}): WalletClient {
  let current = opts.chainId;
  const switchChain = opts.switchChain ?? (async () => undefined);
  return {
    getChainId: vi.fn(async () => current),
    // switch 成功后钱包真换到目标链（`ensureViemChain` 切完会回读确认）。
    switchChain: vi.fn(async (args: { id: number }) => {
      await switchChain(args);
      current = args.id;
    }),
    addChain: opts.addChain ?? vi.fn(async () => undefined),
  } as unknown as WalletClient;
}

describe("ensureViemChain", () => {
  it("已在目标链 → no-op（不 switch）", async () => {
    const switchChain = vi.fn();
    const onSwitching = vi.fn();
    const client = fakeClient({ chainId: 137, switchChain });
    await ensureViemChain(client, POLYGON, onSwitching);
    expect(switchChain).not.toHaveBeenCalled();
    expect(onSwitching).not.toHaveBeenCalled();
  });

  it("不在目标链 → switchChain({ id })", async () => {
    const switchChain = vi.fn(async () => undefined);
    const onSwitching = vi.fn();
    const client = fakeClient({ chainId: 421614, switchChain });
    await ensureViemChain(client, POLYGON, onSwitching);
    expect(onSwitching).toHaveBeenCalledOnce();
    expect(switchChain).toHaveBeenCalledWith({ id: 137 });
  });

  it("switch 撞 4902（链未添加）→ addChain 再 switch", async () => {
    const switchChain = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(rpcError(4902))
      .mockResolvedValueOnce(undefined);
    const addChain = vi.fn(async () => undefined);
    const client = fakeClient({ chainId: 421614, switchChain, addChain });
    await ensureViemChain(client, POLYGON);
    expect(addChain).toHaveBeenCalledWith({ chain: POLYGON });
    expect(switchChain).toHaveBeenCalledTimes(2);
  });

  it("switch 非 4902 报错 → ChainSwitchError（不试 addChain）", async () => {
    const switchChain = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(rpcError(4001, "User rejected"));
    const addChain = vi.fn();
    const client = fakeClient({ chainId: 421614, switchChain, addChain });
    await expect(ensureViemChain(client, POLYGON)).rejects.toBeInstanceOf(ChainSwitchError);
    expect(addChain).not.toHaveBeenCalled();
  });

  it("addChain 也失败 → ChainSwitchError", async () => {
    const switchChain = vi.fn<() => Promise<void>>().mockRejectedValue(rpcError(4902));
    const addChain = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(rpcError(4001, "User rejected add"));
    const client = fakeClient({ chainId: 421614, switchChain, addChain });
    await expect(ensureViemChain(client, POLYGON)).rejects.toMatchObject({
      name: "ChainSwitchError",
      targetChainId: 137,
    });
  });

  it("switch resolve 但钱包没真换链 → ChainSwitchError（回读确认）", async () => {
    const client = {
      getChainId: vi.fn(async () => 421614),
      switchChain: vi.fn(async () => undefined),
      addChain: vi.fn(),
    } as unknown as WalletClient;
    await expect(ensureViemChain(client, POLYGON)).rejects.toBeInstanceOf(ChainSwitchError);
  });
});
