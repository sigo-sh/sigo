/**
 * WithdrawalFlow — 提现流程读模型（ADR-0156；术语见 funds CONTEXT.md「提现流程（Withdrawal Flow）」）。
 *
 * 一次 Withdraw 从提交到落到目标链钱包的生命周期：`signing` →（仅结果未知时）`confirming` →
 * `processing` → `arrived`。`slow` / `unverified` 不落盘，由 `withdrawalFlowPhase` 按时间、路线与到账复查结论派生。
 * Flow 属于 master 账户，不属于弹窗；持久化与分键在 headless store，本文件只放纯推进规则。
 *
 * 金额一律字符串（JSON 可序列化、不丢精度），算术时再进 BigNumber。
 * 实测依据：docs/spikes/hl-withdraw-shape/FINDINGS.md（SIGLA-935）；HyperEVM 路线见
 * docs/spikes/hl-hyperevm-withdraw-shape/FINDINGS.md（ADR-0159）。
 */
import { safeBN } from "@sigla/shared-kernel";

/** 走 Withdrawal Flow 的 USDC 路线：CCTP / Legacy 落到 Arbitrum，HyperEVM 落到同地址的 HyperEVM（ADR-0159）。 */
export type WithdrawalFlowRouteId = "cctp" | "legacy-bridge" | "hyperevm";

/** 目标网络。 */
export type WithdrawalFlowTargetNetwork = "arbitrum" | "hyperevm";

/** 落盘的阶段（`signing` 只在内存）。 */
export type WithdrawalFlowStage = "signing" | "confirming" | "processing" | "arrived";

/**
 * 对外展示的阶段 = 落盘阶段 + 派生态：
 * - `slow`：`processing` 超出路线常规时长，仍在等。
 * - `unverified`，两种来由（`withdrawalFlowUnverifiedReason`）：
 *   - `confirming` 过了核实窗口 + 宽限仍拿不到定论（账本一直读不到），需用户自行核对；
 *     后台照常核实，读到定论仍会转 `processing` 或结束。
 *   - HyperEVM 匹配到 system tx 后复查提交前闸发生翻转（ADR-0159 决策 9）：system tx 可能 revert 而 RPC 观测不到，
 *     不宣称已到账，停在这里让用户自行核对 HyperEVM 余额；用户确认后可结束 Flow（不占着名额）。
 */
export type WithdrawalFlowPhase = WithdrawalFlowStage | "slow" | "unverified";

/**
 * `processing` 超过它即 `slow`，按路线取（FINDINGS §4 D）：CCTP 实测 10–23 s 到 Arbitrum，
 * Legacy 216–226 s（历史最长 366 s）；阈值取常规耗时的数倍，只在真的异常时才出「较慢」。
 */
export const WITHDRAWAL_FLOW_SLOW_AFTER_MS: Record<WithdrawalFlowRouteId, number> = {
  cctp: 300_000,
  "legacy-bridge": 600_000,
  // HyperEVM 实测账本出账到 system tx 约 1 s（ADR-0159 决策 6），1 分钟未到账已明显异常。
  hyperevm: 60_000,
};

/**
 * `processing` 超过它即可由用户「结束跟踪」（SIGLA-944），按路线取：到账判据失配（链上形态变了 / 读源长期失败）时
 * Flow 永远等不到入账，不能永久占着提现名额、挡着自动入金桥。阈值取常规耗时的一个数量级以上，正常提现碰不到：
 * Legacy 历史最长 366 s、官方约 5 分钟（FINDINGS §4 D；
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#initiate-a-withdrawal-request），
 * 取 60 min；CCTP 实测 10–23 s，取 30 min；HyperEVM 约 1 s，取 15 min。mainnet 数据回来后再校（SIGLA-1078）。
 * 不自动结束：钱可能还在路上，Flow 自己消失会让用户以为没提成而重提。
 */
export const WITHDRAWAL_FLOW_END_TRACKING_AFTER_MS: Record<WithdrawalFlowRouteId, number> = {
  cctp: 1_800_000,
  "legacy-bridge": 3_600_000,
  hyperevm: 900_000,
};

/**
 * 结果未知时的核实窗口，按路线取（FINDINGS §4 A、§6）：CCTP 出账接受后 1–2 s 入账本，窗口 60 s；
 * Legacy 账本要等 Arbitrum finalize（历史最长 6.1 min）才出现，窗口 15 min。
 * 从 `confirmingSince` 起算：窗口结束之后发起的账本读取仍没有本笔出账，才判「确认没发出」。
 */
export const WITHDRAWAL_CONFIRMING_WINDOW_MS: Record<WithdrawalFlowRouteId, number> = {
  cctp: 60_000,
  "legacy-bridge": 900_000,
  // 账本出账与 CCTP 同形、签名后约 2 s 出现（ADR-0159 决策 6）。
  hyperevm: 60_000,
};

/**
 * 常规到账时长档位（展示用，与 `slow` 阈值同源；ADR-0159 决策 6）：壳只按档位选文案，不自己判路线。
 * HyperEVM 秒级，CCTP 约 1 分钟，Legacy 约 5 分钟。
 */
export type WithdrawalFlowArrivalEta = "seconds" | "aboutAMinute" | "aboutFiveMinutes";

const WITHDRAWAL_FLOW_ARRIVAL_ETA: Record<WithdrawalFlowRouteId, WithdrawalFlowArrivalEta> = {
  cctp: "aboutAMinute",
  "legacy-bridge": "aboutFiveMinutes",
  hyperevm: "seconds",
};

export function withdrawalFlowArrivalEta(routeId: WithdrawalFlowRouteId): WithdrawalFlowArrivalEta {
  return WITHDRAWAL_FLOW_ARRIVAL_ETA[routeId];
}

/** `confirming` 通常多久有结论（展示用，与核实窗口同源）：Legacy 要等桥 finalize，最长约 15 分钟。 */
export type WithdrawalConfirmingEta = "underAMinute" | "upToFifteenMinutes";

const WITHDRAWAL_CONFIRMING_ETA: Record<WithdrawalFlowRouteId, WithdrawalConfirmingEta> = {
  cctp: "underAMinute",
  "legacy-bridge": "upToFifteenMinutes",
  hyperevm: "underAMinute",
};

export function withdrawalConfirmingEta(routeId: WithdrawalFlowRouteId): WithdrawalConfirmingEta {
  return WITHDRAWAL_CONFIRMING_ETA[routeId];
}

/** 窗口结束后再给账本读取的宽限：仍拿不到一次成功读取即 `unverified`，不无限转圈。 */
export const WITHDRAWAL_CONFIRMING_GRACE_MS = 30_000;

/**
 * 签名阶段的执行计划进度：统一账户单签；分离账户缺口时先签 spot→perp 划转，再签提现（第几签 / 共几签）。
 */
export type WithdrawalSigningStep =
  | { readonly phase: "withdraw"; readonly step: 1; readonly total: 1 }
  | { readonly phase: "transfer"; readonly step: 1; readonly total: 2 }
  | { readonly phase: "withdraw"; readonly step: 2; readonly total: 2 };

/** 带币种的费用（回执用）：Arbitrum 路线扣 USDC，HyperEVM 路线由 HyperCore 收 HYPE（ADR-0159 决策 5）。 */
export interface WithdrawalFlowFee {
  readonly amount: string;
  readonly asset: string;
}

/** 目标链上匹配到的实际入账。 */
export interface WithdrawalFlowArrival {
  /** 目标链入账 tx（Arbitrum tx；HyperEVM 为 system tx）。 */
  readonly txHash: `0x${string}`;
  /** 实到额（链上入账额，human 单位）。 */
  readonly amount: string;
  /** 入账区块时间（ms）。 */
  readonly time: number;
  /** 去重键：同一笔入账不能被两条 Flow 认领。 */
  readonly claimKey: string;
}

export interface WithdrawalFlowIntent {
  /** 用户提交额（USDC，已量化到 6 位）。 */
  readonly amount: string;
  readonly asset: string;
  readonly targetNetwork: WithdrawalFlowTargetNetwork;
  readonly routeId: WithdrawalFlowRouteId;
  /** 发起提现的 master 地址（小写）：HL 账本出账的发送方、HL 账户历史的主人。 */
  readonly master: string;
  /**
   * 目标链上的收款地址（小写；ADR-0160「提现目的地址」）。外部钱包与 HyperEVM 路线恒等于 master；
   * 内嵌钱包在 Arbitrum 路线上由用户填写，可以不是 master。到账检测盯它。
   */
  readonly destination: string;
  /**
   * 该路线从提交额里扣掉的 USDC 上限（CCTP 为 Circle `maxFee`，Legacy 为固定 1，HyperEVM 不扣 USDC 为 0）；
   * 到账金额匹配用。HyperEVM 的 HYPE 手续费不在此列，见 `ledgerFee`。
   */
  readonly maxFeeUsdc: string;
}

export interface WithdrawalFlowSubmission {
  /**
   * 提现 action 的签名 nonce（ms，十进制字符串）。两条路线的精确关联键（FINDINGS §4 前提）：
   * CCTP = 账本 `send.nonce` = Arbitrum hookData 末 8 字节；Legacy × 1000 = 账本 / `FinalizedWithdrawal` nonce。
   */
  readonly signedNonce: string;
  /**
   * 提交时刻（ms）：HyperCore 接受（HL 回 `ok`）的客户端时刻；结果未知时取签名 nonce 的时刻
   * （nonce 在签名前按 `Date.now()` 生成，是接受时刻的下界，账本 / 链上匹配的时间下限不会因此漏掉本笔）。
   */
  readonly submittedAt: number;
  /** HL 账本出账 hash（CCTP / HyperEVM 接受后 1–2 s 出现；Legacy 账本不在接受时出现，恒 `null`）。 */
  readonly ledgerHash: string | null;
  /**
   * 账本出账条目上 HyperCore 收的费用（HyperEVM 回执的 Fee 行，数据来自账本 `nativeTokenFee`，单位 HYPE）；
   * 与 `ledgerHash` 同时记下。Arbitrum 路线的回执费用按目标链实到额算，不用它，恒 `null`。
   */
  readonly ledgerFee: WithdrawalFlowFee | null;
}

export type WithdrawalFlow =
  | (WithdrawalFlowIntent & {
      readonly stage: "signing";
      readonly signingStep: WithdrawalSigningStep | null;
    })
  | (WithdrawalFlowIntent &
      WithdrawalFlowSubmission & {
        readonly stage: "confirming";
        /** 进入 `confirming`（提交结果未知）的客户端时刻；核实窗口从它起算。 */
        readonly confirmingSince: number;
      })
  | (WithdrawalFlowIntent &
      WithdrawalFlowSubmission & {
        readonly stage: "processing";
        /**
         * HyperEVM：已匹配到 system tx，但到账后复查提交前闸发生翻转（ADR-0159 决策 9），不能宣称已到账。
         * 非 `null` 即派生 `unverified`；Arbitrum 路线恒 `null`。
         */
        readonly heldArrival: WithdrawalFlowArrival | null;
      })
  | (WithdrawalFlowIntent &
      WithdrawalFlowSubmission & {
        readonly stage: "arrived";
        readonly arrival: WithdrawalFlowArrival;
      });

export type WithdrawalFlowEvent =
  | { readonly type: "signingProgress"; readonly step: WithdrawalSigningStep }
  /**
   * HyperCore 已接受（HL 回 `ok`，FINDINGS §6：`ok` 已是确定信号，不等账本）。
   * `amount` 是执行器实际提交的金额（已量化），取代发起时的用户输入。
   */
  | {
      readonly type: "accepted";
      readonly amount: string;
      readonly signedNonce: string;
      readonly submittedAt: number;
    }
  /**
   * 提交结果未知（落地口径 `unknown`：请求发出后传输层断了）：进入 `confirming`，由 HL 账本核实。
   * 金额沿用发起时的意图（已按执行器同一规则量化）。
   */
  | {
      readonly type: "unconfirmed";
      readonly signedNonce: string;
      readonly submittedAt: number;
      readonly confirmingSince: number;
    }
  /** 提交未成立（钱包拒签 / 提交前失败 / HL 拒绝）：Flow 结束。 */
  | { readonly type: "abandoned" }
  /**
   * 核实命中本次出账 ⇒ `processing`；`ledgerHash` 为回执用的 HL 交易 hash（Legacy 恒 `null`），
   * `ledgerFee` 为账本上的 HyperCore 费用（只有 HyperEVM 记）。
   */
  | {
      readonly type: "submissionConfirmed";
      readonly ledgerHash: string | null;
      readonly ledgerFee: WithdrawalFlowFee | null;
    }
  /** 核实窗口结束后的账本读取确认没有本次出账：Flow 结束，可安全重试。 */
  | { readonly type: "confirmedNotSent" }
  /** HL 账本核实到本次出账：记下 HL 交易 hash 与 HyperCore 费用（回执用）。 */
  | {
      readonly type: "ledgerConfirmed";
      readonly ledgerHash: string;
      readonly ledgerFee: WithdrawalFlowFee | null;
    }
  /** 目标链入账命中（`confirming` 时也算：钱到了即证明已发出）。 */
  | { readonly type: "arrived"; readonly arrival: WithdrawalFlowArrival }
  /**
   * HyperEVM：匹配到 system tx，但复查提交前闸发生翻转（ADR-0159 决策 9）⇒ 停在 `processing` 并派生 `unverified`。
   * 同样证明已发出（`confirming` 时也算）。
   */
  | { readonly type: "arrivalHeld"; readonly arrival: WithdrawalFlowArrival }
  /**
   * 用户确认结束（已到账页的 Done / Withdraw more；到账复查翻转后的 Done）。
   * `confirming` 不能被用户结束：只有核实结论能结束它。
   */
  | { readonly type: "finished" }
  /**
   * 用户放弃等待（SIGLA-944）：只对还在等到账的 `processing` 生效，且须过了路线的结束阈值（`nowMs` 为用户操作时刻）。
   * `confirming` 不能放弃：结果未知时放行重提可能双重提现。
   */
  | { readonly type: "trackingEnded"; readonly nowMs: number };

export function beginWithdrawalFlow(intent: WithdrawalFlowIntent): WithdrawalFlow {
  return { ...intent, stage: "signing", signingStep: null };
}

/**
 * 阶段推进。返回 `null` = Flow 结束；不合法的越级事件原样返回（同一引用），
 * 例如 HyperCore 已接受后不能再被「放弃」结束，签名阶段不能直接跳到已到账。
 */
export function advanceWithdrawalFlow(
  flow: WithdrawalFlow,
  event: WithdrawalFlowEvent,
): WithdrawalFlow | null {
  switch (event.type) {
    case "signingProgress":
      return flow.stage === "signing" ? { ...flow, signingStep: event.step } : flow;
    case "accepted": {
      if (flow.stage !== "signing") return flow;
      const { signingStep: _signingStep, ...intent } = flow;
      return {
        ...intent,
        amount: event.amount,
        stage: "processing",
        signedNonce: event.signedNonce,
        submittedAt: event.submittedAt,
        ledgerHash: null,
        ledgerFee: null,
        heldArrival: null,
      };
    }
    case "unconfirmed": {
      if (flow.stage !== "signing") return flow;
      const { signingStep: _signingStep, ...intent } = flow;
      return {
        ...intent,
        stage: "confirming",
        signedNonce: event.signedNonce,
        submittedAt: event.submittedAt,
        confirmingSince: event.confirmingSince,
        ledgerHash: null,
        ledgerFee: null,
      };
    }
    case "abandoned":
      return flow.stage === "signing" ? null : flow;
    case "submissionConfirmed":
      return flow.stage === "confirming"
        ? {
            ...confirmedSubmission(flow),
            stage: "processing",
            ledgerHash: event.ledgerHash,
            ledgerFee: event.ledgerFee,
            heldArrival: null,
          }
        : flow;
    case "confirmedNotSent":
      return flow.stage === "confirming" ? null : flow;
    case "ledgerConfirmed":
      // 账本出账与目标链入账各自到达，顺序不定（刷新后补查可能同时到）：已到账后仍可补记 hash。
      // `confirming` 的账本命中走 `submissionConfirmed`，不在这里只记 hash。
      return (flow.stage === "processing" || flow.stage === "arrived") && flow.ledgerHash === null
        ? { ...flow, ledgerHash: event.ledgerHash, ledgerFee: event.ledgerFee }
        : flow;
    case "arrived": {
      if (flow.stage === "processing") {
        // 复查已翻转的到账不再被后续轮询改判成已到账。
        if (flow.heldArrival !== null) return flow;
        const { heldArrival: _heldArrival, ...submitted } = flow;
        return { ...submitted, stage: "arrived", arrival: event.arrival };
      }
      return flow.stage === "confirming"
        ? { ...confirmedSubmission(flow), stage: "arrived", arrival: event.arrival }
        : flow;
    }
    case "arrivalHeld": {
      if (flow.stage === "processing") {
        return flow.heldArrival === null ? { ...flow, heldArrival: event.arrival } : flow;
      }
      return flow.stage === "confirming"
        ? { ...confirmedSubmission(flow), stage: "processing", heldArrival: event.arrival }
        : flow;
    }
    case "finished":
      return flow.stage === "arrived" || (flow.stage === "processing" && flow.heldArrival !== null)
        ? null
        : flow;
    case "trackingEnded":
      return withdrawalFlowCanEndTracking(flow, event.nowMs) ? null : flow;
  }
}

/** 核实有了结论：去掉 `confirming` 专属的核实起点。 */
function confirmedSubmission(flow: Extract<WithdrawalFlow, { stage: "confirming" }>) {
  const { confirmingSince: _confirmingSince, stage: _stage, ...submitted } = flow;
  return submitted;
}

/** `confirming` 的核实窗口结束时刻（ms）：之后发起的账本读取没命中即可判「确认没发出」。 */
export function withdrawalConfirmingDeadline(
  flow: Extract<WithdrawalFlow, { stage: "confirming" }>,
): number {
  return flow.confirmingSince + WITHDRAWAL_CONFIRMING_WINDOW_MS[flow.routeId];
}

/**
 * 展示阶段（恰好等于阈值仍是原阶段）：
 * - `processing` 距提交超过路线阈值即 `slow`；到账复查翻转（`heldArrival`）即 `unverified`；
 * - `confirming` 过了核实窗口 + 宽限仍在（没拿到定论）即 `unverified`。
 */
export function withdrawalFlowPhase(flow: WithdrawalFlow, nowMs: number): WithdrawalFlowPhase {
  if (flow.stage === "processing" && flow.heldArrival !== null) return "unverified";
  const changeAt = withdrawalFlowPhaseChangeAt(flow);
  if (changeAt === null || nowMs < changeAt) return flow.stage;
  return flow.stage === "confirming" ? "unverified" : "slow";
}

/**
 * 当前 Withdrawal Flow 是否挡住 embedded 自动桥（ADR-0160 决策 5）：提现到账的 USDC 落在自动桥轮询的
 * 同一钱包，一旦发桥会被整额桥回 HyperCore。只要有 Flow（含 `arrived` 待用户确认、HyperEVM 路线）就挡，
 * 不按目的地址 / 路线猜；Flow 结束（没有 Flow）才放行。
 */
export function withdrawalFlowBlocksAutoDeposit(phase: WithdrawalFlowPhase | null): boolean {
  return phase !== null;
}

/**
 * 派生阶段切换的时刻（ms）：`processing` 转 `slow`、`confirming` 转 `unverified`；其他阶段 `null`。
 * 供 UI 定时重渲染。
 */
export function withdrawalFlowPhaseChangeAt(flow: WithdrawalFlow): number | null {
  switch (flow.stage) {
    case "processing":
      return flow.heldArrival !== null
        ? null
        : flow.submittedAt + WITHDRAWAL_FLOW_SLOW_AFTER_MS[flow.routeId] + 1;
    case "confirming":
      return withdrawalConfirmingDeadline(flow) + WITHDRAWAL_CONFIRMING_GRACE_MS + 1;
    default:
      return null;
  }
}

/**
 * 可由用户结束跟踪的起始时刻（ms，恰好等于阈值仍不可结束）：只有还在等到账的 `processing`（含派生 `slow`）有，
 * 其他阶段 `null`——`confirming` 结果未知、`arrived` / 到账复查翻转有自己的 Done。
 */
export function withdrawalFlowEndTrackingAt(flow: WithdrawalFlow): number | null {
  if (flow.stage !== "processing" || flow.heldArrival !== null) return null;
  return flow.submittedAt + WITHDRAWAL_FLOW_END_TRACKING_AFTER_MS[flow.routeId] + 1;
}

/** 此刻是否可由用户结束跟踪（UI 据此出「结束跟踪」，reducer 据此守 `trackingEnded`）。 */
export function withdrawalFlowCanEndTracking(flow: WithdrawalFlow, nowMs: number): boolean {
  const endAt = withdrawalFlowEndTrackingAt(flow);
  return endAt !== null && nowMs >= endAt;
}

/**
 * `nowMs` 之后下一次展示需要变化的时刻（ms）：派生阶段切换（`slow` / `unverified`）或可结束跟踪；没有则 `null`。
 * 供 UI 定时重渲染。
 */
export function withdrawalFlowNextChangeAt(flow: WithdrawalFlow, nowMs: number): number | null {
  const upcoming = [withdrawalFlowPhaseChangeAt(flow), withdrawalFlowEndTrackingAt(flow)].filter(
    (at): at is number => at !== null && at > nowMs,
  );
  return upcoming.length === 0 ? null : Math.min(...upcoming);
}

/**
 * `unverified` 的来由（展示用）：`submission` = 提交结果核实不了；`arrival` = HyperEVM 到账复查翻转。
 * 非 `unverified` 为 `null`。
 */
export type WithdrawalFlowUnverifiedReason = "submission" | "arrival";

export function withdrawalFlowUnverifiedReason(
  flow: WithdrawalFlow,
  nowMs: number,
): WithdrawalFlowUnverifiedReason | null {
  if (withdrawalFlowPhase(flow, nowMs) !== "unverified") return null;
  return flow.stage === "confirming" ? "submission" : "arrival";
}

/**
 * 回执的手续费（只有 `arrived` 才有）：
 * - Arbitrum 路线：提交额 − 链上实到额（USDC）；
 * - HyperEVM 路线：账本出账条目上的 HyperCore 费用（HYPE，ADR-0159 决策 5）；账本还没核实到为 `null`。
 */
export function withdrawalFlowFee(flow: WithdrawalFlow): WithdrawalFlowFee | null {
  if (flow.stage !== "arrived") return null;
  if (flow.routeId === "hyperevm") return flow.ledgerFee;
  return {
    amount: safeBN(flow.amount).minus(safeBN(flow.arrival.amount)).toFixed(),
    asset: flow.asset,
  };
}
