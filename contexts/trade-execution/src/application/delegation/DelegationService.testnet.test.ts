import { writeFileSync } from "node:fs";

import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import { createInfoClient, NetworkConfig } from "@sigla/shared-kernel/server";

import { parseAttestationKey } from "../../infrastructure/crypto/agentAuthorizationAttestation";
import { deriveDelegationKek } from "../../infrastructure/crypto/delegationKeyCustody";
import { setup } from "../../infrastructure/sqlite/__fixtures__/tradeExecutionDbHarness";
import { signAgentApprovalForTest } from "../../testing/agentApprovalSigner";
import {
  classifyApprovalRejection,
  createHlAgentApprovalGateway,
} from "../../venues/hl/infrastructure/hlAgentApproval";
import { DelegationService } from "./DelegationService";

// 真 testnet 集成测（SIGLA-1827 AC3 / SIGLA-1829 AC4）：测试钱包签 approveAgent → DelegationService 提交真 HL `/exchange` →
// `extraAgents` 核到 → 实体 active；再走续签 → 撤销 → 撤销后立即重新激活（撞 `User has pending agent removal` 时按退避重提）。
// 默认跳过；打真网要显式开：
//
//   BOT_TESTNET_LIVE=1 DEV_WALLET_PK=<资金钱包私钥> pnpm -F @sigla/bot exec vitest run src/application/delegation/DelegationService.testnet.test.ts
//
// 每次现生成一把一次性 master，从 DEV_WALLET_PK 经 Core `sendAsset`（spot → spot，统一账户只许这条路）打 2 USDC 让它「已入金」
//（HL 对没入金的地址回 `Must deposit before performing actions`）。不碰资金钱包自己的 agent 名额。
// 🔒 私钥只按变量名读，不打印。

const LIVE = process.env["BOT_TESTNET_LIVE"] === "1";
const testnetConfig = new NetworkConfig(null);
testnetConfig.lockNetwork("testnet");
const gatewayDeps = { fetch, info: async () => createInfoClient(testnetConfig) };
const FUNDER_KEY = process.env["DEV_WALLET_PK"];
const TESTNET = "https://api.hyperliquid-testnet.xyz";
/** testnet USDC 的 spot token（`spotMeta` 实读，index 0）。 */
const TESTNET_USDC = "USDC:0xeb62eee3685fc4c43992febcd9e75443";

async function post(path: "exchange" | "info", body: unknown): Promise<unknown> {
  const response = await fetch(`${TESTNET}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.json();
}

/** Core `sendAsset`（user-signed）：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#send-asset */
async function fundFreshMaster(funderKey: `0x${string}`, destination: string): Promise<unknown> {
  const action = {
    type: "sendAsset",
    signatureChainId: "0x66eee",
    hyperliquidChain: "Testnet",
    destination,
    sourceDex: "spot",
    destinationDex: "spot",
    token: TESTNET_USDC,
    amount: "2",
    fromSubAccount: "",
    nonce: Date.now(),
  };
  const signature = await privateKeyToAccount(funderKey).signTypedData({
    domain: {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: 0x66eee,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    },
    types: {
      "HyperliquidTransaction:SendAsset": [
        { name: "hyperliquidChain", type: "string" },
        { name: "destination", type: "string" },
        { name: "sourceDex", type: "string" },
        { name: "destinationDex", type: "string" },
        { name: "token", type: "string" },
        { name: "amount", type: "string" },
        { name: "fromSubAccount", type: "string" },
        { name: "nonce", type: "uint64" },
      ],
    },
    primaryType: "HyperliquidTransaction:SendAsset",
    message: {
      hyperliquidChain: action.hyperliquidChain,
      destination: action.destination,
      sourceDex: action.sourceDex,
      destinationDex: action.destinationDex,
      token: action.token,
      amount: action.amount,
      fromSubAccount: action.fromSubAccount,
      nonce: BigInt(action.nonce),
    },
  });
  return post("exchange", {
    action,
    nonce: action.nonce,
    signature: {
      r: `0x${signature.slice(2, 66)}`,
      s: `0x${signature.slice(66, 130)}`,
      v: Number.parseInt(signature.slice(130, 132), 16),
    },
  });
}

describe.skipIf(!LIVE)("DelegationService × HL testnet", () => {
  it("一次性 master 签 approveAgent → 提交 → userRole 核到 → active；同一请求重提被 HL 拒为地址已占用", async () => {
    if (!FUNDER_KEY) throw new Error("DEV_WALLET_PK is required for the live testnet run");
    const masterKey = generatePrivateKey();
    const master = privateKeyToAccount(masterKey).address.toLowerCase();
    expect(await fundFreshMaster(FUNDER_KEY as `0x${string}`, master)).toMatchObject({
      status: "ok",
    });

    const { repos } = setup(new Date().toISOString());
    const service = new DelegationService({
      repository: repos.delegations,
      ownerId: () => "live-testnet-owner",
      network: "testnet",
      keks: async () => ({
        current: await deriveDelegationKek(
          `1:${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`,
        ),
      }),
      attestation: async () => parseAttestationKey(generatePrivateKey()),
      gateway: createHlAgentApprovalGateway(gatewayDeps),
      sweeps: { arm: async () => undefined, disarm: async () => undefined },
      notifyExpiring: async () => true,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      reportVenueError: (stage, error) => {
        throw new Error(`venue ${stage} failed: ${error instanceof Error ? error.name : "?"}`);
      },
      confirmAttempts: 10,
      confirmIntervalMs: 1_500,
    });

    const issued = await service.issue({ venue: "hl", master });
    if (!issued.ok) throw new Error(issued.error);
    const body = await signAgentApprovalForTest(masterKey, issued.request.request);
    const submitted = await service.submit({
      requestId: issued.request.request.requestId,
      master,
      body,
    });
    expect(submitted).toMatchObject({ ok: true, delegation: { status: "active" } });
    expect(service.activeNetwork("hl")).toBe("testnet");
    // 链上回读：委托地址的 userRole = 本 master 的 agent（另一条独立证据，不经网关）。
    expect(
      await post("info", { type: "userRole", user: issued.request.request.agentAddress }),
    ).toEqual({ role: "agent", data: { user: master } });

    // HL 对存活地址重批回 `Extra agent already used.`（ADR-0188 S4），网关归一成 agent_already_used。
    const replay = await createHlAgentApprovalGateway(gatewayDeps).submit(
      "testnet",
      await signAgentApprovalForTest(masterKey, issued.request.request, { nonce: body.nonce + 1 }),
    );
    expect(replay).toEqual({ ok: false, reason: "agent_already_used" });
  }, 60_000);

  it("续签换 key → 立即撤销顶替到丢弃地址 → 立即重新激活（旧地址注销完才发，不吃 nonce）", async () => {
    if (!FUNDER_KEY) throw new Error("DEV_WALLET_PK is required for the live testnet run");
    const masterKey = generatePrivateKey();
    const master = privateKeyToAccount(masterKey).address.toLowerCase();
    expect(await fundFreshMaster(FUNDER_KEY as `0x${string}`, master)).toMatchObject({
      status: "ok",
    });
    const { repos } = setup(new Date().toISOString());
    // 记下每次 `/exchange` 的结局（只有归一后的码与 action 名字，不含签名）
    const answers: string[] = [];
    const real = createHlAgentApprovalGateway(gatewayDeps);
    const gateway: typeof real = {
      submit: async (network, signed) => {
        // 原样 POST 一次拿 HL 原文（排障用；testnet 一次性地址），结局仍按网关同一套归一
        void network;
        const raw = (await post("exchange", signed)) as { status: string; response?: unknown };
        answers.push(`${signed.action.nonce}:${JSON.stringify(raw)}`);
        return raw.status === "ok"
          ? { ok: true }
          : { ok: false, reason: classifyApprovalRejection(String(raw.response)) };
      },
      listAgents: (network, principal) => real.listAgents(network, principal),
      registered: async (network, address) => {
        const registered = await real.registered(network, address);
        answers.push(`userRole(${address.slice(0, 6)}…)=${registered ? "agent" : "missing"}`);
        return registered;
      },
    };
    const kekSecret = `1:${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`;
    const service = new DelegationService({
      repository: repos.delegations,
      ownerId: () => "live-testnet-owner",
      network: "testnet",
      // 一次性 KEK：整段流程同一把（多次签发要解同一份 DEK）
      keks: async () => ({ current: await deriveDelegationKek(kekSecret) }),
      attestation: async () => parseAttestationKey(generatePrivateKey()),
      gateway,
      sweeps: { arm: async () => undefined, disarm: async () => undefined },
      notifyExpiring: async () => true,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      reportVenueError: (stage, error) => {
        throw new Error(`venue ${stage} failed: ${error instanceof Error ? error.name : "?"}`);
      },
      confirmAttempts: 10,
      confirmIntervalMs: 1_500,
    });
    const botAgents = async () =>
      (
        (await post("info", { type: "extraAgents", user: master })) as {
          address: string;
          name: string;
          validUntil: number;
        }[]
      ).filter((agent) => agent.name.startsWith("sigla-bot"));
    const signAndSubmit = async (
      request: { readonly requestId: string } & Parameters<typeof signAgentApprovalForTest>[1],
    ) =>
      service.submit({
        requestId: request.requestId,
        master,
        body: await signAgentApprovalForTest(masterKey, request),
      });
    const evidence: Record<string, unknown> = { master };
    /** 有签名在退避重提就等到点再巡检，直到收口；回每轮看到的重提次数。期间签发一律 request_in_flight。 */
    const drainRetries = async () => {
      const retries: number[] = [];
      for (let round = 0; round < 8; round += 1) {
        const pending = repos.delegations.openRequest()?.submission ?? null;
        if (pending === null) break;
        retries.push(pending.attempts);
        expect(await service.issue({ venue: "hl", master })).toEqual({
          ok: false,
          error: "request_in_flight",
        });
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, pending.retryAt - Date.now()) + 500),
        );
        await service.sweep();
      }
      return retries;
    };

    // 激活
    const first = await service.issue({ venue: "hl", master });
    if (!first.ok) throw new Error(first.error);
    expect(first.request.request.kind).toBe("activate");
    expect(await signAndSubmit(first.request.request)).toMatchObject({
      ok: true,
      delegation: { status: "active" },
    });
    evidence["activated"] = await botAgents();

    // 续签：换新地址；生效后旧委托 expired(rotated)，链上 sigla-bot 只剩新地址
    const renewal = await service.issue({ venue: "hl", master });
    if (!renewal.ok) throw new Error(renewal.error);
    expect(renewal.request.request.kind).toBe("rotate");
    expect(await signAndSubmit(renewal.request.request)).toMatchObject({
      ok: true,
      delegation: { status: "active" },
    });
    expect(repos.delegations.get(first.delegation.id)).toMatchObject({
      status: "expired",
      endReason: "rotated",
    });
    const afterRotate = await botAgents();
    expect(afterRotate.map((agent) => agent.address.toLowerCase())).toEqual([
      renewal.request.request.agentAddress,
    ]);
    evidence["rotated"] = afterRotate;

    // 撤销：key 当场销毁、停写；续签顶下来的旧地址还在注销 ⇒ DO 等它 missing 后再发；签好顶替到丢弃地址 ⇒ revoked
    const revoke = await service.revoke({ venue: "hl" });
    if (revoke.request === null) throw new Error("no revoke request");
    expect(service.signing("hl")).toBeNull();
    expect(repos.delegations.getSealedKey(renewal.delegation.id)).toBeNull();
    const revokeStarted = Date.now();
    const revoked = await signAndSubmit(revoke.request.request);
    evidence["revokeSubmitMs"] = Date.now() - revokeStarted;
    evidence["revokeSubmit"] = revoked.ok ? revoked.delegation.status : revoked.error;
    evidence["revokePendingRemovalRetries"] = await drainRetries();
    expect(repos.delegations.get(renewal.delegation.id)?.status).toBe("revoked");
    const afterRevoke = await botAgents();
    expect(afterRevoke.map((agent) => agent.address.toLowerCase())).toEqual([
      revoke.request.request.agentAddress,
    ]);
    evidence["revoked"] = afterRevoke;

    // 立即重新激活：被撤销顶下来的旧地址还在异步注销 ⇒ DO 先等它 missing 再发（不吃 nonce）
    const again = await service.issue({ venue: "hl", master });
    if (!again.ok) throw new Error(again.error);
    const reactivateStarted = Date.now();
    const resubmitted = await signAndSubmit(again.request.request);
    evidence["reactivateSubmitMs"] = Date.now() - reactivateStarted;
    evidence["reactivateFirstAnswer"] = resubmitted.ok
      ? resubmitted.delegation.status
      : resubmitted.error;
    const retries = await drainRetries();
    evidence["pendingRemovalRetries"] = retries;
    expect(repos.delegations.get(again.delegation.id)?.status).toBe("active");
    evidence["reactivated"] = await botAgents();
    evidence["answers"] = answers;
    // 证据（地址 / 链上回读 / HL 原文）落盘供票面引用；testnet 一次性地址，无私钥
    const out = process.env["BOT_TESTNET_EVIDENCE"];
    if (out !== undefined) writeFileSync(out, JSON.stringify(evidence, null, 2));
  }, 600_000);
});
