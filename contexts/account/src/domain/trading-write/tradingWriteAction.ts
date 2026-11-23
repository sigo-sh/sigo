/**
 * tradingWriteAction —— 交易写路径的唯一生产契约（ADR-0108 决策 1 / 4）。
 *
 * 写按钮需要三样输入才能回答「现在能不能按、按下去会发生什么」：账户侧的写意图门、动作侧的可提交
 * 裁决、本次写的 in-flight 状态。把三者折叠成一个答案的知识归本 module；壳只学 `disabled` /
 * `reason` / `isPending` / `run()` 四样，取不到门与裁决，因此「第二套判据」在类型上不可表达。
 *
 * 刻意**不**采用 `SideVerdict` 式的 discriminated union：那里的载荷是订单参数，union 让非法构造
 * 不可表达；这里的载荷是回调，union 会迫使每个调用方分支 `canRun`，等于把组合还给壳。
 *
 * React-free（折叠的 React state 由 `useTradingWriteAction` 持有）；接口即测试面。
 */
import { toTradingIntentGate, type TradingGateKind } from "../tradingReadiness";

/**
 * 阻塞原因分两层：账户侧是闭集（门的种类），动作侧泛型透传各 context 自己的 blocker 词汇。
 * 不压成全局闭集——perps 的下单 blocker 是 25+ 成员的市场专属集合，压进来即违反依赖方向。
 */
export type WriteBlockReason<TActionReason> =
  | { readonly kind: "gate"; readonly gate: TradingGateKind }
  | { readonly kind: "action"; readonly reason: TActionReason };

/**
 * `run()` 没跑起来的原因 = 阻塞原因 + 只在结局里才有意义的 `superseded`：用户已在确认框放行，
 * 但复核发现草稿 / runtime / 账户就绪已换代，或门 / 裁决已翻转，本次写意图作废（ADR-0108 Addendum A1'）。
 * 不并进 `WriteBlockReason`——那份同时驱动按钮常驻 `reason`，「已过期」在按钮态上不可表达。
 *
 * `cause`：确认后被**门 / 裁决**拦下时带上拦下的原因（门臂 guard 已自己开出门 UI；动作臂壳据此亮逐格
 * 错误并聚焦）；草稿 / 就绪换代没有 cause。
 */
export type WriteRunAbortReason<TActionReason> =
  | WriteBlockReason<TActionReason>
  | {
      readonly kind: "superseded";
      readonly cause?: WriteBlockReason<TActionReason>;
    };

/**
 * 写结果只加「有没有跑起来」这一层，跑起来之后原样透传 `TResult`：module 拥有的知识止于
 * 门 / 确认 / in-flight，写出去之后交易所说了什么归各 context（订单的三态语义不外溢到撤单与改杠杆）。
 *
 * `ran: false` 的落点：确认前——门挡下（gate 臂）、`disabled` 时仍被调用（action 臂）、用户在确认框
 * 取消（无 reason——取消不是「被拦」）；确认后——任何没真提交的结局一律 superseded（带可选 cause，
 * 用户以为下了单，壳必须报错）。没开过确认窗（`confirmBeforeOrder=false`）就不存在「确认后」，仍走原臂。
 */
export type WriteRunOutcome<TResult, TActionReason> =
  | { readonly ran: false; readonly reason?: WriteRunAbortReason<TActionReason> }
  | { readonly ran: true; readonly result: TResult };

export interface TradingWriteAction<TResult, TActionReason> {
  /** 只表示「按下去什么都不会发生」（输入非法 / 已 in-flight / 门连表达都不允许）。**不**表示「门没开」
   *  ——差授权时按钮仍可点，点击即打开说明窗。 */
  readonly disabled: boolean;
  /** 为什么不能提交；门层优先于动作层（壳据此在两张既有文案表间分派）。可提交时为 undefined。 */
  readonly reason?: WriteBlockReason<TActionReason>;
  readonly isPending: boolean;
  /** 唯一入口，且**恒安全**：门未开时打开对应门 UI，需要确认时走确认，就绪时才真提交。 */
  readonly run: () => Promise<WriteRunOutcome<TResult, TActionReason>>;
}

/** 动作侧裁决：能跑就给写回调，不能跑就给本 context 自己的 blocker 词汇。 */
export type WriteActionVerdict<TResult, TActionReason> =
  | { readonly canRun: true; readonly run: () => Promise<TResult> }
  | {
      readonly canRun: false;
      readonly reason: TActionReason;
      /** 不可提交但**点击仍有意义**（`run()` 会带 action reason 返回，壳据此亮出逐格错误）。
       *  缺省 false = 按下去什么都不会发生 ⇒ disabled。perps 的 `canAttempt` 正是这一格。 */
      readonly attemptable?: boolean;
      /**
       * 这个动作在当前上下文**根本没有目标**（零挂单可撤、零持仓可平），门开了也做不了 ⇒
       * 恒 disabled，压过「门没开时点击开门 UI」。
       *
       * 与 `attemptable` 的分工：用户填一填就能好的（数量为空）**不**属于这一档——那种情况下
       * 门才是第一个障碍，按钮必须仍可点、点了打开授权说明窗。
       */
      readonly unavailable?: boolean;
    };

/**
 * 门 + 裁决 + in-flight → `disabled` 的唯一判定（纯，两壳共享）。
 *
 * `canAttempt` 为假（解析中 / 角色不对）时点击确实什么都不会发生 ⇒ disabled；
 * `canAttempt` 为真但 `canSubmit` 为假（未连接 / 待授权）时点击会打开门 UI ⇒ **不** disabled。
 */
export function isWriteActionDisabled(inputs: {
  readonly canAttempt: boolean;
  readonly canSubmit: boolean;
  readonly isPending: boolean;
  /** 动作侧「点下去有没有效果」：可提交，或虽不可提交但壳会据 reason 亮错误。 */
  readonly actionable: boolean;
  /** 动作根本没有目标（见 `WriteActionVerdict.unavailable`）。 */
  readonly unavailable?: boolean;
}): boolean {
  if (!inputs.canAttempt) return true;
  // 动作根本没有目标（零挂单可撤 / 零持仓可平）⇒ 恒禁用：让用户点开授权说明窗、签完才发现
  // 没东西可撤，比直接禁用更差。
  if (inputs.unavailable) return true;
  // 门没开但动作本身成立 ⇒ 不禁用，点击即打开连接钱包 / 说明窗。输入还没填好也走这条：
  // 门才是第一个障碍，不能因为「数量为空」把门藏起来。
  if (!inputs.canSubmit) return false;
  return inputs.isPending || !inputs.actionable;
}

/** 裁决 → 「点下去有没有效果」（纯）。 */
export function isVerdictActionable<TActionReason>(
  verdict: WriteActionVerdict<unknown, TActionReason>,
): boolean {
  return verdict.canRun || verdict.attemptable === true;
}

/**
 * 把多个成品写动作合成一个（纯，ADR-0108）。
 *
 * 用于**跨市场**的批量入口（一个按钮要同时撤永续 / 现货 / outcome 的挂单）：壳因此不再自己
 * 手写并发扇出，也不再自己判断「哪几个市场有能力做」——那些都已经在各自的 action 里。
 *
 * - `disabled`：全部子动作都 disabled 才 disabled（还有一个能做就让按钮可点）；空数组 = disabled。
 * - `reason`：取第一个有原因的子动作（门层原因三个市场同源，动作层原因取先出现的那个）。
 * - `isPending`：任一在飞即 pending。
 * - `run()`：并发跑**未被禁用**的子动作并汇总结果；一个都没跑起来时返回 `ran:false`。
 *   任一子动作失败都在结果数组里可见，不被吞掉。
 */
export function combineTradingWriteActions<TReason>(
  actions: ReadonlyArray<TradingWriteAction<unknown, TReason>>,
): TradingWriteAction<ReadonlyArray<WriteRunOutcome<unknown, TReason>>, TReason> {
  const runnable = actions.filter((action) => !action.disabled);
  const reason = actions.find((action) => action.reason !== undefined)?.reason;
  return {
    disabled: runnable.length === 0,
    isPending: actions.some((action) => action.isPending),
    run: async () => {
      if (runnable.length === 0) return reason ? { ran: false, reason } : { ran: false };
      const results = await Promise.all(runnable.map((action) => action.run()));
      // 子动作被门挡下时它自己已经开了门 UI；这里只要有一个真跑起来就算 ran。
      if (results.some((result) => result.ran)) return { ran: true, result: results };
      const blocked = results.find((result) => !result.ran && result.reason !== undefined);
      const blockedReason = blocked !== undefined && !blocked.ran ? blocked.reason : undefined;
      return blockedReason ? { ran: false, reason: blockedReason } : { ran: false };
    },
    ...(reason ? { reason } : {}),
  };
}

/** 裁决 → 「这个动作有没有目标」（纯）。 */
export function isVerdictUnavailable<TActionReason>(
  verdict: WriteActionVerdict<unknown, TActionReason>,
): boolean {
  return !verdict.canRun && verdict.unavailable === true;
}

const SUPERSEDED = { ran: false, reason: { kind: "superseded" } } as const;

function supersededBy<TActionReason>(cause: WriteBlockReason<TActionReason>): {
  readonly ran: false;
  readonly reason: WriteRunAbortReason<TActionReason>;
} {
  return { ran: false, reason: { kind: "superseded", cause } };
}

/**
 * 折叠工厂的**纯核**（ADR-0108）：门 + 裁决 + in-flight → 成品动作。
 *
 * 供两类调用方：`useTradingWriteAction`（还要接确认与跨 await 的门重验），以及**逐行按钮**
 * ——表格里 N 行各一个撤单动作，hook 不能在 map 里调，只能用这个纯函数按行折。
 * 不含确认环节：需要确认的写入口走 hook 版。
 */
export function createTradingWriteAction<TResult, TActionReason>(input: {
  /**
   * 门只收 **kind**：`canAttempt` / `canSubmit` 在这里还原（ADR-0108 决策 3）。收完整门就等于把那两个
   * 布尔量摊在每个调用点上，随手 `gate.canSubmit &&` 一下就是第二套判据。
   */
  readonly gateKind: TradingGateKind;
  /** 恒安全的门入口：放行返回 true，否则打开对应门 UI 并返回 false。 */
  readonly guard: () => boolean;
  readonly verdict: WriteActionVerdict<TResult, TActionReason>;
  readonly isPending: boolean;
  /** 展示发布可以晚于接收；run 始终重读上面的实时裁决与 pending。 */
  readonly presentation?: {
    readonly verdict: WriteActionVerdict<TResult, TActionReason>;
    readonly isPending: boolean;
  };
  /** 由业务运行时持有，多个入口共用同一份同步所有权。 */
  readonly pending?: { readonly acquire: () => boolean; readonly release: () => void };
  /**
   * 在首个 await 前绑定意图；确认后只能执行该意图。租约从取到释放即「在途写动作」——壳的写意图门据此
   * 计数（账户切换前置闸，SIGLA-1437），故**必填**：每个调用点都显式传门的 `captureReadiness`，
   * 漏接就是一条数不到的写路径；只有不经写意图门的纯测试才传 `undefined`。
   */
  readonly captureReadiness:
    | (() => {
        readonly isCurrent: () => boolean;
        readonly release: () => void;
      })
    | undefined;
  readonly prepare?: () => {
    readonly confirm: () => Promise<boolean>;
    readonly isCurrent: () => boolean;
    /** `confirm()` resolve 后回答「确认窗是否真的开过」；缺省 = 开过。关掉确认开关时 confirm 立即放行，
     *  没有「确认后」，后续被拦仍按原臂返回。 */
    readonly confirmationRequested?: () => boolean;
  };
}): TradingWriteAction<TResult, TActionReason> {
  const { gateKind } = input;
  const { verdict, isPending } = input.presentation ?? input;
  const gate = toTradingIntentGate(gateKind);
  const reason = writeBlockReason({ gate: gate.kind, canSubmit: gate.canSubmit, verdict });
  let running = false;
  const run = async (): Promise<WriteRunOutcome<TResult, TActionReason>> => {
    if (running || input.isPending) return { ran: false };
    if (!input.guard()) return { ran: false, reason: { kind: "gate", gate: input.gateKind } };
    const before = input.verdict;
    if (!before.canRun) return { ran: false, reason: { kind: "action", reason: before.reason } };
    if (input.pending && !input.pending.acquire()) return { ran: false };
    running = true;
    const readiness = input.captureReadiness?.();
    try {
      const prepared = input.prepare?.();
      if (prepared) {
        if (!(await prepared.confirm())) return { ran: false };
        // 用户已放行：此后任何作废都必须带 superseded，否则与「取消」同形，壳只能无声吞掉（SIGLA-901）。
        // readiness 先于 guard：会话离开 Ready 只报错，不在确认 sheet 收起途中叠开门 UI——再点一次由
        // 确认前的 guard 正常开门。
        if (!prepared.isCurrent() || readiness?.isCurrent() === false) return SUPERSEDED;
        const confirmedInWindow = prepared.confirmationRequested?.() !== false;
        if (!input.guard()) {
          // 门真关了 ⇒ guard 已开出门 UI；确认窗开过则 superseded 带 gate cause（壳要关窗报错），
          // 没开过窗仍按门臂返回。门仍开却不放行（runtime 失效 / 身份换代）不是门的事，
          // 冒充门臂会被壳当成「门 UI 已兜底」而静默。
          if (!toTradingIntentGate(input.gateKind).canSubmit) {
            const gateReason = { kind: "gate", gate: input.gateKind } as const;
            return confirmedInWindow
              ? supersededBy(gateReason)
              : { ran: false, reason: gateReason };
          }
          return SUPERSEDED;
        }
        if (confirmedInWindow && !input.verdict.canRun) {
          return supersededBy({ kind: "action", reason: input.verdict.reason });
        }
      }
      const after = input.verdict;
      if (!after.canRun) return { ran: false, reason: { kind: "action", reason: after.reason } };
      return { ran: true, result: await after.run() };
    } finally {
      readiness?.release();
      running = false;
      input.pending?.release();
    }
  };
  return {
    disabled: isWriteActionDisabled({
      canAttempt: gate.canAttempt,
      canSubmit: gate.canSubmit,
      isPending,
      actionable: isVerdictActionable(verdict),
      unavailable: isVerdictUnavailable(verdict),
    }),
    isPending,
    run,
    ...(reason ? { reason } : {}),
  };
}

/** 门 + 裁决 → `reason` 的唯一判定（纯）；门层优先，可提交且裁决通过时无原因。 */
export function writeBlockReason<TActionReason>(inputs: {
  readonly gate: TradingGateKind;
  readonly canSubmit: boolean;
  readonly verdict: WriteActionVerdict<unknown, TActionReason>;
}): WriteBlockReason<TActionReason> | undefined {
  if (!inputs.canSubmit) return { kind: "gate", gate: inputs.gate };
  if (!inputs.verdict.canRun) return { kind: "action", reason: inputs.verdict.reason };
  return undefined;
}

/**
 * `run()` 没跑起来的原因 → 「该按哪条阻塞原因展示」（纯）：确认前被拦就是它自己，确认后作废
 * （superseded）取 cause；无 cause（草稿 / 就绪换代）或取消为 undefined。壳据此统一聚焦逐格错误。
 */
export function abortBlockReason<TActionReason>(
  reason: WriteRunAbortReason<TActionReason> | undefined,
): WriteBlockReason<TActionReason> | undefined {
  return reason?.kind === "superseded" ? reason.cause : reason;
}

/**
 * 裁决层读未决写尝试（ADR-0204 决策 3）：写目标上有未决尝试 ⇒ `canRun:false`、reason 由各 context
 * 给（`unresolvedAttempt`）、`attemptable:true`（点击即提示去核实）。锁压过其他不可提交原因——
 * 结果没弄清前，改输入也不该能重提。
 */
export function lockUnresolvedVerdict<TResult, TReason>(
  verdict: WriteActionVerdict<TResult, TReason>,
  unresolved: { readonly isUnresolved: boolean },
  reason: TReason,
): WriteActionVerdict<TResult, TReason> {
  if (!unresolved.isUnresolved) return verdict;
  return { canRun: false, reason, attemptable: true };
}
