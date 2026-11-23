import type { LanguageModelV4 } from "@ai-sdk/provider";
import { z } from "zod";

import {
  MODEL_ACCESS_MODES,
  type CredentialStatus,
  type ModelAccessMode,
  type ModelErrorCode,
  type ModelOrigin,
  type ModelProvider,
  type ModelSlot,
} from "@sigla/agent-tooling";
import { safeBN } from "@sigla/shared-kernel/server";

import {
  byokSummaryModelId,
  hostedCandidates,
  routeNoTraining,
  routeOrigin,
} from "../../domain/routing/ModelRoute";
import type { ModelRejectReason } from "../../domain/value-objects/model/accessRejection";
import type {
  HostedPurpose,
  HostedRoutes,
  HostedTier,
} from "../../domain/value-objects/model/hostedRouting";
import { isSubscriptionProvider } from "../../domain/value-objects/model/modelCatalog";
import { classifyModelCallError } from "../../infrastructure/model-providers/probeModel";
import {
  createLanguageModel,
  type ProviderTransport,
} from "../../infrastructure/model-providers/providerClient";
import type { MeteredModelSource } from "../../infrastructure/model-providers/runUsageMiddleware";
import type { ModelAccessRepositories } from "../../infrastructure/sqlite/modelAccessDatabase";
import type { ModelCredentialService, ResolvedModel } from "./ModelCredentialService";

// 模型接入（ADR-0239 §1 / §2 / §4，ADR-0327 §1）：所有者级 `hosted` / `byok` 二选一。BYOK 原样走模型凭证；托管走用途路由 + 平台 key，
// 按每次模型调用的花费经 {@link HostedAllowancePort} 扣平台额度。**平台额度本体（额度桶 / 起步额度 / 每日额度 / Routine 日内上限 / 用量视图）
// 是所有者级花费账本，归核心 `PlatformAllowanceService`**；本服务只回每次调用的成本、经端口扣账。
// 跑在所有者 DO 里：读 → 算 → 扣之间没有 await，DO 单线程即原子。

/**
 * 托管首个内容帧期限（后面还有直连可切时）：中转 / 上游挂住时不等满 90s 流空闲阈值就切直连（ADR-0312 §4）。
 * 取 20s 的依据：托管上下文硬上限 80K token（`DEFAULT_CONTEXT_THRESHOLDS.hosted`），flash 级模型这个量级的首 token 正常在数秒内，
 * 留数倍余量免得慢一点的正常请求被误切；超时后直连仍有约 100s 才撞 harness 的 120s 流停滞看门狗（按中断重试、不切候选）。
 * 首次线上命中 `hosted_model_failover` + `upstream_error` 偏多时按实测首帧延迟再调。
 */
const HOSTED_GO_FIRST_CONTENT_TIMEOUT_MS = 20_000;

/** `PUT /model-access` 的请求体：只切方式，凭证不动（SIGLA-1948）。 */
export const SetModelAccessInputSchema = z.strictObject({ mode: z.enum(MODEL_ACCESS_MODES) });
export type SetModelAccessInput = z.infer<typeof SetModelAccessInputSchema>;

/** 显式切换的结果：没有凭证切不到 `byok`（BYOK 不能没有 key）。 */
export type SelectModeResult =
  { readonly ok: true } | { readonly ok: false; readonly error: "no_credential" };

/** 提交前 / 模型调用前的拒绝：`allowance_exhausted` 带每日额度的重置时刻。 */
export interface ModelAccessRejection {
  readonly reason: ModelRejectReason;
  readonly resetsAt: string | null;
}

/** 托管调用前的额度预检结果：可用时带当前档位（权益快照决定路由）；耗尽 / Routine 日内上限已到带每日额度的重置时刻。 */
export type HostedPreflight =
  | { readonly ok: true; readonly tier: HostedTier }
  | { readonly ok: false; readonly resetsAt: string };

/**
 * 平台额度端口（ADR-0327 规则一：model-access 不依赖核心，它要的核心事实声明成端口，`apps/bot` 用核心 `PlatformAllowanceService` 实现）。
 * 额度 / 档位 / Routine 日内上限都是核心的所有者级账本，本 context 只问「能不能调」与「这次花了多少」。
 */
export interface HostedAllowancePort {
  /** BYOK 首次模型调用前补建当日桶（不扣额度，只是让平台额度池在：云电脑等平台成本按同一个池扣，ADR-0255 §1）。 */
  ensureDailyBucket(): Promise<void>;
  /** 托管调用前预检：先补领起步额度、惰性建当日桶；可用 ≤ 0 即拒；`routine` 用途另查当日上限。 */
  preflight(purpose: HostedPurpose): Promise<HostedPreflight>;
  /** 一次托管调用结束的扣账（花费 > 0）：按生效桶 FEFO 扣（允许末次扣成负数），`routine` 用途另记当日 Routine 花费。 */
  debit(costUsd: string, purpose: HostedPurpose): void;
}

/**
 * 这一次模型调用的一个候选：现建现丢的 provider 客户端 + 计价来源（整个交给用量中间件，`MeteredModelSource`）+ 它的错误归一与扣账。
 */
export interface AccessCandidate extends MeteredModelSource {
  readonly languageModel: LanguageModelV4;
  /** 归一一次调用错误：BYOK 顺带改凭证状态；托管不碰凭证（平台 key 的失效不是用户的事）。 */
  recordError(error: unknown): ModelErrorCode;
  /** 这一候选的一次模型调用结束（用量中间件 `onUsage`）：托管按花费扣额度；BYOK 不动（成本在用户自己的 key 上）。 */
  charge(costUsd: string | null): void;
}

/**
 * 解析出来的这一次模型调用：接入方式 + 有序候选（BYOK 一个，压缩时摘要模型在前、槽里的模型兜底；托管按档位 × 用途路由，首选不可用时同一次调用换下一个，
 * harness 用 `failoverLanguageModel` 串起来）+ 扣账。顶层 provider / 模型 id = 首选候选（Run 开始时先记它）。
 */
export interface AccessModel {
  readonly mode: ModelAccessMode;
  readonly slot: ModelSlot;
  readonly provider: ModelProvider;
  readonly modelId: string;
  /** 解析那一刻的凭证状态（托管恒 `ok`）。 */
  readonly status: CredentialStatus;
  readonly candidates: readonly AccessCandidate[];
}

export type ModelAccessResolution =
  | { readonly ok: true; readonly model: AccessModel }
  | { readonly ok: false; readonly rejection: ModelAccessRejection };

export interface ModelAccessServiceDeps {
  readonly db: Pick<ModelAccessRepositories, "modelAccess" | "modelCredential">;
  readonly credentials: () => ModelCredentialService;
  readonly allowance: HostedAllowancePort;
  readonly hosted: {
    /** 档位 × 用途路由表（代码缺省 + KV `hostedModels` 覆盖，校验不过已回落缺省）：每次模型调用现读。 */
    readonly routes: () => Promise<HostedRoutes>;
    /**
     * 一次托管扣账（花费 > 0）的运营指标：平台软闸的原料（cron 聚合当日托管总花费）。只报平台按量实付的花费，订阅采购的候选
     *（OpenCode Go，按影子价扣用户额度）不报（ADR-0312 §3）。写失败由实现吞掉。
     */
    readonly recordSpend: (spend: {
      readonly purpose: HostedPurpose;
      readonly costUsd: string;
    }) => void;
    /**
     * 平台 key（Secrets Store，每环境每家一把）+ 这家的托管出站配置，成对给出：OpenCode Go 的 key 是平台中转的 token，只与中转地址
     * 一起出现（ADR-0312 §7）。每次模型调用现读，不缓存。null = 这家在本部署不可用，跳过该候选；抛 = 配置错，这轮调用失败。
     */
    readonly endpoint: (
      provider: ModelProvider,
    ) => Promise<{ readonly apiKey: string; readonly transport: ProviderTransport } | null>;
  };
}

export class ModelAccessService {
  private readonly deps: ModelAccessServiceDeps;

  constructor(deps: ModelAccessServiceDeps) {
    this.deps = deps;
  }

  mode(): ModelAccessMode {
    return this.deps.db.modelAccess.mode();
  }

  /**
   * 这一槽此刻的模型来源（ADR-0242 §14）：托管恒 `preset`；BYOK 按槽里凭证的 provider，自定义端点为 `custom`。槽空着（解析会被拒）也记
   * `custom`（fail-closed）。
   */
  slotOrigin(slot: ModelSlot): ModelOrigin {
    return routeOrigin(this.mode(), this.deps.db.modelCredential.forSlot(slot));
  }

  /**
   * 这一槽此刻用的是不是不训练的模型（ADR-0299 §5）：托管 = 这个 bot 要不可训练内容时恒走 `no_training` 路由（候选只收不训练的模型），
   * 否则走 DeepSeek 直连；BYOK 按槽里凭证的 provider（自定义端点、槽空着都算否，fail-closed）。
   */
  slotNoTraining(slot: ModelSlot, botNeedsNoTraining: boolean): boolean {
    return routeNoTraining(
      this.mode(),
      this.deps.db.modelCredential.forSlot(slot),
      botNeedsNoTraining,
    );
  }

  /**
   * 所有者显式切换（`PUT /model-access`，SIGLA-1948）：切 `hosted` 恒可、凭证留着，随时切回；切 `byok` 要有凭证——
   * 失效的凭证也放行（切过去照样被 `invalid_key` / `out_of_credit` 拒，由失效卡引导修 key），不替用户回落。
   */
  select(mode: ModelAccessMode): SelectModeResult {
    if (mode === "byok" && this.deps.db.modelCredential.list().length === 0) {
      return { ok: false, error: "no_credential" };
    }
    this.deps.db.modelAccess.set(mode);
    return { ok: true };
  }

  /**
   * harness 的模型解析（每次模型调用前现解析）：BYOK = 现解密凭证（一个候选；`compaction` 用途另把这家的摘要模型排在前面）；托管 = 额度预检（可用 ≤ 0 即拒；`routine` 用途另查
   * 当日上限）+ 按权益快照的档位 × 用途路由出有序候选 + 平台 key。拒绝不抛，由调用方决定 Run 怎么收尾。
   * 不看平台熔断：熔断是准实时软闸，只挡新的提交与 Routine；已在跑的 Run 跑完（花费上限 = 单个 Run），硬上限是 provider 预付余额。
   */
  async resolve(
    ownerId: string,
    slot: ModelSlot,
    purpose: HostedPurpose,
    threadId?: string,
    /**
     * 这个 bot 要不可训练内容（ADR-0299 §5：在任一 `no_training` connector 上有 read 及以上授予）：托管的 `chat` / `routine` 改走
     * `no_training` 路由。BYOK 不换模型（用户自己选的），由调用方按 {@link slotNoTraining} 过滤 tool 与投影占位。
     */
    noTraining = false,
  ): Promise<ModelAccessResolution> {
    if (this.mode() === "byok") {
      // BYOK 的模型调用不扣平台额度，但每日桶照建：云电脑等平台成本按所有者的同一个池扣（ADR-0255 §1）。
      await this.deps.allowance.ensureDailyBucket();
      const credentials = this.deps.credentials();
      const resolved = await credentials.resolveModel(ownerId, slot, undefined, threadId);
      if (resolved === null)
        return { ok: false, rejection: { reason: "no_credential", resetsAt: null } };
      const candidateOf = (model: ResolvedModel): AccessCandidate => ({
        provider: model.provider,
        modelId: model.modelId,
        hosted: false,
        firstContentTimeoutMs: null,
        languageModel: model.languageModel,
        recordError: (error) =>
          credentials.recordModelError({ id: model.credentialId, provider: model.provider }, error),
        charge: () => undefined,
      });
      // 压缩（ADR-0242 §8）：同一把 key 先调这家的摘要模型，它不可用（模型下线 / 上游错误 / 限流；401 与额度用完不退——同一把 key
      // 照样失败，`failoverLanguageModel` 的 `sameCredential`）时同一次调用退回槽里的模型；
      // 这家没配摘要模型（含自定义端点）就直接用槽里的。走用户自己的 key，不替用户用平台 key。
      const summaryModelId = byokSummaryModelId(purpose, resolved, resolved.modelId);
      const summary =
        summaryModelId === null
          ? null
          : await credentials.resolveModel(ownerId, slot, summaryModelId, threadId);
      const candidates = [
        ...(summary === null ? [] : [candidateOf(summary)]),
        candidateOf(resolved),
      ];
      const [preferred] = candidates;
      if (preferred === undefined) throw new Error("byok resolution has no candidate");
      return {
        ok: true,
        model: {
          mode: "byok",
          slot,
          provider: preferred.provider,
          modelId: preferred.modelId,
          status: resolved.status,
          candidates,
        },
      };
    }
    // 额度耗尽，或 Routine 跑到一半撞上当日上限：下一次模型调用前停下（Run 记 `allowance_exhausted`）。
    const preflight = await this.deps.allowance.preflight(purpose);
    if (!preflight.ok) {
      return {
        ok: false,
        rejection: { reason: "allowance_exhausted", resetsAt: preflight.resetsAt },
      };
    }
    const { tier } = preflight;
    const route = hostedCandidates({
      purpose,
      noTraining,
      tier,
      routes: await this.deps.hosted.routes(),
    });
    // 出站为 null = 这家在本部署不可用（OpenCode Go 没配中转或中转 token 读不到，ADR-0312 §4）：跳过该候选，由后面的候选接下。
    const keyed = await Promise.all(
      route.map(async (candidate) => {
        const endpoint = await this.deps.hosted.endpoint(candidate.provider);
        return endpoint === null ? null : { candidate, ...endpoint };
      }),
    );
    const usable = keyed.filter((entry) => entry !== null);
    const candidates = usable.map(({ candidate, apiKey, transport }, index): AccessCandidate => ({
      provider: candidate.provider,
      modelId: candidate.modelId,
      hosted: true,
      // 后面还有候选可切的 Go 才早掐（ADR-0312 §4）；末位候选没得切，按流空闲阈值等
      firstContentTimeoutMs:
        candidate.provider === "opencode_go" && index < usable.length - 1
          ? HOSTED_GO_FIRST_CONTENT_TIMEOUT_MS
          : null,
      languageModel: createLanguageModel({
        provider: candidate.provider,
        // 托管的平台 key 每家一把（DeepSeek 直连 / OpenRouter ZDR / OpenCode Go 中转 token，`readHostedEndpoint`），都不分区。
        region: null,
        apiKey,
        modelId: candidate.modelId,
        transport,
        // OpenCode Go 的 `x-opencode-session` 按线程哈希，同线程的 Run 与压缩共用（ADR-0312 §6）
        threadId: threadId ?? null,
      }),
      recordError: (error) =>
        hostedModelError(
          candidate.provider,
          classifyModelCallError(candidate.provider, error),
          index === usable.length - 1,
        ),
      charge: (costUsd) => this.charge(costUsd, purpose, candidate.provider),
    }));
    const [preferred] = candidates;
    if (preferred === undefined) throw new Error("hosted route has no usable candidate");
    return {
      ok: true,
      model: {
        mode: "hosted",
        slot,
        provider: preferred.provider,
        modelId: preferred.modelId,
        status: "ok",
        candidates,
      },
    };
  }

  /**
   * 托管扣账：先记平台花费指标（不论有没有桶可扣——平台实打实花了），再经端口按调用结束那一刻的生效桶 FEFO 扣。估不出价（null）不扣——托管候选都在白名单内且托管有价（静态价或影子价），
   * 走到这里是白名单配置错了。
   * 平台花费指标只记按量实付的 provider：订阅采购（OpenCode Go）的花费是影子价，平台没按量付这笔钱，计进去会让平台日预算熔断
   * 在 Go 承担流量后照旧时点误跳、全员暂停托管（ADR-0312 §3）。用户额度照影子价扣，不受影响。
   */
  private charge(costUsd: string | null, purpose: HostedPurpose, provider: ModelProvider): void {
    if (costUsd === null) {
      console.error(JSON.stringify({ event: "hosted_cost_unpriced" }));
      return;
    }
    if (safeBN(costUsd).gt(0) && !isSubscriptionProvider(provider))
      this.deps.hosted.recordSpend({ purpose, costUsd });
    this.deps.allowance.debit(costUsd, purpose);
  }
}

/**
 * 平台 key / 平台订阅的失败（`invalid_key` / `out_of_credit` / `plan_limit_reached`）不是用户的 key 出了问题：落到 Run 上的一律归成
 * `upstream_error`（Run 记 `model_error`），不出「你的 key 被拒 / 你的套餐用完」；平台 key 失效另记结构化事件（余额低于阈值另由
 * apps/bot 的每小时 cron 告警，SIGLA-1951）。
 * 非末位候选的 `invalid_key` / `plan_limit_reached` 保留原码：它们在切换码里，同一次调用换下一候选，`hosted_model_failover` 带原码
 * 让运营分清是额度用完还是 key 失效（ADR-0312 Decision 4，SIG-39）；末位候选的错误交给 Run 收尾，照旧归一。
 * 非末位候选的原码不会落到 Run：这两个码只从带 HTTP 状态的建流失败归出（吐出内容之前，必切换）；流中途的错误帧不带状态、归
 * `upstream_error`；调用被中止时 Run 记 `cancelled`、不看错误码。
 * 平台 key 失效事件带 provider：OpenCode Go 中转 token 的 401 有直连兜底（可切走），DeepSeek 预付 key 的 401 没有兜底（致命），
 * 运营要分得开。
 */
function hostedModelError(
  provider: ModelProvider,
  code: ModelErrorCode,
  isFinalCandidate: boolean,
): ModelErrorCode {
  if (code === "invalid_key" || code === "out_of_credit")
    console.error(JSON.stringify({ event: "hosted_platform_key_failed", provider, code }));
  if (code === "out_of_credit") return "upstream_error";
  if (code === "invalid_key" || code === "plan_limit_reached")
    return isFinalCandidate ? "upstream_error" : code;
  return code;
}
