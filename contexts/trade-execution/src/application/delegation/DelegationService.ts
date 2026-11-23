import type { ToolNetwork } from "@sigla/agent-tooling";
import type { KekRing } from "@sigla/shared-kernel/server";

import {
  delegationExpiringSoon,
  delegationRenewalNoticeAt,
  delegationUsable,
  signingDelegation,
  unsubmittedSettlement,
  type Delegation,
  type DelegationEvent,
} from "../../domain/entities/delegation";
import type {
  AgentAuthorizationKind,
  AttestedAgentAuthorization,
} from "../../domain/value-objects/agentAuthorization";
import type { Venue } from "../../domain/value-objects/venue";
import type { AttestationSigner } from "../../infrastructure/crypto/agentAuthorizationAttestation";
import {
  withDelegateAccount,
  type DelegateAccount,
} from "../../infrastructure/crypto/delegationKeyCustody";
import type { DelegationRepository } from "../../infrastructure/sqlite/repositories/DelegationRepository";
import type { AgentApprovalGateway } from "../../venues/hl/infrastructure/hlAgentApproval";
import { DelegationKeys } from "./delegationKeys";
import {
  applyDelegationEvent,
  DelegationSubmission,
  type SubmitDelegationResult,
} from "./delegationSubmission";

export {
  MAX_SUBMIT_RETRIES,
  submitRetryDelayMs,
  type SubmitDelegationError,
  type SubmitDelegationResult,
} from "./delegationSubmission";

/** 委托授权的到期巡检（请求过期 / 重提到点 / 到期提醒 / 有效期到）：所有者 DO 用一个一次性 schedule 实现，恒只挂最近的那一个。 */
export interface DelegationSweeps {
  arm(at: number): Promise<void>;
  disarm(): Promise<void>;
}

export interface DelegationServiceDeps {
  readonly repository: DelegationRepository;
  readonly ownerId: () => string;
  /** 委托授权的网络 = 部署 Worker 的 HL 网（staging / 本地 testnet、生产 mainnet，ADR-0188 §2.7「签名随 env 走对应网」）。 */
  readonly network: ToolNetwork;
  /** 委托 KEK 钥匙圈（由委托根派生，见 `deriveDelegationKek`）：每次现读，不缓存。 */
  readonly keks: () => Promise<KekRing>;
  readonly attestation: () => Promise<AttestationSigner>;
  readonly gateway: AgentApprovalGateway;
  readonly sweeps: DelegationSweeps;
  /** 到期前 7 天的续签推送（所有者级通知，深链进授权卡）；投递成功回 true，失败下次巡检再试。 */
  readonly notifyExpiring: (delegation: Delegation) => Promise<boolean>;
  readonly now: () => Date;
  readonly newId: () => string;
  /** 提交成功后核 `extraAgents` 的次数与间隔（HL 异步落账；核不到就留 submitted，交给巡检）。 */
  readonly confirmAttempts?: number;
  readonly confirmIntervalMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** 测试 seam：见 `generateDelegateKey`。生产装配不传。 */
  readonly generateKey?: () => `0x${string}`;
  /** venue 交互失败（结果未知 / 核链失败）：所有者 DO 记运营日志（只记异常类名），状态按「未知」处理、不抛给调用方。 */
  readonly reportVenueError: (stage: "submit" | "confirm", error: unknown) => void;
}

/** 两壳的委托授权视图：不含任何 key 材料；`pendingRequest` 供手机断点续签（同一份激活 / 续签请求原样再给）。 */
export interface DelegationsView {
  readonly delegations: readonly Delegation[];
  readonly pendingRequest: AttestedAgentAuthorization | null;
}

export type IssueDelegationError = "request_in_flight";

export type IssueDelegationResult =
  | {
      readonly ok: true;
      readonly request: AttestedAgentAuthorization;
      readonly delegation: Delegation;
    }
  | { readonly ok: false; readonly error: IssueDelegationError };

/**
 * 撤销恒成功（销毁 key 即生效，ADR-0217 §5）：`request` = 要手机签的链上顶替（丢弃地址）；链上本无授权、或顶替已在途 ⇒ null。
 */
export interface RevokeDelegationResult {
  readonly request: AttestedAgentAuthorization | null;
}

export type AbandonDelegationError = "request_not_found" | "already_submitted";

export type AbandonDelegationResult =
  | { readonly ok: true; readonly delegation: Delegation }
  | { readonly ok: false; readonly error: AbandonDelegationError };

/**
 * submitted 的宽限：请求过期后再等这么久、且 `extraAgents` 明确不见新地址才判 `request_expired` 并销毁 key——
 * HL 已收下但还没落账、或核链本身失败时，不把可能已生效的授权扔掉。
 */
export const SUBMITTED_GRACE_MS = 5 * 60_000;
/** 巡检最短间隔：到期点已过（宽限中 / 核链失败）时不挂过去的时刻，免得 schedule 立即再触发、空转。 */
const MIN_SWEEP_DELAY_MS = 60_000;

/**
 * 委托授权的签发 / 提交 / 续签 / 撤销 / 到期（SIGLA-1827 / 1829，ADR-0217 §5，ADR-0188 §2.3 / §2.4）。在所有者 DO 内串行使用：
 *
 * 1. `issue`：签发新 key 的请求（`DelegationKeys`）。该 (venue, 网络) 已有在用委托 ⇒ kind = `rotate`（续签 = 换 key，地址
 *    永不复用），否则 `activate`。已有一份 requested 的请求 ⇒ 原样返回它（手机断点续签，「至多一个未完结请求」）；
 *    已提交在途 / 撤销在收口 = `request_in_flight`。
 * 2. `submit`：手机交回签好的 `approveAgent`，核签后交 HL 并推进状态（`DelegationSubmission`，含旧地址注销闸与退避）。
 * 3. `revoke`：立即把在用 / 在途的委托推进 revoking（同一条 UPDATE 销毁 key = 生效点），签发顶替到丢弃地址的撤销请求；
 *    手机签失败 / 取消（`abandon`）/ 请求过期 ⇒ revoked。
 * 4. `sweep`：请求过期未签 ⇒ 销毁 key；扣着的签名到点 ⇒ 再发；有效期到 ⇒ 销毁 key（到期静默停写）；到期前 7 天推一次续签提醒。
 *
 * 写单在续签提交在途期间暂停（`signing`）：HL 按名字顶替，新 key 一落账旧 key 即失效。
 *
 * 并发：DO 的 input gate 不覆盖出站 fetch，`/exchange` 在途时巡检 schedule / `GET` 可能插进来。故全部写入口经同一把
 * 实例内互斥串行（一所有者一 DO 一实例）——所有链上顶替因此也在 DO 内串行（HL 同一账户同时只许一个 removal 在途）。
 *
 * 本服务从不把明文 key 或 DEK 交给调用方；签名账户只在 `withSigner` 的回调内出现，由写管线执行阶段的适配器使用（SIGLA-1832）。
 */
export class DelegationService {
  private readonly deps: DelegationServiceDeps;
  private readonly keys: DelegationKeys;
  private readonly submission: DelegationSubmission;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(deps: DelegationServiceDeps) {
    this.deps = deps;
    this.keys = new DelegationKeys(deps);
    this.submission = new DelegationSubmission({ ...deps, keys: this.keys });
  }

  view(): DelegationsView {
    const open = this.deps.repository.openRequest();
    const pending =
      open !== null && this.deps.repository.get(open.delegationId)?.status === "requested"
        ? open.attested
        : null;
    return { delegations: this.deps.repository.list(), pendingRequest: pending };
  }

  /** 该 venue 能签名的委托网络（active 且未过期）；没有 = null（读 tool 退回部署网络）。 */
  activeNetwork(venue: Venue): ToolNetwork | null {
    const nowMs = this.nowMs();
    return (
      this.deps.repository
        .listLive()
        .find((delegation) => delegation.venue === venue && delegationUsable(delegation, nowMs))
        ?.network ?? null
    );
  }

  /** 写管线执行阶段唯一的选 key 入口：续签提交在途 / 到期 / 撤销 ⇒ null（暂停 / 停写）。 */
  signing(venue: Venue): Delegation | null {
    return signingDelegation(this.deps.repository.listLive(), venue, this.nowMs());
  }

  /**
   * 写管线执行适配器唯一的签名口（SIGLA-1832，ADR-0217 §3）：取 {@link signing} 选中的那把委托 key，解密后只在 `sign` 内有效
   *（账户对象不得存下或传出）。与续签 / 撤销走同一把互斥：签名期间 key 不会被销毁、也不会换下。没有能签的委托 ⇒ null。
   */
  withSigner<T>(
    venue: Venue,
    sign: (signer: {
      readonly delegation: Delegation;
      readonly account: DelegateAccount;
    }) => Promise<T>,
  ): Promise<{ readonly value: T } | null> {
    return this.exclusive(async () => {
      const delegation = this.signing(venue);
      if (delegation === null) return null;
      const sealed = this.deps.repository.getSealedKey(delegation.id);
      const dek = this.deps.repository.getDek();
      if (sealed === null || dek === null) return null;
      const value = await withDelegateAccount(
        await this.deps.keks(),
        dek,
        sealed,
        {
          ownerId: this.deps.ownerId(),
          venue: delegation.venue,
          network: delegation.network,
          address: delegation.delegateAddress,
        },
        (account) => sign({ delegation, account }),
      );
      return { value };
    });
  }

  issue(input: { readonly venue: Venue; readonly master: string }): Promise<IssueDelegationResult> {
    return this.exclusive(() => this.issueNow(input));
  }

  submit(input: {
    readonly requestId: string;
    readonly master: string;
    readonly body: unknown;
  }): Promise<SubmitDelegationResult> {
    return this.exclusive(async () => {
      const result = await this.submission.submit(input);
      await this.rearm();
      return result;
    });
  }

  revoke(input: { readonly venue: Venue }): Promise<RevokeDelegationResult> {
    return this.exclusive(() => this.revokeNow(input));
  }

  /** 手机放弃一份未提交的请求（原生面取消 / 签名失败）：撤销 ⇒ revoked；激活 / 续签 ⇒ 销毁这把新 key。 */
  abandon(input: {
    readonly requestId: string;
    readonly master: string;
  }): Promise<AbandonDelegationResult> {
    return this.exclusive(() => this.abandonNow(input));
  }

  /** 到期巡检：请求过期 / 扣着的签名到点 / 在途待核 / 到期提醒 / 有效期到。巡检 schedule 与 `GET` 前都会调。 */
  sweep(): Promise<void> {
    return this.exclusive(() => this.sweepNow());
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const next = this.tail.then(run, run);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private async issueNow(input: {
    readonly venue: Venue;
    readonly master: string;
  }): Promise<IssueDelegationResult> {
    await this.sweepNow();
    const master = input.master.toLowerCase();
    const open = this.deps.repository.openRequest();
    if (open !== null) {
      const pending = this.deps.repository.get(open.delegationId);
      if (pending?.status === "requested" && open.attested.request.master === master) {
        // 再次签发同一份请求：上次提交失败不再挂着（断点续签原样返回，不会新建一行）。
        this.deps.repository.clearSubmitFailure(pending.id);
        return {
          ok: true,
          request: open.attested,
          delegation: this.deps.repository.get(pending.id) ?? pending,
        };
      }
      return { ok: false, error: "request_in_flight" };
    }
    const issued = await this.keys.issue(input.venue, master, this.renewalKind(input.venue));
    await this.rearm();
    return { ok: true, ...issued };
  }

  /** 已有在用委托 ⇒ 续签（rotate），否则激活。 */
  private renewalKind(venue: Venue): Exclude<AgentAuthorizationKind, "revoke"> {
    const nowMs = this.nowMs();
    return this.deps.repository
      .listLive()
      .some(
        (delegation) =>
          delegation.venue === venue &&
          delegation.network === this.deps.network &&
          delegationUsable(delegation, nowMs),
      )
      ? "rotate"
      : "activate";
  }

  private async revokeNow(input: { readonly venue: Venue }): Promise<RevokeDelegationResult> {
    await this.sweepNow();
    const { repository, network } = this.deps;
    const open = repository.openRequest();
    if (open !== null && open.attested.request.kind === "revoke")
      // 撤销已在收口：签名已扣在 DO 等发 ⇒ 不用再签；否则原样再给（断点续签 / 退避后重签）
      return { request: open.submission?.body != null ? null : open.attested };

    const live = repository
      .listLive()
      .filter((delegation) => delegation.venue === input.venue && delegation.network === network)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // 还没交 HL 的新 key 直接作废；在用 / 在途（HL 可能已收下）的进 revoking——同一条 UPDATE 销毁 key，撤销即刻生效
    for (const delegation of live)
      if (delegation.status === "requested")
        this.apply(delegation, { type: "expire", reason: "request_expired" });
    const onChain = live.filter(
      (delegation) => delegation.status === "active" || delegation.status === "submitted",
    );
    // 链上顶替按名字一次覆盖全部：撤销请求挂在在用那份上（没有就挂最新的在途那份），其余直接收口
    const target = onChain.find((delegation) => delegation.status === "active") ?? onChain[0];
    let carrier: Delegation | undefined;
    for (const delegation of onChain) {
      const revoking = this.apply(delegation, { type: "revoke" });
      if (revoking === null) continue;
      if (delegation === target) carrier = revoking;
      else this.apply(revoking, { type: "revoked" });
    }
    if (carrier === undefined) {
      await this.rearm();
      return { request: null };
    }
    let attested: AttestedAgentAuthorization;
    try {
      attested = await this.keys.revocation(carrier);
    } catch (error) {
      // 签不出撤销请求：key 已销毁（已生效），链上那条指向无人持有的地址、到期自然失效
      this.apply(carrier, { type: "revoked" });
      await this.rearm();
      throw error;
    }
    repository.attachRequest(carrier.id, attested);
    await this.rearm();
    return { request: attested };
  }

  private async abandonNow(input: {
    readonly requestId: string;
    readonly master: string;
  }): Promise<AbandonDelegationResult> {
    const found = this.submission.findOpen(input.requestId, input.master);
    if (found === null) return { ok: false, error: "request_not_found" };
    const { open, delegation } = found;
    if (open.submission?.body != null || delegation.status === "submitted")
      return { ok: false, error: "already_submitted" };
    const settled = this.apply(
      delegation,
      unsubmittedSettlement(open.attested.request.kind, "request_expired"),
    );
    await this.rearm();
    return settled === null
      ? { ok: false, error: "already_submitted" }
      : { ok: true, delegation: settled };
  }

  private async sweepNow(): Promise<void> {
    const { repository } = this.deps;
    const nowMs = this.nowMs();
    const open = repository.openRequest();
    for (const delegation of repository.listLive()) {
      const request = open?.delegationId === delegation.id ? open : null;
      if (request?.submission?.body != null) {
        // 扣着的签名：到点再看一眼闸，过了就发（请求期过了也照发——签名本身仍有效）
        if (nowMs >= request.submission.retryAt) await this.submission.retry(request, delegation);
      } else if (
        delegation.status === "requested" &&
        request !== null &&
        nowMs >= request.expiresAt
      ) {
        this.apply(delegation, { type: "expire", reason: "request_expired" });
      } else if (
        delegation.status === "revoking" &&
        (request === null || nowMs >= request.expiresAt)
      ) {
        // 撤销请求过期没签（或根本没签发出去）：key 早已销毁，收口
        this.apply(delegation, { type: "revoked" });
      } else if (delegation.status === "submitted") {
        const { delegation: checked, probe } = await this.submission.confirm(delegation, 1);
        const graceOver = request !== null && nowMs >= request.expiresAt + SUBMITTED_GRACE_MS;
        if (checked.status === "submitted" && probe === "not_agent" && graceOver)
          this.apply(checked, { type: "expire", reason: "request_expired" });
      } else if (delegation.status === "active" && nowMs >= delegation.validUntil) {
        this.apply(delegation, { type: "expire", reason: "validity_ended" });
      }
    }
    await this.noticeExpiring(nowMs);
    await this.rearm();
  }

  /**
   * 到期前 7 天推一次续签提醒（深链进授权卡）。用户已在续签（有未完结请求）就不推；投递失败不记，随下一次巡检再试
   *（不为它单独挂巡检，见 `rearm`）。
   */
  private async noticeExpiring(nowMs: number): Promise<void> {
    const { repository } = this.deps;
    const pending = repository.expiryNoticePending();
    if (pending.size === 0 || repository.openRequest() !== null) return;
    for (const delegation of repository.listLive())
      if (pending.has(delegation.id) && delegationExpiringSoon(delegation, nowMs))
        if (await this.deps.notifyExpiring(delegation)) repository.markExpiryNoticed(delegation.id);
  }

  /**
   * 挂最近的到期点：未完结请求的 `expiresAt`（submitted 加宽限、扣着的签名取重发时刻）、在用委托的 `validUntil` 与还没到的
   * 续签提醒时刻取最早；都没有就撤。到期点已过（宽限内 / 核链失败待重试）就挂到一分钟后。已过点却没推成的提醒不再
   * 单独挂（否则投递持续失败会每分钟空转到到期），交给其它到期点与 `GET` 前的巡检捎带。
   */
  private async rearm(): Promise<void> {
    const { repository } = this.deps;
    const nowMs = this.nowMs();
    const open = repository.openRequest();
    const openDue: number[] = [];
    if (open !== null)
      openDue.push(
        open.submission?.body != null
          ? open.submission.retryAt
          : repository.get(open.delegationId)?.status === "submitted"
            ? open.expiresAt + SUBMITTED_GRACE_MS
            : open.expiresAt,
      );
    const pendingNotice = repository.expiryNoticePending();
    const active = repository.listLive().filter((delegation) => delegation.status === "active");
    const due = [
      ...openDue,
      ...active.map((delegation) => delegation.validUntil),
      ...active
        .filter((delegation) => pendingNotice.has(delegation.id))
        .map(delegationRenewalNoticeAt)
        .filter((at) => at > nowMs),
    ];
    if (due.length === 0) await this.deps.sweeps.disarm();
    else await this.deps.sweeps.arm(Math.max(Math.min(...due), nowMs + MIN_SWEEP_DELAY_MS));
  }

  private apply(delegation: Delegation, event: DelegationEvent): Delegation | null {
    return applyDelegationEvent(this.deps.repository, delegation, event);
  }

  private nowMs(): number {
    return this.deps.now().getTime();
  }
}
