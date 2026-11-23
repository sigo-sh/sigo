/**
 * useWriteSurfaceLifecycle —— web 写确认面生命周期（ADR-0204 决策 4，承 ADR-0187 §7 全部写入口）。
 *
 * 壳拿到 `run()` 的结局后只做两件事：回执按 account 的 `writeReceiptDisposition` 关窗 / 留窗 / 锁，
 * 门挡下（`ran:false`）按一张穷尽表补提示。壳不再写 `status === "accepted"`。
 *
 * 「锁」不住在本 hook：`unknown` 由内核登记未决写尝试，各 context 的裁决读它（`canRun:false`，
 * reason `unresolvedAttempt`），关窗重开照样锁。本 hook 只读写动作附带的 `unresolved` 控制来呈现
 * verify 态，「我已核实」= `unresolved.resolve()` 并关面。
 *
 * 两种面：
 * - {@link useWriteSurfaceLifecycle}：面在 `run()` 之前已开着（平仓 / 反手 / outcome 平仓弹窗），
 *   或根本没有面（免确认一键平仓）。门挡下 ⇒ 关面（`run()` 已开出门 UI）。
 * - {@link useConfirmationWriteSurface}：面就是 `run()` 内部请求的确认窗（下单票 / 快捷单）。
 *   确认前被拦不关窗：那时窗属于另一笔在途 run（双击）。
 */
import { useState } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import {
  useWriteConfirmationHost,
  type TradingGateKind,
  type TradingWriteAction,
  type TradingWriteReceiptStatus,
  type UnresolvedWriteAttemptControl,
  type WriteConfirmationHost,
  type WriteReceiptDisposition,
  type WriteRunAbortReason,
  type WriteRunOutcome,
} from "@sigla/account";
import { abortBlockReason, writeReceiptDisposition } from "@sigla/account/shell";
import { toast } from "@sigla/uikit/ui/sonner";

type SubmissionPhase = "confirming" | "reconciling";
type SettledStatus = Exclude<TradingWriteReceiptStatus, "accepted">;

/** 写确认面的呈现态：提交相位优先，其后是本次回执落定的状态。`unknown` = verify（提交锁死）。 */
export type WriteSurfaceState = "idle" | SubmissionPhase | SettledStatus;

/** 会登记未决写尝试的写入口：各 context 在成品写动作上附带该写目标的解除控制（SIGLA-1668）。 */
export type UnresolvableWriteAction<TResult, TReason> = TradingWriteAction<TResult, TReason> & {
  readonly unresolved: UnresolvedWriteAttemptControl;
};

type WriteReceipt = { readonly status: TradingWriteReceiptStatus };

interface Notice {
  readonly tone: "info" | "warning" | "error";
  readonly message: MessageDescriptor;
}

/**
 * 门挡下原因 → 提示。穷尽：新增门 kind 时编译期补齐。null = 无声——`run()` 已自己打开门 UI
 * （连接钱包 / 授权说明窗），或这一档根本到不了点击（`Ready`）。
 */
type WriteBlockKind = TradingGateKind | "superseded" | "unresolvedAttempt";

const BLOCK_NOTICES: Readonly<Record<WriteBlockKind, Notice | null>> = {
  Resolving: { tone: "info", message: msg`Trading account is loading` },
  WrongRole: { tone: "error", message: msg`Switch to your master wallet` },
  NotReady: null,
  NeedsEnableTrading: null,
  Ready: null,
  superseded: {
    tone: "error",
    message: msg`Order not submitted: market or account changed. Please review and confirm again.`,
  },
  unresolvedAttempt: {
    tone: "warning",
    message: msg`Your previous order result is unknown. Check your open orders and history before trying again.`,
  },
};

/** 回执落定后写确认面怎么办：穷尽 disposition，新增一档时编译期补齐。 */
const SURFACE_OF_DISPOSITION: Readonly<
  Record<WriteReceiptDisposition, { readonly close: boolean; readonly lock: boolean }>
> = {
  close: { close: true, lock: false },
  retry: { close: false, lock: false },
  verify: { close: false, lock: true },
};

export interface WriteSurfaceRunOptions<TResult> {
  /** 回执呈现（toast 严重度读 `tone`，见 `useReceiptToastPresenter`）。 */
  readonly present: (receipt: TResult) => void;
  /** disposition `close` 时在关面之外追加的收尾（快捷单清浮层草稿）。 */
  readonly onClose?: () => void;
}

export type WriteSurfaceRun = <TResult extends WriteReceipt, TReason>(
  action: UnresolvableWriteAction<TResult, TReason>,
  options: WriteSurfaceRunOptions<TResult>,
) => Promise<WriteRunOutcome<TResult, TReason>>;

export interface WriteSurfaceLifecycle {
  readonly state: WriteSurfaceState;
  /** verify 态：提交锁死，只给「核实」（有回读入口处）与「我已核实」「关闭」。 */
  readonly isLocked: boolean;
  readonly run: WriteSurfaceRun;
  /** 用户确认「我已核实」：解除该写目标的未决尝试并关面。 */
  readonly markVerified: () => void;
  /** 关面并清空呈现态（取消 / 「关闭」）。 */
  readonly dismiss: () => void;
}

/** 门挡下提示（快捷单从图表开票据前的就绪闸也走这里，同一张表）。 */
export function useWriteBlockNotifier(): <TReason>(
  reason: WriteRunAbortReason<TReason> | undefined,
  unresolved?: UnresolvedWriteAttemptControl,
) => void {
  const { i18n } = useLingui();
  const showBlockNotice = (
    kind: WriteBlockKind,
    unresolved?: UnresolvedWriteAttemptControl,
  ): void => {
    const notice = BLOCK_NOTICES[kind];
    if (notice === null) return;
    const message = i18n._(notice.message);
    // 被未决尝试锁住时就地给「我已核实」——关窗重开后这是除 verify 面之外唯一的解除入口。
    const options =
      kind === "unresolvedAttempt" && unresolved !== undefined
        ? { action: { label: i18n._(msg`I've verified`), onClick: unresolved.resolve } }
        : undefined;
    toast[notice.tone](message, options);
  };
  return (reason, unresolved) => {
    if (reason?.kind === "superseded") showBlockNotice("superseded");
    const blocked = abortBlockReason(reason);
    if (blocked?.kind === "gate") showBlockNotice(blocked.gate);
    // 动作臂只认未决尝试一档（其余由各入口亮逐格反馈）；锁态读写动作自带的控制，不解析各 context 的 reason 形状。
    else if (
      blocked?.kind === "action" &&
      reason?.kind !== "superseded" &&
      unresolved?.isUnresolved
    ) {
      showBlockNotice("unresolvedAttempt", unresolved);
    }
  };
}

interface LifecycleCoreInput {
  readonly phase: SubmissionPhase | null;
  readonly close: () => void;
  /** 用户主动关面；缺省同 `close`（确认窗还要让在途的确认请求按「取消」落定）。 */
  readonly cancel?: () => void;
  /** 面在 `run()` 之前就开着 ⇒ 门挡下关面；确认窗由 `run()` 自己开 ⇒ 只在确认后作废时关。 */
  readonly surfaceOpensBeforeRun: boolean;
  /** 面绑定的写目标的实时控制；缺省时用最近一次 `unknown` 那笔动作的控制。 */
  readonly unresolved: UnresolvedWriteAttemptControl | undefined;
}

interface Settled {
  readonly status: SettledStatus;
  /** verify 那笔动作的解除控制（确认窗面没有实时控制可读）；非 verify 为 null。 */
  readonly unresolved: UnresolvedWriteAttemptControl | null;
}

function useLifecycleCore(input: LifecycleCoreInput): WriteSurfaceLifecycle {
  const notifyBlock = useWriteBlockNotifier();
  const [settled, setSettled] = useState<Settled | null>(null);
  const { phase, close, cancel = close, surfaceOpensBeforeRun, unresolved } = input;

  const dismiss = (): void => {
    setSettled(null);
    cancel();
  };

  const run: WriteSurfaceRun = async (action, options) => {
    setSettled(null);
    const outcome = await action.run();
    if (!outcome.ran) {
      notifyBlock(outcome.reason, action.unresolved);
      const gateBlocked = outcome.reason?.kind === "gate";
      if (outcome.reason?.kind === "superseded" || (gateBlocked && surfaceOpensBeforeRun)) close();
      return outcome;
    }
    options.present(outcome.result);
    const { status } = outcome.result;
    const surface = SURFACE_OF_DISPOSITION[writeReceiptDisposition(status)];
    if (surface.close) {
      close();
      options.onClose?.();
    } else if (status !== "accepted") {
      setSettled({ status, unresolved: surface.lock ? action.unresolved : null });
    }
    return outcome;
  };

  // 有实时控制时 verify 态只跟内核锁走：后台回读得出结论即解锁，重开面照样锁。
  const settledLocked = settled !== null && settled.unresolved !== null;
  const isLocked = unresolved ? unresolved.isUnresolved : settledLocked;
  const settledState: SettledStatus | null = isLocked
    ? "unknown"
    : settledLocked
      ? null
      : (settled?.status ?? null);

  return {
    state: phase ?? settledState ?? "idle",
    isLocked,
    run,
    markVerified: () => {
      (unresolved ?? settled?.unresolved)?.resolve();
      dismiss();
    },
    dismiss,
  };
}

/** 面在 `run()` 之前已开着，或没有面（免确认一键平仓 / 反手：省略 `close`）。 */
export function useWriteSurfaceLifecycle(input: {
  readonly phase: SubmissionPhase | null;
  readonly close?: () => void;
  /** 面绑定的写目标（该面成品写动作的 `unresolved`）；一个 hook 服务多个目标时省略。 */
  readonly unresolved?: UnresolvedWriteAttemptControl;
}): WriteSurfaceLifecycle {
  return useLifecycleCore({
    phase: input.phase,
    close: input.close ?? (() => undefined),
    surfaceOpensBeforeRun: true,
    unresolved: input.unresolved,
  });
}

export interface ConfirmationWriteSurface<TPayload> extends Omit<WriteSurfaceLifecycle, "run"> {
  /** 确认窗载荷；`unknown` 后保留本次尝试的载荷，让用户看得到原请求而不是误重发。 */
  readonly pending: TPayload | null;
  readonly requestConfirmation: (payload: TPayload) => Promise<boolean>;
  readonly confirm: () => void;
  readonly run: <TResult extends WriteReceipt, TReason>(
    action: UnresolvableWriteAction<TResult, TReason>,
    options: WriteSurfaceRunOptions<TResult> & {
      readonly attemptedPayloadOf: (result: TResult) => TPayload | null;
    },
  ) => Promise<WriteRunOutcome<TResult, TReason>>;
}

/** 面 = `run()` 内部请求的确认窗。 */
export function useConfirmationWriteSurface<TPayload>(
  phase: SubmissionPhase | null,
): ConfirmationWriteSurface<TPayload> {
  const confirmation = useWriteConfirmationHost<TPayload>();
  return useConfirmationWriteSurfaceWithHost(phase, confirmation);
}

/** 已由 surface 持有确认宿主时复用同一生命周期。 */
export function useConfirmationWriteSurfaceWithHost<TPayload>(
  phase: SubmissionPhase | null,
  confirmation: WriteConfirmationHost<TPayload>,
): ConfirmationWriteSurface<TPayload> {
  const [attempted, setAttempted] = useState<TPayload | null>(null);
  const lifecycle = useLifecycleCore({
    phase,
    close: () => {
      confirmation.close();
      setAttempted(null);
    },
    cancel: () => {
      confirmation.cancel();
      setAttempted(null);
    },
    surfaceOpensBeforeRun: false,
    unresolved: undefined,
  });

  return {
    ...lifecycle,
    pending: confirmation.pending ?? (lifecycle.isLocked ? attempted : null),
    requestConfirmation: (payload) => {
      setAttempted(null);
      return confirmation.request(payload);
    },
    confirm: confirmation.confirm,
    run: (action, options) => {
      setAttempted(null);
      return lifecycle.run(action, {
        ...options,
        present: (receipt) => {
          // verify 态要接着展示原请求：确认关着时直发落 unknown 也复用这扇窗。
          if (writeReceiptDisposition(receipt.status) === "verify") {
            setAttempted(options.attemptedPayloadOf(receipt));
          }
          options.present(receipt);
        },
      });
    },
  };
}
