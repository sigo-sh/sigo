import { describe, expect, it } from "vitest";

import type { HlUserSignedTypedData } from "../../domain/sign-requests/phoneSignPayload";
import {
  approvePhonePairing,
  type PhonePairingDeps,
  type PreparedPairingAction,
} from "./phonePairing";

const WALLET = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const AGENT = { address: "0x3c9100000000000000000000000000000000b07e", name: "sigla-k7q2mx" };
const NOW = 1_790_000_000_000;
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as const;
const R = `0x${"11".repeat(32)}`;
const S = `0x${"22".repeat(32)}`;

function typedData(primary: string, message: Record<string, unknown>): HlUserSignedTypedData {
  return {
    domain: {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: 421614,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    },
    types: {},
    primaryType: `HyperliquidTransaction:${primary}`,
    message: { hyperliquidChain: "Testnet", ...message },
  };
}

const REPLACE = { sessionId: "old-mac", deviceLabel: "Chrome on macOS", agentName: "sigla-oldmac" };

function fakeDeps(options: { approveError?: Error; approvedName?: string } = {}) {
  const calls: { approve: unknown[]; signed: unknown[]; prepared: unknown[] } = {
    approve: [],
    signed: [],
    prepared: [],
  };
  const deps: PhonePairingDeps = {
    now: () => NOW,
    createChallenge: () =>
      Promise.resolve({
        challengeId: "c1",
        message: "sigla wants you to sign in",
        expiresAt: "2026-10-01T00:05:00.000Z",
      }),
    prepareActions: (wallet, steps) => {
      calls.prepared.push({ wallet, steps });
      return Promise.resolve(
        steps.map((step, i): PreparedPairingAction =>
          step.type === "approveAgent"
            ? typedData("ApproveAgent", {
                agentAddress: step.agentAddress,
                agentName: step.agentName,
                nonce: NOW + i,
              })
            : typedData("ApproveBuilderFee", {
                maxFeeRate: "0.05%",
                builder: "0x1",
                nonce: NOW + i,
              }),
        ),
      );
    },
    signBatch: (wallet, login, actions) => {
      calls.signed.push({ wallet, login, count: actions.length });
      return Promise.resolve({ login: SIG, actions: actions.map(() => SIG) });
    },
    approve: (input) => {
      calls.approve.push(input);
      if (options.approveError) return Promise.reject(options.approveError);
      return Promise.resolve({ agentName: options.approvedName ?? AGENT.name });
    },
  };
  return { deps, calls };
}

const BASE = {
  pairingId: "p1",
  scanTicket: "t1",
  wallet: WALLET,
  agent: AGENT,
  replace: null,
} as const;

describe("approvePhonePairing", () => {
  it("已入金且缺 builder fee：一批签 siweLogin + 设备 agent（30 天）+ builder fee，已签 action 原样交给 server 中继", async () => {
    const { deps, calls } = fakeDeps();
    const result = await approvePhonePairing(deps, {
      ...BASE,
      readiness: { funded: true, builderFeeApproved: false },
    });
    expect(result).toEqual({ agentName: AGENT.name, tradingEnabled: true });
    expect(calls.prepared).toEqual([
      {
        wallet: WALLET,
        steps: [
          {
            type: "approveAgent",
            agentAddress: AGENT.address,
            agentName: `${AGENT.name} valid_until ${NOW + 30 * 86_400_000}`,
          },
          { type: "approveBuilderFee" },
        ],
      },
    ]);
    expect(calls.signed).toEqual([
      {
        wallet: WALLET,
        login: { message: "sigla wants you to sign in", challengeId: "c1" },
        count: 2,
      },
    ]);
    expect(calls.approve).toEqual([
      {
        pairingId: "p1",
        scanTicket: "t1",
        challengeId: "c1",
        signature: SIG,
        actions: [
          {
            action: {
              type: "approveAgent",
              signatureChainId: "0x66eee",
              hyperliquidChain: "Testnet",
              agentAddress: AGENT.address,
              agentName: `${AGENT.name} valid_until ${NOW + 30 * 86_400_000}`,
              nonce: NOW,
            },
            nonce: NOW,
            signature: { r: R, s: S, v: 27 },
          },
          {
            action: {
              type: "approveBuilderFee",
              signatureChainId: "0x66eee",
              hyperliquidChain: "Testnet",
              maxFeeRate: "0.05%",
              builder: "0x1",
              nonce: NOW + 1,
            },
            nonce: NOW + 1,
            signature: { r: R, s: S, v: 27 },
          },
        ],
      },
    ]);
  });

  it("未入金账户只签 siweLogin：HL 拒零资产地址的 approveAgent，开启交易留给入金后的待签请求", async () => {
    const { deps, calls } = fakeDeps();
    const result = await approvePhonePairing(deps, {
      ...BASE,
      readiness: { funded: false, builderFeeApproved: false },
    });
    expect(result).toEqual({ agentName: AGENT.name, tradingEnabled: false });
    expect(calls.prepared).toEqual([]);
    expect(calls.signed).toEqual([
      {
        wallet: WALLET,
        login: { message: "sigla wants you to sign in", challengeId: "c1" },
        count: 0,
      },
    ]);
    expect(calls.approve).toMatchObject([{ actions: [] }]);
  });

  it("满额顶掉扫码时定下的旧电脑：新 agent 沿用旧设备的名字同名重批，approve 不再自报顶替对象", async () => {
    const { deps, calls } = fakeDeps({ approvedName: "sigla-oldmac" });
    const result = await approvePhonePairing(deps, {
      ...BASE,
      replace: REPLACE,
      readiness: { funded: true, builderFeeApproved: true },
    });
    expect(result).toEqual({ agentName: "sigla-oldmac", tradingEnabled: true });
    expect(calls.prepared).toMatchObject([
      {
        steps: [
          { type: "approveAgent", agentName: expect.stringMatching(/^sigla-oldmac valid_until /) },
        ],
      },
    ]);
    expect(calls.approve[0]).not.toHaveProperty("replaceSessionId");
  });

  it("server 回的生效 agent 名与手机签的不符：不冒充成功", async () => {
    const { deps } = fakeDeps({ approvedName: "sigla-zzzzzz" });
    await expect(
      approvePhonePairing(deps, { ...BASE, readiness: { funded: true, builderFeeApproved: true } }),
    ).rejects.toThrow(/agent name/);
  });
});
