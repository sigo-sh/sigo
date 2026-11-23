/**
 * 「测试替手机」（ADR-0207 §7，ADR-0050 层二）：测试代码用测试 PK 扮演已登录的 Sigla App，调**真实**的配对与
 * 手机待签请求端点——server 路径真跑，Web 端走真实扫码登录面。被替掉的只有手机上的原生确认面 + 金库签名。
 *
 * 签名内容与手机同源：配对批次走 `@sigla/users` 的 `approvePhonePairing`（同一组步骤与有效期），HL typed data
 * 由 SDK 干跑截取（`captureUserSignedAction`），待签请求按 `decodePhoneSignPayload` 契约逐条签。
 * 🔒 私钥只在 Node 侧；不进浏览器、不打印。
 */
import { readFileSync } from "node:fs";

import { parseSignature, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { builderFeeField, captureUserSignedAction } from "@sigla/account/shell";
import { CLIENT_APP_VERSION_HEADER } from "@sigla/client-version";
import {
  asAddress,
  createExchangeClient,
  createInfoClient,
  NetworkConfig,
} from "@sigla/shared-kernel";
import type { AttestedAgentAuthorization } from "@sigla/trade-execution";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";
import {
  type PairingActionStep,
  type PairingReplace,
  type PhonePairingResult,
  type SignRequestKind,
} from "@sigla/users";
import { approvePhonePairing, signedExchangeBody } from "@sigla/users/shell";
import { decodePhoneSignPayload } from "@sigla/users/testing";

/**
 * 替身以 iOS 原生客户端身份打 Worker（最低客户端版本闸，ADR-0319 §6）：报 testnet 线本身——恒在支持范围内，线抬了也跟着走。
 */
const PHONE_VERSION_HEADER = {
  [CLIENT_APP_VERSION_HEADER]: `ios/${
    (
      JSON.parse(
        readFileSync(
          new URL("../../../../packages/client-version/policy.json", import.meta.url),
          "utf8",
        ),
      ) as { testnet: { ios: string } }
    ).testnet.ios
  }`,
};

export interface PhoneStandInOptions {
  /** 被测 server 的 origin（本地 wrangler：`http://localhost:8787`）。 */
  readonly apiOrigin: string;
  readonly privateKey: Hex;
}

interface ScanView {
  readonly scanTicket: string;
  readonly agent: { readonly address: string; readonly name: string };
  /** 满额时 server 定下的顶替对象（ADR-0208 §4）。 */
  readonly replace: PairingReplace | null;
  readonly noRoom: boolean;
}

interface PendingRequest {
  readonly requestId: string;
  readonly kind: SignRequestKind;
  readonly payload: unknown;
}

export function createPhoneStandIn({ apiOrigin, privateKey }: PhoneStandInOptions) {
  // 替身是独立 Node 进程，自持网络实例（壳的平台运行时不进 e2e，ADR-0323 §3）。
  const networkConfig = new NetworkConfig(null);
  networkConfig.lockNetwork("testnet");
  const account = privateKeyToAccount(privateKey);
  const master = asAddress(account.address);
  const info = createInfoClient(networkConfig);
  // 授权口径 = 下单实际带的 builder 字段（ADR-0323 §4 单点）
  const orderBuilder = builderFeeField(networkConfig, { venue: "perp", side: "buy" });
  let token: string | null = null;

  async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
    const response = await fetch(`${apiOrigin}/api/user/v1${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...PHONE_VERSION_HEADER,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(`${method} ${path} → ${response.status} ${text.slice(0, 200)}`);
      Object.assign(error, { status: response.status, body: text });
      throw error;
    }
    return (text === "" ? undefined : JSON.parse(text)) as T;
  }

  async function challenge() {
    return call<{ challengeId: string; message: string }>("/auth/challenges", "POST", {
      walletAddress: account.address,
    });
  }

  async function signAction(step: PairingActionStep | { readonly type: "raw" }, nonce: number) {
    return captureUserSignedAction(master, networkConfig, (wallet) => {
      const exchange = createExchangeClient(networkConfig, { wallet, nonceManager: () => nonce });
      if (step.type === "approveAgent")
        return exchange.approveAgent({
          agentAddress: asAddress(step.agentAddress),
          agentName: step.agentName,
        });
      return exchange.approveBuilderFee({
        maxFeeRate: networkConfig.getBuilderMaxFeeRate(),
        builder: orderBuilder.b,
      });
    });
  }

  async function readiness() {
    const [role, builders, maxFee] = await Promise.all([
      info.userRole({ user: master }),
      info.approvedBuilders({ user: master }),
      info.maxBuilderFee({ user: master, builder: orderBuilder.b }),
    ]);
    const builder = orderBuilder.b.toLowerCase();
    return {
      funded: role.role !== "missing",
      builderFeeApproved:
        builders.some((item) => item.toLowerCase() === builder) && maxFee >= orderBuilder.f,
    };
  }

  const signatureOf = async (typedData: Parameters<typeof account.signTypedData>[0]) => {
    const { r, s, v } = parseSignature(await account.signTypedData(typedData));
    return { r, s, v: Number(v) };
  };

  return {
    address: master,
    /** 手机登录 Sigla（mobile 会话）。 */
    async login(): Promise<void> {
      const { challengeId, message } = await challenge();
      const signature = await account.signMessage({ message });
      token = (
        await call<{ accessToken: string }>("/auth/session", "POST", { challengeId, signature })
      ).accessToken;
    },
    scan: (pairingId: string) => call<ScanView>(`/pairings/${pairingId}/scan`, "POST", {}),
    /** 手机在确认窗取消（Web 收到 `declined` 自动换码）。 */
    decline: (pairingId: string, scan: ScanView) =>
      call(`/pairings/${pairingId}/decline`, "POST", { scanTicket: scan.scanTicket }),
    /**
     * 原生确认窗一次签完整批（已入金 = siweLogin + 设备 agent + 缺时 builder fee；未入金只签 siweLogin）。
     * 满额时按扫码响应里 server 定的顶替对象同名顶替。
     */
    async approve(pairingId: string, scan: ScanView): Promise<PhonePairingResult> {
      let nonce = Date.now();
      return approvePhonePairing(
        {
          now: Date.now,
          createChallenge: () => challenge() as never,
          prepareActions: (_wallet, steps) =>
            Promise.all(steps.map((step) => signAction(step, (nonce += 1)))) as never,
          signBatch: async (_wallet, login, actions) => ({
            login: await account.signMessage({ message: login.message }),
            actions: await Promise.all(
              actions.map((typedData) => account.signTypedData(typedData as never)),
            ),
          }),
          approve: ({ pairingId: _id, ...body }) =>
            call<{ agentName: string }>(`/pairings/${pairingId}/approve`, "POST", body),
        },
        {
          pairingId,
          scanTicket: scan.scanTicket,
          wallet: account.address.toLowerCase(),
          agent: scan.agent,
          replace: scan.replace,
          readiness: await readiness(),
        },
      );
    },
    /** 本人设备会话（同 App 设备页的读）。 */
    sessions: async () =>
      (
        await call<{
          items: {
            sessionId: string;
            client: string;
            agentName: string | null;
            agentAddress: string | null;
            endedAt: string | null;
            expiresAt: string;
          }[];
        }>("/me/sessions", "GET")
      ).items,
    /**
     * 手机设备页「Log out」一台电脑（与 App `logOutComputers` 同路径）：同名短效 approveAgent 指向无人持有的地址，
     * 一次签 → 立即结束会话（踢下线）→ 交 server 串行中继。
     */
    async logOutComputer(sessionId: string): Promise<void> {
      const target = (await this.sessions()).find((item) => item.sessionId === sessionId);
      if (!target?.agentName) throw new Error("computer session not found");
      const nonce = Date.now();
      const nobody = privateKeyToAccount(generatePrivateKey()).address;
      const typedData = await captureUserSignedAction(master, networkConfig, (wallet) =>
        createExchangeClient(networkConfig, { wallet, nonceManager: () => nonce }).approveAgent({
          agentAddress: asAddress(nobody),
          agentName: `${target.agentName} valid_until ${nonce + 60 * 60 * 1000}`,
        }),
      );
      const raw = await account.signTypedData(typedData as never);
      await call(`/me/sessions/${sessionId}`, "DELETE");
      await call("/me/agent-removals", "POST", {
        items: [{ sessionId, request: signedExchangeBody(typedData as never, raw) }],
      });
    },
    pending: async () =>
      (await call<{ items: PendingRequest[] }>("/me/sign-requests", "GET")).items,
    /** 按手机端契约解开并签；撤销设备签完交 server 串行中继（与 App 同路径）。 */
    async sign(request: PendingRequest): Promise<void> {
      const decoded = decodePhoneSignPayload(request.kind, request.payload);
      if (!decoded.ok) throw new Error(`payload rejected: ${decoded.reason}`);
      const signatures = await Promise.all(
        decoded.actions.map((typedData) => signatureOf(typedData as never)),
      );
      if (request.kind === "revokeDevice") {
        // 与 App 同路径（`approvePhoneSignRequest`）：先结束还登着的会话（踢下线），再一次交中继。
        const sessions = await this.sessions();
        const targets = decoded.summary.map((summary) => {
          const target = sessions.find(
            (item) => summary.type === "approveAgent" && item.agentName === summary.agentName,
          );
          if (!target) throw new Error("revoke target session not found");
          return target;
        });
        for (const target of targets)
          if (target.endedAt === null && Date.parse(target.expiresAt) > Date.now())
            await call(`/me/sessions/${target.sessionId}`, "DELETE");
        const raws = await Promise.all(
          decoded.actions.map((typedData) => account.signTypedData(typedData as never)),
        );
        await call("/me/agent-removals", "POST", {
          items: targets.map((target, index) => ({
            sessionId: target.sessionId,
            request: signedExchangeBody(decoded.actions[index]!, raws[index]!),
          })),
        });
      }
      await call(`/me/sign-requests/${request.requestId}/signature`, "POST", { signatures });
    },
    /**
     * bot 委托授权（SIGLA-1830）：照 attested 原文签 `sigla-bot` 的 approveAgent，与 App 同序——先用签名结掉待签请求
     *（过期 / 已取消即在此失败，DO 不交），再交回 bot 所有者 DO。builder fee 假定已批（测试账户已批过）。
     */
    async signBotDelegation(request: PendingRequest, executionOrigin: string): Promise<unknown> {
      const { authorization } = request.payload as { authorization: AttestedAgentAuthorization };
      const signed = await signAgentApprovalForTest(privateKey, authorization.request);
      await call(`/me/sign-requests/${request.requestId}/signature`, "POST", {
        signatures: [signed.signature],
      });
      const response = await fetch(
        `${executionOrigin}/v1/delegations/requests/${authorization.request.requestId}/submit`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token ?? ""}`,
            ...PHONE_VERSION_HEADER,
          },
          body: JSON.stringify(signed),
        },
      );
      return { status: response.status, body: (await response.json()) as unknown };
    },
    reject: (request: PendingRequest) =>
      call(`/me/sign-requests/${request.requestId}/rejection`, "POST", {}),
    /** 等一条指定种类的待签请求出现。 */
    async waitFor(kind: SignRequestKind, timeoutMs = 60_000): Promise<PendingRequest> {
      const deadline = Date.now() + timeoutMs;
      let seen: readonly PendingRequest[] = [];
      while (Date.now() < deadline) {
        seen = await this.pending();
        const found = seen.find(
          (item) => item.kind === kind && (item as { status?: string }).status !== "signed",
        );
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      const kinds = seen.map((item) => item.kind).join(",");
      throw new Error(
        `no ${kind} sign request within ${timeoutMs}ms (pending: ${kinds || "none"})`,
      );
    },
  };
}
