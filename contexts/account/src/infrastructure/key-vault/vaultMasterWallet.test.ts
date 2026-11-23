// 金库确认档 key → 本地钱包 master（SIGLA-1504）：每一签恰好一次 `confirmAndSign`，批内容是确认前定死的完整 payload；
// 交易的 nonce / gas / fee 在确认前读好、签完才广播；CCTP 入金交意图；取消 / 策略拒签 / 广播失败各自的结局。
import {
  encodeFunctionData,
  erc20Abi,
  parseTransaction,
  recoverTransactionAddress,
  UserRejectedRequestError,
  type Hex,
  type TransactionSerialized,
} from "viem";
import { describe, expect, it } from "vitest";

import { asAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";
import type { TypedDataPayload } from "@sigla/wallet";
import { createFakeKeyVault } from "@sigla/wallet/testing";

import { classifyWalletError, isSigningPolicyRejected } from "../../domain/walletError";
import {
  CCTP_DEPOSIT_GAS_LIMIT,
  createVaultMasterWallet,
  type VaultTransactionCall,
  type VaultTransactionGateway,
} from "./vaultMasterWallet";

const ARBITRUM_SEPOLIA = 421614;
const BRIDGE = asAddress("0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89");
const USDC = asAddress("0x1baAbB04529D43a73232B713C0FE471f7c7334d5");
const TX_HASH = `0x${"ab".repeat(32)}` as const;

const NOTE: TypedDataPayload = {
  domain: { name: "Example", version: "1", chainId: 1337 },
  types: { Note: [{ name: "body", type: "string" }] },
  primaryType: "Note",
  message: { body: "hello" },
};

function fakeGateway() {
  const log: string[] = [];
  const estimated: { chainId: number; call: VaultTransactionCall }[] = [];
  const broadcasts: { chainId: number; raw: Hex }[] = [];
  let failBroadcast: Error | null = null;
  const gateway: VaultTransactionGateway = {
    readSenderState(chainId, from) {
      log.push(`readSenderState:${chainId}:${from}`);
      return Promise.resolve({ nonce: 7, maxFeePerGas: 200_000_000n, maxPriorityFeePerGas: 1n });
    },
    estimateGas(chainId, call) {
      log.push("estimateGas");
      estimated.push({ chainId, call });
      return Promise.resolve(60_000n);
    },
    broadcast(chainId, raw) {
      log.push("broadcast");
      if (failBroadcast) return Promise.reject(failBroadcast);
      broadcasts.push({ chainId, raw });
      return Promise.resolve(TX_HASH);
    },
  };
  return {
    gateway,
    log,
    estimated,
    broadcasts,
    failNextBroadcast: (error: Error) => {
      failBroadcast = error;
    },
  };
}

async function setup() {
  const vault = createFakeKeyVault();
  const { address } = await vault.createMnemonic();
  const chain = fakeGateway();
  const wallet = createVaultMasterWallet(vault, address, {
    label: "Local",
    chainId: ARBITRUM_SEPOLIA,
    transactions: chain.gateway,
  });
  const native = wallet.nativeConfirmation;
  if (!native) throw new Error("vault master must offer native confirmation");
  return { vault, address, chain, wallet, native, provider: await wallet.getEthereumProvider() };
}

function bridgeTransfer(from: string) {
  return {
    from,
    to: USDC,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [BRIDGE, 5_000_000n],
    }),
    chainId: `0x${ARBITRUM_SEPOLIA.toString(16)}`,
  };
}

async function signer(raw: Hex): Promise<Address> {
  return normalizeAddress(
    await recoverTransactionAddress({ serializedTransaction: raw as TransactionSerialized }),
  );
}

describe("createVaultMasterWallet · 单步批", () => {
  it("eth_signTypedData_v4 ⇒ 一次 confirmAndSign，批 = 这一份完整 typed data", async () => {
    const { vault, address, provider } = await setup();

    const signature = await provider.request({
      method: "eth_signTypedData_v4",
      params: [address, JSON.stringify(NOTE)],
    });

    expect(signature).toMatch(/^0x[0-9a-f]{130}$/);
    expect(vault.callsOf("confirmAndSign")).toEqual([
      {
        method: "confirmAndSign",
        address,
        tier: "confirmed",
        batch: [{ kind: "typedData", typedData: NOTE }],
      },
    ]);
    expect(vault.callsOf("signTypedData")).toEqual([]);
  });

  it("带 requester（电脑待签请求）⇒ 每次 confirmAndSign 都把非签名上下文递给金库（ADR-0250 §5）", async () => {
    const vault = createFakeKeyVault();
    const { address } = await vault.createMnemonic();
    const wallet = createVaultMasterWallet(vault, address, {
      label: "Local",
      chainId: ARBITRUM_SEPOLIA,
      transactions: fakeGateway().gateway,
      requester: { computer: "MacBook" },
    });
    await wallet.nativeConfirmation?.signTypedDataBatch([NOTE]);
    expect(vault.callsOf("confirmAndSign")[0]).toMatchObject({
      requester: { computer: "MacBook" },
    });
  });

  it("eth_sendTransaction ⇒ 确认前读好 nonce / gas / fee，完整交易一次 confirmAndSign，签完才广播", async () => {
    const { vault, address, chain, provider } = await setup();
    const tx = bridgeTransfer(address);

    const hash = await provider.request({ method: "eth_sendTransaction", params: [tx] });

    expect(hash).toBe(TX_HASH);
    expect(chain.estimated).toEqual([
      {
        chainId: ARBITRUM_SEPOLIA,
        call: { from: address, to: normalizeAddress(USDC), value: 0n, data: tx.data },
      },
    ]);
    expect(vault.callsOf("confirmAndSign").map((call) => call.batch)).toEqual([
      [
        {
          kind: "evmTransaction",
          transaction: {
            chainId: ARBITRUM_SEPOLIA,
            to: normalizeAddress(USDC),
            value: 0n,
            data: tx.data,
            nonce: 7,
            gas: 60_000n,
            maxFeePerGas: 200_000_000n,
            maxPriorityFeePerGas: 1n,
          },
        },
      ],
    ]);
    expect(chain.log.at(-1)).toBe("broadcast");
    const raw = chain.broadcasts[0]?.raw as Hex;
    expect(await signer(raw)).toBe(address);
    expect(parseTransaction(raw as TransactionSerialized)).toMatchObject({
      chainId: ARBITRUM_SEPOLIA,
      nonce: 7,
      gas: 60_000n,
    });
  });

  it("from 不是本 key / chainId 不是当前链 ⇒ 不读链、不签", async () => {
    const { vault, address, chain, provider } = await setup();
    const stranger = "0x00000000000000000000000000000000000000aa";

    await expect(
      provider.request({ method: "eth_sendTransaction", params: [bridgeTransfer(stranger)] }),
    ).rejects.toThrow(/addresses/);
    await expect(
      provider.request({
        method: "eth_sendTransaction",
        params: [{ ...bridgeTransfer(address), chainId: "0x1" }],
      }),
    ).rejects.toThrow(/chainId/);
    expect(chain.log).toEqual([]);
    expect(vault.callsOf("confirmAndSign")).toEqual([]);
  });

  it("确认面上取消 ⇒ 4001（userRejected），不广播", async () => {
    const { vault, address, chain, provider } = await setup();
    vault.failNext("confirmAndSign", "ERR_VAULT_USER_CANCELED");

    const sending = provider.request({
      method: "eth_sendTransaction",
      params: [bridgeTransfer(address)],
    });

    await expect(sending).rejects.toBeInstanceOf(UserRejectedRequestError);
    expect(chain.broadcasts).toEqual([]);
  });

  it("策略拒签 ⇒ SigningPolicyRejectedError（带原生拒因），不归 userRejected", async () => {
    const { vault, address, provider } = await setup();
    vault.failNext("confirmAndSign", "ERR_VAULT_POLICY_REJECTED", "BuilderNotAllowed");

    const error: unknown = await provider
      .request({ method: "eth_signTypedData_v4", params: [address, NOTE] })
      .catch((caught: unknown) => caught);

    expect(isSigningPolicyRejected(error)).toBe(true);
    expect(error).toMatchObject({ reason: "BuilderNotAllowed" });
    expect(classifyWalletError(error)).not.toBe("userRejected");
  });

  it("广播失败（fee 涨了）⇒ 原样抛出，不自动重签", async () => {
    const { vault, address, chain, provider } = await setup();
    chain.failNextBroadcast(new Error("max fee per gas less than block base fee"));

    await expect(
      provider.request({ method: "eth_sendTransaction", params: [bridgeTransfer(address)] }),
    ).rejects.toThrow(/base fee/);
    expect(vault.callsOf("confirmAndSign")).toHaveLength(1);
  });
});

describe("createVaultMasterWallet · nativeConfirmation", () => {
  it("signTypedDataBatch ⇒ 整批一次 confirmAndSign，签名同序返回", async () => {
    const { vault, address, native } = await setup();
    const second = { ...NOTE, message: { body: "world" } };

    const signatures = await native.signTypedDataBatch([NOTE, second]);

    expect(signatures).toHaveLength(2);
    expect(signatures[0]).not.toBe(signatures[1]);
    expect(vault.callsOf("confirmAndSign")).toEqual([
      {
        method: "confirmAndSign",
        address,
        tier: "confirmed",
        batch: [
          { kind: "typedData", typedData: NOTE },
          { kind: "typedData", typedData: second },
        ],
      },
    ]);
  });

  it("sendCctpDeposit ⇒ 确认前读好 nonce / fee，交意图（定值 gas）一次 confirmAndSign，签完广播", async () => {
    const { vault, address, chain, native } = await setup();

    const hash = await native.sendCctpDeposit({
      chainId: ARBITRUM_SEPOLIA,
      amount: 25_000_000n,
      maxFee: 10_000n,
    });

    expect(hash).toBe(TX_HASH);
    expect(chain.log).toEqual([`readSenderState:${ARBITRUM_SEPOLIA}:${address}`, "broadcast"]);
    expect(vault.callsOf("confirmAndSign").map((call) => call.batch)).toEqual([
      [
        {
          kind: "cctpDepositIntent",
          intent: {
            chainId: ARBITRUM_SEPOLIA,
            amount: 25_000_000n,
            maxFee: 10_000n,
            nonce: 7,
            gas: CCTP_DEPOSIT_GAS_LIMIT,
            maxFeePerGas: 200_000_000n,
            maxPriorityFeePerGas: 1n,
          },
        },
      ],
    ]);
    expect(await signer(chain.broadcasts[0]?.raw as Hex)).toBe(address);
  });

  it("sendCctpDeposit 取消 ⇒ 4001，不广播", async () => {
    const { vault, chain, native } = await setup();
    vault.failNext("confirmAndSign", "ERR_VAULT_USER_CANCELED");

    await expect(
      native.sendCctpDeposit({ chainId: ARBITRUM_SEPOLIA, amount: 1n, maxFee: 0n }),
    ).rejects.toBeInstanceOf(UserRejectedRequestError);
    expect(chain.broadcasts).toEqual([]);
  });
});
