import type { ToolNetwork } from "@sigla/agent-tooling";

import {
  nextDelegation,
  unsubmittedSettlement,
  type Delegation,
  type DelegationEvent,
} from "../../domain/entities/delegation";
import {
  agentListedLive,
  HL_BOT_AGENT_NAME,
  type AttestedAgentAuthorization,
} from "../../domain/value-objects/agentAuthorization";
import type {
  DelegationRepository,
  OpenAgentAuthorization,
} from "../../infrastructure/sqlite/repositories/DelegationRepository";
import {
  SignedAgentApprovalSchema,
  verifyAgentApproval,
  type AgentApprovalGateway,
  type AgentApprovalMismatch,
  type AgentApprovalSubmitResult,
  type SignedAgentApproval,
} from "../../venues/hl/infrastructure/hlAgentApproval";
import type { DelegationKeys } from "./delegationKeys";

export type SubmitDelegationError =
  | "invalid_payload"
  | "request_not_found"
  | "request_expired"
  | "already_submitted"
  | AgentApprovalMismatch
  | "venue_unavailable"
  | Extract<AgentApprovalSubmitResult, { ok: false }>["reason"];

export type SubmitDelegationResult =
  | { readonly ok: true; readonly delegation: Delegation }
  | {
      readonly ok: false;
      readonly error: SubmitDelegationError;
      readonly delegation?: Delegation;
      /** `agent_already_used`：旧 key 已作废，服务端已重签发同 kind 的新请求（新地址），手机照它重签。 */
      readonly reissued?: AttestedAgentAuthorization;
      /** `pending_agent_removal`：这一刻（epoch ms）之后才收同一份请求的重签。 */
      readonly retryAt?: number;
      /** HL 原文。只给运营日志，路由不得写进响应。 */
      readonly detail?: string;
    };

export interface DelegationSubmissionDeps {
  readonly repository: DelegationRepository;
  readonly gateway: AgentApprovalGateway;
  readonly keys: DelegationKeys;
  readonly now: () => Date;
  readonly confirmAttempts?: number;
  readonly confirmIntervalMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly reportVenueError: (stage: "submit" | "confirm", error: unknown) => void;
}

const DEFAULT_CONFIRM_ATTEMPTS = 3;
const DEFAULT_CONFIRM_INTERVAL_MS = 1_000;
/**
 * `User has pending agent removal`（ADR-0188 §2.4 步骤 6，SIGLA-1829 spike `docs/spikes/bot-delegation-pending-removal/`）：
 * 被顶替的旧地址异步注销（testnet 实测 ≈ 8 s，完成即 `userRole` 变 missing），期间同账户再顶替会被拒**且吃掉 nonce**——
 * 同一份签名不能重发。故 DO 顶替前先核上一次被顶下来的地址已 missing：没注销完就把签名扣着不发，提交当场最多等
 * `HOLD_INLINE_MS`，还没好就交给巡检按 min(1 min × 2^(n−1), 10 min) 退避，最多 `MAX_SUBMIT_RETRIES` 轮（≈ 35 min）仍不行就放弃
 *（激活 / 续签判被拒、撤销照样落 revoked）。HL 仍回 pending（别处的顶替，DO 看不见）⇒ nonce 已没，请求挡到退避点再收重签。
 */
export const MAX_SUBMIT_RETRIES = 6;
const HOLD_INLINE_MS = 20_000;
const HOLD_POLL_MS = 2_000;
/** 被顶下来的地址最多盯这么久：盖住整段退避（≈ 35 min），过了就不再拦（免得一个异常地址把后续顶替永远卡住）。 */
const REMOVAL_WATCH_MAX_MS = 60 * 60_000;
const RETRY_BASE_MS = 60_000;
const RETRY_CAP_MS = 10 * 60_000;

export function submitRetryDelayMs(attempt: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** (attempt - 1), RETRY_CAP_MS);
}

/** 链上核实一份已提交委托的结局：`agent` 已生效 · `not_agent` 明确不在 · `failed` 核链本身失败。 */
export type AgentProbe = "agent" | "not_agent" | "failed";

/** 一次 `/exchange` 的结局（提交端点与巡检代发共用）：网络失败 = 结果未知。 */
type SubmitAnswer = AgentApprovalSubmitResult | { readonly ok: false; readonly reason: "unknown" };

/** 落一次状态迁移（domain `nextDelegation` 判合法性；乐观并发：被先改了就回 null）。 */
export function applyDelegationEvent(
  repository: DelegationRepository,
  delegation: Delegation,
  event: DelegationEvent,
): Delegation | null {
  const next = nextDelegation(delegation, event);
  if (next === null) return null;
  return repository.transition(delegation.id, delegation.status, next);
}

/**
 * 把手机交回的签名送到 HL 并推进状态（SIGLA-1827 / 1829，ADR-0188 §2.4 步骤 6）。只供 `DelegationService` 在所有者 DO 的
 * 互斥区内调用，不自己加锁、不挂巡检（调用方 rearm）。
 *
 * - 先过闸：本所有者上一次顶替下来的地址还登记着（= 还在注销）⇒ 签名扣着不发，交巡检退避（见 `MAX_SUBMIT_RETRIES`）。
 * - 收下 ⇒ 激活 / 续签进 submitted，`extraAgents` 见新地址（自己按 `validUntil > now` 过滤）⇒ active；续签的旧委托随之
 *   `expired(rotated)`、销毁旧 key。撤销收下 ⇒ revoked。
 * - `Extra agent already used` ⇒ 这把 key 作废，并重签发同 kind 的新请求一并返回（地址不复用）。
 * - HL 仍回 pending（nonce 已没）⇒ 请求退回 requested（撤销仍 revoking），挡到退避点再收重签。
 * - 其它拒绝：请求回到 requested、可重签；撤销照样落 revoked（key 早已销毁）。
 * - 网络失败 = 结果未知 ⇒ 激活 / 续签记 submitted 交巡检核链；撤销落 revoked。
 */
export class DelegationSubmission {
  private readonly deps: DelegationSubmissionDeps;

  constructor(deps: DelegationSubmissionDeps) {
    this.deps = deps;
  }

  /** 按 requestId 找未完结请求及其委托；请求的 master 要与会话一致。 */
  findOpen(
    requestId: string,
    master: string,
  ): { readonly open: OpenAgentAuthorization; readonly delegation: Delegation } | null {
    const open = this.deps.repository.openRequest();
    if (
      open === null ||
      open.attested.request.requestId !== requestId ||
      open.attested.request.master !== master.toLowerCase()
    )
      return null;
    const delegation = this.deps.repository.get(open.delegationId);
    return delegation === null ? null : { open, delegation };
  }

  async submit(input: {
    readonly requestId: string;
    readonly master: string;
    readonly body: unknown;
  }): Promise<SubmitDelegationResult> {
    const parsed = SignedAgentApprovalSchema.safeParse(input.body);
    if (!parsed.success) return { ok: false, error: "invalid_payload" };
    const found = this.findOpen(input.requestId, input.master);
    if (found === null) return { ok: false, error: "request_not_found" };
    const { open, delegation } = found;
    const { kind } = open.attested.request;
    if (
      open.submission?.body != null ||
      delegation.status !== (kind === "revoke" ? "revoking" : "requested")
    )
      return { ok: false, error: "already_submitted", delegation };
    if (open.submission !== null && this.nowMs() < open.submission.retryAt)
      // 退避中：不打 HL（不白吃 nonce），告诉手机几点再签
      return {
        ok: false,
        error: "pending_agent_removal",
        delegation,
        retryAt: open.submission.retryAt,
      };
    if (this.nowMs() >= open.expiresAt) {
      const expired = this.apply(delegation, unsubmittedSettlement(kind, "request_expired"));
      return { ok: false, error: "request_expired", ...(expired ? { delegation: expired } : {}) };
    }
    const mismatch = await verifyAgentApproval(open.attested.request, parsed.data);
    if (mismatch !== null) return { ok: false, error: mismatch, delegation };
    return this.deliver(open, delegation, parsed.data, true);
  }

  /** 巡检：扣着的签名到点了，再看一眼闸、过了就发。存进去的就是校验过的请求体，读不回 = 存储损坏，按放弃处理。 */
  async retry(open: OpenAgentAuthorization, delegation: Delegation): Promise<void> {
    const parsed = SignedAgentApprovalSchema.safeParse(open.submission?.body);
    if (!parsed.success) {
      this.deps.repository.clearSubmission(delegation.id);
      this.giveUp(open, delegation);
      return;
    }
    await this.deliver(open, delegation, parsed.data, false);
  }

  /** 核 `extraAgents`（自己按 `validUntil > now` 过滤）；核到即 active 并收掉被续签换下的旧委托。 */
  async confirm(
    delegation: Delegation,
    attempts: number,
  ): Promise<{ readonly delegation: Delegation; readonly probe: AgentProbe }> {
    const sleep = this.deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    let probe: AgentProbe = "failed";
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) await sleep(this.deps.confirmIntervalMs ?? DEFAULT_CONFIRM_INTERVAL_MS);
      try {
        const agents = await this.deps.gateway.listAgents(delegation.network, delegation.principal);
        probe = agentListedLive(agents, delegation.delegateAddress, this.nowMs())
          ? "agent"
          : "not_agent";
      } catch (error) {
        this.deps.reportVenueError("confirm", error);
        probe = "failed";
      }
      if (probe === "agent") {
        const active = this.apply(delegation, { type: "confirm" });
        if (active !== null) this.retireRotated(active);
        return { delegation: active ?? delegation, probe };
      }
    }
    return { delegation, probe };
  }

  /**
   * 把一份核过的签名交给 HL（提交端点 `inline` = 可当场等一会儿；巡检 = 只看一眼）：先过「旧地址注销完了吗」这道闸，
   * 没完就扣着；发出去的结局交 `settle`。
   */
  private async deliver(
    open: OpenAgentAuthorization,
    delegation: Delegation,
    signed: SignedAgentApproval,
    inline: boolean,
  ): Promise<SubmitDelegationResult> {
    const attempts = open.submission?.attempts ?? 0;
    if (await this.removalPending(delegation.network, inline)) {
      if (attempts >= MAX_SUBMIT_RETRIES) return this.giveUp(open, delegation);
      const held =
        open.attested.request.kind === "revoke" || delegation.status === "submitted"
          ? delegation
          : (this.apply(delegation, { type: "submit" }) ?? delegation);
      this.deps.repository.saveSubmission(delegation.id, {
        body: signed,
        attempts: attempts + 1,
        retryAt: this.nowMs() + submitRetryDelayMs(attempts + 1),
      });
      return { ok: true, delegation: held };
    }
    const displaced = await this.currentBotAgent(delegation);
    const answer = await this.post(delegation, signed);
    if (answer.ok && displaced !== null && displaced !== signed.action.agentAddress.toLowerCase())
      // 刚被顶下来的那个地址要异步注销：下一次顶替前先核它
      this.deps.repository.setRemovalWatch({
        network: delegation.network,
        address: displaced,
        since: this.nowMs(),
      });
    return this.settle(open, delegation, answer, attempts);
  }

  /** 上一次被顶下来的地址还登记着（= 还在注销）？`wait` 时轮询到 `HOLD_INLINE_MS`。核链失败当「不确定」放行，交 HL 判。 */
  private async removalPending(network: ToolNetwork, wait: boolean): Promise<boolean> {
    const { repository } = this.deps;
    const watch = repository.getRemovalWatch();
    if (watch === null) return false;
    if (watch.network !== network || this.nowMs() - watch.since > REMOVAL_WATCH_MAX_MS) {
      repository.clearRemovalWatch();
      return false;
    }
    const sleep = this.deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const deadline = this.nowMs() + (wait ? HOLD_INLINE_MS : 0);
    for (;;) {
      let registered: boolean;
      try {
        registered = await this.deps.gateway.registered(network, watch.address);
      } catch (error) {
        this.deps.reportVenueError("confirm", error);
        return false;
      }
      if (!registered) {
        repository.clearRemovalWatch();
        return false;
      }
      if (this.nowMs() + HOLD_POLL_MS > deadline) return true;
      await sleep(HOLD_POLL_MS);
    }
  }

  /** 顶替前链上那把 `sigla-bot`（发出去收下后它就被顶下来）；读失败 = 不知道，不盯。 */
  private async currentBotAgent(delegation: Delegation): Promise<string | null> {
    try {
      const agents = await this.deps.gateway.listAgents(delegation.network, delegation.principal);
      return (
        agents.find((agent) => agent.name === HL_BOT_AGENT_NAME)?.address.toLowerCase() ?? null
      );
    } catch (error) {
      this.deps.reportVenueError("confirm", error);
      return null;
    }
  }

  /** 退避用尽：激活 / 续签判被拒（key 作废），撤销照样收口。 */
  private giveUp(open: OpenAgentAuthorization, delegation: Delegation): SubmitDelegationResult {
    const gaveUp = this.apply(
      delegation,
      unsubmittedSettlement(open.attested.request.kind, "submit_rejected"),
    );
    return { ok: false, error: "pending_agent_removal", ...(gaveUp ? { delegation: gaveUp } : {}) };
  }

  private async post(delegation: Delegation, signed: SignedAgentApproval): Promise<SubmitAnswer> {
    try {
      return await this.deps.gateway.submit(delegation.network, signed);
    } catch (error) {
      this.deps.reportVenueError("submit", error);
      return { ok: false, reason: "unknown" };
    }
  }

  /** 一次 `/exchange` 结局的状态推进（`attempts` = 此前已退避的次数；> 0 = 巡检代发的扣着的签名）。见类注释。 */
  private async settle(
    open: OpenAgentAuthorization,
    delegation: Delegation,
    answer: SubmitAnswer,
    attempts: number,
  ): Promise<SubmitDelegationResult> {
    const { repository } = this.deps;
    const { kind } = open.attested.request;
    const reason = answer.ok ? null : answer.reason;
    const detail =
      !answer.ok && "detail" in answer && typeof answer.detail === "string"
        ? answer.detail
        : undefined;
    const fail = (
      result: Extract<SubmitDelegationResult, { ok: false }>,
    ): SubmitDelegationResult => (detail === undefined ? result : { ...result, detail });
    if (open.submission !== null) repository.clearSubmission(delegation.id);

    if (reason === "pending_agent_removal") {
      // nonce 已被吃掉：这份签名作废，请求挡到退避点再收手机重签（同一份请求，不发新的）
      if (attempts >= MAX_SUBMIT_RETRIES) return this.giveUp(open, delegation);
      const waiting = kind === "revoke" ? delegation : this.backToRequested(delegation);
      const retryAt = this.nowMs() + submitRetryDelayMs(attempts + 1);
      repository.saveSubmission(delegation.id, { body: null, attempts: attempts + 1, retryAt });
      return fail({ ok: false, error: reason, delegation: waiting, retryAt });
    }

    if (kind === "revoke") {
      // 撤销的生效点早已过去（key 已销毁）：链上收下、被拒、结果未知都收口为 revoked，只把结局如实回给手机
      const revoked = this.apply(delegation, { type: "revoked" }) ?? delegation;
      if (reason === null) return { ok: true, delegation: revoked };
      return fail({
        ok: false,
        error: reason === "unknown" ? "venue_unavailable" : reason,
        delegation: revoked,
      });
    }

    if (reason === "unknown") {
      // 结果未知（HL 可能已收下）：记 submitted，巡检按 extraAgents 定论；过期 + 宽限后仍不见才销毁 key
      const pending = this.submitted(delegation);
      return { ok: false, error: "venue_unavailable", ...(pending ? { delegation: pending } : {}) };
    }
    if (reason === "agent_already_used") {
      const burned = this.apply(delegation, { type: "expire", reason: "submit_rejected" });
      const reissued = await this.deps.keys.issue(delegation.venue, delegation.principal, kind);
      return fail({
        ok: false,
        error: reason,
        delegation: burned ?? delegation,
        reissued: reissued.request,
      });
    }
    // 名额满 / 其它未识别：回到 requested，并把原因记在这份委托上（两壳读视图，不读这次 HTTP）。
    // 没入金等可当场处理的拒绝不记——重试语义不变。
    if (reason === "agent_limit_reached" || reason === "rejected") {
      const waiting = this.backToRequested(delegation);
      repository.recordSubmitFailure(waiting.id, { reason, at: this.nowMs() });
      return fail({
        ok: false,
        error: reason,
        delegation: repository.get(waiting.id) ?? waiting,
      });
    }
    // 其它拒绝：请求回到 requested、可重签（巡检代发时已是 submitted，退回去）
    if (reason !== null)
      return fail({ ok: false, error: reason, delegation: this.backToRequested(delegation) });

    const submitted = this.submitted(delegation);
    if (submitted === null) return { ok: false, error: "already_submitted", delegation };
    repository.clearSubmitFailure(submitted.id);
    const cleared = repository.get(submitted.id) ?? submitted;
    const { delegation: settled } = await this.confirm(
      cleared,
      attempts > 0 ? 1 : (this.deps.confirmAttempts ?? DEFAULT_CONFIRM_ATTEMPTS),
    );
    return { ok: true, delegation: settled };
  }

  /** 已交 HL（或结果未知）：requested → submitted；已是 submitted（巡检代发）原样。 */
  private submitted(delegation: Delegation): Delegation | null {
    return delegation.status === "submitted"
      ? delegation
      : this.apply(delegation, { type: "submit" });
  }

  /** HL 明确没收下：submitted → requested；本就 requested 原样。 */
  private backToRequested(delegation: Delegation): Delegation {
    return delegation.status === "submitted"
      ? (this.apply(delegation, { type: "reject" }) ?? delegation)
      : delegation;
  }

  /** 新 key 链上生效：同 (venue, 网络) 的旧在用委托已被 HL 按名字顶替，落 `expired(rotated)` 并销毁旧 key。 */
  private retireRotated(active: Delegation): void {
    for (const delegation of this.deps.repository.listLive())
      if (
        delegation.id !== active.id &&
        delegation.venue === active.venue &&
        delegation.network === active.network &&
        delegation.status === "active"
      )
        this.apply(delegation, { type: "expire", reason: "rotated" });
  }

  private apply(delegation: Delegation, event: DelegationEvent): Delegation | null {
    return applyDelegationEvent(this.deps.repository, delegation, event);
  }

  private nowMs(): number {
    return this.deps.now().getTime();
  }
}
