/**
 * useWriteReceiptPresenter —— mobile 交易写结果的唯一 presenter（ADR-0204 决策 4，承 ADR-0187）。
 * perps 下单票 / spot 下单票 / outcome 下单票 / 持仓面（平仓 / 反手）全部经它，壳不再各写一份时序。
 *
 * 拿到 `run()` 的结局后只做三件事：
 * 1. 回执：授权类 effect 立即交 account 执行（会话越早翻越好）；文案进 toast 或表单内结果行、触觉按
 *    `finality` 取档（`writeHaptics` 一张表），两者作为同一个 reveal 交给呈现调度器同批发布
 *    （🔒 SIGLA-623 / SIGLA-641 不变量由 `writeRevealScheduler` 唯一持有）。返回 account 的处置
 *    （`writeReceiptDisposition`），调用方据此关面 / 留面，不再写 `status === "accepted"`。
 * 2. 门挡下（`ran:false`：gate / superseded / `unresolvedAttempt`）：按 `useWriteBlockNotice` 那张
 *    穷尽 `Record` 出提示，同样经调度器与 `failed` 触觉同批发布。
 * 3. verify 态：写目标锁着时展示核实提示（`WriteVerifyNotice`）；锁本身住内核（各 context 的裁决读
 *    未决写尝试），本 hook 只记「用户是否收起了提示」——新的 `unknown` 回执或被未决尝试挡下即重新展开。
 *
 * 三种面：
 * - `toast`：屏内表单，结果走 toast（perps 下单票、免确认反手）。
 * - `inline`：屏内表单，结果走表单内结果行（spot / outcome 下单票）；门挡下提示仍走 toast。
 * - `sheet`：面自己就是 sheet（平仓 / 反手）。受理即关 ⇒ toast 等本 sheet 退出后露面且不随卸载作废；
 *   留面（retry / verify）与门挡下 ⇒ 结果行就落在这只 sheet 里，不等 idle。
 */
import { useEffect, useState } from "react";

import {
  useTradingWriteEffectRunner,
  type TradingWriteReceipt,
  type TradingWriteTone,
  type UnresolvedWriteAttemptControl,
  type WriteReceiptDisposition,
  type WriteRunAbortReason,
} from "@sigla/account";
import { writeReceiptDisposition } from "@sigla/account/shell";

import { notify, type FeedbackSeverity } from "../../platform/feedback/feedback";
import { isSheetOpen, subscribeSheetIdle } from "../../ui";
import { useWriteBlockNotice, type WriteNotice } from "./useWriteBlockNotice";
import { playWriteHaptic } from "./writeHaptics";
import { createWriteRevealScheduler } from "./writeRevealScheduler";

export type WriteSurface = "toast" | "inline" | "sheet";

/** 回执 tone → toast 严重度（ADR-0204 决策 2：严重度两壳一律读 `tone`）。 */
const SEVERITY_OF_TONE: Readonly<Record<TradingWriteTone, FeedbackSeverity>> = {
  success: "success",
  warning: "warning",
  error: "error",
};

export interface WriteReceiptPresenter {
  /** 结果行（`inline` / `sheet` 面）；`toast` 面恒 null。 */
  readonly notice: WriteNotice | null;
  /** 新一次提交 / 核实开始：清掉上一次的结果行。 */
  readonly clear: () => void;
  /** 呈现回执并返回处置：`close` 关面 · `retry` 留面可改 · `verify` 留面锁提交。 */
  readonly present: (
    receipt: TradingWriteReceipt<string>,
    message: string,
  ) => WriteReceiptDisposition;
  /** 呈现门挡下提示；无声档（门 UI 已开 / 普通逐格原因）返回 false，由调用方接着处理。 */
  readonly presentBlocked: <TReason>(
    reason: WriteRunAbortReason<TReason> | undefined,
    unresolved?: UnresolvedWriteAttemptControl,
  ) => boolean;
  /**
   * 提交尝试被拦（动作臂的逐格主原因，非门挡下）：error toast + `failed` 触觉，同经调度器——确认后
   * 作废与普通尝试同一时序，不在调用点手写 notify + 触觉。
   */
  readonly presentIssue: (message: string) => void;
  /** 用户收起了核实提示；露面 = 写目标仍锁着 ∧ 未收起。 */
  readonly verifyDismissed: boolean;
  /** 用户收起核实提示（锁不动，再点提交会被挡下并重新请求）。 */
  readonly dismissVerify: () => void;
}

export function useWriteReceiptPresenter({
  surface,
  scope = "",
}: {
  readonly surface: WriteSurface;
  /** 结果行的归属身份（如 outcome 的结果 × 侧 × 方向 × 账户）；变了就不再展示旧结果行。 */
  readonly scope?: string;
}): WriteReceiptPresenter {
  const runEffect = useTradingWriteEffectRunner();
  const blockNotice = useWriteBlockNotice();
  const [scheduler] = useState(() =>
    createWriteRevealScheduler({ isSheetOpen, subscribeSheetIdle }),
  );
  const [scoped, setScoped] = useState<{
    readonly scope: string;
    readonly notice: WriteNotice | null;
  } | null>(null);
  const [verifyDismissed, setVerifyDismissed] = useState(false);

  // 面收起时别把反馈延迟到别人头上——未露面的作废（随面退场的那次除外，见调度器）。
  useEffect(() => () => scheduler.dispose(), [scheduler]);

  const toast = (notice: WriteNotice) => notify(notice.message, notice.severity);
  const showRow = (notice: WriteNotice) => setScoped({ scope, notice });

  const present: WriteReceiptPresenter["present"] = (receipt, message) => {
    runEffect(receipt);
    const disposition = writeReceiptDisposition(receipt.status);
    if (disposition === "verify") setVerifyDismissed(false);
    const notice = { severity: SEVERITY_OF_TONE[receipt.tone], message };
    const leavesSurface = disposition === "close";
    const toRow = surface === "inline" || (surface === "sheet" && !leavesSurface);
    scheduler.schedule(
      () => {
        if (toRow) showRow(notice);
        else toast(notice);
        playWriteHaptic(receipt.finality);
      },
      surface === "sheet"
        ? { outlivesSurface: leavesSurface, revealsInOpenSheet: !leavesSurface }
        : undefined,
    );
    return disposition;
  };

  const presentBlocked: WriteReceiptPresenter["presentBlocked"] = (reason, unresolved) => {
    const notice = blockNotice(reason, unresolved);
    if (notice === null) return false;
    if (notice.kind === "unresolvedAttempt") setVerifyDismissed(false);
    scheduler.schedule(
      () => {
        if (surface === "sheet") showRow(notice);
        else toast(notice);
        playWriteHaptic("failed");
      },
      surface === "sheet" ? { revealsInOpenSheet: true } : undefined,
    );
    return true;
  };

  const presentIssue: WriteReceiptPresenter["presentIssue"] = (message) => {
    scheduler.schedule(() => {
      toast({ severity: "error", message });
      playWriteHaptic("failed");
    });
  };

  return {
    notice: scoped !== null && scoped.scope === scope ? scoped.notice : null,
    clear: () => setScoped({ scope, notice: null }),
    present,
    presentBlocked,
    presentIssue,
    verifyDismissed,
    dismissVerify: () => setVerifyDismissed(true),
  };
}
