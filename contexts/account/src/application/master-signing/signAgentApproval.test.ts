// 只签不发的 approveAgent 原语（SIGLA-1828）：确认前一次定好整批（服务端钉死的地址 / 名字、builder fee 未批时同批追加），
// 一次 `confirmAndSign`（附 attestation 原样过桥），产出 bot 提交端点要的 `{ action, nonce, signature }`、不碰 `/exchange`；
// builder fee 由本机按确认过的 digest 回放提交。
import { recoverTypedDataAddress, UserRejectedRequestError } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { asAddress, NetworkConfig, normalizeAddress } from "@sigla/shared-kernel";
import type { TypedDataPayload } from "@sigla/wallet";
import { createFakeKeyVault } from "@sigla/wallet/testing";

import { createVaultMasterWallet } from "../../infrastructure/key-vault/vaultMasterWallet";
import { signAgentApproval, type AgentApprovalGrant } from "./signAgentApproval";

const NOW = 1_792_656_060_000;
const AGENT = asAddress("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
const GRANT: AgentApprovalGrant = {
  agentAddress: AGENT,
  agentName: `sigla-bot valid_until ${NOW + 90 * 86_400_000}`,
  attestation: { authorizationJson: '{"requestId":"r1"}', attestation: `0x${"11".repeat(65)}` },
};

function testnet(): NetworkConfig {
  const network = new NetworkConfig(null);
  network.lockNetwork("testnet");
  return network;
}

async function setup(approvedTenthsOfBp: number) {
  const vault = createFakeKeyVault();
  const { address } = await vault.createMnemonic();
  const network = testnet();
  const master = createVaultMasterWallet(vault, address, {
    label: "Local",
    chainId: network.getChainId(),
    transactions: {
      readSenderState: () => Promise.reject(new Error("unused")),
      estimateGas: () => Promise.reject(new Error("unused")),
      broadcast: () => Promise.reject(new Error("unused")),
    },
  });
  const posts: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: { body: string }) => {
      posts.push(JSON.parse(init.body));
      return Promise.resolve(
        new Response(JSON.stringify({ status: "ok", response: { type: "default" } }), {
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  const deps = {
    network,
    info: { maxBuilderFee: () => Promise.resolve(approvedTenthsOfBp) },
    now: () => NOW,
  };
  return { vault, address, master, network, posts, deps };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signAgentApproval", () => {
  it("builder fee 已批 ⇒ 一步批（附 attestation），产出 master 签的 approveAgent 请求体、不提交", async () => {
    const { vault, address, master, network, posts, deps } = await setup(
      testnet().getBuilderFeeTenthsOfBp(),
    );

    const result = await signAgentApproval(deps, master, GRANT);

    const [call] = vault.callsOf("confirmAndSign");
    expect(call?.batch).toHaveLength(1);
    expect(call?.batch[0]).toMatchObject({
      kind: "botAgentApproval",
      attestation: GRANT.attestation,
    });
    expect(result.submitBuilderFee).toBeNull();
    expect(posts).toEqual([]);

    const { action, nonce, signature } = result.approval;
    expect(action).toEqual({
      type: "approveAgent",
      signatureChainId: `0x${network.getChainId().toString(16)}`,
      hyperliquidChain: "Testnet",
      agentAddress: AGENT,
      agentName: GRANT.agentName,
      nonce: NOW,
    });
    expect(nonce).toBe(NOW);
    const signer = await recoverTypedDataAddress({
      domain: {
        name: "HyperliquidSignTransaction",
        version: "1",
        chainId: network.getChainId(),
        verifyingContract: "0x0000000000000000000000000000000000000000",
      },
      types: {
        "HyperliquidTransaction:ApproveAgent": [
          { name: "hyperliquidChain", type: "string" },
          { name: "agentAddress", type: "address" },
          { name: "agentName", type: "string" },
          { name: "nonce", type: "uint64" },
        ],
      },
      primaryType: "HyperliquidTransaction:ApproveAgent",
      message: {
        hyperliquidChain: "Testnet",
        agentAddress: AGENT,
        agentName: GRANT.agentName,
        nonce: BigInt(NOW),
      },
      signature: { r: signature.r, s: signature.s, v: BigInt(signature.v) },
    });
    expect(normalizeAddress(signer)).toBe(address);
  });

  it("builder fee 未批 ⇒ 同批追加（下一个 nonce），本机只按确认过的那份提交", async () => {
    const { vault, master, network, posts, deps } = await setup(0);

    const result = await signAgentApproval(deps, master, GRANT);

    const batch = vault.callsOf("confirmAndSign")[0]?.batch ?? [];
    expect(batch.map((step) => step.kind)).toEqual(["botAgentApproval", "typedData"]);
    const fee = batch[1] as { typedData: TypedDataPayload };
    expect(fee.typedData.primaryType).toBe("HyperliquidTransaction:ApproveBuilderFee");
    expect(fee.typedData.message).toMatchObject({
      builder: network.getBuilderAddress().toLowerCase(),
      maxFeeRate: network.getBuilderMaxFeeRate(),
      nonce: NOW + 1,
    });
    expect(posts).toEqual([]);

    await result.submitBuilderFee?.();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      action: { type: "approveBuilderFee", nonce: NOW + 1 },
      nonce: NOW + 1,
    });
  });

  it("撤销（skipBuilderFee）⇒ 即使 builder fee 未批也只签 approveAgent 一步", async () => {
    const { vault, master, deps } = await setup(0);

    const result = await signAgentApproval(deps, master, { ...GRANT, skipBuilderFee: true });

    const batch = vault.callsOf("confirmAndSign")[0]?.batch ?? [];
    expect(batch.map((step) => step.kind)).toEqual(["botAgentApproval"]);
    expect(result.submitBuilderFee).toBeNull();
  });

  it("原生面取消 ⇒ UserRejectedRequestError，什么都不产出", async () => {
    const { vault, master, deps } = await setup(0);
    vault.failNext("confirmAndSign", "ERR_VAULT_USER_CANCELED");

    await expect(signAgentApproval(deps, master, GRANT)).rejects.toBeInstanceOf(
      UserRejectedRequestError,
    );
  });

  it("master 没有原生确认面 ⇒ 拒（不退回逐签）", async () => {
    const { master, deps } = await setup(0);
    const { nativeConfirmation: _native, ...withoutNative } = master;

    await expect(signAgentApproval(deps, withoutNative, GRANT)).rejects.toThrow(
      /no native confirmation/,
    );
  });
});
