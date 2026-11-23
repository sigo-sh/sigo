// Earn 四弹窗测试共用的摆设：假写动作工厂（`run()` 落地回执）+ 回执构造 + presenter 替身。
// 弹窗测试只断言「回执 → presenter / 关留窗 / 内联反馈」映射；回执分类归 `@sigla/lending` 的单测。
import { setupI18n, type I18n } from "@lingui/core";

import type {
  LendingActionFactory,
  LendingFeedbackCode,
  LendingWriteReceipt,
} from "@sigla/lending";
import { classifyBorrowLendReject } from "@sigla/lending/testing";

const STATUS_OF: Readonly<Record<LendingFeedbackCode, LendingWriteReceipt["status"]>> = {
  "lending.supplied": "accepted",
  "lending.withdrawn": "accepted",
  "lending.borrowed": "accepted",
  "lending.repaid": "accepted",
  "lending.refreshFailed": "accepted",
  "lending.rejected": "rejected",
  "lending.unconfirmed": "unknown",
  "submission.offline": "notSent",
  "submission.notSent": "notSent",
  "builder.unapproved": "rejected",
  "agent.invalid": "rejected",
};

/**
 * 按 code 构一张回执（status / tone / finality 取该 code 的真实组合）。拒单带 `error` 原文而未给
 * `rejectReason` 时按生产同一分类器补上（同 `classifyLendingWriteReceipt`）。
 */
export function lendingReceipt(
  code: LendingFeedbackCode,
  input: Readonly<Record<string, string>> = {},
): LendingWriteReceipt {
  const status = STATUS_OF[code];
  const params =
    status === "rejected" && input["error"] !== undefined && input["rejectReason"] === undefined
      ? { ...input, rejectReason: classifyBorrowLendReject(input["error"]) }
      : input;
  return {
    status,
    finality: status === "accepted" ? "filled" : "failed",
    tone:
      code === "lending.refreshFailed" || status === "unknown"
        ? "warning"
        : status === "accepted"
          ? "success"
          : "error",
    code,
    params,
  };
}

export interface FakeLendingState<TCommand> {
  readonly canSubmit: boolean;
  readonly isPending: boolean;
  readonly lastReceipt: LendingWriteReceipt | undefined;
  readonly awaitingConfirmation: boolean;
  readonly refreshBlocked: boolean;
  readonly submit: (command: TCommand) => Promise<LendingWriteReceipt>;
  readonly retryRefresh: () => Promise<boolean>;
  readonly reset: () => void;
  readonly release: () => void;
}

/** 假工厂：门恒 Ready；命令非法 / 锁住 ⇒ `ran:false`，否则 `ran:true` 带 `submit` 的回执。 */
export function fakeLendingActions<TCommand>(
  overrides: Partial<FakeLendingState<TCommand>> = {},
): LendingActionFactory<TCommand> {
  const state: FakeLendingState<TCommand> = {
    canSubmit: true,
    isPending: false,
    lastReceipt: undefined,
    awaitingConfirmation: false,
    refreshBlocked: false,
    submit: () => Promise.resolve(lendingReceipt("lending.supplied")),
    retryRefresh: () => Promise.resolve(true),
    reset: () => undefined,
    release: () => undefined,
    ...overrides,
  };
  const actionFor = ({ command }: { readonly command: TCommand | undefined }) => ({
    disabled: !state.canSubmit || state.isPending || state.awaitingConfirmation,
    isPending: state.isPending,
    run: async () =>
      command === undefined || state.awaitingConfirmation
        ? {
            ran: false as const,
            reason: { kind: "action" as const, reason: "invalidIntent" as const },
          }
        : { ran: true as const, result: await state.submit(command) },
  });
  return Object.assign(actionFor, {
    available: state.canSubmit,
    isPending: state.isPending,
    lastReceipt: state.lastReceipt,
    refreshBlocked: state.refreshBlocked,
    retryRefresh: state.retryRefresh,
    reset: state.reset,
    release: state.release,
  });
}

const i18n: I18n = setupI18n({ locale: "en", messages: { en: {} } });

/** presenter 替身收到的（回执, 英文文案）——文案经弹窗交给 presenter 的 format 算出。 */
export const presented: Array<{ readonly receipt: LendingWriteReceipt; readonly message: string }> =
  [];

/** `vi.mock("@/account/components/account-activity/useOrderReceiptPresenter", …)` 的替身模块。 */
export const receiptPresenterModule = {
  useReceiptToastPresenter: (
    _input: unknown,
    format: (receipt: LendingWriteReceipt, i18n: I18n) => string,
  ) => ({
    present: (receipt: LendingWriteReceipt) => {
      presented.push({ receipt, message: format(receipt, i18n) });
    },
  }),
};
