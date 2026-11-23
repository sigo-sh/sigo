/* eslint-disable @typescript-eslint/require-await -- 内存替身：异步端口（`HlOrderGateway` / `AgentApprovalGateway` 等）的同步实现，原在 __fixtures__ 下不跑 type-aware 规则 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { OwnerStorage } from "@sigla/do-sqlite";

import {
  DelegationService,
  type DelegationServiceDeps,
} from "../application/delegation/DelegationService";
import type { Delegation } from "../domain/entities/delegation";
import type { BotAgentAuthorization } from "../domain/value-objects/agentAuthorization";
import { parseAttestationKey } from "../infrastructure/crypto/agentAuthorizationAttestation";
import { deriveDelegationKek } from "../infrastructure/crypto/delegationKeyCustody";
import type { DelegationRepository } from "../infrastructure/sqlite/repositories/DelegationRepository";
import type {
  AgentApprovalGateway,
  AgentApprovalSubmitResult,
  SignedAgentApproval,
} from "../venues/hl/infrastructure/hlAgentApproval";
import {
  FAKE_MASTER_ADDRESS,
  FAKE_MASTER_PRIVATE_KEY,
  signAgentApprovalForTest as signApproval,
} from "./agentApprovalSigner";

// 委托授权服务测试的主缝（SIGLA-1827 / 1829）：真 schema + 真仓储 + 真信封加密 + 真 EIP-712，只把 HL 换成内存网关、时钟可拨。
export const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const KEK_SECRET = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))}`;
export const ATTESTATION_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
/** 委托 key 的测试 seam：已知私钥，才能断言日志 / 响应 / 存储里没有它。 */
export const DELEGATE_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";
export const DELEGATE_ADDRESS = privateKeyToAccount(DELEGATE_KEY).address.toLowerCase();

let nonceSeq = 0;

/** 手机签名替身；nonce 默认取签发时刻 + 1 s 再逐次 +1（同一账户 nonce 不能重用）（测试时钟是拨出来的，不能用真 `Date.now()`）。 */
export function signAgentApprovalForTest(
  privateKey: `0x${string}`,
  request: BotAgentAuthorization,
  options: { readonly nonce?: number; readonly agentAddress?: string } = {},
) {
  nonceSeq += 1;
  return signApproval(privateKey, request, {
    nonce: request.issuedAt + 1_000 + nonceSeq,
    ...options,
  });
}

/**
 * 内存版 HL：named agent 按名字基名顶替（ADR-0188 S4），`extraAgents` 原样含过期项（S1）；被顶下来的地址异步注销
 *（`removalReads` 次 `registered` 读之后才 missing），注销期间同账户再顶替回 `User has pending agent removal`，且被拒的
 * nonce 一样记为已用（SIGLA-1829 spike）。
 */
export class FakeGateway implements AgentApprovalGateway {
  readonly submitted: SignedAgentApproval[] = [];
  /** master 名下的 named agent：address → { 基名, validUntil }。 */
  readonly agents = new Map<
    string,
    { readonly name: string; readonly validUntil: number | null }
  >();
  /** 还在注销的旧地址 → 还要被读几次才变 missing。 */
  readonly removing = new Map<string, number>();
  /** 新被顶下来的地址要读几次才注销完（0 = 立刻）。 */
  removalReads = 0;
  readonly usedNonces = new Set<number>();
  answer: AgentApprovalSubmitResult | "throw" = { ok: true };
  /** 先按序吐这些答复，吐完再按链上模型答。 */
  readonly answers: (AgentApprovalSubmitResult | "throw")[] = [];
  listFails = false;
  /** submit 在途时插一段（模拟 `/exchange` 往返期间别的请求 / 巡检进来）。 */
  duringSubmit: (() => Promise<void>) | null = null;
  /** HL 收下后过几次 `listAgents` 才查得到（模拟异步落账）。 */
  lagReads = 0;

  async submit(_network: "mainnet" | "testnet", signed: SignedAgentApproval) {
    this.submitted.push(signed);
    if (this.duringSubmit) await this.duringSubmit();
    const queued = this.answers.shift();
    const answer = queued ?? this.modelAnswer(signed);
    if (answer === "throw") throw new Error("network down");
    this.usedNonces.add(signed.nonce);
    if (answer.ok) this.replace(signed);
    return answer;
  }

  private modelAnswer(signed: SignedAgentApproval): AgentApprovalSubmitResult | "throw" {
    if (this.answer !== "throw" && !this.answer.ok) return this.answer;
    if (this.answer === "throw") return "throw";
    if (this.usedNonces.has(signed.nonce)) return { ok: false, reason: "rejected" };
    if ([...this.removing.values()].some((reads) => reads > 0))
      return { ok: false, reason: "pending_agent_removal" };
    return { ok: true };
  }

  private replace(signed: SignedAgentApproval) {
    const [name, suffix] = signed.action.agentName.split(" valid_until ");
    for (const [address, agent] of this.agents)
      if (agent.name === name) {
        this.agents.delete(address);
        if (this.removalReads > 0) this.removing.set(address, this.removalReads);
      }
    this.agents.set(signed.action.agentAddress.toLowerCase(), {
      name: name!,
      validUntil: suffix === undefined ? null : Number(suffix),
    });
  }

  async listAgents(_network: "mainnet" | "testnet", principal: string) {
    if (this.listFails) throw new Error("info down");
    if (principal.toLowerCase() !== FAKE_MASTER_ADDRESS) return [];
    if (this.lagReads > 0) {
      this.lagReads -= 1;
      return [];
    }
    return [...this.agents].map(([address, agent]) => ({ address, ...agent }));
  }

  async registered(_network: "mainnet" | "testnet", address: string) {
    if (this.agents.has(address)) return true;
    const reads = this.removing.get(address) ?? 0;
    if (reads <= 0) return false;
    this.removing.set(address, reads - 1);
    return true;
  }

  /** 直接在链上登记一个 agent（模拟「HL 已收下、只是网络断了没回」）。 */
  list(address: string, validUntil: number | null = null) {
    this.agents.set(address, { name: "sigla-bot", validUntil });
  }

  /** 让还在注销的地址立刻注销完。 */
  finishRemovals() {
    this.removing.clear();
  }
}

/**
 * 委托服务所在的那份存储（时钟从 2026-10-31T00:00Z 起）：本 context 的测试只开自己的表；组合根的主缝测试（bot 的写管线夹具）传整份
 * 所有者库进来，委托与审批 / Run 同库。
 */
export interface DelegationHarnessDb<
  R extends { readonly delegations: DelegationRepository },
  S extends OwnerStorage = OwnerStorage,
> {
  readonly repos: R;
  readonly storage: S;
  readonly advance: (ms: number) => void;
}

export function harness<
  R extends { readonly delegations: DelegationRepository },
  S extends OwnerStorage,
>(db: DelegationHarnessDb<R, S>, overrides: Partial<DelegationServiceDeps> = {}) {
  const { repos, advance, storage } = db;
  let clock = new Date("2026-10-31T00:00:00.000Z");
  const gateway = new FakeGateway();
  const armed: (number | null)[] = [];
  const venueErrors: string[] = [];
  const notices: string[] = [];
  let noticeOk = true;
  const keys: `0x${string}`[] = [DELEGATE_KEY];
  const service = new DelegationService({
    repository: repos.delegations,
    ownerId: () => OWNER,
    network: "testnet",
    keks: async () => ({ current: await deriveDelegationKek(KEK_SECRET) }),
    attestation: async () => parseAttestationKey(ATTESTATION_KEY),
    gateway,
    sweeps: {
      arm: async (at) => {
        armed.push(at);
      },
      disarm: async () => {
        armed.push(null);
      },
    },
    now: () => clock,
    newId: () => crypto.randomUUID(),
    // 等待 = 拨钟（提交端点当场等注销那段要靠它前进）
    sleep: async (ms: number) => {
      tick(ms);
    },
    // 第一把是已知私钥（断言 key 材料不外泄），之后每次新生成（地址 UNIQUE、永不复用）
    generateKey: () => keys.shift() ?? generatePrivateKey(),
    notifyExpiring: async (delegation: Delegation) => {
      notices.push(delegation.id);
      return noticeOk;
    },
    reportVenueError: (stage, error) => {
      venueErrors.push(`${stage}:${error instanceof Error ? error.message : "?"}`);
    },
    ...overrides,
  });
  const tick = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
    advance(ms);
  };
  return {
    service,
    gateway,
    repos,
    storage,
    /** 当前测试时钟（仓储与委托服务共用）。 */
    now: () => clock,
    armed,
    venueErrors,
    notices,
    tick,
    failNotices: (fail: boolean) => {
      noticeOk = !fail;
    },
  };
}

export async function issued(h: Pick<DelegationHarness, "service">) {
  const result = await h.service.issue({ venue: "hl", master: FAKE_MASTER_ADDRESS.toUpperCase() });
  if (!result.ok) throw new Error(result.error);
  return result;
}

/** 手机签好并交回一份请求。 */
export async function signAndSubmit(
  h: Pick<DelegationHarness, "service">,
  request: BotAgentAuthorization,
) {
  return h.service.submit({
    requestId: request.requestId,
    master: FAKE_MASTER_ADDRESS,
    body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request),
  });
}

/** 签发 + 提交，回到 active。 */
export async function activated(h: Pick<DelegationHarness, "service">) {
  const { request } = await issued(h);
  const result = await signAndSubmit(h, request.request);
  if (!result.ok || result.delegation.status !== "active") throw new Error("not active");
  return result.delegation;
}

export type DelegationHarness = ReturnType<typeof harness>;
/* eslint-enable @typescript-eslint/require-await -- 与文件头的 disable 成对。 */
