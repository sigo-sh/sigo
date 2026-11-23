// Explore › Earn 写动作 sheet（SIGLA-1048；ADR-0233 起归 Earn 子 tab 持有，SIGLA-1915）。
//
// 会话：打开时绑定发起地址与 token（`EarnActionSelection`，即 sheet 主体）；候选项随权威读回实时重算
// （`useEarnTables`，与 Earn 子 tab 同参、React Query 去重）。`/shell` 的 `resolveEarnActionSession` 判失效（换号 / 登出 /
// 所选 token 已不在候选里）：发起时的选择失效 ⇒ 持有者经 `useEarnActionSheetGuard` 按取消收起，绝不在另一个账户的
// 数据上执行动作（同 web 换地址弹窗失效）；body 内换过的 token 失效则回落到发起时的 token。
// 签名门在入口已过（EarnTab），sheet 内的确认键仍经同一 Trading Write Intent 门兜底。
// 出口只交给持有者：提交成功 ⇒ `done`；PM 还款滑点失败的「去现货手动换」⇒ `openMarket`（原生关闭完成后才导航）。
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { EarnActionCandidates, EarnActionSelection } from "@sigla/lending";
import { resolveEarnActionSession } from "@sigla/lending/shell";
import type { Address } from "@sigla/shared-kernel";

import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { SubjectSheet } from "../../../ui";
import {
  EarnBorrowSheet,
  EarnRepaySheet,
  EarnSupplySheet,
  EarnWithdrawSheet,
  type EarnSheetSession,
} from "./EarnLendingSheets";
import { EarnPortfolioMarginRepaySheet } from "./EarnPortfolioMarginRepaySheet";
import { useEarnTables } from "./useEarnTables";

/** 写动作 sheet 的出口（关闭完成后由持有者执行）。 */
export type EarnActionExit =
  { readonly kind: "done" } | { readonly kind: "openMarket"; readonly locator: string };

/** 在场主体（非 null）已不在当前账户的候选里。 */
function earnActionGone(
  subject: EarnActionSelection | null,
  context: { readonly address: Address | undefined; readonly candidates: EarnActionCandidates },
): boolean {
  return subject !== null && resolveEarnActionSession(subject, context) === undefined;
}

/**
 * 发起时的选择已失效（换号 / 登出 / token 不在候选里）⇒ 收起在场的写动作 sheet（取消，不是确认）。持有者与 body
 * 读同一份候选（`useEarnTables` 同参去重），入口只在候选里有该 token 时才发起。sheet 关着时主体残留，`cancel` 无操作。
 */
export function useEarnActionSheetGuard(
  sheet: SubjectSheet<EarnActionSelection, EarnActionExit>,
  context: { readonly address: Address | undefined; readonly candidates: EarnActionCandidates },
) {
  // react-doctor-disable-next-line react-doctor/no-event-handler -- 失效来自权威读回（换号 / 登出 / 候选消失），不是用户事件；无事件可挂，与迁移前同一 effect
  const gone = earnActionGone(sheet.subject, context);
  const { cancel } = sheet.controller;
  useEffect(() => {
    if (gone) cancel();
  }, [gone, cancel]);
}

export function EarnActionSheet({
  initial,
  onExit,
}: {
  readonly initial: EarnActionSelection;
  readonly onExit: (exit: EarnActionExit) => void;
}) {
  const address = useAuthedAddress();
  const { tables, candidates } = useEarnTables(address, useScreenDemand());
  const [selection, setSelection] = useState(initial);
  const context = { address, candidates };
  const current = resolveEarnActionSession(selection, context);
  const fallback = resolveEarnActionSession(initial, context);
  const session = current ?? fallback;

  // 结果可能在换号之后才落地：提交回调读「此刻」的地址，判这笔结果还属不属于当前账户。
  const currentAddress = useRef(address);
  useLayoutEffect(() => {
    currentAddress.current = address;
  }, [address]);

  if (session === undefined) return null;
  const sheetSession: EarnSheetSession = {
    address,
    selectedToken: session.token,
    onSelectToken: (token) => setSelection({ ...session, token }),
    isCurrentSession: () => currentAddress.current === session.address,
    onClose: () => onExit({ kind: "done" }),
    onOpenMarket: (locator) => onExit({ kind: "openMarket", locator }),
  };

  // 表单按 token 重挂：金额草稿与 MAX 取尽档只属于一个 token——回落到发起时的 token 时不能把为别的 token 输的
  // 量 / 意图带过去（用户主动换 token 时表单本就清空草稿，重挂与之等价）。
  const key = String(session.token);
  switch (session.kind) {
    case "supply":
      return (
        <EarnSupplySheet key={key} session={sheetSession} groups={tables?.dialogs.supply ?? []} />
      );
    case "withdraw":
      return <EarnWithdrawSheet key={key} session={sheetSession} options={candidates.withdraw} />;
    case "borrow":
      return <EarnBorrowSheet key={key} session={sheetSession} options={candidates.borrow} />;
    case "repay":
      return <EarnRepaySheet key={key} session={sheetSession} options={candidates.repay} />;
    case "portfolioMarginRepay":
      return <EarnPortfolioMarginRepaySheet key={key} session={sheetSession} />;
  }
}
