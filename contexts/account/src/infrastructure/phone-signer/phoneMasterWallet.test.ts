import { UserRejectedRequestError, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";
import type { TypedDataPayload } from "@sigla/wallet";

import {
  canExportPrivateKey,
  canSpendOutsideApp,
  needsChainSwitch,
  signsSilently,
} from "../../domain/walletCapabilities";
import { createPhoneMasterWallet, PhoneSignerUnsupportedError } from "./phoneMasterWallet";

const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const SIG_A = `0x${"a".repeat(130)}` as Hex;
const SIG_B = `0x${"b".repeat(130)}` as Hex;

const typedData = (primaryType: string): TypedDataPayload =>
  ({
    domain: { name: "HyperliquidSignTransaction", version: "1", chainId: 421614 },
    types: {},
    primaryType,
    message: {},
  }) as unknown as TypedDataPayload;

function wallet(requestSignatures = vi.fn(() => Promise.resolve([SIG_A] as readonly Hex[]))) {
  return {
    requestSignatures,
    wallet: createPhoneMasterWallet({
      address: MASTER,
      label: "Sigla App",
      chainId: 421614,
      requestSignatures,
    }),
  };
}

describe("createPhoneMasterWallet（ADR-0207 §1）", () => {
  it("custody = phone：非静默、不切链、无导出、外链资产不在本机", () => {
    const { wallet: phone } = wallet();
    expect(phone.custody).toBe("phone");
    expect(signsSilently(phone)).toBe(false);
    expect(needsChainSwitch(phone)).toBe(false);
    expect(canExportPrivateKey(phone)).toBe(false);
    expect(canSpendOutsideApp(phone)).toBe(false);
  });

  it("eth_signTypedData_v4 → 一条单签手机请求，原样交出 typed data", async () => {
    const { wallet: phone, requestSignatures } = wallet();
    const provider = await phone.getEthereumProvider();
    const payload = typedData("HyperliquidTransaction:Withdraw");
    const signature = await provider.request({
      method: "eth_signTypedData_v4",
      params: [MASTER, JSON.stringify(payload)],
    });
    expect(signature).toBe(SIG_A);
    expect(requestSignatures).toHaveBeenCalledWith([payload]);
  });

  it("整批一条请求：开启交易两签一次 user presence", async () => {
    const requestSignatures = vi.fn(() => Promise.resolve([SIG_A, SIG_B] as readonly Hex[]));
    const { wallet: phone } = wallet(requestSignatures);
    const batch = [
      typedData("HyperliquidTransaction:ApproveAgent"),
      typedData("HyperliquidTransaction:ApproveBuilderFee"),
    ];
    await expect(phone.nativeConfirmation?.signTypedDataBatch(batch)).resolves.toEqual([
      SIG_A,
      SIG_B,
    ]);
    expect(requestSignatures).toHaveBeenCalledTimes(1);
  });

  it("签名条数不符整批作废", async () => {
    const { wallet: phone } = wallet(vi.fn(() => Promise.resolve([SIG_A] as readonly Hex[])));
    await expect(
      phone.nativeConfirmation?.signTypedDataBatch([typedData("a"), typedData("b")]),
    ).rejects.toThrow(/mismatched/);
  });

  it("手机拒绝原样透出（4001）", async () => {
    const { wallet: phone } = wallet(
      vi.fn(() => Promise.reject(new UserRejectedRequestError(new Error("rejected")))),
    );
    const provider = await phone.getEthereumProvider();
    await expect(
      provider.request({ method: "eth_signTypedData_v4", params: [MASTER, typedData("x")] }),
    ).rejects.toBeInstanceOf(UserRejectedRequestError);
  });

  it("链上交易与 CCTP 入金不签", async () => {
    const { wallet: phone } = wallet();
    const provider = await phone.getEthereumProvider();
    await expect(
      provider.request({ method: "eth_sendTransaction", params: [] }),
    ).rejects.toBeInstanceOf(PhoneSignerUnsupportedError);
    await expect(
      phone.nativeConfirmation?.sendCctpDeposit({ chainId: 421614, amount: 1n, maxFee: 0n }),
    ).rejects.toBeInstanceOf(PhoneSignerUnsupportedError);
    await expect(provider.request({ method: "eth_accounts" })).resolves.toEqual([MASTER]);
  });
});
