import type { EntitlementSnapshot, ModelAccessMode, ModelSlot } from "@sigla/agent-tooling";
import { safeBN } from "@sigla/shared-kernel/server";

import { dailyAllowanceMicroUsdFor } from "../../domain/calculators/allowance/dailyAllowance";
import {
  allowanceUsedRatio,
  DAILY_USAGE_HISTORY_DAYS,
  dailyAllowanceBucket,
  dailyUsageHistory,
  deductAllowance,
  isAllowanceExhausted,
  isRoutineAllowanceReached,
  microUsdToUsd,
  nextUtcMidnight,
  starterAllowanceBucket,
  starterAllowanceExpiresAt,
  utcDay,
} from "../../domain/calculators/allowance/platformAllowance";
import type {
  AllowanceBucket,
  StarterGrantClaim,
  StarterGrantKind,
  StarterGrantReceipt,
} from "../../domain/entities/allowance";
import type { CircuitState } from "../../domain/value-objects/botConfig";
import type { ChatRejectReason, ModelAccessView } from "../../domain/value-objects/chatProtocol";
import type { CoreRepositories } from "../../infrastructure/sqlite/coreRepositories";

// 平台额度（ADR-0239 §1 / §2 / §4，ADR-0327 §1「平台额度、配额、Usage 计量留核心」）：所有者级花费账本——额度桶、起步额度领取、每日额度、
// Routine 日内上限、云电脑运行秒结算与 `GET /model-access` 的用量视图。模型接入本体（`hosted` / `byok`、凭证、路由）归 `@sigla/model-access`，
// 它经 `HostedAllowancePort`（本类实现）问「能不能调」、报「这次花了多少」。「模型接入可用」闸（提交 / 模板 / Routine 生效）是两边的合取，也在这里：
// BYOK 看槽里的凭证（由 model-access 的仓储给），托管看额度与熔断。
// 跑在所有者 DO 里：读 → 算 → 写额度桶之间没有 await，DO 单线程即原子。

const DAY_MS = 86_400_000;
/** server 不可达时基础起步额度的重试间隔：先用每日额度，过一会儿再领（ADR-0239 §7）。 */
const STARTER_RETRY_MS = 60_000;
/** 入金加赠的领取节流（每次都要 server 查 HL 账本）：判「否」或失败后 10 分钟内不再问（SIGLA-1943 裁决）。 */
const DEPOSIT_BONUS_RETRY_MS = 10 * 60_000;
/** 领取 RPC 的等待上限：server / HL 慢了也不拖住这次对话（超时按失败退避）。 */
const CLAIM_TIMEOUT_MS = 5_000;
/**
 * 托管 OpenCode Go 候选（后面还有直连可切时）的首个内容帧期限：中转 / 上游挂住时不等满 90s 流空闲阈值就切直连（ADR-0312 §4）。
 * 取 20s 的依据：托管上下文硬上限 80K token（`DEFAULT_CONTEXT_THRESHOLDS.hosted`），flash 级模型这个量级的首 token 正常在数秒内，
 * 留数倍余量免得慢一点的正常请求被误切；超时后直连仍有约 100s 才撞 harness 的 120s 流停滞看门狗（按中断重试、不切候选）。
 * 首次线上命中 `hosted_model_failover` + `upstream_error` 偏多时按实测首帧延迟再调。
 */
const HOSTED_GO_FIRST_CONTENT_TIMEOUT_MS = 20_000;

/**
 * 起步额度领取 RPC（bot → server 的 service binding 契约，apps/server `SessionRpc` 实现，ADR-0239 §7）：发放记录在 BILLING_DB，
 * `requestId` 是 DO 生成的 ULID，新发的那笔就用它作发放 id（幂等键）；已由别的请求领过 → 回原记录（`created = false`）。
 * `claimStarterDepositBonus` 判「没资格」（窗口已过 / 未入金 / 还没领基础额度）回 null、
 * 不落行。不可达 / 库没绑时抛错。改契约先发 server 再发 bot。
 */
export interface StarterAllowanceGrantor {
  claimStarterAllowance(
    userId: string,
    requestId: string,
    amountOverrideUsd: string | null,
  ): Promise<StarterGrantReceipt>;
  claimStarterDepositBonus(userId: string, requestId: string): Promise<StarterGrantReceipt | null>;
}

/** `PUT /model-access` 的结果：切换成功带回新的用量视图；没有凭证切不到 `byok`（BYOK 不能没有 key）。 */
export type ModelAccessSwitchResult =
  | { readonly ok: true; readonly view: ModelAccessView }
  | { readonly ok: false; readonly error: "no_credential" };

/** 提交前 / 模型调用前的拒绝：`allowance_exhausted` 带每日额度的重置时刻。 */
export interface PlatformRejection {
  readonly reason: Exclude<ChatRejectReason, "service_unavailable">;
  readonly resetsAt: string | null;
}

/** 模型调用的扣账用途（与 model-access 的 `HostedPurpose` 同值）：Routine 来源另计日内上限，压缩只扣总额度。 */
export type AllowancePurpose = "chat" | "routine" | "compaction";

/** 托管档位（与 model-access 的 `HostedTier` 同值）：由权益快照定。 */
export type AllowanceTier = "standard" | "premium";

/** 托管调用前的预检结论（结构同 model-access 的 `HostedPreflight`）。 */
export type AllowancePreflight =
  | { readonly ok: true; readonly tier: AllowanceTier }
  | { readonly ok: false; readonly resetsAt: string };

/** Routine 生效式里「模型接入可用」那一项（与 routines 的 `RoutineModelAccess` 同值）。 */
export type RoutineAllowanceAccess =
  "ok" | "credential" | "allowance_exhausted" | "routine_allowance" | "hosted_unavailable";

/** 权益快照 → 此刻生效的托管权益（结构同 model-access 的 `HostedEntitlement`）。 */
export interface HostedEntitlementFacts {
  readonly free: boolean;
  readonly tier: AllowanceTier;
  /** 权益每日额度（micro-USD 整数十进制串）；null = 用缺省。 */
  readonly dailyAllowanceMicroUsd: string | null;
}

/** 托管准入要的所有者级事实（结构同 model-access `ModelAdmissionInput` 的 `hosted` 分支）。 */
export interface HostedAdmissionFacts {
  readonly allowanceExhausted: boolean;
  readonly resetsAt: string;
  readonly circuit: CircuitState;
  readonly routineCapReached: boolean;
}

/**
 * 模型接入的准入判据与权益解读（ADR-0327 规则二：判据归 model-access，组合根把它的 `modelAdmission` / `hostedEntitlementOf` 接进来；
 * 核心只读好账本事实交给它）。
 */
export interface ModelAdmissionRules {
  /** BYOK：这一槽引用的凭证缺失 / 失效即拒（凭证在 model-access 的仓储）。 */
  byok(slot: ModelSlot): PlatformRejection | null;
  /** 托管：额度 / 熔断 / Routine 上限。 */
  hosted(facts: HostedAdmissionFacts): PlatformRejection | null;
  entitlementOf(snapshot: EntitlementSnapshot | null, now: Date): HostedEntitlementFacts;
}

/**
 * 云电脑运行秒账（execution-target 持有，组合根注入，ADR-0255）：用量视图读当日运行秒，建当日桶时一并清掉保留窗口外的旧账。结算本身经
 * {@link PlatformAllowanceService.chargePlatformCost} 扣同一个额度池。
 */
export interface ComputerUsageLedger {
  /** 当日运行秒合计；没有云电脑权益 → null（视图不出这一项）。 */
  runSecondsOn(day: string, snapshot: EntitlementSnapshot | null, now: Date): string | null;
  deleteBefore(day: string): void;
}

export interface PlatformAllowanceServiceDeps {
  readonly db: Pick<
    CoreRepositories,
    "allowance" | "allowanceClaims" | "routineAllowance" | "entitlement"
  >;
  /** 所有者当前的模型接入方式（model-access 的仓储）。 */
  readonly mode: () => ModelAccessMode;
  readonly admission: ModelAdmissionRules;
  readonly computerUsage: ComputerUsageLedger;
  readonly hosted: {
    /**
     * `free` 档每日额度的运营覆盖（micro-USD 整数的十进制串，KV `hosted.dailyAllowanceMicroUsd`）：建当日桶时现读；null = 没设，
     * 按权益快照 / 代码缺省（`dailyAllowanceMicroUsdFor`）。
     */
    readonly freeDailyAllowanceOverrideMicroUsd: () => Promise<string | null>;
    /** Routine 日内上限占比（0–100 整数十进制串，KV `hosted.routineSharePercent`，缺省 50）。 */
    readonly routineSharePercent: () => Promise<string>;
    /**
     * 托管熔断（KV `hostedCircuit`，聚合 cron 写，ADR-0239 §8）：提交闸 / Routine 生效式 / 用量视图现读（≤ 60 s 生效），
     * 读失败已 fail-closed。
     */
    readonly circuit: () => Promise<CircuitState>;
  };
  /** 本所有者的起步额度领取（已绑好 `user_id` 与 KV 金额覆盖）。 */
  readonly starter: {
    readonly claim: (requestId: string) => Promise<StarterGrantReceipt>;
    readonly claimDepositBonus: (requestId: string) => Promise<StarterGrantReceipt | null>;
  };
  /** 领取幂等键（ULID）。 */
  readonly newId: () => string;
  readonly now: () => Date;
}

/**
 * 平台额度账本。结构上实现 model-access 的 `HostedAllowancePort`（`ensureDailyBucket` / `preflight` / `debit`），由组合根交给它；核心不引用该端口类型。
 */
export class PlatformAllowanceService {
  private readonly deps: PlatformAllowanceServiceDeps;
  /** 正在进行的一轮领取：同一 DO 里并发的提交 / 查询共用它，不重复调 RPC。 */
  private claiming: Promise<void> | null = null;

  constructor(deps: PlatformAllowanceServiceDeps) {
    this.deps = deps;
  }

  /**
   * 记下会话带来的权益快照（ADR-0239 §6）：每个带会话的请求都调，变了才写。会话没带权益（server 读 BILLING_DB 失败 / 未装配）
   * 时调用方不调——保留上一次的快照，不因一次读失败把付费档打回 free。
   */
  recordEntitlement(snapshot: EntitlementSnapshot): void {
    this.deps.db.entitlement.record(snapshot);
  }

  /**
   * 提交闸：null = 可以提交（不产生 Run 的拒绝，聊天与服务端派活同一判据）。所有者自己的那几项之后，托管再看平台熔断
   * （`hosted_unavailable`）；BYOK 不受熔断影响。`slot` = 这次要用的模型槽，只看它引用的凭证（ADR-0241 §2）。判据在 model-access 的
   * `modelAdmission`（纯函数），这里只读好事实交给它。
   */
  async rejection(slot: ModelSlot): Promise<PlatformRejection | null> {
    return this.admit(slot, true);
  }

  /**
   * 只看所有者自己的模型接入（BYOK 凭证 / 托管当日额度），不看平台熔断：模板实例化用它判「可看不可启用」——熔断是平台的
   * 一时状态，同 Routine 日内上限不挡启用，只让 Routine 在熔断期间不生效。
   */
  async ownerRejection(slot: ModelSlot): Promise<PlatformRejection | null> {
    return this.admit(slot, false);
  }

  private async admit(slot: ModelSlot, readCircuit: boolean): Promise<PlatformRejection | null> {
    if (this.deps.mode() === "byok") return this.deps.admission.byok(slot);
    const { buckets, now } = await this.todaysBuckets();
    return this.deps.admission.hosted({
      allowanceExhausted: isAllowanceExhausted(buckets, now),
      resetsAt: resetsAtOf(now),
      circuit: readCircuit ? await this.deps.hosted.circuit() : "ok",
      routineCapReached: false,
    });
  }

  /**
   * Routine 生效式的「模型接入可用」：BYOK 看这条 Routine 的模型槽引用的凭证（ADR-0241 §2）；托管不分槽，先看总额度、再看 Routine 当日上限（总额度耗尽时不报 Routine 上限——
   * 那是另一张卡），最后看平台熔断（SIGLA-1951）。
   */
  async routineAccess(slot: ModelSlot): Promise<RoutineAllowanceAccess> {
    return this.routineAccessUnder(slot, () => this.deps.hosted.circuit());
  }

  /** {@link routineAccess} 的本体；熔断标记由调用方给（`view` 已读过一次，不再读第二次）。 */
  private async routineAccessUnder(
    slot: ModelSlot,
    circuit: () => Promise<CircuitState>,
  ): Promise<RoutineAllowanceAccess> {
    if (this.deps.mode() === "byok") {
      return this.deps.admission.byok(slot) === null ? "ok" : "credential";
    }
    const { buckets, now } = await this.todaysBuckets();
    if (isAllowanceExhausted(buckets, now)) return "allowance_exhausted";
    if (await this.routineCapReached(buckets, now)) return "routine_allowance";
    return (await circuit()) === "paused" ? "hosted_unavailable" : "ok";
  }

  /**
   * 占当日「Routine 额度已用完」通知位（同一 UTC 日只投一次）：占到回通知的发生时刻（当日 0 点，派生推送幂等键），
   * 同日已占过回 null。
   */
  claimRoutinePausedNotice(): string | null {
    const day = utcDay(this.deps.now());
    return this.deps.db.routineAllowance.claimPausedNotice(day) ? `${day}T00:00:00.000Z` : null;
  }

  /** 通知没投出去：释放 `occurredAt` 那天的通知位，同日下一次被上限挡下时再投。 */
  releaseRoutinePausedNotice(occurredAt: string): void {
    this.deps.db.routineAllowance.releasePausedNotice(utcDay(new Date(occurredAt)));
  }

  /** model-access `HostedAllowancePort.ensureDailyBucket`：BYOK 首次模型调用时补建当日桶；已有桶就不读 KV（不扣额度，只是让平台额度池在）。 */
  async ensureDailyBucket(): Promise<void> {
    const now = this.deps.now();
    const today = dailyAllowanceBucket(now, "0");
    if (
      this.deps.db.allowance.listUnexpired(now).some((bucket) => bucket.bucketId === today.bucketId)
    )
      return;
    await this.todaysBuckets();
  }

  /** model-access `HostedAllowancePort.preflight`：额度预检 + 档位；Routine 跑到一半撞上当日上限同额度耗尽。 */
  async preflight(purpose: AllowancePurpose): Promise<AllowancePreflight> {
    const { buckets, now } = await this.todaysBuckets();
    if (isAllowanceExhausted(buckets, now)) return { ok: false, resetsAt: resetsAtOf(now) };
    if (purpose === "routine" && (await this.routineCapReached(buckets, now))) {
      return { ok: false, resetsAt: resetsAtOf(now) };
    }
    return {
      ok: true,
      tier: this.deps.admission.entitlementOf(this.deps.db.entitlement.get(), now).tier,
    };
  }

  /** model-access `HostedAllowancePort.debit`：按调用结束那一刻的生效桶 FEFO 扣（允许末次扣成负数）；跨 UTC 0 点的那次调用若新一天的桶还没建，这一笔不计。 */
  debit(costUsd: string, purpose: AllowancePurpose): void {
    const now = this.deps.now();
    const buckets = this.deps.db.allowance.listUnexpired(now);
    for (const debit of deductAllowance(buckets, costUsd, now)) {
      this.deps.db.allowance.setUsed(debit.bucketId, debit.usedUsd);
    }
    // Routine 来源另记一笔当日账（日内上限的口径），按调用结束那一刻的 UTC 日。压缩（`compaction`）只扣总额度、照记平台花费，
    // 不计入 Routine 日内上限（ADR-0242 §8）。
    if (purpose === "routine" && safeBN(costUsd).gt(0)) {
      const day = utcDay(now);
      const routineAllowance = this.deps.db.routineAllowance;
      routineAllowance.setSpent(
        day,
        safeBN(routineAllowance.spentUsd(day)).plus(costUsd).toFixed(),
      );
    }
  }

  /**
   * 云电脑调用前的额度预检（ADR-0255 §3）：平台额度可用 ≤ 0 即耗尽，命令不执行。托管与 BYOK 同一个池（BYOK 也按档位建每日桶）。
   */
  async computerAllowanceExhausted(): Promise<boolean> {
    const { buckets, now } = await this.todaysBuckets();
    return isAllowanceExhausted(buckets, now);
  }

  /**
   * 一笔平台成本（云电脑运行秒结算，ADR-0255 §2）：先确保当日桶在（BYOK 也建），再同步调 `record` 落账——它按结算 id 幂等，重报回 null、不扣；新记的
   * 回这笔花费（USD 十进制串），按此刻的生效桶 FEFO 扣（允许扣成负数——在跑的命令跑完再扣，透支一条命令）。托管与 BYOK 都扣（平台承担的成本）。
   * 落账与扣桶之间没有 await，DO 单线程即原子。
   */
  async chargePlatformCost(record: () => string | null): Promise<boolean> {
    await this.todaysBuckets();
    const now = this.deps.now();
    const costUsd = record();
    if (costUsd === null) return false;
    for (const debit of deductAllowance(this.deps.db.allowance.listUnexpired(now), costUsd, now)) {
      this.deps.db.allowance.setUsed(debit.bucketId, debit.usedUsd);
    }
    return true;
  }

  /** `GET /model-access`：方式 + 已用比例 / 是否耗尽 / 重置时刻 / 近 7 日每日额度已用比例（不含美元数与模型）。 */
  async view(): Promise<ModelAccessView> {
    const { buckets, now } = await this.todaysBuckets();
    const historyFrom = new Date(now.getTime() - (DAILY_USAGE_HISTORY_DAYS - 1) * DAY_MS);
    const history = dailyUsageHistory(this.deps.db.allowance.listUnexpired(historyFrom), now);
    const resetsAt = nextUtcMidnight(now).toISOString();
    // 熔断标记只读一次：视图里两处用到它，前后两次读可能不一致
    const circuit = await this.deps.hosted.circuit();
    const routinesPaused =
      (await this.routineAccessUnder("check", () => Promise.resolve(circuit))) ===
      "routine_allowance";
    return {
      mode: this.deps.mode(),
      hostedUnavailable: circuit === "paused",
      usage: {
        usedRatio: allowanceUsedRatio(buckets, now),
        exhausted: isAllowanceExhausted(buckets, now),
        resetsAt,
        routinesPausedUntil: routinesPaused ? resetsAt : null,
        starterExpiresAt: starterAllowanceExpiresAt(buckets, now),
        history,
        computerRunSecondsToday: this.deps.computerUsage.runSecondsOn(
          utcDay(now),
          this.deps.db.entitlement.get(),
          now,
        ),
      },
    };
  }

  /** 当日 Routine 花费是否已达上限（占比现读 KV）。 */
  private async routineCapReached(
    buckets: readonly AllowanceBucket[],
    now: Date,
  ): Promise<boolean> {
    const share = await this.deps.hosted.routineSharePercent();
    // 占比读完回到此刻的当日账（await 之间可能有扣账）。
    const spent = this.deps.db.routineAllowance.spentUsd(utcDay(now));
    return isRoutineAllowanceReached(buckets, spent, share, now);
  }

  /**
   * 此刻的额度桶：先补领起步额度（按需），再惰性建当日桶（当日首次用到才读每日额度），顺手清掉用量柱窗口（7 日）以外的旧桶。
   * 「此刻」取在领取之后，刚领到的桶即生效。BYOK 也走这里建桶，只是不领起步额度、也不扣模型花费。
   */
  private async todaysBuckets(): Promise<{ buckets: AllowanceBucket[]; now: Date }> {
    // 起步额度是「首次用托管」才领（BYOK 所有者看用量页不触发）。
    if (this.deps.mode() === "hosted" && this.nextClaim(this.deps.now()) !== null) {
      this.claiming ??= this.claimStarterGrants().finally(() => {
        this.claiming = null;
      });
      await this.claiming;
    }
    const now = this.deps.now();
    const buckets = this.deps.db.allowance.listUnexpired(now);
    const today = dailyAllowanceBucket(now, "0");
    const entitlement = this.deps.admission.entitlementOf(this.deps.db.entitlement.get(), now);
    const existing = buckets.find((bucket) => bucket.bucketId === today.bucketId);
    if (existing !== undefined) return this.raiseForUpgrade(existing, entitlement, buckets, now);
    const amountUsd = microUsdToUsd(
      dailyAllowanceMicroUsdFor(
        entitlement,
        await this.deps.hosted.freeDailyAllowanceOverrideMicroUsd(),
      ),
    );
    this.deps.db.allowance.ensure(dailyAllowanceBucket(now, amountUsd));
    const retainFrom = new Date(now.getTime() - DAILY_USAGE_HISTORY_DAYS * DAY_MS);
    this.deps.db.allowance.deleteExpiredBefore(retainFrom.toISOString());
    this.deps.db.routineAllowance.deleteBefore(utcDay(retainFrom));
    this.deps.computerUsage.deleteBefore(utcDay(retainFrom));
    return { buckets: this.deps.db.allowance.listUnexpired(now), now };
  }

  /**
   * 当日桶建好即定格金额，唯一例外是日内升级：付费档的权益额度大于当日桶时调高到权益值（只升不降——到期 / 降档从下一个 UTC 日
   * 起生效，不在日内把已在用的额度突然收走）。free 档的 KV 覆盖不走这里（仍按建桶时定格）。
   */
  private raiseForUpgrade(
    bucket: AllowanceBucket,
    entitlement: HostedEntitlementFacts,
    buckets: AllowanceBucket[],
    now: Date,
  ): { buckets: AllowanceBucket[]; now: Date } {
    if (entitlement.free || entitlement.dailyAllowanceMicroUsd === null) return { buckets, now };
    const entitledUsd = microUsdToUsd(entitlement.dailyAllowanceMicroUsd);
    if (!safeBN(entitledUsd).gt(bucket.amountUsd)) return { buckets, now };
    this.deps.db.allowance.setAmount(bucket.bucketId, entitledUsd);
    return { buckets: this.deps.db.allowance.listUnexpired(now), now };
  }

  /** 下一轮该领哪一笔（纯读本地状态，不发 RPC）；null = 这次不用领。 */
  private nextClaim(now: Date): StarterGrantKind | null {
    const claims = this.deps.db.allowanceClaims;
    const starter = claims.get("starter");
    if (!claimedGrant(starter)) return isDue(starter, now) ? "starter" : null;
    // 基础起步额度窗口内才问入金加赠（SIGLA-1943 裁决：窗口过了不再发）
    if (Date.parse(starter.expiresAt) <= now.getTime()) return null;
    const bonus = claims.get("starter_deposit_bonus");
    return !claimedGrant(bonus) && isDue(bonus, now) ? "starter_deposit_bonus" : null;
  }

  /**
   * 一轮领取（ADR-0239 §7 / SIGLA-1943）：基础起步额度没领到就领；领到了、窗口内、加赠还没领到就问一次加赠（server 查 HL 入金）。
   * 失败、超时与「没资格」都只记下次再试的时刻，绝不挡这次对话（先用每日额度）。
   */
  private async claimStarterGrants(): Promise<void> {
    if (this.nextClaim(this.deps.now()) === "starter") {
      const receipt = await this.attempt("starter", STARTER_RETRY_MS, this.deps.starter.claim);
      if (receipt === null) return;
    }
    if (this.nextClaim(this.deps.now()) === "starter_deposit_bonus") {
      await this.attempt(
        "starter_deposit_bonus",
        DEPOSIT_BONUS_RETRY_MS,
        this.deps.starter.claimDepositBonus,
      );
    }
  }

  /**
   * 调一次领取 RPC：先落幂等键与「下次再试」时刻（请求在途也算一次尝试），领到即据回执建桶并记下；null / 抛错 / 超时 →
   * 保持退避，下次带同一个幂等键重试（回执丢了也认得回来）。
   */
  private async attempt(
    kind: StarterGrantKind,
    retryMs: number,
    claim: (requestId: string) => Promise<StarterGrantReceipt | null>,
  ): Promise<StarterGrantReceipt | null> {
    const claims = this.deps.db.allowanceClaims;
    const requestId = claims.begin(
      kind,
      this.deps.newId(),
      new Date(this.deps.now().getTime() + retryMs),
    );
    let receipt: StarterGrantReceipt | null;
    try {
      receipt = await withTimeout(claim(requestId), CLAIM_TIMEOUT_MS);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "starter_allowance_claim_failed",
          kind,
          error: error instanceof Error ? error.message : "unknown",
        }),
      );
      return null;
    }
    if (receipt === null || receipt.kind !== kind) return null;
    this.deps.db.allowance.ensure(starterAllowanceBucket(receipt, this.deps.now()));
    claims.claimed(receipt);
    return receipt;
  }
}
/** 没有行（从没试过）或过了退避时刻。 */
function isDue(claim: StarterGrantClaim | null, now: Date): boolean {
  return (
    claim === null || (claim.grantId === null && Date.parse(claim.nextAttemptAt) <= now.getTime())
  );
}

/** RPC 不带取消：超时只是不再等它（它若随后成功，下次用同一幂等键领回来）。 */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("claim timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function claimedGrant(
  claim: StarterGrantClaim | null,
): claim is Extract<StarterGrantClaim, { grantId: string }> {
  return claim !== null && claim.grantId !== null;
}

function exhausted(now: Date): PlatformRejection {
  return { reason: "allowance_exhausted", resetsAt: resetsAtOf(now) };
}

function resetsAtOf(now: Date): string {
  return nextUtcMidnight(now).toISOString();
}
